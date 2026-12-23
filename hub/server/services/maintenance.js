// services/maintenance.js — Batch 75 (feature plan 1.3): planned downtime. Windows on a database, a server (all its databases) or an
// environment; one-off or repeating; "start maintenance now"; "end now"; "this was planned" on an outage review. Read by the alert
// lifecycle (alerts in a window are marked "in maintenance": no outside message (Batch 76), no review record; an overrun says so).
// Before migration 051 every read returns "no windows" and every write answers 409.
import { getPool } from '../db/pool.js';
import * as mntRepo from '../db/repositories/mnt.js';
import * as alrRepo from '../db/repositories/alr.js';
import { envScoped } from './agentBus.js';
import { activeFor, covers, occurrences, overrun, plannedSpan, validateWindow } from '../lib/maintenance.js';

const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));
const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown').slice(0, 100);
const DAYS_BACK = 400;   // availability looks back 12 months
let cache = { at: 0, windows: [], targets: { db: {}, srv: {} }, ready: false };
export function invalidateMaintenance() { cache.at = 0; }
async function load() {
  if (Date.now() - cache.at < 30000) return cache;
  const conn = await (await getPool()).getConnection();
  try {
    let windows = [], ready = true;
    try { windows = await mntRepo.windows(conn, DAYS_BACK); } catch (e) { if (!notMigrated(e)) throw e; ready = false; }
    cache = { at: Date.now(), windows, targets: await mntRepo.targets(conn), ready };
  } finally { conn.release(); }
  return cache;
}
// The target of an alert or a page: { db_id, server_id, env } (a database alert also belongs to its server and environment)
export function targetOf(a, tg) {
  const db = a.db_id != null ? Number(a.db_id) : (a.entity_type === 'DATABASE' ? a.entity_id : null);
  const srv = a.server_id != null ? Number(a.server_id) : (a.entity_type === 'SERVER' ? a.entity_id : (db != null && tg.db[db] ? tg.db[db].server_id : null));
  const env = a.env || (db != null && tg.db[db] ? tg.db[db].env : null) || (srv != null && tg.srv[srv] ? tg.srv[srv].env : null);
  return { db_id: db, server_id: srv, env };
}
// Mark alerts that are inside a window, and note an overrun on a database that is still down after its window.
export async function annotateMaintenance(alerts, now = new Date()) {
  let c; try { c = await load(); } catch (_) { return alerts; }
  if (!c.windows.length) return alerts;
  const hm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return alerts.map((a) => {
    const t = targetOf(a, c.targets);
    const m = activeFor(c.windows, t, now);
    if (m) return { ...a, maintenance: { window_id: m.id, reason: m.reason, until: m.end.toISOString() } };
    if (a.kind === 'db_down') { const o = overrun(c.windows, t, now); if (o) return { ...a, msg: a.msg + ` — planned window "${o.reason}" ended at ${hm(o.end)}, still down` }; }
    return a;
  });
}
// Was this outage planned? (used before the "please review" record is created)
export async function wasPlanned(row, from, to) {
  let c; try { c = await load(); } catch (_) { return null; }
  return plannedSpan(c.windows, targetOf(row, c.targets), from, to);
}
// Windows and their occurrences between from and to, optionally for one database / server (what covers it).
export async function listWindows({ from, to, dbId, serverId }, user) {
  const c = await load();
  const f = from || new Date(Date.now() - 30 * 86400000), t = to || new Date(Date.now() + 30 * 86400000);
  const want = dbId || serverId ? targetOf({ db_id: dbId || null, server_id: serverId || null }, c.targets) : null;
  const out = [];
  for (const w of c.windows) {
    const env = w.scope_type === 'ENVIRONMENT' ? w.environment : w.scope_type === 'DATABASE' ? (c.targets.db[w.scope_id] || {}).env : (c.targets.srv[w.scope_id] || {}).env;
    if (env && !envScoped(user, env)) continue;
    if (want && !covers({ ...w, status: 'CONFIRMED' }, want)) continue;   // listing shows tentative ones too
    const occ = occurrences(w, f, t).map((o) => ({ start: o.start.toISOString(), end: o.end.toISOString() }));
    if (occ.length) out.push({ ...w, env, occurrences: occ });
  }
  return { ready: c.ready, windows: out, from: f.toISOString(), to: t.toISOString() };
}
async function scopeEnv(w) {
  const c = await load();
  return w.scope_type === 'ENVIRONMENT' ? w.environment : w.scope_type === 'DATABASE' ? (c.targets.db[w.scope_id] || {}).env : (c.targets.srv[w.scope_id] || {}).env;
}
async function insert(w, source, user) {
  const env = await scopeEnv(w);
  if (w.scope_type !== 'ENVIRONMENT' && env === undefined) throw err('unknown ' + w.scope_type.toLowerCase(), 404);
  if (env && !envScoped(user, env)) throw err('not scoped to this environment', 403);
  const conn = await (await getPool()).getConnection();
  try { const id = await mntRepo.insertWindow(conn, w, source, who(user)); await conn.commit(); invalidateMaintenance(); return { id }; }
  catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw err('apply migration 051 first (planned downtime)', 409); throw e; }
  finally { conn.release(); }
}
export async function planWindow(body, user) {
  const v = validateWindow(body); if (!v.ok) throw err(v.error, 400);
  return insert(v.w, 'PLAN', user);
}
// "Start maintenance now" for 30 min / 1 h / 2 h / 4 h / custom minutes (max 24 h).
export async function startNow(body, user) {
  const m = Number(body && body.minutes);
  if (!Number.isInteger(m) || m < 5 || m > 1440) throw err('choose 5 minutes to 24 hours', 400);
  const now = new Date();
  const v = validateWindow({ ...body, starts_at: now, ends_at: new Date(now.getTime() + m * 60000), recur: 'NONE' }, new Date(now.getTime() - 1000));
  if (!v.ok) throw err(v.error, 400);
  return insert(v.w, 'NOW', user);
}
// A tentative (proposed) window becomes the real planned window ("it's decided").
export async function confirmWindowNow(id, user) {
  const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw err('window id required', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const w = await mntRepo.windowById(conn, n); if (!w) throw err('unknown window', 404);
    const env = await scopeEnv(w); if (env && !envScoped(user, env)) throw err('not scoped to this environment', 403);
    if (!(await mntRepo.confirmWindow(conn, n, who(user)))) throw err('only a tentative window that has not ended can be confirmed', 409);
    await conn.commit(); invalidateMaintenance(); return { ok: true };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw err('apply migration 051 first (planned downtime)', 409); throw e; }
  finally { conn.release(); }
}
export async function endWindowNow(id, user) {
  const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw err('window id required', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const w = await mntRepo.windowById(conn, n); if (!w) throw err('unknown window', 404);
    const env = await scopeEnv(w); if (env && !envScoped(user, env)) throw err('not scoped to this environment', 403);
    if (!(await mntRepo.endWindow(conn, n, who(user)))) throw err('this window has already ended', 409);
    await conn.commit(); invalidateMaintenance(); return { ok: true };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw err('apply migration 051 first (planned downtime)', 409); throw e; }
  finally { conn.release(); }
}
// "This was planned" on an outage review: record the outage as planned (a window AFTERWARDS over its span) and close the review.
export async function markPlanned(alertId, body, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const rv = await alrRepo.alertById(conn, Number(alertId));
    if (!rv || rv.kind !== 'outage_review' || rv.resolved_at) throw err('only an open outage review can be marked as planned', 409);
    if (rv.env && !envScoped(user, rv.env)) throw err('not scoped to this environment', 403);
    const m = /^outage_review:db:(\d+):(\d+)$/.exec(rv.key || ''); if (!m) throw err('this review has no outage attached', 409);
    const outage = await alrRepo.alertById(conn, Number(m[2]));
    const from = outage && outage.first_seen ? new Date(outage.first_seen) : new Date(rv.first_seen);
    const to = outage && outage.resolved_at ? new Date(outage.resolved_at) : new Date(rv.first_seen);
    const note = String((body && body.text) || '').trim().slice(0, 200);
    await mntRepo.insertWindow(conn, { scope_type: 'DATABASE', scope_id: Number(m[1]), environment: null, reason: ('Marked planned afterwards' + (note ? ': ' + note : '')).slice(0, 300),
      starts_at: from, ends_at: new Date(Math.max(to.getTime(), from.getTime() + 60000)), recur: 'NONE' }, 'AFTERWARDS', who(user));
    await alrRepo.closeEvent(conn, rv.id, who(user), 'expected');
    await alrRepo.addEvent(conn, rv.id, who(user), 'review', 'this was planned' + (note ? ' — ' + note : ''));
    await conn.commit(); invalidateMaintenance();
    return { alert: await alrRepo.alertById(conn, rv.id), events: await alrRepo.events(conn, rv.id) };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw err('apply migrations 050 and 051 first', 409); throw e; }
  finally { conn.release(); }
}
// The next 7 days, for the Overview's "Planned this week".
export async function plannedThisWeek(user) {
  try { const r = await listWindows({ from: new Date(), to: new Date(Date.now() + 7 * 86400000) }, user); return r.windows; } catch (_) { return []; }
}
export { activeFor };
