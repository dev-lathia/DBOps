// Unit tests for db/repositories/dg.js (Batch 72). Run: node --test test/repositories/dg.test.mjs
// The repository's `oracledb` import (bind constants only) gets a stand-in, as in act.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/dg.js');
const SQL = await import('../../db/sql/dg.js');

test('ensureGroup finds an existing group and touches it', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.FIND_GROUP, [[7]]]])));
  assert.deepEqual(await repo.ensureGroup(c, 123, 'PRODDB'), { groupId: 7, created: false });
  assert.deepEqual(c.calls[0].binds, { dbid: 123, n: 'PRODDB' }); assert.equal(c.calls[1].sql, SQL.TOUCH_GROUP);
});
test('ensureGroup creates a new group', async () => {
  const c = fakeConn((sql) => (sql === SQL.INSERT_GROUP ? { outBinds: { gid: [9] } } : { rows: [] }));
  assert.deepEqual(await repo.ensureGroup(c, 123, 'PRODDB'), { groupId: 9, created: true });
});
test('members, role changes and lookups map rows', async () => {
  const t = new Date('2026-12-03T10:00:00Z');
  const c = fakeConn(rowsFor(new Map([
    [SQL.GROUP_MEMBERS, [['PRODDB', 10, 'PRIMARY', null, t, t, null], ['PRODDB_DR', null, 'PHYSICAL STANDBY', 'PRODDB', t, t, t]]],
    [SQL.DATABASES_BY_UNIQUE_NAME, [[10, 'PRODDB', 'PRODDB', 'PROD']]],
    [SQL.GROUP_OF_DATABASE, [[7, 123, 'PRODDB', t]]]])));
  const m = await repo.groupMembers(c, 7);
  assert.equal(m[1].database_id, null); assert.equal(m[1].parent, 'PRODDB'); assert.equal(m[1].role_changed_at, t.toISOString());
  assert.deepEqual(await repo.databasesByUniqueName(c), { PRODDB: { id: 10, name: 'PRODDB', environment: 'PROD' } });
  assert.deepEqual(await repo.groupOfDatabase(c, 10), { group_id: 7, dbid: '123', db_name: 'PRODDB', updated_at: t.toISOString() });
});
test('updateMember / insertRoleChange binds', async () => {
  const c = fakeConn();
  await repo.updateMember(c, 7, { db_unique_name: 'PRODDB_DR', database_id: 11, role: 'PRIMARY', parent: null }, true);
  await repo.insertRoleChange(c, 7, { db_unique_name: 'PRODDB_DR', database_id: 11 }, 'PHYSICAL STANDBY', 'PRIMARY');
  assert.deepEqual(c.calls[0].binds, { d: 11, r: 'PRIMARY', p: null, chg: 1, g: 7, u: 'PRODDB_DR' });
  assert.deepEqual(c.calls[1].binds, { g: 7, u: 'PRODDB_DR', d: 11, o: 'PHYSICAL STANDBY', n: 'PRIMARY' });
});
