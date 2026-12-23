// Unit tests for db/repositories/alr.js (Batch 54). Run: node --test test/repositories/alr.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/alr.js';
import * as SQL from '../../db/sql/alr.js';

const T = new Date('2026-11-26T10:00:00Z'), ISO = '2026-11-26T10:00:00.000Z';
const ROW = [5, 'tablespace:db:7:USERS', 'tablespace', 'warn', 'crit', 'DATABASE', '7', 'db7', 'h3', 'DEV', 'Tablespace USERS is 90% full', T, T, null, null, null, '2'];
const OBJ = { id: 5, key: 'tablespace:db:7:USERS', kind: 'tablespace', sev: 'warn', peak_sev: 'crit', entity_type: 'DATABASE', entity_id: 7, source: 'db7', host: 'h3', env: 'DEV',
  msg: 'Tablespace USERS is 90% full', first_seen: ISO, last_seen: ISO, clear_since: null, resolved_at: null, resolve_note: null, reopen_count: 2 };
const A = { key: 'k'.repeat(320), kind: 'tablespace', sev: 'crit', entity_type: 'DATABASE', entity_id: 7, source: 's'.repeat(250), host: 'h3', env: 'DEV', msg: 'm'.repeat(1200) };

test('listOpen / listRecentlyResolved / listResolved: statements, binds, mapping', async () => {
  const c = fakeConn(() => ({ rows: [ROW] }));
  assert.deepEqual(await repo.listOpen(c), [OBJ]);
  assert.deepEqual(await repo.listRecentlyResolved(c, 10), [OBJ]);
  assert.deepEqual(await repo.listResolved(c, 7), [OBJ]);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [[SQL.SELECT_OPEN_ALERTS, undefined], [SQL.SELECT_RECENTLY_RESOLVED, { m: 10 }], [SQL.SELECT_RESOLVED, { d: 7 }]]);
  const nulls = [6, 'cpu:srv:3', 'cpu', 'warn', 'warn', 'SERVER', null, null, null, null, null, null, null, T, T, 'cleared', null];
  const o = (await repo.listOpen(fakeConn(() => ({ rows: [nulls] }))))[0];
  assert.deepEqual([o.entity_id, o.first_seen, o.clear_since, o.resolved_at, o.resolve_note, o.reopen_count], [null, null, ISO, ISO, 'cleared', 0]);
});
test('insertOpen: peak = severity; text cut to the column sizes', async () => {
  const c = fakeConn();
  await repo.insertOpen(c, A);
  assert.equal(c.calls[0].sql, SQL.INSERT_ALERT);
  assert.deepEqual(c.calls[0].binds, { k: 'k'.repeat(300), kind: 'tablespace', sev: 'crit', peak: 'crit', et: 'DATABASE', eid: 7, src: 's'.repeat(200), host: 'h3', env: 'DEV', msg: 'm'.repeat(1000) });
});
test('touch / reopen: the same column set with the given peak', async () => {
  const c = fakeConn();
  await repo.touch(c, 5, { ...A, sev: 'warn', source: 'db7', msg: 'x', key: 'k' }, 'crit');
  await repo.reopen(c, 5, { ...A, sev: 'warn', source: 'db7', msg: 'x', key: 'k', env: null, host: undefined }, 'warn');
  assert.equal(c.calls[0].sql, SQL.UPDATE_ALERT_SEEN); assert.equal(c.calls[1].sql, SQL.UPDATE_ALERT_REOPEN);
  assert.deepEqual(c.calls[0].binds, { kind: 'tablespace', sev: 'warn', peak: 'crit', src: 'db7', host: 'h3', env: 'DEV', msg: 'x', id: 5 });
  assert.deepEqual(c.calls[1].binds, { kind: 'tablespace', sev: 'warn', peak: 'warn', src: 'db7', host: null, env: null, msg: 'x', id: 5 });
});
test('markClearing / resolveIfClear / resolveNow return the rows changed', async () => {
  const c = fakeConn((sql) => ({ rowsAffected: sql === SQL.UPDATE_ALERT_RESOLVE_IF_CLEAR ? 0 : 1 }));
  assert.equal(await repo.markClearing(c, 5), 1);
  assert.equal(await repo.resolveIfClear(c, 5, 2), 0, 'not clear long enough yet');
  assert.equal(await repo.resolveNow(c, 5, 'target_removed'), 1);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [[SQL.UPDATE_ALERT_CLEARING, { id: 5 }], [SQL.UPDATE_ALERT_RESOLVE_IF_CLEAR, { id: 5, m: 2 }], [SQL.UPDATE_ALERT_RESOLVE_NOW, { note: 'target_removed', id: 5 }]]);
  assert.equal(await repo.markClearing(fakeConn(() => ({ rowsAffected: undefined })), 5), 0);
});
test('the time comparisons are in SQL (never the hub clock) and the open index is respected', () => {
  assert.match(SQL.UPDATE_ALERT_RESOLVE_IF_CLEAR, /clear_since <= SYSTIMESTAMP - :m\/1440/);
  assert.match(SQL.SELECT_RECENTLY_RESOLVED, /resolved_at >= SYSTIMESTAMP - :m\/1440/);
  assert.match(SQL.UPDATE_ALERT_REOPEN, /WHERE id = :id AND resolved_at IS NOT NULL/);
  assert.match(SQL.UPDATE_ALERT_SEEN, /WHERE id = :id AND resolved_at IS NULL/);
});
test('errors (table missing before migration 047) go back to the caller', async () => {
  const c = fakeConn(() => { throw new Error('ORA-00942: table or view does not exist'); });
  await assert.rejects(repo.listOpen(c), /ORA-00942/); await assert.rejects(repo.insertOpen(c, A), /ORA-00942/);
});
