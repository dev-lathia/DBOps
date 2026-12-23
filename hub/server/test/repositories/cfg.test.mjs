// Unit tests for db/repositories/cfg.js (code reform D3c3, Batch 52). Run: node --test test/repositories/cfg.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/cfg.js';
import * as SQL from '../../db/sql/cfg.js';

test('readCredentialPolicy maps the row and normalises AUTO_ROTATE_ENVS', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.LOAD_POLICY_SELECT_CREDENTIAL_POLICY, [[180, '150', 14, ' dev, Test ,,rnd ', 1]]]])));
  assert.deepEqual(await repo.readCredentialPolicy(c), { expiry_days: 180, rotate_after_days: 150, warn_days: 14, auto_envs: ['DEV', 'TEST', 'RND'], prod_requires_approval: true });
  assert.equal(c.calls.length, 1); assert.equal(c.calls[0].sql, SQL.LOAD_POLICY_SELECT_CREDENTIAL_POLICY); assert.equal(c.calls[0].binds, undefined);
});
test('readCredentialPolicy: no row -> null; NULL envs -> []; approval 0 -> false', async () => {
  assert.equal(await repo.readCredentialPolicy(fakeConn()), null);
  const c = fakeConn(rowsFor(new Map([[SQL.LOAD_POLICY_SELECT_CREDENTIAL_POLICY, [[90, 60, 7, null, 0]]]])));
  assert.deepEqual(await repo.readCredentialPolicy(c), { expiry_days: 90, rotate_after_days: 60, warn_days: 7, auto_envs: [], prod_requires_approval: false });
});
test('readCredentialPolicy passes database errors back (the caller falls back to its defaults)', async () => {
  const c = fakeConn(() => { throw new Error('ORA-00942: table or view does not exist'); });
  await assert.rejects(repo.readCredentialPolicy(c), /ORA-00942/);
});
test('readWarnDays: value, NULL, no row', async () => {
  const one = (rows) => fakeConn(rowsFor(new Map([[SQL.BUILD_ALERTS_SELECT_CREDENTIAL_POLICY, rows]])));
  assert.equal(await repo.readWarnDays(one([['21']])), 21);
  assert.equal(await repo.readWarnDays(one([[null]])), null);
  assert.equal(await repo.readWarnDays(one([])), null);
});
test('readRotationDays: value, no row', async () => {
  const one = (rows) => fakeConn(rowsFor(new Map([[SQL.SAVE_DB_ACCOUNTS_SELECT_CREDENTIAL_POLICY, rows]])));
  assert.deepEqual(await repo.readRotationDays(one([[180, 150]])), { expiry_days: 180, rotate_after_days: 150 });
  assert.equal(await repo.readRotationDays(one([])), null);
});
test('listActiveBuckets: label falls back to the bucket name', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.LIST_ATP_BUCKETS_SELECT_ATP_BUCKETS, [['3', 'exports', 'Exports'], [4, 'logs', null]]]])));
  assert.deepEqual(await repo.listActiveBuckets(c), [{ id: 3, bucket: 'exports', label: 'Exports' }, { id: 4, bucket: 'logs', label: 'logs' }]);
});
test('getActiveBucket binds :id and maps the row; unknown -> null', async () => {
  const row = [4, 'logs', '', 'https://objectstorage.example/n/x/b/logs/o', 'OBJ_CRED'];
  const c = fakeConn(rowsFor(new Map([[SQL.READ_ATP_BUCKET_SELECT_ATP_BUCKETS, [row]]])));
  assert.deepEqual(await repo.getActiveBucket(c, 4), { id: 4, name: 'logs', label: 'logs', location_uri: row[3], credential_name: 'OBJ_CRED' });
  assert.deepEqual(c.calls[0].binds, { id: 4 });
  assert.equal(await repo.getActiveBucket(fakeConn(), 9), null);
});
test('listActiveBucketsFull maps every row the same way', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.READ_ATP_BUCKETS_ALL_SELECT_ATP_BUCKETS, [[1, 'a', 'A', 'u1', 'c1'], [2, 'b', null, 'u2', 'c2']]]])));
  assert.deepEqual(await repo.listActiveBucketsFull(c), [
    { id: 1, name: 'a', label: 'A', location_uri: 'u1', credential_name: 'c1' }, { id: 2, name: 'b', label: 'b', location_uri: 'u2', credential_name: 'c2' }]);
});
test('readCollectorSchedule keys by collector, enabled is 1/0, time as ISO', async () => {
  const at = new Date('2026-11-01T10:00:00Z');
  const c = fakeConn(rowsFor(new Map([[SQL.LOAD_SCHEDULE_SELECT_COLLECTOR_SCHEDULE, [['os', '30', 1, at, 'admin'], ['db', 60, 0, null, null]]]])));
  assert.deepEqual(await repo.readCollectorSchedule(c), {
    os: { interval: 30, enabled: true, updated_at: '2026-11-01T10:00:00.000Z', updated_by: 'admin' },
    db: { interval: 60, enabled: false, updated_at: null, updated_by: null } });
});
test('alert thresholds (Batch 54): read maps overrides; upsert binds twice; delete', async () => {
  const at = new Date('2026-11-26T10:00:00Z');
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_ALERT_THRESHOLDS, [['ts_warn_pct', '80', at, 'ann'], ['cpu_warn_pct', 95, null, null]]]])));
  assert.deepEqual(await repo.readAlertThresholds(c), { ts_warn_pct: { value: 80, updated_at: '2026-11-26T10:00:00.000Z', updated_by: 'ann' }, cpu_warn_pct: { value: 95, updated_at: null, updated_by: null } });
  await repo.upsertAlertThreshold(c, 'ts_warn_pct', 82, 'bob');
  await repo.deleteAlertThreshold(c, 'cpu_warn_pct');
  assert.deepEqual(c.calls.slice(1).map((x) => [x.sql, x.binds]), [
    [SQL.MERGE_ALERT_THRESHOLD, { k: 'ts_warn_pct', v: 82, byu: 'bob', k2: 'ts_warn_pct', v2: 82, byu2: 'bob' }], [SQL.DELETE_ALERT_THRESHOLD, { k: 'cpu_warn_pct' }]]);
});
test('upsertCollector sends each value twice (MATCHED and NOT MATCHED branches)', async () => {
  const c = fakeConn();
  await repo.upsertCollector(c, { key: 'os', interval: 45, enabled: 0, by: 'ann' });
  assert.equal(c.calls[0].sql, SQL.SET_COLLECTOR_MERGE_COLLECTOR_SCHEDULE);
  assert.deepEqual(c.calls[0].binds, { k: 'os', iv: 45, en: 0, byu: 'ann', k2: 'os', iv2: 45, en2: 0, byu2: 'ann' });
  assert.equal(c.calls.length, 1, 'the repository never commits');
});
