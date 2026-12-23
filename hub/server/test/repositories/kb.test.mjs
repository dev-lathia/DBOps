// Unit tests for db/repositories/kb.js and intel.js (Batch 79). Run: node --test test/repositories/kb.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const kb = await import('../../db/repositories/kb.js');
const intel = await import('../../db/repositories/intel.js');
const SQL = await import('../../db/sql/kb.js');
const ISQL = await import('../../db/sql/intel.js');
const T = new Date('2026-12-05T10:00:00Z');

test('runbooks are read with the CLOB as text', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_RUNBOOKS, [[1, 'fra', null, 'FRA', '1. go', 'ann', T], [2, 'fra', 'PROD', 'FRA prod', null, null, null]]]])));
  const r = await kb.runbooks(c);
  assert.deepEqual(r[0], { id: 1, kind: 'fra', environment: null, title: 'FRA', body: '1. go', updated_by: 'ann', updated_at: T.toISOString() });
  assert.equal(r[1].body, ''); assert.equal(r[1].environment, 'PROD');
  assert.deepEqual(c.calls[0].opts, { fetchInfo: { BODY: { type: 2001 } } });
});

test('save = update, else insert; always one history row', async () => {
  const upd = fakeConn((sql) => (sql === SQL.UPDATE_RUNBOOK ? { rowsAffected: 1 } : {}));
  assert.equal(await kb.saveRunbook(upd, { kind: 'fra', environment: null, title: 'FRA', body: '1. go' }, 'ann'), 'updated');
  assert.deepEqual(upd.calls.map((x) => x.sql), [SQL.UPDATE_RUNBOOK, SQL.INSERT_RUNBOOK_HIST]);
  assert.deepEqual(upd.calls[1].binds, { k: 'fra', e: null, a: 'SAVE', t: 'FRA', b: '1. go', u: 'ann' });
  const ins = fakeConn(() => ({ rowsAffected: 0 }));
  assert.equal(await kb.saveRunbook(ins, { kind: 'fra', environment: 'PROD', title: 'x'.repeat(200), body: 'b' }, 'bob'), 'created');
  assert.deepEqual(ins.calls.map((x) => x.sql), [SQL.UPDATE_RUNBOOK, SQL.INSERT_RUNBOOK, SQL.INSERT_RUNBOOK_HIST]);
  assert.equal(ins.calls[1].binds.t.length, 120); assert.equal(ins.calls[1].binds.e, 'PROD');
});

test('delete writes history only when a row went', async () => {
  const gone = fakeConn((sql) => (sql === SQL.DELETE_RUNBOOK ? { rowsAffected: 1 } : {}));
  assert.equal(await kb.deleteRunbook(gone, 'fra', 'PROD', 'ann'), 1);
  assert.deepEqual(gone.calls[1].binds, { k: 'fra', e: 'PROD', a: 'DELETE', t: null, b: null, u: 'ann' });
  const none = fakeConn();
  assert.equal(await kb.deleteRunbook(none, 'fra', null, 'ann'), 0); assert.equal(none.calls.length, 1);
});

test('fixes: written from the alert row, read with "same target" first', async () => {
  const c = fakeConn();
  await kb.addFix(c, { id: 42, kind: 'disk', entity_type: 'SERVER', entity_id: 7, env: 'PROD', source: 'db-srv-07', msg: 'Filesystem /u01 at 96%' }, { text: 'extended /u01', script: null }, 'ann');
  assert.deepEqual(c.calls[0].binds, { aid: 42, k: 'disk', et: 'SERVER', eid: 7, env: 'PROD', src: 'db-srv-07', msg: 'Filesystem /u01 at 96%', tx: 'extended /u01', sc: null, u: 'ann' });
  const r = fakeConn(rowsFor(new Map([[SQL.SELECT_FIXES_FOR, [[3, 40, 'disk', 'SERVER', 7, 'PROD', 'db-srv-07', 'm', 'cleaned traces', '$ adrci', 'bob', T, 1], [4, null, 'disk', 'SERVER', 8, null, null, null, 'x', null, null, T, 0]]]])));
  const f = await kb.fixesFor(r, 'disk', 'SERVER', 7);
  assert.deepEqual(r.calls[0].binds, { et: 'SERVER', eid: 7, k: 'disk' });
  assert.equal(f[0].same_target, true); assert.equal(f[0].text, 'cleaned traces'); assert.equal(f[0].script, '$ adrci'); assert.equal(f[0].by, 'bob');
  assert.equal(f[1].same_target, false); assert.equal(f[1].alert_id, null);
  const n = fakeConn(rowsFor(new Map([[SQL.SELECT_FIX_COUNTS, [['disk', 3, T]]]])));
  assert.deepEqual(await kb.fixCounts(n), { disk: { n: 3, last_at: T.toISOString() } });
});

test('intel: own space, the clean-up job and its log', async () => {
  const c = fakeConn(rowsFor(new Map([
    [ISQL.SELECT_DBOPS_SPACE, [['DBOPS_DATA', 900, 1000, 90, 'tablespace'], ['SEGS', 5, null, null, 'segments']]],
    [ISQL.SELECT_MAINT_JOB, [['DBOPS_MAINT_HOURLY', 'TRUE', 'SCHEDULED', T, T, 0, 'SUCCEEDED']]],
    [ISQL.MAINT_LOG_LAST, [[T]]], [ISQL.MAINT_LOG_FAILED, [['PURGE', 'MET_SERVER_RAW', 'ORA-01652']]],
  ])));
  assert.deepEqual(await intel.dbopsSpace(c), [{ tablespace_name: 'DBOPS_DATA', used_mb: 900, max_mb: 1000, used_pct: 90, basis: 'tablespace' }, { tablespace_name: 'SEGS', used_mb: 5, max_mb: null, used_pct: null, basis: 'segments' }]);
  assert.equal((await intel.maintJob(c)).last_status, 'SUCCEEDED');
  assert.deepEqual(await intel.maintLog(c), { last_at: T.toISOString(), failed: [{ step: 'PURGE', table_name: 'MET_SERVER_RAW', message: 'ORA-01652' }] });
  assert.equal(await intel.maintJob(fakeConn()), null);
  assert.deepEqual(await intel.maintLog(fakeConn()), { last_at: null, failed: [] });
});

test('intel: capacity rows keep the current used % for the forecast', async () => {
  const c = fakeConn(() => ({ rows: [[3, 'USERS', 81.5, 2, 10, 30, 1.2, T]] }));
  assert.deepEqual(await intel.capacityAll(c), [{ database_id: 3, tablespace_name: 'USERS', avg_used_pct: 81.5, hist_days: 30, growth_pct_per_day: 1.2, predicted_full_date: T.toISOString() }]);
});
