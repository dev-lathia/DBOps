// db/repositories/cur.js — current state (Layer 3, one row per thing, always overwritten): CUR_SERVER_STATUS,
// CUR_FILESYSTEM_STATUS, CUR_DB_STATUS, CUR_PDB_STATUS, CUR_TABLESPACE_STATUS, CUR_SESSION_STATUS, CUR_ARCH_STATUS,
// CUR_RMAN_STATUS. Code reform D3c3 (Batch 55).
// A repository function takes an open connection, runs its catalogue statement(s), and turns rows into plain objects.
// It does NOT open, commit or release connections, and it does not decide what a missing table / column means (the
// services keep their migration fallbacks). Writes take the values the services already validated and clipped, under the
// statement's own bind names; the agent-payload rules (what is valid, what is a guess) stay in services/ingest.js.
// Unit tests: server/test/repositories/cur.test.mjs (node --test).
import oracledb from 'oracledb';
import * as SQL from '../sql/cur.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const byCols = (cols, row) => { const o = {}; cols.forEach((c, i) => { o[c] = row[i]; }); return o; };
const fsOf = (x) => ({ mount: x[0], device: x[1], fstype: x[2], size_gb: x[3], used_gb: x[4], pct: x[5] });

// ---------------------------------------------------------------- servers
const SERVER_COLS = ['server_id', 'hostname', 'os', 'cpu_pct', 'mem_used_pct', 'mem_used_gb', 'mem_total_gb',
  'load_avg_1m', 'load_avg_5m', 'load_avg_15m', 'disk_root_pct', 'disk_u01_pct', 'uptime', 'status', 'collected_at'];
// The server's current state (collected_at as HH24:MI:SS text), or null.
export async function serverStatus(conn, serverId) {
  const row = (await conn.execute(SQL.LIST_CUR_SERVER_SELECT_SERVER_STATUS, [Number(serverId)])).rows[0];
  return row ? byCols(SERVER_COLS, row) : null;
}
// Every real partition the agent reported: [{ mount, device, fstype, size_gb, used_gb, pct }]
export async function serverFilesystems(conn, serverId) {
  return (await conn.execute(SQL.LIST_CUR_SERVER_SELECT_FILESYSTEM_STATUS, [Number(serverId)])).rows.map(fsOf);
}
// The shape the server page reads (collected_at as ISO), or null.
export async function currentServer(conn, serverId) {
  const r = await conn.execute(SQL.CURRENT_SERVER_SELECT_SERVER_STATUS, { sid: Number(serverId) });
  if (r.rows.length === 0) return null;
  const row = r.rows[0];
  return { server_id: Number(row[0]), status: row[1], cpu_pct: row[2], mem_used_pct: row[3], mem_used_gb: row[4], mem_total_gb: row[5], uptime: row[6],
    disk_root_pct: row[7], disk_u01_pct: row[8], collected_at: iso(row[9]) };
}
export async function currentServerFilesystems(conn, serverId) {
  return (await conn.execute(SQL.CURRENT_SERVER_SELECT_FILESYSTEM_STATUS, { sid: Number(serverId) })).rows.map(fsOf);
}
// Telemetry push: the server's row. b = the statement's binds { sid, st, cpu, mem, megb, mtgb, l1, l5, l15, dr, du, up }.
export async function upsertServerStatus(conn, b) {
  await conn.execute(SQL.INGEST_TELEMETRY_MERGE_SERVER_STATUS, b);
}
// Telemetry push: one partition (f = a cleaned filesystem entry).
export async function upsertFilesystem(conn, serverId, f) {
  await conn.execute(SQL.INGEST_TELEMETRY_MERGE_FILESYSTEM_STATUS,
    { sid: serverId, mp: f.mount, dev: f.device, ft: f.fstype, sz: f.size_gb, ug: f.used_gb, up: f.pct,
      dev2: f.device, ft2: f.fstype, sz2: f.size_gb, ug2: f.used_gb, up2: f.pct });
}
// Telemetry push: drop the partitions the server no longer reports.
export async function deleteFilesystemsNotReported(conn, serverId, fsList) {
  const gone = SQL.deleteFilesystemsNotReported(serverId, fsList);
  await conn.execute(gone.sql, gone.binds);
}
// Offline sweep: servers whose agent went silent for `secs` seconds show OFFLINE.
export async function markServersOffline(conn, secs) {
  await conn.execute(SQL.SWEEP_OFFLINE_UPDATE_SERVER_STATUS, { secs });
}

// ---------------------------------------------------------------- databases
// The database's current state with the batch-12 columns (migration 020); throws on an older schema.
export async function dbStatusFull(conn, dbId) {
  const base = SQL.CUR_DB_BASE_COLS, ext = SQL.CUR_DB_EXT_COLS;
  const row = (await conn.execute(SQL.selectCurDb(base, ext), [Number(dbId)])).rows[0];
  return row ? byCols([...base, ...ext, 'collected_at'], row) : null;
}
// The same with the original columns only (before migration 020).
export async function dbStatusBase(conn, dbId) {
  const base = SQL.CUR_DB_BASE_COLS;
  const row = (await conn.execute(SQL.selectCurDbBase(base), [Number(dbId)])).rows[0];
  return row ? byCols([...base, 'collected_at'], row) : null;
}
// Is Data Guard configured? true / false, or null when never reported.
export async function dbDgConfigured(conn, dbId) {
  const g = await conn.execute(SQL.LIST_CUR_DB_SELECT_DB_STATUS, [Number(dbId)]);
  return g.rows[0] && g.rows[0][0] != null ? Number(g.rows[0][0]) === 1 : null;
}
// The stored state before this push: { status, instance_status }, or null.
export async function previousDbState(conn, dbId) {
  const r = (await conn.execute(SQL.INGEST_ONE_DB_SELECT_DB_STATUS, { d: dbId })).rows[0];
  return r ? { status: r[0], instance_status: r[1] } : null;
}
// Telemetry push: the database's row. b = the statement's binds (see services/ingest.js ingestOneDb).
export async function upsertDbStatus(conn, b) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_DB_STATUS, b);
}
// The same on a schema before migration 020. b = { dbid, st, istat, om, ls, up }
export async function upsertDbStatusLegacy(conn, b) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_DB_STATUS_2, b);
}
export async function setDgConfigured(conn, dbId, configured) {
  await conn.execute(SQL.INGEST_ONE_DB_UPDATE_DB_STATUS, { dg: configured ? 1 : 0, d: dbId });
}

// ---------------------------------------------------------------- PDBs
// As last reported by the CDB: [{ name, con_id, open_mode, restricted, open_since, size_gb, recovery_status, collected_at, registered_id, is_seed }]
export async function pdbStatus(conn, dbId) {
  return (await conn.execute(SQL.LIST_CUR_PDBS_SELECT_PDB_STATUS, [Number(dbId)])).rows.map((x) => ({ name: x[0], con_id: x[1], open_mode: x[2], restricted: x[3], open_since: x[4], size_gb: x[5],
    recovery_status: x[6], collected_at: x[7], registered_id: x[8] == null ? null : Number(x[8]), is_seed: x[0] === 'PDB$SEED' }));
}
// Telemetry push: one PDB. p = { n, cid, om, rs, os, sz, rec } (validated and clipped by the caller).
export async function upsertPdbStatus(conn, dbId, p) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_PDB_STATUS, { d: dbId, n: p.n, cid: p.cid, om: p.om, rs: p.rs, os: p.os, sz: p.sz, rec: p.rec });
}
// Drop the PDBs the CDB no longer reports (seen is not empty).
export async function deletePdbStatusNotReported(conn, dbId, seen) {
  const gone = SQL.deletePdbStatusNotReported(dbId, seen);
  await conn.execute(gone.sql, gone.binds);
}
// Drop every PDB row of a database (non-CDB, or down / unknown).
export async function clearPdbStatus(conn, dbId) {
  await conn.execute(SQL.INGEST_ONE_DB_DELETE_PDB_STATUS, { d: dbId });
}

// ---------------------------------------------------------------- tablespaces, sessions
const TS_COLS = ['db_id', 'ts_name', 'ts_type', 'size_mb', 'used_mb', 'used_pct', 'autoextensible', 'free_gb', 'status', 'collected_at'];
export async function tablespaces(conn, dbId) {
  return (await conn.execute(SQL.LIST_CUR_TABLESPACES_SELECT_TABLESPACE_STATUS, [Number(dbId)])).rows.map((row) => byCols(TS_COLS, row));
}
// Telemetry push: one tablespace. b = { dbid, tsn, st, pct, umb, smb, ae, fgb }
export async function upsertTablespaceStatus(conn, b) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_TABLESPACE_STATUS, b);
}
// Capacity page: current state per tablespace, for one database (dbId) or all; values as stored (collected_at as text).
export async function capacityTablespaces(conn, dbId) {
  const cr = await conn.execute(dbId ? SQL.CAPACITY_SELECT_TABLESPACE_STATUS_BY_DB : SQL.CAPACITY_SELECT_TABLESPACE_STATUS_ALL, dbId ? [Number(dbId)] : []);
  return (cr.rows || []).map((row) => byCols(TS_COLS, row));
}
const SESSION_COLS = ['db_id', 'total_sessions', 'active_sessions', 'inactive_sessions', 'status', 'collected_at'];
export async function sessions(conn, dbId) {
  const row = (await conn.execute(SQL.LIST_CUR_SESSIONS_SELECT_SESSION_STATUS, [Number(dbId)])).rows[0];
  return row ? byCols(SESSION_COLS, row) : null;
}

// ---------------------------------------------------------------- archivelog / RMAN
export async function archStatus(conn, dbId) {
  const c = (await conn.execute(SQL.ARCH_HISTORY_SELECT_ARCH_STATUS, [dbId])).rows[0];
  return c ? { fra_pct: c[0], fra_used_gb: c[1], fra_limit_gb: c[2], arch_logs: c[3], arch_gb: c[4], not_backed_up: c[5], switches_24h: c[6], avg_interval_min: c[7], collected_at: iso(c[8]) } : null;
}
// Telemetry push. v = the statement's binds (see services/ingest.js).
export async function upsertArchStatus(conn, v) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_ARCH_STATUS, v);
}
export async function rmanStatus(conn, dbId) {
  const c = (await conn.execute(SQL.BACKUP_HISTORY_SELECT_RMAN_STATUS, [dbId])).rows[0];
  return c ? { jobs_90d: c[0], db_ok_h: c[1], arch_ok_h: c[2], failed_7d: c[3], warned_7d: c[4], running: c[5], last_type: c[6], last_status: c[7], collected_at: iso(c[8]) } : null;
}
// Telemetry push. v = the statement's binds { d, jobs, dbh, fh, ih, ah, f7, w7, run, lt, ls, lh }.
export async function upsertRmanStatus(conn, v) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_RMAN_STATUS, v);
}

// ---------------------------------------------------------------- alert checks and the overview (fleet-wide reads)
// Tablespaces at or above warnPct, fullest first.
export async function alertTablespaces(conn, warnPct) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_TABLESPACE_STATUS, { w: warnPct })).rows
    .map(([db_id, name, env, host, ts, pct]) => ({ db_id, name, env, host, ts, pct }));
}
export async function alertArchStatus(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_ARCH_STATUS)).rows
    .map(([db_id, name, env, host, archiving, fra_pct, fra_used_gb, fra_limit_gb, unarchived_inactive, dest_errors, avg_interval_min, switches_24h, role]) =>
      ({ db_id, name, env, host, archiving, fra_pct, fra_used_gb, fra_limit_gb, unarchived_inactive, dest_errors, avg_interval_min, switches_24h, role }));
}
// Ages in hours are computed in SQL (no client / database time-zone guess).
export async function alertRmanStatus(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_RMAN_STATUS)).rows
    .map(([db_id, name, env, host, jobs_90d, db_age_h, arch_age_h, last_type, last_status, last_age_h, role]) =>
      ({ db_id, name, env, host, jobs_90d, db_age_h, arch_age_h, last_type, last_status, last_age_h, role }));
}
// The fullest partition per server: Map(server_id -> pct).
export async function fullestFilesystemByServer(conn) {
  return new Map((await conn.execute(SQL.FLEET_OVERVIEW_SELECT_FILESYSTEM_STATUS)).rows.map((r) => [Number(r[0]), r[1]]));
}
// Every PDB of every CDB: [{ db_id, name, open_mode, restricted, size_gb, registered_id }]
export async function fleetPdbs(conn) {
  return (await conn.execute(SQL.FLEET_OVERVIEW_SELECT_PDB_STATUS)).rows
    .map((r) => ({ db_id: Number(r[0]), name: r[1], open_mode: r[2], restricted: r[3], size_gb: r[4], registered_id: r[5] == null ? null : Number(r[5]) }));
}
// The fullest tablespaces of the fleet (the overview list).
export async function fleetTopTablespaces(conn) {
  return (await conn.execute(SQL.FLEET_OVERVIEW_SELECT_TABLESPACE_STATUS)).rows
    .map((r) => ({ db_id: Number(r[0]), db: r[1], ts: r[2], used_pct: r[3], size_mb: r[4], used_mb: r[5], free_gb: r[6] }));
}

// ---------------------------------------------------------------- collector freshness
// Latest collected_at of one CUR_ table for one id: { last (HH24:MI:SS or null), at (ISO or null) }.
export async function latestCollected(conn, table, idCol, idVal) {
  const r = await conn.execute(SQL.selectLatestCollected(table, idCol, idVal));
  return { last: r.rows[0][0] || null, at: r.rows[0][1] ? new Date(r.rows[0][1]).toISOString() : null };
}
// Last report, row count and how many reported within `thr` seconds: { last (ISO or null), total, fresh }.
export async function collectorFreshness(conn, table, thr) {
  const r = await conn.execute(SQL.selectCollectorFreshness(table, thr));
  return { last: r.rows[0][0] ? new Date(r.rows[0][0]).toISOString() : null, total: Number(r.rows[0][1]), fresh: Number(r.rows[0][2]) };
}

// ---------------------------------------------------------------- Batch 85 (migration 059): the DBOps account on each ATP database
const JSON_AS_TEXT = { fetchInfo: { RESULT_JSON: { type: oracledb.STRING } } };   // the check CLOB as text
const atpAccountOf = (r) => {
  let result = null; try { result = r[9] ? JSON.parse(String(r[9])) : null; } catch (_) { result = null; }
  return { databaseId: Number(r[0]), username: r[1], isAdmin: Number(r[2]) === 1, serviceAlias: r[3], accountStatus: r[4], expiryDate: iso(r[5]),
    readsOk: r[6] == null ? null : Number(r[6]), readsTotal: r[7] == null ? null : Number(r[7]), extraPrivs: r[8], result, checkOk: Number(r[10]) === 1,
    checkMessage: r[11], checkedAt: iso(r[12]), checkedBy: r[13], walletExpiresAt: iso(r[14]), walletSource: r[15], walletName: r[16],
    ...(r.length > 17 ? { dbName: r[17], env: r[18] } : {}) };
};
// Store one grant check (c = the values services/atpAccess.js prepared; exp as 'YYYY-MM-DDTHH:MM:SS' UTC or null).
export async function saveAtpCheck(conn, databaseId, c) {
  await conn.execute(SQL.ATP_ACCOUNT_MERGE_CHECK, { d: Number(databaseId), u: c.username || null, adm: c.isAdmin ? 1 : 0, svc: c.service || null,
    st: c.accountStatus || null, exp: c.expiry || null, rok: c.readsOk == null ? null : Number(c.readsOk), rtot: c.readsTotal == null ? null : Number(c.readsTotal),
    xp: c.extraPrivs || null, js: c.json || null, ok: c.ok ? 1 : 0, msg: c.message || null, by: c.by || null });
}
// Store when the wallet expires (at as 'YYYY-MM-DDTHH:MM:SS' UTC or null).
export async function saveAtpWallet(conn, databaseId, w) {
  await conn.execute(SQL.ATP_ACCOUNT_MERGE_WALLET, { d: Number(databaseId), at: w.expiresAt || null, src: w.source || null, nm: w.name || null });
}
export async function atpAccount(conn, databaseId) {
  const r = (await conn.execute(SQL.ATP_ACCOUNT_SELECT_ONE, { d: Number(databaseId) }, JSON_AS_TEXT)).rows[0];
  return r ? atpAccountOf(r) : null;
}
export async function atpAccounts(conn) {
  return (await conn.execute(SQL.ATP_ACCOUNT_SELECT_ALL, {}, JSON_AS_TEXT)).rows.map(atpAccountOf);
}

// ---------------------------------------------------------------- Batch 86 (migration 060): ATP findings and the nightly check
const findingOf = (r) => ({ databaseId: Number(r[0]), findingId: r[1], source: r[2], tone: r[3], title: r[4], detail: r[5], firstSeen: iso(r[6]), lastSeen: iso(r[7]) });
export async function upsertAtpFinding(conn, databaseId, f) {
  await conn.execute(SQL.ATP_FINDING_MERGE, { d: Number(databaseId), f: f.id, src: f.source, tn: f.tone, tt: f.title, dt: f.detail || null });
}
export async function deleteAtpFinding(conn, databaseId, findingId) { await conn.execute(SQL.ATP_FINDING_DELETE, { d: Number(databaseId), f: findingId }); }
export async function atpFindings(conn, databaseId) { return (await conn.execute(SQL.ATP_FINDINGS_SELECT_ONE, { d: Number(databaseId) })).rows.map(findingOf); }
export async function atpFindingsAll(conn) { return (await conn.execute(SQL.ATP_FINDINGS_SELECT_ALL)).rows.map(findingOf); }
export async function saveAtpSweep(conn, databaseId, s) {
  await conn.execute(SQL.ATP_SWEEP_MERGE, { d: Number(databaseId), by: s.by, ok: s.ok ? 1 : 0, msg: s.message ? String(s.message).slice(0, 400) : null, n: s.findings == null ? null : Number(s.findings) });
}
// Map(database id -> { runAt, runBy, ok, message, findings })
export async function atpSweeps(conn) {
  const m = new Map();
  for (const r of (await conn.execute(SQL.ATP_SWEEP_SELECT_ALL)).rows) m.set(Number(r[0]), { runAt: iso(r[1]), runBy: r[2], ok: Number(r[3]) === 1, message: r[4], findings: r[5] == null ? null : Number(r[5]) });
  return m;
}
