// services/alerts.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Alerts (one place for every threshold) and the fleet overview.
import { getPool } from '../db/pool.js';
import { hoursAgo } from '../lib/util.js';
import { DOWNISH } from '../config/constants.js';
import { evaluateAlertLifecycle, getAlertThresholds, resolvedAlerts, withLifecycle, lastEvaluation } from './alertLifecycle.js';   // Batch 54
import { loadSchedule } from './collectorsConfig.js';
import { listRecentJobs } from './agentBus.js';
import * as cfgRepo from '../db/repositories/cfg.js';   // D3c3: repository
import * as CUR_SQL from '../db/sql/cur.js';   // D3c: SQL catalogue
import * as metRepo from '../db/repositories/met.js';   // D3c3: repository
import * as REG_SQL from '../db/sql/reg.js';   // D3c: SQL catalogue
import * as SEC_SQL from '../db/sql/sec.js';   // D3c: SQL catalogue

// Batch 54: every threshold comes from t (Admin > Settings; defaults = the old constants), every alert has a stable key
// (what + which target), and meta says which checks ran and which targets are registered, so the lifecycle never
// resolves an alert on missing information.
export async function buildAlerts(conn) { return (await evaluateLive(conn, await getAlertThresholds())).alerts; }
export async function evaluateLive(conn, t) {
  const evaluated = new Set(); const known = {};
  const sch = await loadSchedule();
  const dbIv = (sch.db && sch.db.interval) || 20;
  const alerts = [];
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  let dbs = [];
  try {
    dbs = (await conn.execute(
      REG_SQL.BUILD_ALERTS_SELECT_DATABASES)).rows;
  } catch (_) {   // migration 020 not applied yet
    dbs = (await conn.execute(
      REG_SQL.BUILD_ALERTS_SELECT_DATABASES_2)).rows;
  }
  evaluated.add('db'); known.DATABASE = new Set(dbs.map((r) => Number(r[0])));
  for (const r of dbs) {
    const [id, name, env, host, st, ist, om, det, down, , role, age] = r;
    const base = { source: name, host, env, db_id: Number(id), key: 'dbstate:db:' + Number(id) };
    if (st == null) { alerts.push({ ...base, sev: 'info', kind: 'no_data', msg: 'No telemetry received yet', since: null }); continue; }
    if (DOWNISH.has(String(ist || '').toUpperCase())) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_down', msg: `Database is ${String(ist).toUpperCase().replace('_', ' ')}${det ? ' — ' + det : ''}`, since: iso(down), action: 'startup' });
    } else if (String(st).toUpperCase() === 'CRIT' && !(String(ist || '').toUpperCase() === 'MOUNTED' && /STANDBY/i.test(role || ''))) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_crit', msg: det || `Database state ${ist || ''} ${om || ''}`.trim(), since: null });
    } else if (String(st).toUpperCase() === 'WARN') {
      alerts.push({ ...base, sev: 'warn', kind: 'db_warn', msg: det || 'Database reports a warning', since: null });
    }
    if (det && String(det).startsWith('[config]') && !DOWNISH.has(String(ist || '').toUpperCase()))
      alerts.push({ ...base, key: 'config_gap:db:' + Number(id), sev: 'warn', kind: 'config_gap', msg: String(det).slice(9), since: null });
    if (age != null && age > Math.max(60, t.stale_factor * dbIv))
      alerts.push({ ...base, key: 'stale:db:' + Number(id), sev: 'warn', kind: 'stale', msg: `Database telemetry is ${Math.round(age / 60)} min old (collector stopped or agent offline)`, since: null });
  }
  const tss = (await conn.execute(
    CUR_SQL.BUILD_ALERTS_SELECT_TABLESPACE_STATUS, { w: t.ts_warn_pct })).rows;
  evaluated.add('tablespace');
  for (const [id, name, env, host, ts, pct] of tss)
    alerts.push({ source: name, host, env, db_id: Number(id), key: 'tablespace:db:' + Number(id) + ':' + ts, sev: pct >= t.ts_crit_pct ? 'crit' : 'warn', kind: 'tablespace', msg: `Tablespace ${ts} is ${Math.round(pct * 10) / 10}% full`, since: null });
  try {   // archivelog / FRA / redo health (batch 21, migration 029) — FRA thresholds fra_warn_pct / fra_crit_pct (Batch 54)
    const ar = (await conn.execute(
      CUR_SQL.BUILD_ALERTS_SELECT_ARCH_STATUS)).rows;
    evaluated.add('arch');
    for (const [id, name, env, host, arch, pct, used, lim, ui, de, ai, sw, role] of ar) {
      const base = { source: name, host, env, db_id: Number(id), since: null }; const k = (kind) => kind + ':db:' + Number(id);
      if (pct != null && pct >= t.fra_warn_pct)
        alerts.push({ ...base, key: k('fra'), sev: pct >= t.fra_crit_pct ? 'crit' : 'warn', kind: 'fra', msg: `Fast Recovery Area is ${Math.round(pct * 10) / 10}% full (${used} of ${lim} GB) — archiving stalls when it fills` });
      if (ui != null && ui > 0)
        alerts.push({ ...base, key: k('archiver_stuck'), sev: 'crit', kind: 'archiver_stuck', msg: `${ui} redo group${ui === 1 ? ' is' : 's are'} INACTIVE but not archived — the archiver is behind or stuck` });
      if (de != null && de > 0)
        alerts.push({ ...base, key: k('archive_dest'), sev: 'crit', kind: 'archive_dest', msg: `${de} archive destination${de === 1 ? '' : 's'} report an error` });
      if (arch === 0 && (!role || /^PRIMARY$/i.test(role)))
        alerts.push({ ...base, key: k('noarchivelog'), sev: 'info', kind: 'noarchivelog', msg: 'Database is in NOARCHIVELOG mode — no point-in-time recovery' });
      if (ai != null && sw != null && sw >= t.redo_switch_per_day && ai < t.redo_interval_min)
        alerts.push({ ...base, key: k('redo_switch'), sev: 'warn', kind: 'redo_switch', msg: `Redo logs switch every ${ai} min on average (${sw} in 24 h) — consider larger redo logs` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 029 not applied yet */ }
  try {   // RMAN backup health (batch 22, migration 030). Ages are computed in SQL (no client/DB time-zone guess).
    const rr = (await conn.execute(
      CUR_SQL.BUILD_ALERTS_SELECT_RMAN_STATUS)).rows;
    evaluated.add('backup');
    for (const [id, name, env, host, jobs, dbAge, archAge, lastType, lastStatus, lastAge, role] of rr) {
      const base = { source: name, host, env, db_id: Number(id), since: null }; const k = (kind) => kind + ':db:' + Number(id);
      const primaryish = !role || /^PRIMARY$/i.test(role);
      if (/^FAILED|^COMPLETED WITH ERRORS$/.test(lastStatus || '') && lastAge != null && lastAge <= t.backup_fail_window_h)
        alerts.push({ ...base, key: k('backup_failed'), sev: 'crit', kind: 'backup_failed', msg: `Latest RMAN job (${lastType}) ${String(lastStatus).toLowerCase()} ${hoursAgo(lastAge)} ago` });
      if (!primaryish) continue;        // a standby is not expected to carry the backup schedule
      if (!Number(jobs)) alerts.push({ ...base, key: k('dbbackup'), sev: 'warn', kind: 'no_backup', msg: 'No RMAN backup recorded in the last 90 days' });
      else if (dbAge == null) alerts.push({ ...base, key: k('dbbackup'), sev: 'warn', kind: 'backup_stale', msg: 'No successful database backup (DB FULL / DB INCR) in the last 90 days' });
      else if (dbAge >= t.backup_db_warn_h) alerts.push({ ...base, key: k('dbbackup'), sev: dbAge >= t.backup_db_crit_h ? 'crit' : 'warn', kind: 'backup_stale', msg: `Last successful database backup was ${hoursAgo(dbAge)} ago` });
      if (archAge != null && archAge >= t.backup_arch_warn_h)       // only where archivelog backups are actually part of the routine
        alerts.push({ ...base, key: k('archbackup_stale'), sev: archAge >= t.backup_arch_crit_h ? 'crit' : 'warn', kind: 'archbackup_stale', msg: `Last successful archivelog backup was ${hoursAgo(archAge)} ago` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  const srv = (await conn.execute(
    REG_SQL.BUILD_ALERTS_SELECT_SERVERS)).rows;
  evaluated.add('server'); known.SERVER = new Set(srv.map((r) => Number(r[0])));
  for (const [id, host, env, vs, , d1, d2, cpu, mem] of srv) {
    const base = { source: host, host, env, server_id: Number(id) };
    if (vs === 'OFFLINE') alerts.push({ ...base, key: 'server_offline:srv:' + Number(id), sev: 'crit', kind: 'server_offline', msg: 'Agent heartbeat lost — server offline or agent stopped', since: null });
    else if (vs === 'VERIFIED') {
      for (const [mnt, v] of [['/', d1], ['/u01', d2]]) if (v != null && v >= t.disk_warn_pct) alerts.push({ ...base, key: 'disk:srv:' + Number(id) + ':' + mnt, sev: v >= t.disk_crit_pct ? 'crit' : 'warn', kind: 'disk', msg: `Filesystem ${mnt} is ${v}% full`, since: null });
      if (cpu != null && cpu >= t.cpu_warn_pct) alerts.push({ ...base, key: 'cpu:srv:' + Number(id), sev: 'warn', kind: 'cpu', msg: `CPU at ${cpu}%`, since: null });
      if (mem != null && mem >= t.mem_warn_pct) alerts.push({ ...base, key: 'mem:srv:' + Number(id), sev: 'warn', kind: 'mem', msg: `Memory at ${mem}%`, since: null });
    }
  }
  const rank = { crit: 0, warn: 1, info: 2 };
  try {   // Phase C1 (migration 045, agent 1.21.0): DBOps database accounts expiring, expired or locked
    let warnDays = 14;
    try { const w = await cfgRepo.readWarnDays(conn); if (w != null) warnDays = w; } catch (_) {}   // D3c3
    const ac = (await conn.execute(
      REG_SQL.BUILD_ALERTS_SELECT_DB_CREDENTIAL_META, { w: warnDays })).rows;
    evaluated.add('account');
    for (const [id, name, env, host, user, st, inUse, legacy, days] of ac) {
      if (Number(legacy) === 1 && Number(inUse) !== 1) continue;          // an unused legacy account is retired in C2, not an alarm
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_account', key: 'db_account:db:' + Number(id) + ':' + user };
      const used = Number(inUse) === 1 ? ' (used by the agent)' : '';
      if (/EXPIRED|LOCKED/.test(String(st))) {
        const hard = /LOCKED|^EXPIRED$|EXPIRED &/.test(String(st));
        alerts.push({ ...base, sev: hard && Number(inUse) === 1 ? 'crit' : 'warn', msg: `DBOps account ${user} is ${String(st).toLowerCase()}${used}`, since: null });
      } else if (days != null) {
        alerts.push({ ...base, sev: Number(days) <= t.account_crit_days ? 'crit' : 'warn', msg: `Password of DBOps account ${user} expires in ${Math.max(0, Number(days))} day${Number(days) === 1 ? '' : 's'}${used}`, since: null });
      }
    }
  } catch (_) { /* migration 045 not applied yet */ }
  try {   // Phase C2 (migration 046): rotations waiting for a person, and rotations that failed in the last 7 days
    const rq = (await conn.execute(
      SEC_SQL.BUILD_ALERTS_SELECT_CRED_ROTATIONS)).rows;
    evaluated.add('rotation');
    for (const [id, name, env, host, st, res, at] of rq) {
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_rotation' };
      if (st === 'AWAITING_APPROVAL') alerts.push({ ...base, key: 'db_rotation:db:' + Number(id) + ':awaiting', sev: 'warn', msg: 'Password rotation is due and needs an approval (Admin → Database accounts)', since: iso(at) });
      else alerts.push({ ...base, key: 'db_rotation:db:' + Number(id) + ':failed', sev: 'crit', msg: 'Password rotation failed: ' + String(res || '').slice(0, 160), since: iso(at) });
    }
  } catch (_) { /* migration 046 not applied yet */ }
  alerts.sort((a, b) => rank[a.sev] - rank[b.sev]);
  return { alerts, meta: { evaluated, known } };
}
// The sweep (index.js, about every 60 s): evaluate and write the alert lifecycle (services/alertLifecycle.js).
export function evaluateAlerts() { return evaluateAlertLifecycle(evaluateLive); }
export async function listAlerts() {
  const conn = await (await getPool()).getConnection();
  try {
    const t = await getAlertThresholds();
    const live = await evaluateLive(conn, t);
    // Batch 54: what the lifecycle knows (first seen, peak, re-opened), the open alerts the live check cannot confirm or no
    // longer sees (unconfirmed / clearing), and the ones resolved in the last resolved_show_days days
    const lc = await withLifecycle(conn, live.alerts, live.meta);
    const resolved = await resolvedAlerts(conn, t.resolved_show_days);
    let history = [];
    try {
      history = await metRepo.listRecentTransitions(conn);   // D3c3
    } catch (_) { /* migration 020 not applied */ }
    return { alerts: lc.alerts, pending: lc.extra, resolved, history, thresholds: t,
             lifecycle: { ready: lc.ready, evaluated_at: lastEvaluation.at, ok: lastEvaluation.ok, counts: lastEvaluation.counts } };
  } finally { conn.release(); }
}
export async function fleetOverview() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = (await withLifecycle(conn, await buildAlerts(conn), null)).alerts;   // Batch 54: + first seen / since
    const iso = (d) => (d ? new Date(d).toISOString() : null);
    const servers = (await conn.execute(
      REG_SQL.FLEET_OVERVIEW_SELECT_SERVERS)).rows
      .map((r) => ({ id: Number(r[0]), hostname: r[1], env: r[2], os: r[3], agent: r[4], status: r[5], cpu: r[6], mem: r[7], disk_root: r[8], disk_u01: r[9], uptime: r[10] }));
    try {   // fullest real partition per server (batch 18) — the Servers list shows the worst disk, not just / and /u01
      const fm = await conn.execute(CUR_SQL.FLEET_OVERVIEW_SELECT_FILESYSTEM_STATUS);
      const mx = new Map(fm.rows.map((r) => [Number(r[0]), r[1]]));
      servers.forEach((x) => { x.disk_max = mx.has(x.id) ? mx.get(x.id) : null; });
    } catch (_) { /* migration 025 not applied yet */ }
    let databases;
    try {
      databases = (await conn.execute(
        REG_SQL.FLEET_OVERVIEW_SELECT_DATABASES)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7],
                       role: r[8], version: r[9], cdb: r[10] == null ? null : Number(r[10]) === 1, size_gb: r[11], pdbs: r[12], uptime: r[13], log_mode: r[14], down_since: iso(r[15]) }));
    } catch (_) {
      databases = (await conn.execute(
        REG_SQL.FLEET_OVERVIEW_SELECT_DATABASES_2)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7], uptime: r[8], log_mode: r[9] }));
    }
    // ONE source for PDBs: CUR_PDB_STATUS (filled by the agent's sysdba discovery). The tree, counts, headers and
    // the PDBs tab all read this same list; REG_PDBS is only the id/anchor created from it.
    try {
      const pr = (await conn.execute(
        CUR_SQL.FLEET_OVERVIEW_SELECT_PDB_STATUS)).rows;
      for (const r of pr) {
        const d = databases.find((x) => x.id === Number(r[0])); if (!d) continue;
        (d.pdb_list = d.pdb_list || []).push({ name: r[1], open_mode: r[2], restricted: r[3], size_gb: r[4], registered_id: r[5] == null ? null : Number(r[5]) });
      }
    } catch (_) { /* migration 020 not applied */ }
    try {   // access type (migration 023); absent = every database is reached through an agent
      const ty = (await conn.execute(REG_SQL.FLEET_OVERVIEW_SELECT_DATABASES_3)).rows;
      const m = Object.fromEntries(ty.map((r) => [Number(r[0]), r[1]]));
      for (const d of databases) d.db_type = m[d.id] || 'LOCAL';
    } catch (_) { for (const d of databases) d.db_type = 'LOCAL'; }
    for (const d of databases) if (d.cdb === true && d.pdbs != null && !d.pdb_list) d.pdb_list = [];   // discovered, none present
    const topTs = (await conn.execute(
      CUR_SQL.FLEET_OVERVIEW_SELECT_TABLESPACE_STATUS)).rows
      .map((r) => ({ db_id: Number(r[0]), db: r[1], ts: r[2], used_pct: r[3], size_mb: r[4], used_mb: r[5], free_gb: r[6] }));
    const dbCount = {}, srvCount = {};
    for (const d of databases) { const k = DOWNISH.has(String(d.instance_status || '').toUpperCase()) ? 'down' : String(d.status || 'unknown').toLowerCase(); dbCount[k] = (dbCount[k] || 0) + 1; }
    for (const x of servers) { const k = x.agent === 'OFFLINE' ? 'offline' : String(x.status || 'unknown').toLowerCase(); srvCount[k] = (srvCount[k] || 0) + 1; }
    const total_gb = databases.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
    let recent = []; try { recent = await listRecentJobs(8); } catch (_) { /* optional */ }
    let transitions = []; try { transitions = (await metRepo.listRecentTransitions(conn)).slice(0, 8); } catch (_) { /* optional (migration 020) */ }   // Batch 54: read directly (was a second full alert evaluation)
    return { generated_at: new Date().toISOString(), servers, databases, top_tablespaces: topTs, alerts, recent_jobs: recent, transitions,
             counts: { servers: srvCount, databases: dbCount, alerts: { crit: alerts.filter((a) => a.sev === 'crit').length, warn: alerts.filter((a) => a.sev === 'warn').length }, total_db_gb: Math.round(total_gb * 10) / 10 } };
  } finally { conn.release(); }
}
