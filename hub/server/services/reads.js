// services/reads.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Live READ actions (the database tabs) with their short cache, log tables, history reads.
import oracledb from 'oracledb';
import { logTableParams, logTableParamsAs, normalizeResolve, pdbKey } from '../logtables.js';
import { getPool } from '../db/pool.js';
import { httpErr, sleep } from '../lib/util.js';
import { BEQUEATH_READS, DSN_RE, READ_CACHE_S, READ_WAIT_MS, ROOT_ONLY_READS, SID_RE } from '../config/constants.js';
import { envScoped, ipParts, validateParams } from './agentBus.js';
import { runReadAtp } from './atpHub.js';

// Generic READ-lane runner. target = {type:'DATABASE'|'SERVER', id}. Returns parsed JSON.
export async function runRead(actionName, target, user, opts = {}) {
  const conn = await (await getPool()).getConnection();
  let jobId, ownerServer, dbDsn = null, dbSid = null, isAtp = false, atpAid = null, atpVer = null;
  try {
    let env;
    if (target.type === 'DATABASE') {
      let d;
      try { d = await conn.execute(`SELECT server_id, environment, connection_ref, sid, db_type FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
      catch (_) {
        try { d = await conn.execute(`SELECT server_id, environment, connection_ref, sid, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
        catch (_2) { d = await conn.execute(`SELECT server_id, environment, connection_ref, NULL, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
      }
      if (!d.rows.length) throw httpErr('unknown database', 404);
      ownerServer = Number(d.rows[0][0]); env = d.rows[0][1];
      isAtp = String(d.rows[0][4] || '') === 'ATP';
      dbSid = d.rows[0][3] && SID_RE.test(String(d.rows[0][3])) ? String(d.rows[0][3]) : null;
      dbDsn = d.rows[0][2] && DSN_RE.test(String(d.rows[0][2]).trim()) ? String(d.rows[0][2]).trim() : null;   // per-database connect string (host must be the server itself — the agent enforces it)
    } else {
      const s = await conn.execute(
        `SELECT id, environment FROM dbops_admin.reg_servers WHERE id = :id`, { id: target.id });
      if (!s.rows.length) throw httpErr('unknown server', 404);
      ownerServer = Number(s.rows[0][0]); env = s.rows[0][1];
    }
    if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
    if (ROOT_ONLY_READS.has(actionName)) {
      if (isAtp) throw httpErr('archivelog / redo / backups are managed by Oracle on an ATP database', 400);
      if (target.pdbId) throw httpErr('archivelog / redo / backups belong to the CDB (instance), not to a PDB — open them on the CDB', 400);
    }

    if (BEQUEATH_READS.has(actionName)) {
      if (isAtp) throw httpErr('this view reads the database through its local agent — an ATP database is managed by Oracle and has none', 400);
      if (!dbSid) throw httpErr('this database has no SID saved in the registry — save its SID first (Admin → Registry)', 409);
    }
    if (isAtp) {   // agentless: no owning agent, no job queue — the hub runs the read itself (see runReadAtp)
      if (target.pdbId) throw httpErr('an ATP database has no registered PDBs', 400);
      const ac = await conn.execute(
        `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
           AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1)`, { n: actionName });
      if (!ac.rows.length) throw httpErr('read action not in catalog: ' + actionName, 404);
      atpAid = Number(ac.rows[0][0]); atpVer = Number(ac.rows[0][1]);
    } else {
    // PDB scope: the job runs in the CDB's agent with a validated --pdb NAME (the PDB must be
    // registered under THIS database; the name never comes from the browser).
    const pobj = {};
    if (dbDsn) pobj.dsn = dbDsn;
    if (dbSid) pobj.dbsid = dbSid;          // this database's own read-only account on the agent host
    if (target.params) Object.assign(pobj, target.params);
    let paramsJson = '{}';
    if (target.pdbId) {
      const pr = await conn.execute(
        `SELECT pdb_name FROM dbops_admin.reg_pdbs WHERE id = :p AND database_id = :d`,
        { p: Number(target.pdbId), d: target.id });
      if (!pr.rows.length) throw httpErr('unknown PDB for this database', 404);
      const nm = String(pr.rows[0][0]).toUpperCase();
      if (!/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nm)) throw httpErr('PDB name is not usable', 400);
      pobj.pdb = nm;
    }
    paramsJson = JSON.stringify(pobj);

    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :id`, { id: ownerServer });
    if (!sv.rows.length || sv.rows[0][0] !== 'VERIFIED')
      throw httpErr('no live agent on the owning server (status: ' + (sv.rows[0] ? sv.rows[0][0] : 'unknown') + ')', 409);

    const a = await conn.execute(
      `SELECT id, version FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`, { n: actionName });
    if (!a.rows.length) throw httpErr('read action not in catalog: ' + actionName + ' (apply migration 013)', 404);
    const aid = Number(a.rows[0][0]), ver = Number(a.rows[0][1]);

    // reuse an in-flight or very recent identical read instead of queueing another
    const reuse = await conn.execute(
      `SELECT id FROM dbops_admin.act_run_log
       WHERE action_id = :aid AND target_type = :tt AND target_id = :tid
         AND TO_CHAR(parameters_used) = :pj
         AND (status IN ('PENDING','DISPATCHED','RUNNING')
              OR (:fresh = 0 AND status = 'COMPLETED' AND finished_at > SYSTIMESTAMP - :cs/86400))
       ORDER BY id DESC FETCH FIRST 1 ROW ONLY`,
      { aid, tt: target.type, tid: target.id, pj: paramsJson, cs: READ_CACHE_S, fresh: opts.fresh ? 1 : 0 });
    if (reuse.rows.length) jobId = Number(reuse.rows[0][0]);
    else {
      const ipp2 = await ipParts(conn);
      const ins = await conn.execute(
        `INSERT INTO dbops_admin.act_run_log
           (actor_user_id, target_type, target_id, action_id, action_version,
            parameters_used, status, started_at${ipp2.col})
         VALUES (:actor, :tt, :tid, :aid, :ver, :pj, 'PENDING', SYSTIMESTAMP${ipp2.val})
         RETURNING id INTO :rid`,
        { actor: (user.userId != null ? user.userId : user.id), tt: target.type, tid: target.id,
          aid, ver, pj: paramsJson, ...ipp2.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
      jobId = Number(ins.outBinds.rid);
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
      row = (await c2.execute(
        `SELECT status, output AS "OUTPUT" FROM dbops_admin.act_run_log WHERE id = :id`,
        { id: jobId }, { fetchInfo: { OUTPUT: { type: oracledb.STRING } } })).rows[0];
    } finally { c2.release(); }
    const st = row && row[0];
    if (st === 'COMPLETED') {
      // the agent appends stderr as '\n[error] ...' even on success; parse only the stdout part
      const raw = String(row[1] || '');
      const cut = raw.indexOf('\n[error] ');
      const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
      try { return { job_id: jobId, data: JSON.parse(body || 'null') }; }
      catch (_) { throw httpErr('agent returned a non-JSON result for ' + actionName, 502); }
    }
    if (st === 'FAILED' || st === 'TIMED_OUT')
      throw httpErr((row[1] || st).toString().slice(0, 500), 502);
    await sleep(400);
  }
  throw httpErr('the agent did not answer within ' + Math.round(waitMs / 1000) + 's (is it running?)', 504);
}
// ---- batch 24: per-database log-table registry (REG_DB_LOGTABLES) --------------------------------------------------------
// The table names are the same on every database, the OWNER is not. resolve_logtables (agent, local sysdba) discovers it; we validate and
// store it per database (and per PDB); every later read uses the stored owner.table for THAT database — never a global owner.
export async function assertDbScope(id, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :id`, { id });
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
  } finally { conn.release(); }
}
export async function pdbNameOf(dbId, pdbId) {
  if (!pdbId) return '-';
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`SELECT pdb_name FROM dbops_admin.reg_pdbs WHERE id = :p AND database_id = :d`, { p: Number(pdbId), d: Number(dbId) });
    if (!r.rows.length) throw httpErr('unknown PDB for this database', 404);
    return pdbKey(r.rows[0][0]);
  } finally { conn.release(); }
}
export async function getLogTables(dbId, pdbName) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT table_kind, owner, table_name, resolved, has_data, status, candidates, TO_CHAR(resolved_at, 'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.reg_db_logtables WHERE database_id = :d AND pdb_name = :p ORDER BY table_kind`, { d: Number(dbId), p: pdbName });
    return r.rows.map((x) => ({ kind: x[0], owner: x[1], table: x[2], resolved: x[3] === 'Y', hasData: x[4] === 'Y' ? true : x[4] === 'N' ? false : null,
      status: x[5], candidates: x[6] ? String(x[6]).split(',') : [], resolvedAt: x[7] }));
  } finally { conn.release(); }
}
export async function storeLogTables(dbId, pdbName, tables) {
  const conn = await (await getPool()).getConnection();
  try {
    for (const t of tables) {
      await conn.execute(
        `MERGE INTO dbops_admin.reg_db_logtables x
         USING (SELECT :dbid database_id, :pdb pdb_name, :kind table_kind FROM dual) s
            ON (x.database_id = s.database_id AND x.pdb_name = s.pdb_name AND x.table_kind = s.table_kind)
          WHEN MATCHED THEN UPDATE SET owner = :own, table_name = :tbl, resolved = :res, has_data = :hasd, status = :stat, candidates = :cand, resolved_at = SYSTIMESTAMP
          WHEN NOT MATCHED THEN INSERT (database_id, pdb_name, table_kind, owner, table_name, resolved, has_data, status, candidates, resolved_at)
               VALUES (:dbid, :pdb, :kind, :own, :tbl, :res, :hasd, :stat, :cand, SYSTIMESTAMP)`,
        { dbid: Number(dbId), pdb: pdbName, kind: t.kind, own: t.owner, tbl: t.table, res: t.resolved ? 'Y' : 'N',
          hasd: t.hasData === true ? 'Y' : t.hasData === false ? 'N' : null, stat: t.status, cand: t.candidates.join(',').slice(0, 400) || null });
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
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :1`, [id]);
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = (await conn.execute(
        `SELECT metric_time, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h FROM dbops_admin.met_arch_raw
          WHERE database_id = :d AND metric_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY metric_time`, { d: id, n: nd })).rows;
      const c = (await conn.execute(
        `SELECT fra_pct, fra_used_gb, fra_limit_gb, arch_logs, arch_gb, arch_not_backed_up, switches_24h, avg_interval_min, collected_at
           FROM dbops_admin.cur_arch_status WHERE db_id = :1`, [id])).rows[0];
      if (c) cur = { fra_pct: c[0], fra_used_gb: c[1], fra_limit_gb: c[2], arch_logs: c[3], arch_gb: c[4], not_backed_up: c[5], switches_24h: c[6], avg_interval_min: c[7], collected_at: c[8] ? new Date(c[8]).toISOString() : null };
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, points: [], current: null, missing: true }; throw e; }
    const stride = Math.max(1, Math.ceil(rows.length / 300));       // at most ~300 points to the browser
    const points = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1)
      .map((r) => ({ t: r[0] ? new Date(r[0]).toISOString() : null, fra_pct: r[1], fra_used_gb: r[2], arch_logs: r[3], arch_gb: r[4], switches_24h: r[5] }));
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
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :1`, [id]);
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = (await conn.execute(
        `SELECT session_key, input_type, status, start_time, elapsed_s, input_gb, output_gb FROM dbops_admin.met_rman_jobs
          WHERE database_id = :d AND start_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY start_time FETCH FIRST 500 ROWS ONLY`, { d: id, n: nd })).rows;
      const c = (await conn.execute(
        `SELECT jobs_90d, ROUND((SYSDATE - CAST(last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(last_arch_ok_at AS DATE)) * 24, 1),
                failed_7d, warned_7d, running_jobs, last_type, last_status, collected_at FROM dbops_admin.cur_rman_status WHERE db_id = :1`, [id])).rows[0];
      if (c) cur = { jobs_90d: c[0], db_ok_h: c[1], arch_ok_h: c[2], failed_7d: c[3], warned_7d: c[4], running: c[5], last_type: c[6], last_status: c[7], collected_at: c[8] ? new Date(c[8]).toISOString() : null };
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, jobs: [], current: null, missing: true }; throw e; }
    return { days: nd, missing: false, current: cur,
             jobs: rows.map((r) => ({ session_key: r[0], type: r[1], status: r[2], start: r[3] ? new Date(r[3]).toISOString() : null, elapsed_s: r[4], input_gb: r[5], output_gb: r[6] })) };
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
