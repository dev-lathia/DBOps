// services/alertLogEvents.js — Batch 78 (feature plan 1.1 kind B, 1.3 way 5, D13): what an agent (1.30.0+) reads from a database's
// alert log, and block corruption. Called from the DB telemetry ingest (services/ingest.js ingestOneDb) inside its transaction; every
// part is best effort: before migration 053 (missing columns / table) or with a bad value nothing breaks the telemetry.
//   * alert_log.events -> one event alert (kind B, kind 'ora_error') per database and error code while it is open; repeats add to its
//     count and its timeline (lib/oraEvents planEvents). The agent already applied the database's ignore list.
//   * stop_hint -> CUR_DB_STATUS.STOP_* (shown on "database down" and on the outage review: services/alerts.js, alertLifecycle.js)
//   * corruption -> CUR_DB_STATUS.CORRUPT_* (a kind A alert while blocks are corrupt: services/alerts.js)
//   * ora_ignore -> CUR_ORA_IGNORE (DBOps' copy of the database's own rules: shown, and handed to its standbys in their configuration)
import { getPool } from '../db/pool.js';
import { envScoped } from './agentBus.js';
import * as alrRepo from '../db/repositories/alr.js';
import * as evtRepo from '../db/repositories/evt.js';
import { cleanGroups, cleanHint, cleanRules, planEvents, worse } from '../lib/oraEvents.js';

const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));
const warn = (what, did, e) => { if (!notMigrated(e)) console.warn(`[alertlog] ${what} not saved for db ${did}: ` + String(e && e.message).split(/\r?\n/)[0]); };
export const lastAlertLog = { at: null, events: 0, opened: 0, repeats: 0 };

export async function recordAlertLog(conn, did, db, now = new Date()) {
  if (!db || typeof db !== 'object') return;
  const h = cleanHint(db.stop_hint);
  if (h) { try { await evtRepo.setStopHint(conn, did, h); } catch (e) { warn('stop hint', did, e); } }
  const c = db.corruption;
  if (c && typeof c === 'object') {
    const n = (v) => (Number.isInteger(v) && v >= 0 && v < 1e12 ? v : null);
    const v = { ranges: n(c.ranges), blocks: n(c.blocks), files: n(c.files), nologging_blocks: n(c.nologging_blocks), via: ['monitoring account', 'local sysdba'].includes(c.via) ? c.via : null };
    if (v.blocks != null) { try { await evtRepo.setCorruption(conn, did, v); } catch (e) { warn('corruption', did, e); } }
  }
  const ig = db.ora_ignore;
  if (ig && typeof ig === 'object' && /^[A-Z][A-Z0-9_$#]{0,127}$/.test(String(ig.owner || '')) && /^[A-Z][A-Z0-9_$#]{0,127}$/.test(String(ig.table || ''))) {
    try { await evtRepo.saveIgnoreCopy(conn, did, ig.owner, ig.table, Array.isArray(ig.rules) ? cleanRules(ig.rules) : null, ig.error ? String(ig.error) : (Array.isArray(ig.rules) ? null : 'no rules reported')); }
    catch (e) { warn('ignore list copy', did, e); }
  }
  const al = db.alert_log;
  if (!al || typeof al !== 'object') return;
  try { await evtRepo.setWatchState(conn, did, { watching: al.watching === true, rules_from: al.rules_from ? String(al.rules_from) : null, error: al.error ? String(al.error) : null }); }
  catch (e) { warn('watch state', did, e); }
  const groups = cleanGroups(al.events);
  if (!groups.length) return;
  try {
    const t = await evtRepo.dbTarget(conn, did); if (!t) return;
    const open = await alrRepo.openEventsForDb(conn, did);
    const p = planEvents(did, groups, open, now);
    for (const x of p.insert) {
      let id;
      try { id = await alrRepo.insertEventAlert(conn, x, t); }
      catch (e) { if (!/ORA-00001/.test(String(e.message))) throw e; continue; }   // opened by a parallel push a moment ago: the next push adds to it
      await alrRepo.addEvent(conn, id, 'dbops', 'seen', x.text);
    }
    for (const x of p.touch) {
      const o = [...open.values()].find((r) => r.id === x.id);
      await alrRepo.touchEventAlert(conn, x.id, x.sev, worse(o ? o.peak_sev : x.sev, x.sev), x.msg, x.add);
      await alrRepo.addEvent(conn, x.id, 'dbops', 'seen', x.text);
    }
    Object.assign(lastAlertLog, { at: now.toISOString(), events: lastAlertLog.events + groups.length, opened: lastAlertLog.opened + p.insert.length, repeats: lastAlertLog.repeats + p.touch.length });
  } catch (e) { warn('alert-log events', did, e); }
}

// ---- readers (tolerant: before 053 they return "nothing known")
export async function stopHintsMap(conn) { try { return await evtRepo.stopHints(conn); } catch (e) { if (!notMigrated(e)) throw e; return new Map(); } }
export async function corruptionRows(conn) { try { return { rows: await evtRepo.corruption(conn), ready: true }; } catch (e) { if (!notMigrated(e)) throw e; return { rows: [], ready: false }; } }
// The agent's configuration (services/collectorsConfig.js): per database its own ignore table, and a Data Guard primary's rules as the fallback.
export async function ignoreConfigForServer(conn, serverId) {
  let own = {}, primary = {};
  try { own = await evtRepo.ignoreTablesForServer(conn, serverId); } catch (e) { if (!notMigrated(e)) throw e; }
  try { primary = await evtRepo.primaryRulesForServer(conn, serverId); } catch (e) { if (!notMigrated(e)) throw e; }
  return { own, primary };
}
// The database page / Alert log tab: is DBOps watching, whose list, the last stop, corruption, and the copy of its own list.
export async function watchStateFor(conn, dbId) {
  let state = null, copy = null;
  try { state = await evtRepo.watchState(conn, dbId); } catch (e) { if (!notMigrated(e)) throw e; return { ready: false }; }
  try { copy = await evtRepo.ignoreCopy(conn, dbId); } catch (e) { if (!notMigrated(e)) throw e; }
  return { ready: true, ...(state || {}), ignore_copy: copy };
}

// GET /api/databases/:id/alert-watch (view.details, environment-scoped): the Alert log tab's status line.
export async function alertWatch(dbId, user) {
  const id = Number(dbId); if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('database id required'), { status: 400 });
  const conn = await (await getPool()).getConnection();
  try {
    const t = await evtRepo.dbTarget(conn, id);
    if (!t) throw Object.assign(new Error('unknown database'), { status: 404 });
    if (t.env && !envScoped(user, t.env)) throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    return await watchStateFor(conn, id);
  } finally { conn.release(); }
}
