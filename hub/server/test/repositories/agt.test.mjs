// Unit tests for db/repositories/agt.js (code reform D3c3, Batch 55). Run: node --test test/repositories/agt.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/agt.js';
import * as SQL from '../../db/sql/agt.js';

const H = 'a'.repeat(64);
test('activeCredential: the ACTIVE row as stored (the caller compares the hash), or null', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.AUTHENTICATE_AGENT_SELECT_CREDENTIALS, [[21, '3', H]]]])));
  assert.deepEqual(await repo.activeCredential(c, 3), { id: 21, serverId: '3', hash: H });
  assert.deepEqual(c.calls[0].binds, { sid: 3 });
  assert.equal(await repo.activeCredential(fakeConn(), 3), null);
  assert.match(SQL.AUTHENTICATE_AGENT_SELECT_CREDENTIALS, /status = 'ACTIVE'/, 'only an ACTIVE credential can authenticate');
});
test('touchHeartbeat: version as text, null when not reported', async () => {
  const c = fakeConn();
  await repo.touchHeartbeat(c, 21, 1.22); await repo.touchHeartbeat(c, 21, undefined);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [[SQL.INGEST_TELEMETRY_UPDATE_CREDENTIALS, { rv: '1.22', id: 21 }], [SQL.INGEST_TELEMETRY_UPDATE_CREDENTIALS, { rv: null, id: 21 }]]);
});
test('issueCredential: replaces the server\'s row when there is one, inserts otherwise (hash only)', async () => {
  const has = fakeConn(rowsFor(new Map([[SQL.ENROLL_SELECT_CREDENTIALS, [[5]]]])));
  await repo.issueCredential(has, 3, H);
  assert.deepEqual(has.calls.map((x) => [x.sql, x.binds]), [[SQL.ENROLL_SELECT_CREDENTIALS, { sid: 3 }], [SQL.ENROLL_UPDATE_CREDENTIALS, { ch: H, sid: 3 }]]);
  const none = fakeConn();
  await repo.issueCredential(none, 3, H);
  assert.deepEqual(none.calls[1], { sql: SQL.ENROLL_INSERT_CREDENTIALS, binds: { sid: 3, ch: H } });
  assert.match(SQL.ENROLL_UPDATE_CREDENTIALS, /status = 'ACTIVE', revoked_at = NULL/);
});
test('revokeActiveCredential returns the rows changed', async () => {
  const c = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.revokeActiveCredential(c, 3), 1);
  assert.deepEqual(c.calls[0], { sql: SQL.REVOKE_CREDENTIAL_UPDATE_CREDENTIALS, binds: { s: 3 } });
  assert.equal(await repo.revokeActiveCredential(fakeConn(() => ({ rowsAffected: undefined })), 3), 0);
});
test('enrollment tokens: insert, find, check, burn one, burn all open', async () => {
  const exp = new Date('2026-11-26T10:30:00Z');
  const c = fakeConn((sql) => ({ rows: sql === SQL.ENROLL_SELECT_ENROLLMENT_TOKENS ? [[77]] : sql === SQL.CHECK_BOOTSTRAP_TOKEN_SELECT_ENROLLMENT_TOKENS ? [['1']] : [] }));
  await repo.insertEnrollmentToken(c, { serverId: 3, tokenHash: H, createdBy: 1, expiresAt: exp });
  assert.equal(await repo.usableTokenId(c, 3, H), 77);
  assert.equal(await repo.hasUsableToken(c, 3, H), true);
  await repo.burnToken(c, 77); await repo.burnOpenTokens(c, 3);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [
    [SQL.GENERATE_INSTALL_INSERT_ENROLLMENT_TOKENS, { sid: 3, th: H, cb: 1, exp }], [SQL.ENROLL_SELECT_ENROLLMENT_TOKENS, { sid: 3, th: H }],
    [SQL.CHECK_BOOTSTRAP_TOKEN_SELECT_ENROLLMENT_TOKENS, { sid: 3, th: H }], [SQL.ENROLL_UPDATE_ENROLLMENT_TOKENS, { id: 77 }], [SQL.REGENERATE_INSTALL_UPDATE_ENROLLMENT_TOKENS, { s: 3 }]]);
  assert.equal(await repo.usableTokenId(fakeConn(), 3, H), null);
  assert.equal(await repo.hasUsableToken(fakeConn(() => ({ rows: [[0]] })), 3, H), false);
  for (const s of [SQL.ENROLL_SELECT_ENROLLMENT_TOKENS, SQL.CHECK_BOOTSTRAP_TOKEN_SELECT_ENROLLMENT_TOKENS]) assert.match(s, /used_at IS NULL AND expires_at > SYSTIMESTAMP/, 'unused and unexpired only');
});
test('abandoned set-up: tokens, then credentials (children before the server row)', async () => {
  const c = fakeConn();
  await repo.deleteTokensForServer(c, 44); await repo.deleteCredentialsForServer(c, 44);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [[SQL.SWEEP_ABANDONED_SETUPS_DELETE_ENROLLMENT_TOKENS, { s: 44 }], [SQL.SWEEP_ABANDONED_SETUPS_DELETE_CREDENTIALS, { s: 44 }]]);
  assert.ok(!c.calls.some((x) => x.commit), 'the repository never commits');
});
