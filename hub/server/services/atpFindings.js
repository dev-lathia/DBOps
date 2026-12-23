// services/atpFindings.js — Batch 86 (feature plan 14.5 AT-3): what the ATP checks found, kept between reads, and the nightly check.
//   recordSections     after ANY pack read (a person's tab, "Run all checks now", the nightly check): the findings of each section that
//                      was read replace that section's findings in CUR_ATP_FINDINGS (first_seen kept). Hooked in through
//                      atpHub.onPackRead (no import cycle).
//   startAtpSweep      once an hour: between 03:00 and 06:00 hub time, every ATP database whose last check is older than 20 h is read
//                      pack by pack (overview, autonomous, storage + checks with their dictionary scans), one database at a time.
//                      No person: not in ACT_RUN_LOG (like telemetry); CUR_ATP_SWEEP says when, and how it went (run_by 'DBOps (nightly)').
//   runNow             POST /api/atp/findings/run ("Check all tabs now"): the same four reads as the person (each audited like a tab read, view.details).
//   findingsView       GET /api/atp/findings: the kept findings of one database + its last check.
//   findingAlertRows   services/alerts.js (kind atp_finding).
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { envScoped } from './agentBus.js';
import { onPackRead, readAtpPack, sweepPack } from './atpHub.js';
import * as atp from '../atp.js';
import { SWEEP, findingsFromSections, planFindings, sweepDue } from '../lib/atpFindings.js';
import * as curRepo from '../db/repositories/cur.js';
import * as regRepo from '../db/repositories/reg.js';

async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }
const missing = (e) => /ORA-00942|ORA-00904/.test(String((e && e.message) || ''));
const NIGHTLY = 'DBOps (nightly)';
const runningNow = new Set();              // database ids with a check (nightly or "run now") in progress

// -> { written, removed } ; never throws for a missing migration (060 not applied yet: nothing is kept)
export async function recordSections(dbId, sections) {
  const read = findingsFromSections(sections);
  if (!read.sources.length) return { written: 0, removed: 0 };
  try {
    return await withConn(async (conn) => {
      const existing = await curRepo.atpFindings(conn, dbId);
      const plan = planFindings(existing.map((f) => ({ id: f.findingId, source: f.source })), read);
      for (const f of plan.upsert) await curRepo.upsertAtpFinding(conn, dbId, f);
      for (const id of plan.remove) await curRepo.deleteAtpFinding(conn, dbId, id);
      await conn.commit();
      return { written: plan.upsert.length, removed: plan.remove.length };
    });
  } catch (e) { if (missing(e)) return { written: 0, removed: 0 }; throw e; }
}
export function hookFindings() { onPackRead((dbId, sections) => recordSections(dbId, sections)); }

// the four reads of one database, one after another; read = (pack, heavy) => pack answer
async function sweepOne(dbId, by, read) {
  if (runningNow.has(dbId)) throw httpErr('a check of this database is already running', 429);
  runningNow.add(dbId);
  const failed = []; let okReads = 0;
  try {
    for (const [pack, heavy] of SWEEP.packs) {
      try { const data = await read(pack, heavy); if (data && data.ok) okReads++; else failed.push(pack + ': ' + String((data && (data.kind || data.message)) || 'no answer').slice(0, 60)); }
      catch (e) { failed.push(pack + ': ' + String(e.message).split(/\r?\n/)[0].slice(0, 60)); }
    }
    const n = await withConn((c) => curRepo.atpFindings(c, dbId)).then((x) => x.length).catch(() => null);
    const ok = okReads > 0;
    await withConn(async (c) => { await curRepo.saveAtpSweep(c, dbId, { by, ok, message: failed.length ? 'not read: ' + failed.join('; ') : null, findings: n }); await c.commit(); }).catch((e) => { if (!missing(e)) throw e; });
    return { ok, reads: okReads, failed, findings: n };
  } finally { runningNow.delete(dbId); }
}

export async function atpSweepOnce(now = new Date()) {
  let dbs; let last;
  try { dbs = await withConn((c) => regRepo.atpDatabases(c)); last = await withConn((c) => curRepo.atpSweeps(c)); }
  catch (e) { if (missing(e)) return 0; throw e; }
  let n = 0;
  for (const d of dbs) {
    const l = last.get(d.id);
    if (!sweepDue(l && l.runAt, now) || !atp.hasFiles(d.id)) continue;
    try { await sweepOne(d.id, NIGHTLY, (pack, heavy) => sweepPack(d.id, pack, heavy)); n++; }
    catch (e) { console.error(`[atp-sweep] database ${d.id} (${d.name}): ${String(e.message).split(/\r?\n/)[0]}`); }
  }
  return n;
}
export function startAtpSweep() {
  hookFindings();
  const loop = async () => {
    try { await atpSweepOnce(); } catch (e) { console.error('[atp-sweep] ' + String(e.message).split(/\r?\n/)[0]); }
    setTimeout(loop, 3600 * 1000).unref();
  };
  setTimeout(loop, 120 * 1000).unref();
}

async function target(dbId, user) {
  dbId = Number(dbId);
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id is required', 400);
  const d = (await withConn((c) => regRepo.atpDatabases(c))).find((x) => x.id === dbId);
  if (!d) throw httpErr('not an ATP database', 404);
  if (!envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
  return d;
}
const out = (f) => ({ id: f.findingId, source: f.source, tone: f.tone, title: f.title, detail: f.detail, first_seen: f.firstSeen, last_seen: f.lastSeen });

export async function findingsView(dbId, user) {
  const d = await target(dbId, user);
  try {
    return await withConn(async (c) => {
      const fs = await curRepo.atpFindings(c, d.id); const sw = (await curRepo.atpSweeps(c)).get(d.id) || null;
      const rank = { crit: 0, warn: 1, info: 2 };
      return { database: { id: d.id, name: d.name }, findings: fs.map(out).sort((a, b) => rank[a.tone] - rank[b.tone]), sweep: sw ? { run_at: sw.runAt, run_by: sw.runBy, ok: sw.ok, message: sw.message, findings: sw.findings } : null,
        running: runningNow.has(d.id), window: { from_hour: SWEEP.fromHour, to_hour: SWEEP.toHour } };
    });
  } catch (e) { if (missing(e)) throw httpErr('apply migration 060 first (ATP history)', 500); throw e; }
}
export async function runNow(dbId, user) {
  const d = await target(dbId, user);
  const by = String(user && (user.username || user.name) || 'a person').slice(0, 100);
  const r = await sweepOne(d.id, by, async (pack, heavy) => (await readAtpPack(d.id, pack, user, { heavy, refresh: true })).data);
  return { ...(await findingsView(d.id, user)), result: r };
}

// services/alerts.js: every ATP database's findings (lib/atpFindings.js findingAlerts)
export async function findingAlertRows(conn) {
  const rows = await curRepo.atpFindingsAll(conn); const dbs = await regRepo.atpDatabases(conn);
  return { rows, dbs: new Map(dbs.map((d) => [d.id, { name: d.name, env: d.environment }])) };
}
