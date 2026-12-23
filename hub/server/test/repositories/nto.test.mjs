// Unit tests for db/repositories/nto.js (Batch 76). Run: node --test test/repositories/nto.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/nto.js');
const SQL = await import('../../db/sql/nto.js');
const T = new Date('2026-12-02T10:00:00Z');

test('groups come with their members; rules map flags', async () => {
  const c = fakeConn(rowsFor(new Map([
    [SQL.SELECT_GROUPS, [[7, 'PROD DBAs', null, 'axar', T, null, null]]],
    [SQL.SELECT_MEMBERS, [[7, 'EMAIL', 'a@x.com', null], [7, 'DEST', null, 5], [9, 'EMAIL', 'orphan@x.com', null]]],
    [SQL.SELECT_RULES, [[1, 10, 'PROD critical', 1, 'PROD', 'crit', 'ANY', '7,8', 'EMAIL,GCHAT', 1, 0, 1, 30, 4, 'axar', T, null, null]]],
  ])));
  const g = await repo.groups(c);
  assert.equal(g.length, 1); assert.deepEqual(g[0].members, [{ member_type: 'EMAIL', email: 'a@x.com', dest_id: null }, { member_type: 'DEST', email: null, dest_id: 5 }]);
  const r = (await repo.rules(c))[0];
  assert.equal(r.active, true); assert.equal(r.on_worse, false); assert.equal(r.remind_min, 30); assert.deepEqual(r.group_ids, [7, 8]);
});
test('insertGroup writes the members; state round-trip binds', async () => {
  const c = fakeConn((sql) => (sql === SQL.INSERT_GROUP ? { outBinds: { id: [12] } } : { rows: [] }));
  assert.equal(await repo.insertGroup(c, { name: 'g', note: '', emails: ['a@x.com'], dest_ids: [5] }, 'axar'), 12);
  const mem = c.calls.filter((x) => x.sql === SQL.INSERT_MEMBER).map((x) => x.binds);
  assert.deepEqual(mem, [{ g: 12, t: 'EMAIL', e: 'a@x.com', d: null }, { g: 12, t: 'DEST', e: null, d: 5 }]);
  const c2 = fakeConn(); await repo.saveState(c2, { alert_id: 100, sent_sev: 'crit', raised_sent: 1, resolved_sent: 0, reopen_seen: 2, reminders: 1, last_sent_at: T.toISOString() });
  const b = c2.calls[0].binds; assert.equal(b.id, 100); assert.equal(b.id2, 100); assert.equal(b.rs, 1); assert.equal(b.ro2, 2); assert.ok(b.ls instanceof Date);
});
test('delivery log: status from ok, error only when failed, filter binds', async () => {
  const c = fakeConn();
  await repo.logDelivery(c, { event: 'raise', alert_id: 1, rule_id: 2, channel: 'EMAIL', target: 'a@x.com', ok: true, error: 'ignored', title: 't' });
  assert.equal(c.calls[0].binds.st, 'SENT'); assert.equal(c.calls[0].binds.er, null);
  await repo.deliveries(c, 7, 'bogus'); assert.deepEqual(c.calls[1].binds, { d: 7, st: null, st2: null });
});
