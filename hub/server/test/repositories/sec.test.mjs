// Unit tests for db/repositories/sec.js (code reform D3c3, Batch 57). Run: node --test test/repositories/sec.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs);
// the repository's `oracledb` import (bind type constants only) gets a constants stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';

const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/sec.js');
const SQL = await import('../../db/sql/sec.js');

const one = (rows) => fakeConn(() => ({ rows }));
const sent = (c) => c.calls.map((x) => [x.sql, x.binds]);
const HASH = 'a'.repeat(32) + ':' + 'b'.repeat(64);
const T0 = new Date('2026-11-01T00:00:00Z');

test('users: by name (no hash), roles and scopes, exists, name by id, list', async () => {
  const c = one([['1', 'ann', 'a@x', 'ACTIVE']]);
  assert.deepEqual(await repo.userByName(c, 'Ann'), { id: 1, name: 'ann', email: 'a@x', status: 'ACTIVE' });
  assert.deepEqual(sent(c), [[SQL.LOAD_USER_SELECT_USERS, ['Ann']]]);
  assert.doesNotMatch(SQL.LOAD_USER_SELECT_USERS, /password/i, 'the user lookup never reads the hash');
  assert.equal(await repo.userByName(fakeConn(), 'x'), null);
  const r = one([['admin'], ['viewer']]);
  assert.deepEqual(await repo.userRoleNames(r, 1), ['admin', 'viewer']);
  assert.deepEqual(await repo.userEnvScopes(r, 1), ['admin', 'viewer']);
  assert.deepEqual(sent(r), [[SQL.LOAD_USER_SELECT_ROLES, [1]], [SQL.LOAD_USER_SELECT_USER_ENV_SCOPES, [1]]]);
  const e = one([['1']]);
  assert.equal(await repo.userExists(e, 42), true);
  assert.deepEqual(e.calls[0].binds, ['42'], 'the name is bound as text');
  assert.equal(await repo.userExists(one([[0]]), 'x'), false);
  const n = one([['ann']]);
  assert.equal(await repo.userNameById(n, '1'), 'ann');
  assert.deepEqual(n.calls[0].binds, [1]);
  assert.equal(await repo.userNameById(fakeConn(), 1), null);
  assert.deepEqual(await repo.listUsers(one([['1', 'ann', null, 'ACTIVE', T0], [2, 'bob', 'b@x', 'INVITED', null]])), [
    { id: 1, name: 'ann', email: null, status: 'ACTIVE', createdAt: T0.toISOString() }, { id: 2, name: 'bob', email: 'b@x', status: 'INVITED', createdAt: null }]);
  for (const s of [SQL.LIST_USERS_SELECT_USERS, SQL.ISSUE_USER_LINK_SELECT_USERS]) assert.doesNotMatch(s, /password/i);
});
test('creating users: id by name, ACTIVE / INVITED inserts (hash only), roles and scopes', async () => {
  assert.equal(await repo.userIdByName(one([['5']]), 'bob'), '5');
  assert.equal(await repo.userIdByName(fakeConn(), 'bob'), null);
  assert.equal(await repo.newUserId(one([['5']]), 'bob'), 5);
  await assert.rejects(repo.newUserId(fakeConn(), 'bob'), 'a user that was just inserted must be there');
  const c = fakeConn();
  await repo.insertUser(c, { name: 'bob', email: '', passwordHash: HASH });
  await repo.insertInvitedUser(c, { name: 'carl', email: 'c@x', passwordHash: HASH, createdBy: undefined });
  await repo.addUserRole(c, 5, 2); await repo.addEnvScope(c, 5, 'DEV');
  await repo.deleteUserRoles(c, 5); await repo.deleteUserEnvScopes(c, 5); await repo.deleteUserRow(c, 5);
  assert.deepEqual(sent(c), [[SQL.CREATE_USER_INSERT_USERS, ['bob', null, HASH]], [SQL.INVITE_USER_INSERT_USERS, ['carl', 'c@x', HASH, null]],
    [SQL.ASSIGN_ROLE_INSERT_USER_ROLES, [5, 2]], [SQL.CREATE_USER_INSERT_USER_ENV_SCOPES, [5, 'DEV']],
    [SQL.UPDATE_USER_DELETE_USER_ROLES, [5]], [SQL.UPDATE_USER_DELETE_USER_ENV_SCOPES, [5]], [SQL.DELETE_USER_DELETE_USERS, [5]]]);
  assert.match(SQL.INVITE_USER_INSERT_USERS, /'INVITED'/);
  assert.equal(await repo.roleIdByName(one([['2']]), 'operator'), 2);
  assert.equal(await repo.roleIdByName(fakeConn(), 'nope'), null);
  assert.deepEqual(await repo.listRoles(one([['1', 'admin']])), [{ id: 1, name: 'admin' }]);
});
test('passwords: only loginRecord / activePasswordHash return a hash; changes store the hash given', async () => {
  assert.deepEqual(await repo.loginRecord(one([[HASH, 'ACTIVE']]), 'ann'), { passwordHash: HASH, status: 'ACTIVE' });
  assert.equal(await repo.loginRecord(fakeConn(), 'ann'), null);
  const a = one([[HASH]]);
  assert.equal(await repo.activePasswordHash(a, 1), HASH);
  assert.match(SQL.CHANGE_OWN_PASSWORD_SELECT_USERS, /status = 'ACTIVE'/, 'only an ACTIVE user can change its own password');
  assert.equal(await repo.activePasswordHash(fakeConn(), 1), null);
  const c = fakeConn();
  await repo.setOwnPasswordHash(c, 1, HASH); await repo.setPasswordHash(c, 5, HASH);
  assert.deepEqual(sent(c), [[SQL.CHANGE_OWN_PASSWORD_UPDATE_USERS, [HASH, 1]], [SQL.UPDATE_USER_UPDATE_USERS_3, [HASH, 5]]]);
  const exported = Object.keys(repo).filter((k) => /hash/i.test(k));
  assert.deepEqual(exported.sort(), ['activePasswordHash', 'setOwnPasswordHash', 'setPasswordHash'], 'no other function deals in hashes by name');
});
test('admin edits: status row, roles as stored, the Admin counts for the last-Admin rule', async () => {
  assert.deepEqual(await repo.userStatusRow(one([['5', 'ACTIVE']]), 5), { id: '5', status: 'ACTIVE' });
  assert.equal(await repo.userStatusRow(fakeConn(), 5), null);
  assert.deepEqual(await repo.currentRoleNames(one([['Admin']]), 5), ['Admin']);
  assert.equal(await repo.activeAdminCount(one([['2']])), '2', 'passed on as the driver gives it (wouldRemoveLastAdmin converts)');
  const e = fakeConn();
  await repo.setEmail(e, 5, null); await repo.setStatus(e, 5, 'DISABLED');
  assert.deepEqual(sent(e), [[SQL.UPDATE_USER_UPDATE_USERS, [null, 5]], [SQL.UPDATE_USER_UPDATE_USERS_2, ['DISABLED', 5]]]);
  assert.equal(await repo.userNameAfterEdit(one([['bob']]), 5), 'bob');
  const del = fakeConn((sql) => ({ rows: sql === SQL.DELETE_USER_SELECT_USERS ? [['1']] : [['2']] }));
  assert.deepEqual(await repo.adminCountsForDelete(del, 1), { isActiveAdmin: true, activeAdmins: 2 });
  assert.deepEqual(sent(del), [[SQL.DELETE_USER_SELECT_USERS, [1]], [SQL.DELETE_USER_SELECT_USERS_2, undefined]]);
  assert.deepEqual(await repo.adminCountsForDelete(one([[0]]), 1), { isActiveAdmin: false, activeAdmins: 0 });
  const none = fakeConn();
  await assert.rejects(repo.adminCountsForDelete(none, 1));
  assert.equal(none.calls.length, 2, 'both statements are sent before an answer is read');
  for (const s of [SQL.UPDATE_USER_SELECT_USERS_2, SQL.DELETE_USER_SELECT_USERS, SQL.DELETE_USER_SELECT_USERS_2]) assert.match(s, /status='ACTIVE'[\s\S]*lower\(r\.name\)='admin'/);
});
test('one-time links: supersede, insert (SHA-256 only), describe, single-use claim, activate', async () => {
  const H = 'c'.repeat(64);
  const c = fakeConn();
  await repo.supersedeOpenTokens(c, 5);
  await repo.insertToken(c, { userId: 5, tokenHash: H, purpose: 'INVITE', createdBy: 0, ttlHours: 72 });
  assert.deepEqual(sent(c), [[SQL.ISSUE_TOKEN_TX_UPDATE_USER_TOKENS, [5]], [SQL.ISSUE_TOKEN_TX_INSERT_USER_TOKENS, [5, H, 'INVITE', null, 72]]]);
  assert.deepEqual(await repo.userLinkInfo(one([['bob', 'b@x', 'INVITED']]), '5'), { name: 'bob', email: 'b@x', status: 'INVITED' });
  assert.equal(await repo.userLinkInfo(fakeConn(), 5), null);
  const d = one([['bob', 'RESET']]);
  assert.deepEqual(await repo.openTokenInfo(d, H), { name: 'bob', purpose: 'RESET' });
  assert.deepEqual(d.calls[0].binds, [H]);
  assert.match(SQL.DESCRIBE_TOKEN_SELECT_USER_TOKENS, /used_at IS NULL AND t\.expires_at > SYSTIMESTAMP AND u\.status IN \('INVITED','ACTIVE'\)/);
  assert.equal(await repo.openTokenInfo(fakeConn(), H), null);
  assert.equal(await repo.claimToken(fakeConn(() => ({ rowsAffected: 1 })), H), 1);
  assert.equal(await repo.claimToken(fakeConn(), H), 0, 'a used or expired link changes 0 rows');
  assert.match(SQL.REDEEM_TOKEN_UPDATE_USER_TOKENS, /used_at IS NULL AND expires_at > SYSTIMESTAMP/, 'the claim is conditional: single use');
  assert.equal(await repo.tokenUserId(one([['5']]), H), 5);
  const a = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.activateWithPassword(a, 5, HASH), 1);
  assert.deepEqual(a.calls[0], { sql: SQL.REDEEM_TOKEN_UPDATE_USERS, binds: [HASH, 5] });
  assert.match(SQL.REDEEM_TOKEN_UPDATE_USERS, /status IN \('INVITED','ACTIVE'\)/, 'a DISABLED account cannot be re-activated by a link');
});
test('expired invites: ids, and the trail removed children first, the user only while INVITED', async () => {
  assert.deepEqual(await repo.expiredInviteIds(one([[7], ['8']])), [7, 8]);
  const c = fakeConn();
  await repo.deleteExpiredInvite(c, 7);
  assert.deepEqual(sent(c), [[SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_TOKENS, [7]], [SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ROLES, [7]],
    [SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ENV_SCOPES, [7]], [SQL.SWEEP_EXPIRED_INVITES_DELETE_USERS, [7]]]);
  assert.match(SQL.SWEEP_EXPIRED_INVITES_DELETE_USERS, /status = 'INVITED'/);
});
test('rotation requests: finish (result cut), queue, insert (requester cut, OUT id), list, open / awaiting', async () => {
  const c = fakeConn(() => ({ outBinds: { rid: [41] } }));
  await repo.finishRotationRequest(c, 5, 'FAILED', 'x'.repeat(1200));
  await repo.finishRotationRequest(c, 6, 'DONE', null);
  await repo.markRotationQueued(c, 5, 41, 'ann');
  assert.equal(await repo.insertQueuedRotation(c, { databaseId: 7, reason: 'MANUAL', requestedBy: 'y'.repeat(120), approvedBy: 'ann', jobId: 41 }), 41);
  assert.deepEqual(sent(c), [[SQL.FINISH_ROTATION_UPDATE_CRED_ROTATIONS, { s: 'FAILED', r: 'x'.repeat(1000), i: 5 }], [SQL.FINISH_ROTATION_UPDATE_CRED_ROTATIONS, { s: 'DONE', r: '', i: 6 }],
    [SQL.QUEUE_ROTATION_UPDATE_CRED_ROTATIONS, { j: 41, a: 'ann', i: 5 }],
    [SQL.QUEUE_ROTATION_INSERT_CRED_ROTATIONS, { d: 7, re: 'MANUAL', rb: 'y'.repeat(100), a: 'ann', j: 41, rid: { type: 2010, dir: 3003 } }]]);
  assert.equal(await repo.insertQueuedRotation(fakeConn(() => ({ outBinds: { rid: 42 } })), { databaseId: 7, reason: 'DUE', requestedBy: null, approvedBy: null, jobId: 1 }), 42, 'a plain number OUT value too (the driver gives a number or a one-item array)');
  const [q] = await repo.recentRotationRequests(one([[5, 7, 'DUE', 'QUEUED', T0, 'ann', null, null, 41, null]]));
  assert.deepEqual(q, { id: 5, databaseId: 7, reason: 'DUE', status: 'QUEUED', requestedAt: T0, requestedBy: 'ann', approvedBy: null, approvedAt: null, jobId: 41, result: null });
  const o = one([[4], [3]]);
  assert.deepEqual(await repo.queuedRotationIds(o, 7), [4, 3]);
  assert.deepEqual(o.calls[0].binds, { d: 7 });
  assert.equal(await repo.awaitingRotationId(one([['9']]), 7), 9);
  assert.equal(await repo.awaitingRotationId(fakeConn(), 7), null);
});
test('rotation requests: one request, cancel, scheduler account, the hourly pass, the alerts', async () => {
  const r = one([['5', 7, 'AWAITING_APPROVAL']]);
  assert.deepEqual(await repo.rotationRequest(r, '5'), { id: '5', databaseId: 7, status: 'AWAITING_APPROVAL' });
  assert.deepEqual(r.calls[0].binds, { i: 5 });
  assert.equal(await repo.rotationRequest(fakeConn(), 5), null);
  assert.deepEqual(await repo.rotationRequestForCancel(one([[7, 'DONE']]), 5), { databaseId: 7, status: 'DONE' });
  assert.equal(await repo.rotationRequestForCancel(fakeConn(), 5), null);
  const x = fakeConn();
  await repo.cancelRotationRequest(x, '9', 'cancelled by ann');
  await repo.insertAwaitingRotation(x, 7, 'due since 2026-11-01');
  assert.deepEqual(sent(x), [[SQL.CANCEL_ROTATION_UPDATE_CRED_ROTATIONS, { r: 'cancelled by ann', i: 9 }], [SQL.ROTATION_TICK_INSERT_CRED_ROTATIONS, { d: 7, r: 'due since 2026-11-01' }]]);
  assert.match(SQL.ROTATION_TICK_INSERT_CRED_ROTATIONS, /'AWAITING_APPROVAL', 'dbops-scheduler'/);
  assert.deepEqual(await repo.schedulerAccount(one([['99', 'dbops-scheduler']])), { id: 99, name: 'dbops-scheduler' });
  assert.equal(await repo.schedulerAccount(fakeConn()), null);
  const t = one([[5, 7, 41, 'COMPLETED', '{"ok":true}', 0.5]]);
  assert.deepEqual(await repo.queuedRotationsWithJobs(t), [{ id: 5, databaseId: 7, jobId: 41, jobStatus: 'COMPLETED', output: '{"ok":true}', ageHours: 0.5 }]);
  assert.deepEqual(t.calls[0], { sql: SQL.ROTATION_TICK_SELECT_CRED_ROTATIONS, binds: {}, opts: { fetchInfo: { OUTPUT: { type: 2001 } } } }, 'the job output is read as text');
  assert.deepEqual(await repo.rotationsNeedingAttention(one([[7, 'db7', 'DEV', 'h3', 'FAILED', 'x', T0]])),
    [{ databaseId: 7, dbName: 'db7', environment: 'DEV', hostname: 'h3', status: 'FAILED', result: 'x', requestedAt: T0 }]);
});
test('a repository never commits, rolls back or releases', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SWEEP_EXPIRED_INVITES_SELECT_USERS, [[7]]]])));
  for (const id of await repo.expiredInviteIds(c)) await repo.deleteExpiredInvite(c, id);
  await repo.supersedeOpenTokens(c, 1); await repo.claimToken(c, 'h');
  assert.ok(c.calls.every((x) => x.sql && !x.commit && !x.rollback));
});
