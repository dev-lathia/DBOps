// services/runbooks.js — Batch 79 (feature plan 1.7 #3, 10.2): runbooks per alert kind and "what fixed it" (migration 055).
//   * Admin › Runbooks lists every alert kind with its runbook (general / per environment), DBOps' starter, history and the fixes
//     people wrote; admins (manage.settings) save and delete. Every save keeps the old text in ALR_RUNBOOK_HIST.
//   * The alert panel shows the runbook that applies (its environment's, else the general one, else the starter) and the last
//     three fixes of that kind — on the same database / server first.
//   * Anyone who may act on alerts (ack.alerts) can say what fixed one — open or already resolved. It goes on the alert's timeline,
//     in ALR_FIXES, and in the audit trail.
// Before migration 055 the reads answer { ready: false } and the writes 409 "apply migration 055 first".
import { getPool } from '../db/pool.js';
import * as kbRepo from '../db/repositories/kb.js';
import * as alrRepo from '../db/repositories/alr.js';
import { ENVIRONMENTS } from '../config/constants.js';
import { draftFromFix, kindLabel, kindsByCategory, pickRunbook, runbookBlocks, runbookSteps, STARTERS, validateFix, validateRunbook } from '../lib/runbooks.js';
import { loadScoped } from './alertActions.js';

const notMigrated = (e) => /ORA-00942|ORA-00904/.test(String(e && e.message));
const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown');
const need055 = () => err('apply migration 055 first (runbooks and fixes)', 409);
async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }

// ---- the saved runbooks, cached for a minute (the alert evaluator and the notifier read them often)
let cache = { at: 0, rows: null, ready: false };
export function invalidateRunbooks() { cache = { at: 0, rows: null, ready: false }; }
async function rows() {
  if (cache.rows && Date.now() - cache.at < 60000) return cache;
  try { cache = { at: Date.now(), rows: await withConn((conn) => kbRepo.runbooks(conn)), ready: true }; }
  catch (e) { if (!notMigrated(e)) console.error('[runbooks] read:', e.message); cache = { at: Date.now(), rows: [], ready: false }; }
  return cache;
}
// The runbook for an alert (or null), with its blocks for the screen and its first steps for Chat / email.
export async function runbookFor(kind, env) {
  const rb = pickRunbook((await rows()).rows, kind, env);
  return rb ? { ...rb, label: kindLabel(kind), blocks: runbookBlocks(rb.body), steps: runbookSteps(rb.body, 5) } : null;
}

// ---- Admin › Runbooks
export async function listRunbooks() {
  invalidateRunbooks(); const c = await rows();
  let counts = {}; if (c.ready) { try { counts = await withConn((conn) => kbRepo.fixCounts(conn)); } catch (e) { if (!notMigrated(e)) throw e; } }
  return { ready: c.ready, environments: ENVIRONMENTS, groups: kindsByCategory(),
    runbooks: c.rows.map((r) => ({ kind: r.kind, environment: r.environment, title: r.title, updated_by: r.updated_by, updated_at: r.updated_at, steps: runbookBlocks(r.body).filter((b) => b.type === 'step').length })),
    starters: Object.keys(STARTERS), fixes: counts };
}
export async function runbookDetail(kind) {
  if (!kindsByCategory().some((g) => g.kinds.some((k) => k.kind === kind))) throw err('unknown alert kind', 404);
  invalidateRunbooks(); const c = await rows();
  const out = { ready: c.ready, kind, label: kindLabel(kind), environments: ENVIRONMENTS,
    runbooks: c.rows.filter((r) => r.kind === kind).map((r) => ({ ...r, blocks: runbookBlocks(r.body) })),
    starter: STARTERS[kind] ? { ...STARTERS[kind], blocks: runbookBlocks(STARTERS[kind].body) } : null, history: [], fixes: [] };
  if (!c.ready) return out;
  await withConn(async (conn) => {
    out.history = await kbRepo.runbookHistory(conn, kind);
    out.fixes = (await kbRepo.fixesByKind(conn, kind)).map((f) => ({ ...f, draft: draftFromFix(f, kind) }));
  });
  return out;
}
export async function saveRunbook(b, user) {
  const v = validateRunbook(b, ENVIRONMENTS);
  if (!v.ok) throw Object.assign(err(v.errors.join('; '), 400), { errors: v.errors });
  const result = await withConn(async (conn) => {
    try { const r = await kbRepo.saveRunbook(conn, v.value, who(user)); await conn.commit(); return r; }
    catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw need055(); throw e; }
  });
  invalidateRunbooks();
  return { ok: true, result, detail: await runbookDetail(v.value.kind) };
}
export async function deleteRunbook(kind, env, user) {
  const E = env ? String(env).toUpperCase() : null;
  if (E && !ENVIRONMENTS.includes(E)) throw err('unknown environment', 400);
  const n = await withConn(async (conn) => {
    try { const x = await kbRepo.deleteRunbook(conn, String(kind), E, who(user)); await conn.commit(); return x; }
    catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw need055(); throw e; }
  });
  if (!n) throw err('no such runbook', 404);
  invalidateRunbooks();
  return { ok: true, detail: await runbookDetail(String(kind)) };
}

// ---- the alert panel: the runbook that applies, the last fixes of the kind, and this alert's own fixes
export async function alertKnowledge(conn, row) {
  const out = { ready: false, runbook: await runbookFor(row.kind, row.env), fixes: [], own_fixes: [] };
  try {
    const own = await kbRepo.fixesOfAlert(conn, row.id);
    out.own_fixes = own;
    const ownIds = new Set(own.map((f) => f.id));
    out.fixes = (await kbRepo.fixesFor(conn, row.kind, row.entity_type, row.entity_id)).filter((f) => !ownIds.has(f.id));
    out.ready = true;
  } catch (e) { if (!notMigrated(e)) throw e; }
  return out;
}
// "What fixed it?" on one alert (open or resolved).
export async function recordFix(id, body, user) {
  const v = validateFix(body);
  if (!v.ok) throw err(v.error, 400);
  return withConn(async (conn) => {
    const row = await loadScoped(conn, id, user);
    const u = who(user);
    try {
      await kbRepo.addFix(conn, row, v, u);
      await alrRepo.addEvent(conn, row.id, u, 'fix', v.text + (v.script ? ' (+ script)' : ''));
      await conn.commit();
    } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw need055(); throw e; }
    return { alert: await alrRepo.alertById(conn, row.id), events: await alrRepo.events(conn, row.id), knowledge: await alertKnowledge(conn, row) };
  });
}
