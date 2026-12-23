// Unit tests for db/repositories/mnt.js (Batch 75). Run: node --test test/repositories/mnt.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/mnt.js');
const SQL = await import('../../db/sql/mnt.js');

const T1 = new Date('2026-12-06T01:00:00Z'), T2 = new Date('2026-12-06T03:00:00Z');
test('windows map rows (status defaults to CONFIRMED)', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_WINDOWS, [[1, 'DATABASE', 10, null, 'OS patch', T1, T2, 'NONE', null, null, 'PLAN', 'axar', T1, null, null, 'TENTATIVE', null, null], [2, 'ENVIRONMENT', null, 'TEST', 'r', T1, T2, 'WEEKLY', 'SUN', null, 'PLAN', null, T1, null, null, null, null, null]]]])));
  const w = await repo.windows(c, 400);
  assert.deepEqual(c.calls[0].binds, { d: 400, d2: 400 });
  assert.equal(w[0].status, 'TENTATIVE'); assert.equal(w[0].starts_at, T1.toISOString()); assert.equal(w[1].status, 'CONFIRMED'); assert.equal(w[1].recur_days, 'SUN');
});
test('insertWindow binds status and returns the id', async () => {
  const c = fakeConn((sql) => (sql === SQL.INSERT_WINDOW ? { outBinds: { id: [42] } } : { rows: [] }));
  const id = await repo.insertWindow(c, { scope_type: 'DATABASE', scope_id: 10, environment: null, reason: 'r', starts_at: T1, ends_at: T2, status: 'TENTATIVE' }, 'PLAN', 'axar');
  assert.equal(id, 42); const b = c.calls[0].binds; assert.equal(b.stat, 'TENTATIVE'); assert.equal(b.stat2, 'TENTATIVE'); assert.equal(b.src, 'PLAN'); assert.equal(b.rc, 'NONE');
});
test('confirm / end / targets', async () => {
  const c = fakeConn((sql) => (sql === SQL.DATABASE_TARGETS ? { rows: [[10, 4, 'PROD']] } : sql === SQL.SERVER_TARGETS ? { rows: [[4, 'PROD']] } : { rowsAffected: 1 }));
  assert.equal(await repo.confirmWindow(c, 1, 'axar'), 1); assert.equal(await repo.endWindow(c, 1, 'axar'), 1);
  assert.deepEqual(await repo.targets(c), { db: { 10: { server_id: 4, env: 'PROD' } }, srv: { 4: { env: 'PROD' } } });
});
