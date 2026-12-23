// services/reads.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Live READ actions (the database tabs) with their short cache, log tables, history reads.
import { logTableParams, logTableParamsAs, normalizeResolve, pdbKey } from '../logtables.js';
import { getPool } from '../db/pool.js';
import { httpErr, sleep } from '../lib/util.js';
import { ATP_SOFT_READS, ATP_TAB_CHECK_TTL_MS, ATP_TAB_READS, BEQUEATH_READS, DSN_RE, READ_CACHE_S, READ_WAIT_MS, ROOT_ONLY_READS, SID_RE } from '../config/constants.js';
import { envScoped, runLogClientIp, validateParams } from './agentBus.js';
import { runReadAtp } from './atpHub.js';
import * as actRepo from '../db/repositories/act.js';   // D3c3: repository
import * as curRepo from '../db/repositories/cur.js';   // D3c3: repository
import * as metRepo from '../db/repositories/met.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository
import { recordDgRead } from './dgGroups.js';             // Batch 72: stored Data Guard groups

// Generic READ-lane runner. target = {type:'DATABASE'|'SERVER', id}. Returns parsed JSON.
export async function runRead(actionName, target, user, opts = {}) {
  const conn = await (await getPool()).getConnection();
  let jobId, ownerServer, dbDsn = null, dbSid = null, isAtp = false, atpAid = null, atpVer = null;
  try {
    let env;
    if (target.type === 'DATABASE') {
      let d;   // D3c3: the three schema versions are in the repository; the fallback order stays here
      try { d = await regRepo.readTargetDatabase(conn, target.id); }
      catch (_) {
        try { d = await regRepo.readTargetDatabaseBase(conn, target.id); }
        catch (_2) { d = await regRepo.readTargetDatabaseBase2(conn, target.id); }
      }
      if (!d) throw httpErr('unknown database', 404);
      ownerServer = Number(d.serverId); env = d.environment;
      isAtp = String(d.dbType || '') === 'ATP';
      dbSid = d.sid && SID_RE.test(String(d.sid)) ? String(d.sid) : null;
      dbDsn = d.connectionRef && DSN_RE.test(String(d.connectionRef).trim()) ? String(d.connectionRef).trim() : null;   // per-database connect string (host must be the server itself — the agent enforces it)
    } else {
      const s = await regRepo.serverEnv(conn, target.id);
      if (!s) throw httpErr('unknown server', 404);
      ownerServer = Number(s.id); env = s.environment;
    }
    if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
    const atpSoft = isAtp && ATP_SOFT_READS.has(actionName);   // Batch 66: allowed on ATP, run by the hub, fail-soft
    if (ROOT_ONLY_READS.has(actionName)) {
      if (isAtp && !atpSoft) throw httpErr('archivelog / redo / backups are managed by Oracle on an ATP database', 400);
      if (!isAtp && target.pdbId) throw httpErr('archivelog / redo / backups belong to the CDB (instance), not to a PDB — open them on the CDB', 400);
    }

    if (BEQUEATH_READS.has(actionName)) {
      if (isAtp && !atpSoft) throw httpErr('this view reads the database through its local agent — an ATP database is managed by Oracle and has none', 400);
      if (!isAtp && !dbSid) throw httpErr('this database has no SID saved in the registry — save its SID first (Admin → Registry)', 409);
    }
    if (isAtp) {   // agentless: no owning agent, no job queue — the hub runs the read itself (see runReadAtp)
      if (target.pdbId) throw httpErr('an ATP database has no registered PDBs', 400);
      const ac = await actRepo.latestReadAction(conn, actionName, true);   // D3c3
      if (!ac) throw httpErr('read action not in catalog: ' + actionName, 404);
      atpAid = ac.id; atpVer = ac.version;
    } else {
    // PDB scope: the job runs in the CDB's agent with a validated --pdb NAME (the PDB must be
    // registered under THIS database; the name never comes from the browser).
    const pobj = {};
    if (dbDsn) pobj.dsn = dbDsn;
    if (dbSid) pobj.dbsid = dbSid;          // this database's own read-only account on the agent host
    if (target.params) Object.assign(pobj, target.params);
    let paramsJson = '{}';
    if (target.pdbId) {
      const pn = await regRepo.registeredPdbName(conn, Number(target.pdbId), target.id);
      if (pn == null) throw httpErr('unknown PDB for this database', 404);
      const nm = String(pn).toUpperCase();
      if (!/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nm)) throw httpErr('PDB name is not usable', 400);
      pobj.pdb = nm;
    }
    paramsJson = JSON.stringify(pobj);

    const sv = await regRepo.ownerServerState(conn, ownerServer);
    if (!sv || sv.status !== 'VERIFIED')
      throw httpErr('no live agent on the owning server (status: ' + (sv ? sv.status : 'unknown') + ')', 409);

    const a = await actRepo.latestReadAction(conn, actionName);   // D3c3
    if (!a) throw httpErr('read action not in catalog: ' + actionName + ' (apply migration 013)', 404);
    const aid = a.id, ver = a.version;

    // reuse an in-flight or very recent identical read instead of queueing another
    const reuse = await actRepo.reusableRead(conn, { actionId: aid, targetType: target.type, targetId: target.id, paramsJson, cacheS: READ_CACHE_S, fresh: opts.fresh });
    if (reuse != null) jobId = reuse;
    else {
      const cip = await runLogClientIp(conn);
      jobId = await actRepo.queueRead(conn, { actorUserId: (user.userId != null ? user.userId : user.id), targetType: target.type, targetId: target.id,
        actionId: aid, version: ver, paramsJson }, cip);
      await conn.commit();
    }
    }   // end of the agent-job branch (ATP returns below, after the connection is released)
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
  if (isAtp) return runReadAtp(actionName, atpAid, atpVer, target, user, opts);

  // wait for the agent (poll the row; each check takes/releases a pooled connection)
  const waitMs = opts.waitMs || READ_WAIT_MS;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const c2 = await (await getPool()).getConnection();
    let row;
    try {
      row = await actRepo.jobStatus(c2, jobId);   // D3c3
    } finally { c2.release(); }
    const st = row && row.status;
    if (st === 'COMPLETED') {
      // the agent appends stderr as '\n[error] ...' even on success; parse only the stdout part
      const raw = String(row.output || '');
      const cut = raw.indexOf('\n[error] ');
      const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
      try { return { job_id: jobId, data: JSON.parse(body || 'null') }; }
      catch (_) { throw httpErr('agent returned a non-JSON result for ' + actionName, 502); }
    }
    if (st === 'FAILED' || st === 'TIMED_OUT')
      throw httpErr((row.output || st).toString().slice(0, 500), 502);
    await sleep(400);
  }
  throw httpErr('the agent did not answer within ' + Math.round(waitMs / 1000) + 's (is it running?)', 504);
}
// ---- batch 24: per-database log-table registry (REG_DB_LOGTABLES) --------------------------------------------------------
// The table names are the same on every database, the OWNER is not. resolve_logtables (agent, local sysdba) discovers it; we validate and
// store it per database (and per PDB); every later read uses the stored owner.table for THAT database — never a global owner.
// Batch 66: which tabs of an ATP database can really read (option c: the others are greyed out with the reason).
// Runs each deciding read once (SELECT-only, fail-soft) and keeps the answer for ATP_TAB_CHECK_TTL_MS; refresh=true re-checks.
const ATP_TAB_CHECK = new Map();   // database id -> { at, tabs }
export function forgetAtpTabCheck(id) { ATP_TAB_CHECK.delete(Number(id)); }   // Batch 85: after Check grants / a new account / a new wallet
export async function atpTabCheck(id, user, refresh = false) {
  const dbId = Number(id);
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id required', 400);
  await assertDbScope(dbId, user);
  const hit = ATP_TAB_CHECK.get(dbId);
  if (hit && !refresh && Date.now() - hit.at < ATP_TAB_CHECK_TTL_MS) return { checked_at: new Date(hit.at).toISOString(), cached: true, tabs: hit.tabs };
  const tabs = {};
  for (const [tab, action] of Object.entries(ATP_TAB_READS)) {
    try {
      const r = action === 'read_downtime' ? await readDowntime(dbId, user, {})
        : action === 'read_alert_history' ? await readAlertHistory(dbId, user, {})
          : await runRead(action, { type: 'DATABASE', id: dbId }, user, {});
      const d = (r && r.data) || {};
      if (d.resolved === false) tabs[tab] = { available: false, why: 'The log table ' + (d.table || '') + ' was not found on this ATP database.' };
      else if (d.available === false) tabs[tab] = { available: false, why: String(d.message || 'Not available on this ATP database.').slice(0, 300) };
      else tabs[tab] = { available: true };
    } catch (e) {
      tabs[tab] = { available: false, why: String((e && e.message) || 'could not be read').replace(/^\[error\]\s*/, '').slice(0, 300) };
    }
  }
  const at = Date.now();
  ATP_TAB_CHECK.set(dbId, { at, tabs });
  return { checked_at: new Date(at).toISOString(), cached: false, tabs };
}
export async function assertDbScope(id, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const d = await regRepo.databaseScope(conn, id);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
  } finally { conn.release(); }
}
export async function pdbNameOf(dbId, pdbId) {
  if (!pdbId) return '-';
  const conn = await (await getPool()).getConnection();
  try {
    const pn = await regRepo.registeredPdbName(conn, Number(pdbId), Number(dbId));   // D3c3
    if (pn == null) throw httpErr('unknown PDB for this database', 404);
    return pdbKey(pn);
  } finally { conn.release(); }
}
export async function getLogTables(dbId, pdbName) {
  const conn = await (await getPool()).getConnection();
  try {
    return await regRepo.logTables(conn, dbId, pdbName);   // D3c3
  } finally { conn.release(); }
}
export async function storeLogTables(dbId, pdbName, tables) {
  const conn = await (await getPool()).getConnection();
  try {
    for (const t of tables) {
      await regRepo.storeLogTable(conn, dbId, pdbName, t);   // D3c3
    }
    await conn.commit();
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}
// Ask the agent where each log table lives on this database, store the validated answer, return it. Used on first need and by "Re-detect".
export async function resolveLogTables(dbId, pdbId, user) {
  const pdbName = await pdbNameOf(dbId, pdbId);
  const r = await runRead('resolve_logtables', { type: 'DATABASE', id: Number(dbId), pdbId: pdbId || null }, user, { fresh: true, waitMs: 60000 });
  if (r.data && r.data.state === 'not_open') {       // 26c: a database that is only MOUNTED cannot say where its log tables live — NEVER store that as "not found"
    return { tables: await getLogTables(dbId, pdbName), warnings: [r.data.message], job_id: r.job_id, not_open: true };
  }
  const n = normalizeResolve(r.data);
  await storeLogTables(dbId, pdbName, n.tables);
  return { tables: n.tables, warnings: n.warnings, job_id: r.job_id };
}
export async function listLogTables(dbId, pdbId, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('database_id required', 400);
  await assertDbScope(id, user);
  return { tables: await getLogTables(id, await pdbNameOf(id, pdbId)) };
}
// batch 25: the logged alert-log record. The owner of ORA_ALERT_LOG_DETAILS / ORA_ERROR_IGNORE_LIST is per database (resolved + stored, never assumed).
export async function readAlertHistory(id, user, opts) {
  await assertDbScope(id, user);
  const pdbName = await pdbNameOf(id, null);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'ORA_ALERT_LOG_DETAILS')) rows = (await resolveLogTables(id, null, user)).tables;   // first use: discover the owners once
  const lp = logTableParams(rows, 'ORA_ALERT_LOG_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'ORA_ALERT_LOG_DETAILS', logtables: rows } };
  const ig = logTableParamsAs(rows, 'ORA_ERROR_IGNORE_LIST', 'ignoreowner', 'ignoretable') || {};
  const r = await runRead('read_alert_history', { type: 'DATABASE', id, pdbId: null, params: Object.assign({}, opts.params || {}, lp, ig) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable }, ignoretable: ig.ignoreowner ? { owner: ig.ignoreowner, table: ig.ignoretable } : null, logtables: rows });
  return r;
}
// batch 26a: downtime history (DOWNTIME_DETAILS) + the one-row heartbeat (DB_HEARTBEAT). Both owners are per database (resolved + stored, never assumed);
// the heartbeat is optional — a database that only has the downtime table still gets its history.
export async function readDowntime(id, user, opts) {
  await assertDbScope(id, user);
  // PDBs carry their own DOWNTIME_DETAILS / DB_HEARTBEAT (events are logged as "CDB (PDB)"), so this works for the root AND for each PDB; the log
  // tables are resolved and stored per container (REG_DB_LOGTABLES.pdb_name), never assumed.
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  const pdbName = await pdbNameOf(id, pdbId);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'DOWNTIME_DETAILS')) rows = (await resolveLogTables(id, pdbId, user)).tables;   // first use: discover the owners once
  const lp = logTableParams(rows, 'DOWNTIME_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'DOWNTIME_DETAILS', logtables: rows } };
  const hb = logTableParamsAs(rows, 'DB_HEARTBEAT', 'hbowner', 'hbtable') || {};
  const r = await runRead('read_downtime', { type: 'DATABASE', id, pdbId, params: Object.assign({}, lp, hb) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable }, heartbeat_table: hb.hbowner ? { owner: hb.hbowner, table: hb.hbtable } : null, logtables: rows });
  return r;
}
// batch 26b: Data Guard. The live facts come from fixed V$ views (work in every instance state, MOUNTED standby included); the lag-episode history is
// DR_ALERT_HISTORY (owner per database). The history is a bonus: if it cannot be resolved/read the live view must still render.
export async function readDataGuard(id, user, opts) {
  await assertDbScope(id, user);
  let rows = [];
  try {
    rows = await getLogTables(id, await pdbNameOf(id, null));
    if (!rows.some((r) => r.kind === 'DR_ALERT_HISTORY')) rows = (await resolveLogTables(id, null, user)).tables;
  } catch (_) { rows = []; }          // e.g. a MOUNTED standby cannot answer resolve_logtables (F2) — live Data Guard facts do not need it
  const lp = logTableParams(rows, 'DR_ALERT_HISTORY') || {};
  const r = await runRead('read_dataguard', { type: 'DATABASE', id, pdbId: null, params: Object.assign({}, opts.params || {}, lp) }, user, opts);
  r.data = Object.assign({}, r.data, { history_table: lp.logowner ? { owner: lp.logowner, table: lp.logtable } : null });
  if (r.data && r.data.configured && r.data.facts && r.data.facts.dbid) await recordDgRead(id, r.data);   // Batch 72 (best effort, never throws)
  return r;
}
export async function readRelations(id, user, opts) {
  await assertDbScope(id, user);
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  return runRead('read_relations', { type: 'DATABASE', id, pdbId, params: opts.params || {} }, user, opts);
}
export async function readLogicalBackups(id, user, opts) {
  await assertDbScope(id, user);
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  const pdbName = await pdbNameOf(id, pdbId);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'BACKUP_DETAILS')) rows = (await resolveLogTables(id, pdbId, user)).tables;   // first use: discover the owner once
  const lp = logTableParams(rows, 'BACKUP_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'BACKUP_DETAILS', logtables: rows } };
  const r = await runRead('read_logical_backups', { type: 'DATABASE', id, pdbId, params: Object.assign({}, opts.params || {}, lp) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable } });
  return r;
}
// Batch 21 — FRA / archive trend for the Archivelog tab (MET_ARCH_RAW, written by the one collector).
export async function archHistory(dbId, days, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const nd = Math.min(90, Math.max(1, parseInt(days, 10) || 7));
  const conn = await (await getPool()).getConnection();
  try {
    const d = await regRepo.databaseScopeForHistory(conn, id);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = await metRepo.archHistory(conn, id, nd);   // D3c3: already mapped to points
      cur = await curRepo.archStatus(conn, id);   // D3c3
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, points: [], current: null, missing: true }; throw e; }
    const stride = Math.max(1, Math.ceil(rows.length / 300));       // at most ~300 points to the browser
    const points = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1);
    return { days: nd, points, current: cur, missing: false };
  } finally { conn.release(); }
}
// Batch 22 — backup job history for the Backups tab trend (MET_RMAN_JOBS, written by the one collector).
export async function backupHistory(dbId, days, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const nd = Math.min(365, Math.max(1, parseInt(days, 10) || 30));
  const conn = await (await getPool()).getConnection();
  try {
    const d = await regRepo.databaseScopeForHistory(conn, id);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = await metRepo.rmanJobHistory(conn, id, nd);   // D3c3: already mapped to jobs
      cur = await curRepo.rmanStatus(conn, id);   // D3c3
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, jobs: [], current: null, missing: true }; throw e; }
    return { days: nd, missing: false, current: cur,
             jobs: rows };
  } finally { conn.release(); }
}
export async function readCron(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  return runRead('list_cron_entries', { type: 'SERVER', id }, user, { fresh: true });   // always current: it is shown right after edits
}
// The script behind one cron line (read-only; the agent refuses a line that is not in the crontab).
export async function readCronScript(serverId, line, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  validateParams(JSON.stringify({ cron_line: { type: 'string', required: true } }), { cron_line: line }, 'read_cron_script');
  return runRead('read_cron_script', { type: 'SERVER', id, params: { cron_line: line } }, user, { fresh: true, waitMs: 30000 });
}
