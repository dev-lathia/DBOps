// Unit tests for the Batch 71 additions to db/repositories/cfg.js. Run: node --test test/repositories/cfg71.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/cfg.js';
import * as SQL from '../../db/sql/cfg.js';

test('readThresholdEnv groups overrides by environment', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_THRESHOLD_ENV, [['ts_warn_pct', 'prod', 80, null, 'axar'], ['ts_crit_pct', 'PROD', 90, null, null], ['cpu_warn_pct', 'DEV', 95, null, null]]]])));
  const o = await repo.readThresholdEnv(c);
  assert.deepEqual(Object.keys(o).sort(), ['DEV', 'PROD']);
  assert.equal(o.PROD.ts_warn_pct.value, 80); assert.equal(o.PROD.ts_warn_pct.updated_by, 'axar'); assert.equal(o.DEV.cpu_warn_pct.value, 95);
});
test('upsert / delete send the right binds', async () => {
  const c = fakeConn();
  await repo.upsertThresholdEnv(c, 'ts_warn_pct', 'PROD', 80, 'me');
  await repo.deleteThresholdEnv(c, 'ts_warn_pct', 'PROD');
  assert.equal(c.calls[0].sql, SQL.MERGE_THRESHOLD_ENV); assert.deepEqual(c.calls[0].binds, { k: 'ts_warn_pct', e: 'PROD', v: 80, byu: 'me', k2: 'ts_warn_pct', e2: 'PROD', v2: 80, byu2: 'me' });
  assert.equal(c.calls[1].sql, SQL.DELETE_THRESHOLD_ENV); assert.deepEqual(c.calls[1].binds, { k: 'ts_warn_pct', e: 'PROD' });
});
test('readRetention joins rules, space and last run', async () => {
  const c = fakeConn(rowsFor(new Map([
    [SQL.SELECT_RETENTION, [['MET_DB_RAW', 'PURGE', 'METRIC_TIME', 14, 1, 'raw', null], ['ACT_RUN_LOG', 'TRIM_READ_OUTPUT', 'FINISHED_AT', 30, 0, null, null]]],
    [SQL.SELECT_RETENTION_SPACE, [['MET_DB_RAW', 120.5, 994000]]],
    [SQL.SELECT_RETENTION_LAST_RUN, [['MET_DB_RAW', 'PURGE', new Date('2026-12-03T10:00:00Z'), 5000]]]])));
  const r = await repo.readRetention(c);
  assert.equal(r.length, 2);
  assert.deepEqual({ t: r[0].table, kd: r[0].keep_days, a: r[0].active, mb: r[0].size_mb, n: r[0].num_rows, rows: r[0].rows_7d }, { t: 'MET_DB_RAW', kd: 14, a: true, mb: 120.5, n: 994000, rows: 5000 });
  assert.equal(r[1].active, false); assert.equal(r[1].size_mb, null); assert.equal(r[1].last_run_at, null); assert.equal(r[1].space_known, true);
});
test('readRetention works before migration 048 (no space view)', async () => {
  const c = fakeConn((sql) => { if (sql === SQL.SELECT_RETENTION_SPACE) throw new Error('ORA-00942: table or view does not exist'); return { rows: sql === SQL.SELECT_RETENTION ? [['AUDIT_EVENTS', 'PURGE', 'EVENT_AT', 730, 1, null, null]] : [] }; });
  const r = await repo.readRetention(c);
  assert.equal(r[0].space_known, false); assert.equal(r[0].keep_days, 730);
});
test('updateRetention binds and returns rows affected', async () => {
  const c = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.updateRetention(c, 'AUDIT_EVENTS', 'PURGE', 1000, true), 1);
  assert.deepEqual(c.calls[0].binds, { d: 1000, a: 1, t: 'AUDIT_EVENTS', ac: 'PURGE' });
});
