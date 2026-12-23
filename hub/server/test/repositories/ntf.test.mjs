// Unit tests for db/repositories/ntf.js (code reform D3c3, Batch 52). Run: node --test test/repositories/ntf.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/ntf.js';
import * as SQL from '../../db/sql/ntf.js';

test('visibility: no environments -> nothing; ALL with/without manage.users; a list -> IN binds', () => {
  assert.deepEqual(repo.visibility(null), { sql: '1 = 0', binds: {} });
  assert.deepEqual(repo.visibility({ envs: [] }), { sql: '1 = 0', binds: {} });
  assert.deepEqual(repo.visibility({ envs: ['ALL'], perms: ['manage.users'] }), { sql: '1 = 1', binds: {} });
  assert.deepEqual(repo.visibility({ envs: ['ALL'] }), { sql: 'environment IS NOT NULL', binds: {} });
  assert.deepEqual(repo.visibility({ envs: ['DEV', 'TEST'], perms: ['manage.users'] }),
    { sql: '(environment IN (:ve0,:ve1) OR environment IS NULL)', binds: { ve0: 'DEV', ve1: 'TEST' } });
  assert.deepEqual(repo.visibility({ envs: ['DEV'], perms: [] }), { sql: '(environment IN (:ve0))', binds: { ve0: 'DEV' } });
});
test('hasRecent binds the key (cut to 200) and the window', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.EMIT_NOTIFICATION_SELECT_NOTIFICATIONS, [[1]]]])));
  assert.equal(await repo.hasRecent(c, 'k'.repeat(250), 120), true);
  assert.deepEqual(c.calls[0].binds, { k: 'k'.repeat(200), s: 120 });
  assert.equal(await repo.hasRecent(fakeConn(), 'x', 300), false);
});
test('insert: defaults, column sizes, numbers and NULLs', async () => {
  const c = fakeConn();
  await repo.insert(c, { title: 't'.repeat(300), message: 'm'.repeat(1200), serverId: '3', dedupeKey: 'srv-down-3' }, 'crit');
  assert.equal(c.calls[0].sql, SQL.EMIT_NOTIFICATION_INSERT_NOTIFICATIONS);
  assert.deepEqual(c.calls[0].binds, { sev: 'crit', cat: 'system', t: 't'.repeat(200), m: 'm'.repeat(1000), env: null, sid: 3, did: null, auid: null, dk: 'srv-down-3' });
  const c2 = fakeConn();
  await repo.insert(c2, { category: 'c'.repeat(40), title: 'x', env: 'PROD', databaseId: 7, actorUserId: 1 }, 'info');
  assert.deepEqual(c2.calls[0].binds, { sev: 'info', cat: 'c'.repeat(32), t: 'x', m: null, env: 'PROD', sid: null, did: 7, auid: 1, dk: null });
});
test('lastSeenId: stored value, or 0', async () => {
  assert.equal(await repo.lastSeenId(fakeConn(rowsFor(new Map([[SQL.LIST_NOTIFICATIONS_SELECT_STATE, [['42']]]]))), 5), 42);
  const c = fakeConn(); assert.equal(await repo.lastSeenId(c, 5), 0); assert.deepEqual(c.calls[0].binds, { u: 5 });
});
test('listVisible: WHERE from visibility, severity bind only when given, rows mapped', async () => {
  const vis = repo.visibility({ envs: ['DEV'], perms: [] });
  const at = new Date('2026-11-02T08:00:00Z');
  const c = fakeConn(() => ({ rows: [[9, at, 'crit', 'server', 'Server offline: h3', 'No heartbeat', 'DEV', '3', null]] }));
  const items = await repo.listVisible(c, vis, { limit: 10, severity: 'crit' });
  assert.equal(c.calls[0].sql, SQL.selectNotifications(vis, true));
  assert.match(c.calls[0].sql, /WHERE \(environment IN \(:ve0\)\) AND severity = :sv ORDER BY/);
  assert.deepEqual(c.calls[0].binds, { ve0: 'DEV', n: 10, sv: 'crit' });
  assert.deepEqual(items, [{ id: 9, at: '2026-11-02T08:00:00.000Z', severity: 'crit', category: 'server', title: 'Server offline: h3', message: 'No heartbeat', env: 'DEV', serverId: 3, databaseId: null }]);
  const c2 = fakeConn();
  await repo.listVisible(c2, vis, { limit: 50, severity: null });
  assert.equal(c2.calls[0].sql, SQL.selectNotifications(vis, false));
  assert.deepEqual(c2.calls[0].binds, { ve0: 'DEV', n: 50 });
});
test('countUnread binds the visibility and :seen', async () => {
  const vis = repo.visibility({ envs: ['ALL'], perms: ['manage.users'] });
  const c = fakeConn(() => ({ rows: [['4']] }));
  assert.equal(await repo.countUnread(c, vis, 17), 4);
  assert.equal(c.calls[0].sql, SQL.countUnreadNotifications(vis));
  assert.deepEqual(c.calls[0].binds, { seen: 17 });
});
test('markAllRead and purgeExpired: statement, binds, count; never commit', async () => {
  const c = fakeConn(() => ({ rowsAffected: 12 }));
  await repo.markAllRead(c, 5);
  assert.deepEqual(c.calls[0], { sql: SQL.MARK_NOTIFICATIONS_READ_MERGE_STATE, binds: { u: 5 } });
  assert.equal(await repo.purgeExpired(c), 12);
  assert.equal(c.calls[1].sql, SQL.PURGE_NOTIFICATIONS_DELETE_NOTIFICATIONS);
  assert.equal(await repo.purgeExpired(fakeConn(() => ({ rowsAffected: undefined }))), 0);
  assert.ok(!c.calls.some((x) => x.commit), 'the repository never commits');
});
