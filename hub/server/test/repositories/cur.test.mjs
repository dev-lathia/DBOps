// Unit tests for db/repositories/cur.js (code reform D3c3, Batch 55). Run: node --test test/repositories/cur.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';

// Batch 85: the repository imports `oracledb` (a bind type constant for the ATP check CLOB) — a constants stand-in here
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/cur.js');
const SQL = await import('../../db/sql/cur.js');

const T = new Date('2026-11-26T10:00:00Z'), ISO = '2026-11-26T10:00:00.000Z';
const one = (sql, rows) => fakeConn(rowsFor(new Map([[sql, rows]])));

test('servers: status by column name, filesystems, the server-page shape; none -> null', async () => {
  const c = one(SQL.LIST_CUR_SERVER_SELECT_SERVER_STATUS, [[3, 'h3', 'Linux', 5, 10, 1, 8, 0.1, 0.2, 0.3, 20, 30, '3 days', 'OK', '10:00:00']]);
  const s = await repo.serverStatus(c, '3');
  assert.deepEqual([s.server_id, s.hostname, s.load_avg_15m, s.disk_u01_pct, s.status, s.collected_at], [3, 'h3', 0.3, 30, 'OK', '10:00:00']);
  assert.deepEqual(c.calls[0].binds, [3]);
  assert.equal(await repo.serverStatus(fakeConn(), 3), null);
  const f = one(SQL.LIST_CUR_SERVER_SELECT_FILESYSTEM_STATUS, [['/', '/dev/sda1', 'xfs', 50, 10, 20]]);
  assert.deepEqual(await repo.serverFilesystems(f, 3), [{ mount: '/', device: '/dev/sda1', fstype: 'xfs', size_gb: 50, used_gb: 10, pct: 20 }]);
  const cs = one(SQL.CURRENT_SERVER_SELECT_SERVER_STATUS, [['3', 'OK', 5, 10, 1, 8, '3 days', 20, null, T]]);
  assert.deepEqual(await repo.currentServer(cs, 3), { server_id: 3, status: 'OK', cpu_pct: 5, mem_used_pct: 10, mem_used_gb: 1, mem_total_gb: 8, uptime: '3 days', disk_root_pct: 20, disk_u01_pct: null, collected_at: ISO });
  assert.deepEqual(cs.calls[0].binds, { sid: 3 });
  assert.equal(await repo.currentServer(fakeConn(), 3), null);
  assert.deepEqual(await repo.currentServerFilesystems(one(SQL.CURRENT_SERVER_SELECT_FILESYSTEM_STATUS, [['/u01', null, null, 500, 100, 20]]), 3), [{ mount: '/u01', device: null, fstype: null, size_gb: 500, used_gb: 100, pct: 20 }]);
});
test('server writes: status, one filesystem (each value twice), drop the unreported, offline sweep', async () => {
  const c = fakeConn();
  const b = { sid: 3, st: 'OK', cpu: 5, mem: 10, megb: 1, mtgb: 8, l1: 0.1, l5: 0.2, l15: 0.3, dr: 20, du: null, up: '3 days' };
  await repo.upsertServerStatus(c, b);
  await repo.upsertFilesystem(c, 3, { mount: '/', device: 'd', fstype: 'xfs', size_gb: 50, used_gb: 10, pct: 20 });
  await repo.deleteFilesystemsNotReported(c, 3, [{ mount: '/' }, { mount: '/u01' }]);
  await repo.markServersOffline(c, 90);
  assert.deepEqual(c.calls[0], { sql: SQL.INGEST_TELEMETRY_MERGE_SERVER_STATUS, binds: b });
  assert.deepEqual(c.calls[1].binds, { sid: 3, mp: '/', dev: 'd', ft: 'xfs', sz: 50, ug: 10, up: 20, dev2: 'd', ft2: 'xfs', sz2: 50, ug2: 10, up2: 20 });
  assert.match(c.calls[2].sql, /mount_point NOT IN \(:m0,:m1\)/); assert.deepEqual(c.calls[2].binds, { sid: 3, m0: '/', m1: '/u01' });
  assert.deepEqual(c.calls[3], { sql: SQL.SWEEP_OFFLINE_UPDATE_SERVER_STATUS, binds: { secs: 90 } });
});
test('databases: full / base column sets, Data Guard flag, previous state', async () => {
  const base = SQL.CUR_DB_BASE_COLS, ext = SQL.CUR_DB_EXT_COLS;
  const full = fakeConn(() => ({ rows: [[...base.map((x) => x + '!'), ...ext.slice(0, 9).map((x) => x + '!'), 'ds', 'ca']] }));
  const o = await repo.dbStatusFull(full, 7);
  assert.equal(full.calls[0].sql, SQL.selectCurDb(base, ext)); assert.equal(o.db_name, 'db_name!'); assert.equal(o.down_since, 'ds'); assert.equal(o.collected_at, 'ca');
  const b = await repo.dbStatusBase(fakeConn(() => ({ rows: [[...base.map((x) => x + '?'), 'ca']] })), 7);
  assert.deepEqual(Object.keys(b), [...base, 'collected_at']);
  assert.equal(await repo.dbStatusFull(fakeConn(), 7), null);
  for (const [rows, want] of [[[[1]], true], [[['0']], false], [[[null]], null], [[], null]]) assert.equal(await repo.dbDgConfigured(one(SQL.LIST_CUR_DB_SELECT_DB_STATUS, rows), 7), want);
  assert.deepEqual(await repo.previousDbState(one(SQL.INGEST_ONE_DB_SELECT_DB_STATUS, [['OK', 'OPEN']]), 7), { status: 'OK', instance_status: 'OPEN' });
  assert.equal(await repo.previousDbState(fakeConn(), 7), null);
});
test('database writes: status, legacy status, Data Guard flag', async () => {
  const c = fakeConn();
  await repo.upsertDbStatus(c, { dbid: 7 }); await repo.upsertDbStatusLegacy(c, { dbid: 7, st: 'OK', istat: 'OPEN', om: null, ls: null, up: null });
  await repo.setDgConfigured(c, 7, true); await repo.setDgConfigured(c, 7, false);
  assert.deepEqual(c.calls.map((x) => x.sql), [SQL.INGEST_ONE_DB_MERGE_DB_STATUS, SQL.INGEST_ONE_DB_MERGE_DB_STATUS_2, SQL.INGEST_ONE_DB_UPDATE_DB_STATUS, SQL.INGEST_ONE_DB_UPDATE_DB_STATUS]);
  assert.deepEqual([c.calls[2].binds, c.calls[3].binds], [{ dg: 1, d: 7 }, { dg: 0, d: 7 }]);
});
test('PDBs: inventory mapping (seed flagged), upsert, drop unreported, clear', async () => {
  const c = one(SQL.LIST_CUR_PDBS_SELECT_PDB_STATUS, [['PDB$SEED', 2, 'READ ONLY', 'NO', null, 1, null, 't', null], ['APP', 3, 'READ WRITE', 'NO', 'x', 5, 'ENABLED', 't', '12']]);
  const p = await repo.pdbStatus(c, 7);
  assert.deepEqual(p.map((x) => [x.name, x.is_seed, x.registered_id]), [['PDB$SEED', true, null], ['APP', false, 12]]);
  const w = fakeConn();
  await repo.upsertPdbStatus(w, 7, { n: 'APP', cid: 3, om: 'READ WRITE', rs: 'NO', os: null, sz: 5, rec: null, extra: 'ignored' });
  await repo.deletePdbStatusNotReported(w, 7, ['APP']); await repo.clearPdbStatus(w, 7);
  assert.deepEqual(w.calls[0].binds, { d: 7, n: 'APP', cid: 3, om: 'READ WRITE', rs: 'NO', os: null, sz: 5, rec: null }, 'only the statement\'s binds');
  assert.deepEqual(w.calls[1].binds, { d: 7, p0: 'APP' }); assert.deepEqual(w.calls[2], { sql: SQL.INGEST_ONE_DB_DELETE_PDB_STATUS, binds: { d: 7 } });
});
test('tablespaces, capacity rows (one database or all), sessions', async () => {
  const row = [7, 'USERS', 'PERMANENT', 100, 50, 50, 'YES', 1, 'OK', '10:00:00'];
  const want = { db_id: 7, ts_name: 'USERS', ts_type: 'PERMANENT', size_mb: 100, used_mb: 50, used_pct: 50, autoextensible: 'YES', free_gb: 1, status: 'OK', collected_at: '10:00:00' };
  assert.deepEqual(await repo.tablespaces(one(SQL.LIST_CUR_TABLESPACES_SELECT_TABLESPACE_STATUS, [row]), 7), [want]);
  const c = fakeConn(() => ({ rows: [row] }));
  assert.deepEqual(await repo.capacityTablespaces(c, '7'), [want]); await repo.capacityTablespaces(c, undefined);
  assert.deepEqual([c.calls[0].sql, c.calls[0].binds, c.calls[1].sql, c.calls[1].binds], [SQL.CAPACITY_SELECT_TABLESPACE_STATUS_BY_DB, [7], SQL.CAPACITY_SELECT_TABLESPACE_STATUS_ALL, []]);
  assert.deepEqual(await repo.sessions(one(SQL.LIST_CUR_SESSIONS_SELECT_SESSION_STATUS, [[7, 40, 5, 35, 'OK', '10:00:00']]), 7), { db_id: 7, total_sessions: 40, active_sessions: 5, inactive_sessions: 35, status: 'OK', collected_at: '10:00:00' });
  assert.equal(await repo.sessions(fakeConn(), 7), null);
  const w = fakeConn(); await repo.upsertTablespaceStatus(w, { dbid: 7, tsn: 'USERS' });
  assert.deepEqual(w.calls[0], { sql: SQL.INGEST_ONE_DB_MERGE_TABLESPACE_STATUS, binds: { dbid: 7, tsn: 'USERS' } });
});
test('archivelog / RMAN current state and their writes', async () => {
  assert.deepEqual(await repo.archStatus(one(SQL.ARCH_HISTORY_SELECT_ARCH_STATUS, [[40, 20, 50, 300, 12, 5, 80, 18, T]]), 7),
    { fra_pct: 40, fra_used_gb: 20, fra_limit_gb: 50, arch_logs: 300, arch_gb: 12, not_backed_up: 5, switches_24h: 80, avg_interval_min: 18, collected_at: ISO });
  assert.deepEqual(await repo.rmanStatus(one(SQL.BACKUP_HISTORY_SELECT_RMAN_STATUS, [[12, 3.5, 0.5, 1, 0, 1, 'DB FULL', 'COMPLETED', null]]), 7),
    { jobs_90d: 12, db_ok_h: 3.5, arch_ok_h: 0.5, failed_7d: 1, warned_7d: 0, running: 1, last_type: 'DB FULL', last_status: 'COMPLETED', collected_at: null });
  assert.equal(await repo.archStatus(fakeConn(), 7), null); assert.equal(await repo.rmanStatus(fakeConn(), 7), null);
  const w = fakeConn(); await repo.upsertArchStatus(w, { d: 7 }); await repo.upsertRmanStatus(w, { d: 7 });
  assert.deepEqual(w.calls.map((x) => x.sql), [SQL.INGEST_ONE_DB_MERGE_ARCH_STATUS, SQL.INGEST_ONE_DB_MERGE_RMAN_STATUS]);
});
test('alert checks: tablespaces at the threshold, archivelog and RMAN rows by name', async () => {
  const t = one(SQL.BUILD_ALERTS_SELECT_TABLESPACE_STATUS, [[7, 'db7', 'DEV', 'h3', 'USERS', 96]]);
  assert.deepEqual(await repo.alertTablespaces(t, 85), [{ db_id: 7, name: 'db7', env: 'DEV', host: 'h3', ts: 'USERS', pct: 96 }]);
  assert.deepEqual(t.calls[0].binds, { w: 85 });
  const a = (await repo.alertArchStatus(one(SQL.BUILD_ALERTS_SELECT_ARCH_STATUS, [[7, 'db7', 'DEV', 'h3', 1, 90, 45, 50, 0, 1, 8, 80, 'PRIMARY']])))[0];
  assert.deepEqual([a.archiving, a.fra_pct, a.fra_used_gb, a.fra_limit_gb, a.unarchived_inactive, a.dest_errors, a.avg_interval_min, a.switches_24h, a.role], [1, 90, 45, 50, 0, 1, 8, 80, 'PRIMARY']);
  const r = (await repo.alertRmanStatus(one(SQL.BUILD_ALERTS_SELECT_RMAN_STATUS, [[7, 'db7', 'DEV', 'h3', 5, 40, null, 'DB FULL', 'FAILED', 2, null]])))[0];
  assert.deepEqual([r.jobs_90d, r.db_age_h, r.arch_age_h, r.last_type, r.last_status, r.last_age_h, r.role], [5, 40, null, 'DB FULL', 'FAILED', 2, null]);
});
test('overview reads: fullest filesystem per server, PDBs, top tablespaces', async () => {
  const m = await repo.fullestFilesystemByServer(one(SQL.FLEET_OVERVIEW_SELECT_FILESYSTEM_STATUS, [['3', 91]]));
  assert.ok(m instanceof Map); assert.equal(m.get(3), 91);
  assert.deepEqual(await repo.fleetPdbs(one(SQL.FLEET_OVERVIEW_SELECT_PDB_STATUS, [['7', 'APP', 'READ WRITE', 'NO', 5, null]])), [{ db_id: 7, name: 'APP', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 5, registered_id: null }]);
  assert.deepEqual(await repo.fleetTopTablespaces(one(SQL.FLEET_OVERVIEW_SELECT_TABLESPACE_STATUS, [['7', 'db7', 'USERS', 96, 100, 96, 0.1]])), [{ db_id: 7, db: 'db7', ts: 'USERS', used_pct: 96, size_mb: 100, used_mb: 96, free_gb: 0.1 }]);
});
test('collector freshness: latest per table, and reporting counts', async () => {
  const c = fakeConn(() => ({ rows: [['10:00:00', T]] }));
  assert.deepEqual(await repo.latestCollected(c, 'cur_db_status', 'db_id', '1'), { last: '10:00:00', at: ISO });
  assert.equal(c.calls[0].sql, SQL.selectLatestCollected('cur_db_status', 'db_id', 1));
  assert.deepEqual(await repo.latestCollected(fakeConn(() => ({ rows: [[null, null]] })), 'cur_db_status', 'db_id', 1), { last: null, at: null });
  const f = fakeConn(() => ({ rows: [[T, '4', '3']] }));
  assert.deepEqual(await repo.collectorFreshness(f, 'cur_server_status', 90), { last: ISO, total: 4, fresh: 3 });
  assert.equal(f.calls[0].sql, SQL.selectCollectorFreshness('cur_server_status', 90));
});
