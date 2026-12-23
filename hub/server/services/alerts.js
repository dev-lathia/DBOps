// services/alerts.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Alerts (one place for every threshold) and the fleet overview.
import { getPool } from '../db/pool.js';
import { hoursAgo } from '../lib/util.js';
import { BK_ARCH_CRIT_H, BK_ARCH_WARN_H, BK_DB_CRIT_H, BK_DB_WARN_H, BK_FAIL_H, DOWNISH, STALE_FACTOR, TS_CRIT, TS_WARN } from '../config/constants.js';
import { loadSchedule } from './collectorsConfig.js';
import { listRecentJobs } from './agentBus.js';

export async function buildAlerts(conn) {
  const sch = await loadSchedule();
  const dbIv = (sch.db && sch.db.interval) || 20;
  const alerts = [];
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  let dbs = [];
  try {
    dbs = (await conn.execute(
      `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, c.status_detail,
              c.down_since, c.collected_at, c.db_role, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`)).rows;
  } catch (_) {   // migration 020 not applied yet
    dbs = (await conn.execute(
      `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, NULL, NULL, c.collected_at, NULL,
              (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`)).rows;
  }
  for (const r of dbs) {
    const [id, name, env, host, st, ist, om, det, down, , role, age] = r;
    const base = { source: name, host, env, db_id: Number(id) };
    if (st == null) { alerts.push({ ...base, sev: 'info', kind: 'no_data', msg: 'No telemetry received yet', since: null }); continue; }
    if (DOWNISH.has(String(ist || '').toUpperCase())) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_down', msg: `Database is ${String(ist).toUpperCase().replace('_', ' ')}${det ? ' — ' + det : ''}`, since: iso(down), action: 'startup' });
    } else if (String(st).toUpperCase() === 'CRIT' && !(String(ist || '').toUpperCase() === 'MOUNTED' && /STANDBY/i.test(role || ''))) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_crit', msg: det || `Database state ${ist || ''} ${om || ''}`.trim(), since: null });
    } else if (String(st).toUpperCase() === 'WARN') {
      alerts.push({ ...base, sev: 'warn', kind: 'db_warn', msg: det || 'Database reports a warning', since: null });
    }
    if (det && String(det).startsWith('[config]') && !DOWNISH.has(String(ist || '').toUpperCase()))
      alerts.push({ ...base, sev: 'warn', kind: 'config_gap', msg: String(det).slice(9), since: null });
    if (age != null && age > Math.max(60, STALE_FACTOR * dbIv))
      alerts.push({ ...base, sev: 'warn', kind: 'stale', msg: `Database telemetry is ${Math.round(age / 60)} min old (collector stopped or agent offline)`, since: null });
  }
  const tss = (await conn.execute(
    `SELECT t.db_id, d.db_name, d.environment, s.hostname, t.ts_name, t.used_pct
       FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
       JOIN dbops_admin.reg_servers s ON s.id = d.server_id WHERE t.used_pct >= :w ORDER BY t.used_pct DESC`, { w: TS_WARN })).rows;
  for (const [id, name, env, host, ts, pct] of tss)
    alerts.push({ source: name, host, env, db_id: Number(id), sev: pct >= TS_CRIT ? 'crit' : 'warn', kind: 'tablespace', msg: `Tablespace ${ts} is ${Math.round(pct * 10) / 10}% full`, since: null });
  try {   // archivelog / FRA / redo health (batch 21, migration 029) — same thresholds as tablespaces (TS_WARN / TS_CRIT)
    const ar = (await conn.execute(
      `SELECT a.db_id, d.db_name, d.environment, s.hostname, a.archiving, a.fra_pct, a.fra_used_gb, a.fra_limit_gb, a.unarchived_inactive,
              a.dest_errors, a.avg_interval_min, a.switches_24h, c.db_role
         FROM dbops_admin.cur_arch_status a JOIN dbops_admin.reg_databases d ON d.id = a.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`)).rows;
    for (const [id, name, env, host, arch, pct, used, lim, ui, de, ai, sw, role] of ar) {
      const base = { source: name, host, env, db_id: Number(id), since: null };
      if (pct != null && pct >= TS_WARN)
        alerts.push({ ...base, sev: pct >= TS_CRIT ? 'crit' : 'warn', kind: 'fra', msg: `Fast Recovery Area is ${Math.round(pct * 10) / 10}% full (${used} of ${lim} GB) — archiving stalls when it fills` });
      if (ui != null && ui > 0)
        alerts.push({ ...base, sev: 'crit', kind: 'archiver_stuck', msg: `${ui} redo group${ui === 1 ? ' is' : 's are'} INACTIVE but not archived — the archiver is behind or stuck` });
      if (de != null && de > 0)
        alerts.push({ ...base, sev: 'crit', kind: 'archive_dest', msg: `${de} archive destination${de === 1 ? '' : 's'} report an error` });
      if (arch === 0 && (!role || /^PRIMARY$/i.test(role)))
        alerts.push({ ...base, sev: 'info', kind: 'noarchivelog', msg: 'Database is in NOARCHIVELOG mode — no point-in-time recovery' });
      if (ai != null && sw != null && sw >= 50 && ai < 10)
        alerts.push({ ...base, sev: 'warn', kind: 'redo_switch', msg: `Redo logs switch every ${ai} min on average (${sw} in 24 h) — consider larger redo logs` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 029 not applied yet */ }
  try {   // RMAN backup health (batch 22, migration 030). Ages are computed in SQL (no client/DB time-zone guess).
    const rr = (await conn.execute(
      `SELECT r.db_id, d.db_name, d.environment, s.hostname, r.jobs_90d,
              ROUND((SYSDATE - CAST(r.last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(r.last_arch_ok_at AS DATE)) * 24, 1),
              r.last_type, r.last_status, ROUND((SYSDATE - CAST(r.last_job_at AS DATE)) * 24, 1), c.db_role
         FROM dbops_admin.cur_rman_status r JOIN dbops_admin.reg_databases d ON d.id = r.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`)).rows;
    for (const [id, name, env, host, jobs, dbAge, archAge, lastType, lastStatus, lastAge, role] of rr) {
      const base = { source: name, host, env, db_id: Number(id), since: null };
      const primaryish = !role || /^PRIMARY$/i.test(role);
      if (/^FAILED|^COMPLETED WITH ERRORS$/.test(lastStatus || '') && lastAge != null && lastAge <= BK_FAIL_H)
        alerts.push({ ...base, sev: 'crit', kind: 'backup_failed', msg: `Latest RMAN job (${lastType}) ${String(lastStatus).toLowerCase()} ${hoursAgo(lastAge)} ago` });
      if (!primaryish) continue;        // a standby is not expected to carry the backup schedule
      if (!Number(jobs)) alerts.push({ ...base, sev: 'warn', kind: 'no_backup', msg: 'No RMAN backup recorded in the last 90 days' });
      else if (dbAge == null) alerts.push({ ...base, sev: 'warn', kind: 'backup_stale', msg: 'No successful database backup (DB FULL / DB INCR) in the last 90 days' });
      else if (dbAge >= BK_DB_WARN_H) alerts.push({ ...base, sev: dbAge >= BK_DB_CRIT_H ? 'crit' : 'warn', kind: 'backup_stale', msg: `Last successful database backup was ${hoursAgo(dbAge)} ago` });
      if (archAge != null && archAge >= BK_ARCH_WARN_H)       // only where archivelog backups are actually part of the routine
        alerts.push({ ...base, sev: archAge >= BK_ARCH_CRIT_H ? 'crit' : 'warn', kind: 'archbackup_stale', msg: `Last successful archivelog backup was ${hoursAgo(archAge)} ago` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  const srv = (await conn.execute(
    `SELECT s.id, s.hostname, s.environment, s.verification_status, c.status, c.disk_root_pct, c.disk_u01_pct, c.cpu_pct, c.mem_used_pct
       FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct'`)).rows;
  for (const [id, host, env, vs, , d1, d2, cpu, mem] of srv) {
    const base = { source: host, host, env, server_id: Number(id) };
    if (vs === 'OFFLINE') alerts.push({ ...base, sev: 'crit', kind: 'server_offline', msg: 'Agent heartbeat lost — server offline or agent stopped', since: null });
    else if (vs === 'VERIFIED') {
      for (const [mnt, v] of [['/', d1], ['/u01', d2]]) if (v != null && v >= TS_WARN) alerts.push({ ...base, sev: v >= TS_CRIT ? 'crit' : 'warn', kind: 'disk', msg: `Filesystem ${mnt} is ${v}% full`, since: null });
      if (cpu != null && cpu >= 90) alerts.push({ ...base, sev: 'warn', kind: 'cpu', msg: `CPU at ${cpu}%`, since: null });
      if (mem != null && mem >= 92) alerts.push({ ...base, sev: 'warn', kind: 'mem', msg: `Memory at ${mem}%`, since: null });
    }
  }
  const rank = { crit: 0, warn: 1, info: 2 };
  try {   // Phase C1 (migration 045, agent 1.21.0): DBOps database accounts expiring, expired or locked
    let warnDays = 14;
    try { const p = (await conn.execute(`SELECT warn_days FROM dbops_admin.cfg_credential_policy WHERE id = 1`)).rows; if (p.length && p[0][0] != null) warnDays = Number(p[0][0]); } catch (_) {}
    const ac = (await conn.execute(
      `SELECT m.database_id, d.db_name, d.environment, s.hostname, m.username, m.account_status, m.in_use, m.is_legacy,
              CASE WHEN m.expiry_date IS NULL THEN NULL ELSE TRUNC(m.expiry_date) - TRUNC(SYSDATE) END
         FROM dbops_admin.reg_db_credential_meta m JOIN dbops_admin.reg_databases d ON d.id = m.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE m.account_status <> 'OPEN' OR (m.expiry_date IS NOT NULL AND m.expiry_date < SYSDATE + :w)`, { w: warnDays })).rows;
    for (const [id, name, env, host, user, st, inUse, legacy, days] of ac) {
      if (Number(legacy) === 1 && Number(inUse) !== 1) continue;          // an unused legacy account is retired in C2, not an alarm
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_account' };
      const used = Number(inUse) === 1 ? ' (used by the agent)' : '';
      if (/EXPIRED|LOCKED/.test(String(st))) {
        const hard = /LOCKED|^EXPIRED$|EXPIRED &/.test(String(st));
        alerts.push({ ...base, sev: hard && Number(inUse) === 1 ? 'crit' : 'warn', msg: `DBOps account ${user} is ${String(st).toLowerCase()}${used}`, since: null });
      } else if (days != null) {
        alerts.push({ ...base, sev: Number(days) <= 3 ? 'crit' : 'warn', msg: `Password of DBOps account ${user} expires in ${Math.max(0, Number(days))} day${Number(days) === 1 ? '' : 's'}${used}`, since: null });
      }
    }
  } catch (_) { /* migration 045 not applied yet */ }
  try {   // Phase C2 (migration 046): rotations waiting for a person, and rotations that failed in the last 7 days
    const rq = (await conn.execute(
      `SELECT r.database_id, d.db_name, d.environment, s.hostname, r.status, r.result, r.requested_at
         FROM dbops_admin.sec_cred_rotations r JOIN dbops_admin.reg_databases d ON d.id = r.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE r.status = 'AWAITING_APPROVAL'
           OR (r.status = 'FAILED' AND r.updated_at > SYSTIMESTAMP - 7
               AND NOT EXISTS (SELECT 1 FROM dbops_admin.sec_cred_rotations r2 WHERE r2.database_id = r.database_id AND r2.status = 'DONE' AND r2.id > r.id))`)).rows;
    for (const [id, name, env, host, st, res, at] of rq) {
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_rotation' };
      if (st === 'AWAITING_APPROVAL') alerts.push({ ...base, sev: 'warn', msg: 'Password rotation is due and needs an approval (Admin → Database accounts)', since: iso(at) });
      else alerts.push({ ...base, sev: 'crit', msg: 'Password rotation failed: ' + String(res || '').slice(0, 160), since: iso(at) });
    }
  } catch (_) { /* migration 046 not applied yet */ }
  alerts.sort((a, b) => rank[a.sev] - rank[b.sev]);
  return alerts;
}
export async function listAlerts() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = await buildAlerts(conn);
    let history = [];
    try {
      history = (await conn.execute(
        `SELECT entity_type, entity_id, entity_name, from_status, to_status, detail, changed_at
           FROM dbops_admin.met_status_transitions ORDER BY id DESC FETCH FIRST 40 ROWS ONLY`)).rows
        .map((r) => ({ entity_type: r[0], entity_id: Number(r[1]), name: r[2], from: r[3], to: r[4], detail: r[5], at: r[6] ? new Date(r[6]).toISOString() : null }));
    } catch (_) { /* migration 020 not applied */ }
    return { alerts, history };
  } finally { conn.release(); }
}
export async function fleetOverview() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = await buildAlerts(conn);
    const iso = (d) => (d ? new Date(d).toISOString() : null);
    const servers = (await conn.execute(
      `SELECT s.id, s.hostname, s.environment, s.os, s.verification_status, c.status, c.cpu_pct, c.mem_used_pct, c.disk_root_pct, c.disk_u01_pct, c.uptime
         FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct' ORDER BY s.hostname`)).rows
      .map((r) => ({ id: Number(r[0]), hostname: r[1], env: r[2], os: r[3], agent: r[4], status: r[5], cpu: r[6], mem: r[7], disk_root: r[8], disk_u01: r[9], uptime: r[10] }));
    try {   // fullest real partition per server (batch 18) — the Servers list shows the worst disk, not just / and /u01
      const fm = await conn.execute(`SELECT server_id, MAX(used_pct) FROM dbops_admin.cur_filesystem_status GROUP BY server_id`);
      const mx = new Map(fm.rows.map((r) => [Number(r[0]), r[1]]));
      servers.forEach((x) => { x.disk_max = mx.has(x.id) ? mx.get(x.id) : null; });
    } catch (_) { /* migration 025 not applied yet */ }
    let databases;
    try {
      databases = (await conn.execute(
        `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.db_role, c.db_version,
                c.is_cdb, c.db_size_gb, c.pdb_count, c.uptime, c.log_mode, c.down_since
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7],
                       role: r[8], version: r[9], cdb: r[10] == null ? null : Number(r[10]) === 1, size_gb: r[11], pdbs: r[12], uptime: r[13], log_mode: r[14], down_since: iso(r[15]) }));
    } catch (_) {
      databases = (await conn.execute(
        `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.uptime, c.log_mode
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7], uptime: r[8], log_mode: r[9] }));
    }
    // ONE source for PDBs: CUR_PDB_STATUS (filled by the agent's sysdba discovery). The tree, counts, headers and
    // the PDBs tab all read this same list; REG_PDBS is only the id/anchor created from it.
    try {
      const pr = (await conn.execute(
        `SELECT p.db_id, p.pdb_name, p.open_mode, p.restricted, p.size_gb, g.id
           FROM dbops_admin.cur_pdb_status p LEFT JOIN dbops_admin.reg_pdbs g ON g.database_id = p.db_id AND UPPER(g.pdb_name) = p.pdb_name
          WHERE p.pdb_name <> 'PDB$SEED' ORDER BY p.con_id`)).rows;
      for (const r of pr) {
        const d = databases.find((x) => x.id === Number(r[0])); if (!d) continue;
        (d.pdb_list = d.pdb_list || []).push({ name: r[1], open_mode: r[2], restricted: r[3], size_gb: r[4], registered_id: r[5] == null ? null : Number(r[5]) });
      }
    } catch (_) { /* migration 020 not applied */ }
    try {   // access type (migration 023); absent = every database is reached through an agent
      const ty = (await conn.execute(`SELECT id, db_type FROM dbops_admin.reg_databases`)).rows;
      const m = Object.fromEntries(ty.map((r) => [Number(r[0]), r[1]]));
      for (const d of databases) d.db_type = m[d.id] || 'LOCAL';
    } catch (_) { for (const d of databases) d.db_type = 'LOCAL'; }
    for (const d of databases) if (d.cdb === true && d.pdbs != null && !d.pdb_list) d.pdb_list = [];   // discovered, none present
    const topTs = (await conn.execute(
      `SELECT t.db_id, d.db_name, t.ts_name, t.used_pct, t.size_mb, t.used_mb, t.free_gb
         FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
        WHERE t.used_pct IS NOT NULL ORDER BY t.used_pct DESC FETCH FIRST 8 ROWS ONLY`)).rows
      .map((r) => ({ db_id: Number(r[0]), db: r[1], ts: r[2], used_pct: r[3], size_mb: r[4], used_mb: r[5], free_gb: r[6] }));
    const dbCount = {}, srvCount = {};
    for (const d of databases) { const k = DOWNISH.has(String(d.instance_status || '').toUpperCase()) ? 'down' : String(d.status || 'unknown').toLowerCase(); dbCount[k] = (dbCount[k] || 0) + 1; }
    for (const x of servers) { const k = x.agent === 'OFFLINE' ? 'offline' : String(x.status || 'unknown').toLowerCase(); srvCount[k] = (srvCount[k] || 0) + 1; }
    const total_gb = databases.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
    let recent = []; try { recent = await listRecentJobs(8); } catch (_) { /* optional */ }
    let transitions = []; try { transitions = (await listAlerts()).history.slice(0, 8); } catch (_) { /* optional */ }
    return { generated_at: new Date().toISOString(), servers, databases, top_tablespaces: topTs, alerts, recent_jobs: recent, transitions,
             counts: { servers: srvCount, databases: dbCount, alerts: { crit: alerts.filter((a) => a.sev === 'crit').length, warn: alerts.filter((a) => a.sev === 'warn').length }, total_db_gb: Math.round(total_gb * 10) / 10 } };
  } finally { conn.release(); }
}
