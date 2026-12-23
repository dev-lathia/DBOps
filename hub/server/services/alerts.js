// services/alerts.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Alerts (one place for every threshold) and the fleet overview.
import { getPool } from '../db/pool.js';
import { plannedThisWeek } from './maintenance.js';   // Batch 75
import { hoursAgo } from '../lib/util.js';
import { DOWNISH } from '../config/constants.js';
import { evaluateAlertLifecycle, getAlertThresholds, resolvedAlerts, withLifecycle, lastEvaluation } from './alertLifecycle.js';   // Batch 54
import { loadSchedule } from './collectorsConfig.js';
import { corruptionRows, stopHintsMap } from './alertLogEvents.js';   // Batch 78
import { corruptionAlert, hintApplies, hintWords } from '../lib/oraEvents.js';   // Batch 78
import { listRecentJobs } from './agentBus.js';
import { dbopsInputs, forecastInputs } from './intelligence.js';   // Batch 79
import { forecastAlerts } from '../lib/forecast.js';   // Batch 79
import { dbopsAlerts } from '../lib/dbopsChecks.js';   // Batch 79
import { accessAlerts } from '../lib/atpAccess.js';   // Batch 85
import { accessAlertRows } from './atpAccess.js';   // Batch 85
import { loadAlerts } from '../lib/atpHistory.js';   // Batch 86
import { findingAlerts } from '../lib/atpFindings.js';   // Batch 86
import { loadAlertRows } from './atpHistory.js';   // Batch 86
import { findingAlertRows } from './atpFindings.js';   // Batch 86
import * as cfgRepo from '../db/repositories/cfg.js';   // D3c3: repository
import * as curRepo from '../db/repositories/cur.js';   // D3c3: repository
import * as metRepo from '../db/repositories/met.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository
import * as secRepo from '../db/repositories/sec.js';   // D3c3: repository

// Batch 54: every threshold comes from t (Admin > Settings; defaults = the old constants), every alert has a stable key
// (what + which target), and meta says which checks ran and which targets are registered, so the lifecycle never
// resolves an alert on missing information.
export async function buildAlerts(conn) { return (await evaluateLive(conn, await getAlertThresholds())).alerts; }
export async function evaluateLive(conn, t) {
  const evaluated = new Set(); const known = {};
  // Batch 71: per-environment limits (Admin > Settings > Thresholds & limits). t.forEnv(env) = the values for that environment.
  const tFor = (env) => (t && typeof t.forEnv === 'function' ? t.forEnv(env) : t);
  const tMin = (k) => (t && typeof t.minOf === 'function' ? t.minOf(k) : t[k]);
  const sch = await loadSchedule();
  const dbIv = (sch.db && sch.db.interval) || 20;
  const alerts = [];
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  let dbs = [];
  try {
    dbs = await regRepo.alertDatabases(conn);   // D3c3
  } catch (_) {   // migration 020 not applied yet
    dbs = await regRepo.alertDatabasesBase(conn);
  }
  evaluated.add('db'); known.DATABASE = new Set(dbs.map((r) => Number(r.id)));
  const hints = await stopHintsMap(conn);   // Batch 78: how each instance last went down (from its alert log)
  for (const r of dbs) {
    const { id, name, env, host, status: st, instanceStatus: ist, openMode: om, detail: det, downSince: down, role, ageSecs: age } = r;
    const base = { source: name, host, env, db_id: Number(id), key: 'dbstate:db:' + Number(id) };
    if (st == null) { alerts.push({ ...base, sev: 'info', kind: 'no_data', msg: 'No telemetry received yet', since: null }); continue; }
    if (DOWNISH.has(String(ist || '').toUpperCase())) {
      const h = hints.get(Number(id)); const hw = h && hintApplies(h, down || new Date()) ? hintWords(h) : null;   // Batch 78
      alerts.push({ ...base, sev: 'crit', kind: 'db_down', msg: `Database is ${String(ist).toUpperCase().replace('_', ' ')}${hw ? ' — ' + hw.short : ''}${det ? ' — ' + det : ''}`, since: iso(down), action: 'startup',
        ...(hw ? { stop_hint: { ...h, planned: hw.planned } } : {}) });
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
  const tss = await curRepo.alertTablespaces(conn, tMin('ts_warn_pct'));   // the lowest warning level of any environment; each row is then judged by its own   // D3c3
  evaluated.add('tablespace');
  for (const { db_id: id, name, env, host, ts, pct } of tss) {
    const te = tFor(env); if (pct < te.ts_warn_pct) continue;
    alerts.push({ source: name, host, env, db_id: Number(id), key: 'tablespace:db:' + Number(id) + ':' + ts, sev: pct >= te.ts_crit_pct ? 'crit' : 'warn', kind: 'tablespace', msg: `Tablespace ${ts} is ${Math.round(pct * 10) / 10}% full`, since: null });
  }
  try {   // archivelog / FRA / redo health (batch 21, migration 029) — FRA thresholds fra_warn_pct / fra_crit_pct (Batch 54)
    const ar = await curRepo.alertArchStatus(conn);   // D3c3
    evaluated.add('arch');
    for (const { db_id: id, name, env, host, archiving: arch, fra_pct: pct, fra_used_gb: used, fra_limit_gb: lim, unarchived_inactive: ui, dest_errors: de, avg_interval_min: ai, switches_24h: sw, role } of ar) {
      const base = { source: name, host, env, db_id: Number(id), since: null }; const k = (kind) => kind + ':db:' + Number(id); const te = tFor(env);
      if (pct != null && pct >= te.fra_warn_pct)
        alerts.push({ ...base, key: k('fra'), sev: pct >= te.fra_crit_pct ? 'crit' : 'warn', kind: 'fra', msg: `Fast Recovery Area is ${Math.round(pct * 10) / 10}% full (${used} of ${lim} GB) — archiving stalls when it fills` });
      if (ui != null && ui > 0)
        alerts.push({ ...base, key: k('archiver_stuck'), sev: 'crit', kind: 'archiver_stuck', msg: `${ui} redo group${ui === 1 ? ' is' : 's are'} INACTIVE but not archived — the archiver is behind or stuck` });
      if (de != null && de > 0)
        alerts.push({ ...base, key: k('archive_dest'), sev: 'crit', kind: 'archive_dest', msg: `${de} archive destination${de === 1 ? '' : 's'} report an error` });
      if (arch === 0 && (!role || /^PRIMARY$/i.test(role)))
        alerts.push({ ...base, key: k('noarchivelog'), sev: 'info', kind: 'noarchivelog', msg: 'Database is in NOARCHIVELOG mode — no point-in-time recovery' });
      if (ai != null && sw != null && sw >= te.redo_switch_per_day && ai < te.redo_interval_min)
        alerts.push({ ...base, key: k('redo_switch'), sev: 'warn', kind: 'redo_switch', msg: `Redo logs switch every ${ai} min on average (${sw} in 24 h) — consider larger redo logs` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 029 not applied yet */ }
  try {   // RMAN backup health (batch 22, migration 030). Ages are computed in SQL (no client/DB time-zone guess).
    const rr = await curRepo.alertRmanStatus(conn);   // D3c3
    evaluated.add('backup');
    for (const { db_id: id, name, env, host, jobs_90d: jobs, db_age_h: dbAge, arch_age_h: archAge, last_type: lastType, last_status: lastStatus, last_age_h: lastAge, role } of rr) {
      const base = { source: name, host, env, db_id: Number(id), since: null }; const k = (kind) => kind + ':db:' + Number(id); const te = tFor(env);
      const primaryish = !role || /^PRIMARY$/i.test(role);
      if (/^FAILED|^COMPLETED WITH ERRORS$/.test(lastStatus || '') && lastAge != null && lastAge <= te.backup_fail_window_h)
        alerts.push({ ...base, key: k('backup_failed'), sev: 'crit', kind: 'backup_failed', msg: `Latest RMAN job (${lastType}) ${String(lastStatus).toLowerCase()} ${hoursAgo(lastAge)} ago` });
      if (!primaryish) continue;        // a standby is not expected to carry the backup schedule
      if (!Number(jobs)) alerts.push({ ...base, key: k('dbbackup'), sev: 'warn', kind: 'no_backup', msg: 'No RMAN backup recorded in the last 90 days' });
      else if (dbAge == null) alerts.push({ ...base, key: k('dbbackup'), sev: 'warn', kind: 'backup_stale', msg: 'No successful database backup (DB FULL / DB INCR) in the last 90 days' });
      else if (dbAge >= te.backup_db_warn_h) alerts.push({ ...base, key: k('dbbackup'), sev: dbAge >= te.backup_db_crit_h ? 'crit' : 'warn', kind: 'backup_stale', msg: `Last successful database backup was ${hoursAgo(dbAge)} ago` });
      if (archAge != null && archAge >= te.backup_arch_warn_h)       // only where archivelog backups are actually part of the routine
        alerts.push({ ...base, key: k('archbackup_stale'), sev: archAge >= te.backup_arch_crit_h ? 'crit' : 'warn', kind: 'archbackup_stale', msg: `Last successful archivelog backup was ${hoursAgo(archAge)} ago` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  try {   // Batch 78 (migration 053, agent 1.30.0): block corruption the database knows about — critical until V$DATABASE_BLOCK_CORRUPTION is empty
    const cr = await corruptionRows(conn);
    if (cr.ready) { evaluated.add('corruption'); for (const r of cr.rows) { const a = corruptionAlert(r); if (a) alerts.push(a); } }
  } catch (e) { console.warn('[alerts] corruption check skipped: ' + String(e.message).split(/\r?\n/)[0]); }
  const srv = await regRepo.alertServers(conn);   // D3c3
  evaluated.add('server'); known.SERVER = new Set(srv.map((r) => Number(r.id)));
  for (const { id, hostname: host, env, verification: vs, diskRoot: d1, diskU01: d2, cpu, mem } of srv) {
    const base = { source: host, host, env, server_id: Number(id) }; const te = tFor(env);
    if (vs === 'OFFLINE') alerts.push({ ...base, key: 'server_offline:srv:' + Number(id), sev: 'crit', kind: 'server_offline', msg: 'Agent heartbeat lost — server offline or agent stopped', since: null });
    else if (vs === 'VERIFIED') {
      for (const [mnt, v] of [['/', d1], ['/u01', d2]]) if (v != null && v >= te.disk_warn_pct) alerts.push({ ...base, key: 'disk:srv:' + Number(id) + ':' + mnt, sev: v >= te.disk_crit_pct ? 'crit' : 'warn', kind: 'disk', msg: `Filesystem ${mnt} is ${v}% full`, since: null });
      if (cpu != null && cpu >= te.cpu_warn_pct) alerts.push({ ...base, key: 'cpu:srv:' + Number(id), sev: 'warn', kind: 'cpu', msg: `CPU at ${cpu}%`, since: null });
      if (mem != null && mem >= te.mem_warn_pct) alerts.push({ ...base, key: 'mem:srv:' + Number(id), sev: 'warn', kind: 'mem', msg: `Memory at ${mem}%`, since: null });
    }
  }
  const rank = { crit: 0, warn: 1, info: 2 };
  try {   // Phase C1 (migration 045, agent 1.21.0): DBOps database accounts expiring, expired or locked
    let warnDays = 14;
    try { const w = await cfgRepo.readWarnDays(conn); if (w != null) warnDays = w; } catch (_) {}   // D3c3
    const ac = await regRepo.alertAccounts(conn, warnDays);   // D3c3
    evaluated.add('account');
    for (const { databaseId: id, dbName: name, env, host, username: user, accountStatus: st, inUse, isLegacy: legacy, daysLeft: days } of ac) {
      if (Number(legacy) === 1 && Number(inUse) !== 1) continue;          // an unused legacy account is retired in C2, not an alarm
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_account', key: 'db_account:db:' + Number(id) + ':' + user }; const te = tFor(env);
      const used = Number(inUse) === 1 ? ' (used by the agent)' : '';
      if (/EXPIRED|LOCKED/.test(String(st))) {
        const hard = /LOCKED|^EXPIRED$|EXPIRED &/.test(String(st));
        alerts.push({ ...base, sev: hard && Number(inUse) === 1 ? 'crit' : 'warn', msg: `DBOps account ${user} is ${String(st).toLowerCase()}${used}`, since: null });
      } else if (days != null) {
        alerts.push({ ...base, sev: Number(days) <= te.account_crit_days ? 'crit' : 'warn', msg: `Password of DBOps account ${user} expires in ${Math.max(0, Number(days))} day${Number(days) === 1 ? '' : 's'}${used}`, since: null });
      }
    }
  } catch (_) { /* migration 045 not applied yet */ }
  try {   // Phase C2 (migration 046): rotations waiting for a person, and rotations that failed in the last 7 days
    const rq = await secRepo.rotationsNeedingAttention(conn);   // D3c3
    evaluated.add('rotation');
    for (const { databaseId: id, dbName: name, environment: env, hostname: host, status: st, result: res, requestedAt: at } of rq) {
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_rotation' };
      if (st === 'AWAITING_APPROVAL') alerts.push({ ...base, key: 'db_rotation:db:' + Number(id) + ':awaiting', sev: 'warn', msg: 'Password rotation is due and needs an approval (Admin → Database accounts)', since: iso(at) });
      else alerts.push({ ...base, key: 'db_rotation:db:' + Number(id) + ':failed', sev: 'crit', msg: 'Password rotation failed: ' + String(res || '').slice(0, 160), since: iso(at) });
    }
  } catch (_) { /* migration 046 not applied yet */ }
  alerts.sort((a, b) => rank[a.sev] - rank[b.sev]);
  // Batch 79 (feature plan 1.7 #5): smart thresholds — warn BEFORE a tablespace, the FRA or a filesystem fills up (lib/forecast.js).
  // Runs after the % checks, so a target that already has its % alert gets no forecast on top.
  try {
    const fi = await forecastInputs(conn);
    const dbMap = new Map(dbs.map((r) => [Number(r.id), { name: r.name, env: r.env, host: r.host }]));
    const srvMap = new Map(srv.map((r) => [Number(r.id), { hostname: r.hostname, env: r.env }]));
    alerts.push(...forecastAlerts({ ts: fi.ts, fra: fi.fra, disk: fi.disk, dbs: dbMap, servers: srvMap, tFor, liveKeys: new Set(alerts.map((a) => a.key)) }));
    if (fi.ok) evaluated.add('forecast');
  } catch (e) { console.warn('[alerts] forecast skipped: ' + String(e.message).split(/\r?\n/)[0]); }
  // Batch 79 (feature plan 1.7 #7): alerts on DBOps itself — collectors, its own space, failing notifications, the clean-up job
  try {
    const di = await dbopsInputs(conn);
    alerts.push(...dbopsAlerts({ ...di, t: tFor(null) }));
    if (di.ok) evaluated.add('dbops');
  } catch (e) { console.warn('[alerts] DBOps self-check skipped: ' + String(e.message).split(/\r?\n/)[0]); }
  // Batch 85 (feature plan 14.5 AT-15, AT-16): ATP wallet expiry (60 / 30 / 7 days) and the DBOps account on each ATP
  try {
    let warnDays = 14; try { const w = await cfgRepo.readWarnDays(conn); if (w != null) warnDays = Number(w); } catch (_) { /* default */ }
    alerts.push(...accessAlerts(await accessAlertRows(conn), { warnDays, critDays: tFor(null).account_crit_days || 3 }));
    evaluated.add('atp');
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) console.warn('[alerts] ATP access check skipped: ' + String(e.message).split(/\r?\n/)[0]); }
  // Batch 86 (feature plan 14.5 AT-4, AT-5): from the stored ATP samples — sessions waiting for CPU, at the ceiling, storage near / soon at its limit
  try {
    alerts.push(...loadAlerts(await loadAlertRows(conn)));
    evaluated.add('atpload');
  } catch (e) { if (!/ORA-00942|ORA-00904/.test(String(e.message))) console.warn('[alerts] ATP load check skipped: ' + String(e.message).split(/\r?\n/)[0]); }
  // Batch 86 (feature plan 14.5 AT-3): what the ATP checks found (kept from the last read of each section; warn / crit only)
  try {
    const fr = await findingAlertRows(conn);
    alerts.push(...findingAlerts(fr.rows, fr.dbs));
    evaluated.add('atpcheck');
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) console.warn('[alerts] ATP findings skipped: ' + String(e.message).split(/\r?\n/)[0]); }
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
    return { alerts: lc.alerts, pending: lc.extra, reviews: lc.reviews || [], resolved, history, thresholds: t,   // reviews: Batch 74
             lifecycle: { ready: lc.ready, evaluated_at: lastEvaluation.at, ok: lastEvaluation.ok, counts: lastEvaluation.counts } };
  } finally { conn.release(); }
}
export async function fleetOverview() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = (await withLifecycle(conn, await buildAlerts(conn), null)).alerts.filter((a) => !a.snoozed_until && !a.maintenance);   // Batch 75: not in maintenance   // Batch 54: + first seen / since; Batch 74: snoozed ones are hidden from the Overview
    const iso = (d) => (d ? new Date(d).toISOString() : null);
    const servers = await regRepo.fleetServers(conn);   // D3c3
    try {   // fullest real partition per server (batch 18) — the Servers list shows the worst disk, not just / and /u01
      const mx = await curRepo.fullestFilesystemByServer(conn);   // D3c3
      servers.forEach((x) => { x.disk_max = mx.has(x.id) ? mx.get(x.id) : null; });
    } catch (_) { /* migration 025 not applied yet */ }
    let databases;
    try {
      databases = await regRepo.fleetDatabases(conn);
    } catch (_) {
      databases = await regRepo.fleetDatabasesBase(conn);
    }
    // ONE source for PDBs: CUR_PDB_STATUS (filled by the agent's sysdba discovery). The tree, counts, headers and
    // the PDBs tab all read this same list; REG_PDBS is only the id/anchor created from it.
    try {
      for (const p of await curRepo.fleetPdbs(conn)) {   // D3c3
        const d = databases.find((x) => x.id === p.db_id); if (!d) continue;
        (d.pdb_list = d.pdb_list || []).push({ name: p.name, open_mode: p.open_mode, restricted: p.restricted, size_gb: p.size_gb, registered_id: p.registered_id });
      }
    } catch (_) { /* migration 020 not applied */ }
    try {   // access type (migration 023); absent = every database is reached through an agent
      const m = await regRepo.dbTypeById(conn);
      for (const d of databases) d.db_type = m[d.id] || 'LOCAL';
    } catch (_) { for (const d of databases) d.db_type = 'LOCAL'; }
    for (const d of databases) if (d.cdb === true && d.pdbs != null && !d.pdb_list) d.pdb_list = [];   // discovered, none present
    const topTs = await curRepo.fleetTopTablespaces(conn);   // D3c3
    const dbCount = {}, srvCount = {};
    for (const d of databases) { const k = DOWNISH.has(String(d.instance_status || '').toUpperCase()) ? 'down' : String(d.status || 'unknown').toLowerCase(); dbCount[k] = (dbCount[k] || 0) + 1; }
    for (const x of servers) { const k = x.agent === 'OFFLINE' ? 'offline' : String(x.status || 'unknown').toLowerCase(); srvCount[k] = (srvCount[k] || 0) + 1; }
    const total_gb = databases.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
    let recent = []; try { recent = await listRecentJobs(8); } catch (_) { /* optional */ }
    let transitions = []; try { transitions = (await metRepo.listRecentTransitions(conn)).slice(0, 8); } catch (_) { /* optional (migration 020) */ }   // Batch 54: read directly (was a second full alert evaluation)
    const planned = await plannedThisWeek({ envs: ['ALL'] });   // Batch 75: "Planned this week" (the Overview shows the whole fleet, as before)
    return { generated_at: new Date().toISOString(), servers, databases, top_tablespaces: topTs, alerts, recent_jobs: recent, transitions, planned,
             counts: { servers: srvCount, databases: dbCount, alerts: { crit: alerts.filter((a) => a.sev === 'crit').length, warn: alerts.filter((a) => a.sev === 'warn').length }, total_db_gb: Math.round(total_gb * 10) / 10 } };
  } finally { conn.release(); }
}
