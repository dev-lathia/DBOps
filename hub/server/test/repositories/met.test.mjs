// Unit tests for db/repositories/met.js (code reform D3c3, Batch 53). Run: node --test test/repositories/met.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/met.js';
import * as SQL from '../../db/sql/met.js';

const AT = new Date('2026-11-10T10:00:00Z'), ISO = '2026-11-10T10:00:00.000Z';
const one = async (fn, sql, binds) => { const c = fakeConn(); await fn(c); assert.equal(c.calls.length, 1); assert.equal(c.calls[0].sql, sql); assert.deepEqual(c.calls[0].binds, binds); };

test('the sample writes: statement and binds (names as in the statements)', async () => {
  await one((c) => repo.insertServerSample(c, { serverId: 3, cpu: 5, mem: 10, diskRoot: 20, diskU01: null, load1: 0.1, load5: 0.2, load15: 0.3 }),
    SQL.INGEST_TELEMETRY_INSERT_SERVER_RAW, { sid: 3, cpu: 5, mem: 10, dr: 20, du: null, l1: 0.1, l5: 0.2, l15: 0.3 });
  await one((c) => repo.insertDbSample(c, { databaseId: 7, status: 'OPEN', openMode: null }), SQL.INGEST_ONE_DB_INSERT_DB_RAW, { dbid: 7, st: 'OPEN', om: null });
  await one((c) => repo.insertTablespaceSample(c, { databaseId: 7, name: 'USERS', usedPct: 50, freeGb: 1.3, totalGb: 2 }),
    SQL.INGEST_ONE_DB_INSERT_TABLESPACE_RAW, { dbid: 7, tsn: 'USERS', pct: 50, fgb: 1.3, tgb: 2 });
  await one((c) => repo.insertArchSample(c, { databaseId: 7, fraPct: 40, fraUsedGb: 20, archLogs: 300, archGb: 12, switches24h: 80 }),
    SQL.INGEST_ONE_DB_INSERT_ARCH_RAW, { d: 7, pct: 40, used: 20, al: 300, ag: 12, sw: 80 });
  await one((c) => repo.trimArchSamples(c, 7), SQL.INGEST_ONE_DB_DELETE_ARCH_RAW, { d: 7 });
});
test('RMAN jobs: upsert binds; the trim binds the cut-off as a Date (never computed in SQL)', async () => {
  await one((c) => repo.upsertRmanJob(c, { databaseId: 7, sessionKey: 101, type: 'DB FULL', status: 'COMPLETED', startAgeH: 4, elapsedS: 600, inputGb: 10, outputGb: 2, device: 'DISK' }),
    SQL.INGEST_ONE_DB_MERGE_RMAN_JOBS, { d: 7, k: 101, ty: 'DB FULL', st: 'COMPLETED', sa: 4, el: 600, ig: 10, og: 2, dv: 'DISK' });
  const cutoff = new Date('2025-11-26T00:00:00Z');
  await one((c) => repo.trimRmanJobs(c, 7, cutoff), SQL.INGEST_ONE_DB_DELETE_RMAN_JOBS, { d: 7, cutoff });
});
test('transitions: database state, Data Guard role; the Alerts history mapping', async () => {
  await one((c) => repo.insertDbTransition(c, { databaseId: 7, from: 'OPEN', to: 'MOUNTED', detail: null }), SQL.INGEST_ONE_DB_INSERT_STATUS_TRANSITIONS, { id: 7, f: 'OPEN', t: 'MOUNTED', d: null });
  await one((c) => repo.insertDgRoleTransition(c, { databaseId: 8, name: 'db8', from: 'PRIMARY', to: 'PHYSICAL STANDBY' }), SQL.READ_DG_GROUP_INSERT_STATUS_TRANSITIONS, { id: 8, nm: 'db8', f: 'PRIMARY', t: 'PHYSICAL STANDBY' });
  const c = fakeConn(rowsFor(new Map([[SQL.LIST_ALERTS_SELECT_STATUS_TRANSITIONS, [['DATABASE', '7', 'db7', 'OPEN', 'MOUNTED', 'x', AT], ['SERVER', 3, 'h3', 'OK', 'OFFLINE', null, null]]]])));
  assert.deepEqual(await repo.listRecentTransitions(c), [
    { entity_type: 'DATABASE', entity_id: 7, name: 'db7', from: 'OPEN', to: 'MOUNTED', detail: 'x', at: ISO },
    { entity_type: 'SERVER', entity_id: 3, name: 'h3', from: 'OK', to: 'OFFLINE', detail: null, at: null }]);
});
test('archHistory / rmanJobHistory: binds and mapping (values kept as the database returns them)', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.ARCH_HISTORY_SELECT_ARCH_RAW, [[AT, 40, 20, 300, 12, 80], [null, null, null, null, null, null]]],
    [SQL.BACKUP_HISTORY_SELECT_RMAN_JOBS, [[101, 'DB FULL', 'COMPLETED', AT, 600, 10, 2]]]])));
  assert.deepEqual(await repo.archHistory(c, 7, 30), [{ t: ISO, fra_pct: 40, fra_used_gb: 20, arch_logs: 300, arch_gb: 12, switches_24h: 80 },
    { t: null, fra_pct: null, fra_used_gb: null, arch_logs: null, arch_gb: null, switches_24h: null }]);
  assert.deepEqual(c.calls[0].binds, { d: 7, n: 30 });
  assert.deepEqual(await repo.rmanJobHistory(c, 7, 90), [{ session_key: 101, type: 'DB FULL', status: 'COMPLETED', start: ISO, elapsed_s: 600, input_gb: 10, output_gb: 2 }]);
  assert.deepEqual(c.calls[1].binds, { d: 7, n: 90 });
});
test('capacityGrowth: the view, for one database (positional :id) or all; mapping', async () => {
  const rows = [[7, 'USERS', 50, 1.5, 3, '45', '0.25', new Date('2027-03-01T00:00:00Z')], [7, 'TEMP', 0, 0, 0, 0, null, null]];
  const c = fakeConn(() => ({ rows }));
  const want = [{ database_id: 7, tablespace_name: 'USERS', hist_days: 45, growth_pct_per_day: 0.25, predicted_full_date: '2027-03-01' },
    { database_id: 7, tablespace_name: 'TEMP', hist_days: null, growth_pct_per_day: null, predicted_full_date: null }];
  assert.deepEqual(await repo.capacityGrowth(c, '7'), want);
  assert.equal(c.calls[0].sql, SQL.selectCapacityGrowthView(true)); assert.deepEqual(c.calls[0].binds, [7]);
  await repo.capacityGrowth(c, undefined);
  assert.equal(c.calls[1].sql, SQL.selectCapacityGrowthView(false)); assert.deepEqual(c.calls[1].binds, []);
  assert.deepEqual(await repo.capacityGrowth(fakeConn(() => ({ rows: undefined })), 7), []);
});
test('capacityGrowthDailyMv: the old MV, same mapping; the view\'s error goes back to the caller', async () => {
  const c = fakeConn(() => ({ rows: [[8, 'SYSAUX', 75, 0.2, 1, 9, 0, null]] }));
  assert.deepEqual(await repo.capacityGrowthDailyMv(c, 8), [{ database_id: 8, tablespace_name: 'SYSAUX', hist_days: 9, growth_pct_per_day: 0, predicted_full_date: null }]);
  assert.equal(c.calls[0].sql, SQL.CAPACITY_SELECT_DAILY_MV_BY_DB); assert.deepEqual(c.calls[0].binds, [8]);
  await repo.capacityGrowthDailyMv(c, null); assert.equal(c.calls[1].sql, SQL.CAPACITY_SELECT_DAILY_MV_ALL);
  await assert.rejects(repo.capacityGrowth(fakeConn(() => { throw new Error('ORA-00942: table or view does not exist'); }), 7), /ORA-00942/);
});
