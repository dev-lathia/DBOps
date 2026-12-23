// Unit tests for db/repositories/reg.js (code reform D3c3, Batch 58: part 1 of the reg slice). Run: node --test test/repositories/reg.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/reg.js';
import * as SQL from '../../db/sql/reg.js';

const one = (rows) => fakeConn(() => ({ rows }));
const sent = (c) => c.calls.map((x) => [x.sql, x.binds]);
const T0 = new Date('2026-11-01T00:00:00Z');

test('server list: rows, agent facts (new / base), connection methods, database types', async () => {
  assert.deepEqual(await repo.listServerRows(one([['3', 'h3', '10.0.0.3', 'Linux', '1', null, 'DEV', T0], [4, 'h4', null, null, 0, 'r', 'PROD', null]])), [
    { id: 3, hostname: 'h3', ip: '10.0.0.3', os: 'Linux', isOci: 1, connectionRef: null, environment: 'DEV', createdAt: T0.toISOString() },
    { id: 4, hostname: 'h4', ip: null, os: null, isOci: 0, connectionRef: 'r', environment: 'PROD', createdAt: null }]);
  assert.deepEqual(await repo.serverAgentFacts(one([['3', '/u01', 'systemd', 'VERIFIED', '1', 'h3.local'], [4, null, null, 'PENDING', 0, null]])), {
    3: { installPath: '/u01', persistenceTier: 'systemd', agentStatus: 'VERIFIED', setupDone: true, agentHostname: 'h3.local' },
    4: { installPath: null, persistenceTier: null, agentStatus: 'PENDING', setupDone: false, agentHostname: null } });
  assert.deepEqual(await repo.serverAgentFactsBase(one([[3, '/u01', 'cron', 'VERIFIED']])), { 3: { installPath: '/u01', persistenceTier: 'cron', agentStatus: 'VERIFIED', setupDone: true } },
    'before migration 022 a server counts as set up');
  assert.deepEqual(await repo.serverConnectionMethods(one([['3', 'agent_pull']])), { 3: 'agent_pull' });
  assert.deepEqual(await repo.databaseTypes(one([['9', 'ATP', 'a_low', 'ADMIN', 'w.zip']])), { 9: { dbType: 'ATP', atpAlias: 'a_low', atpUser: 'ADMIN', atpWalletName: 'w.zip' } });
});
test('databases of a server (new / base) and their PDBs', async () => {
  const c = one([['7', 'db7', '19c', 'CDB', 'PRIMARY', 'DEV', 'ref', 'DB7', '1', 'mon', 'wr']]);
  const want = [{ id: 7, name: 'db7', version: '19c', cdbMode: 'CDB', role: 'PRIMARY', environment: 'DEV', connectionRef: 'ref', sid: 'DB7', credManaged: true, roUser: 'mon', wrUser: 'wr' }];
  assert.deepEqual(await repo.serverDatabases(c, 3), want);
  assert.deepEqual(await repo.serverDatabasesBase(c, 3), want);
  assert.deepEqual(sent(c), [[SQL.LIST_SERVERS_SELECT_DATABASES_2, [3]], [SQL.LIST_SERVERS_SELECT_DATABASES_3, [3]]]);
  assert.match(SQL.LIST_SERVERS_SELECT_DATABASES_3, /NULL, 0, NULL, NULL FROM/, 'the base variant has no SID / account columns');
  assert.deepEqual(await repo.databasePdbs(one([['11', 'PDB1']]), 7), [{ id: 11, name: 'PDB1' }]);
});
test('adding: server (exists / new id / values as given), database, PDB, SID, install path', async () => {
  assert.equal(await repo.serverIdByHostname(one([[3]]), 'H3'), 3);
  assert.equal(await repo.serverIdByHostname(fakeConn(), 'h3'), null);
  assert.equal(await repo.newServerId(one([['5']]), 'h5'), 5);
  await assert.rejects(repo.newServerId(fakeConn(), 'h5'), 'a server just inserted must be there');
  const c = fakeConn();
  await repo.insertServer(c, { hostname: 'h5', ip: null, os: null, isOci: 0, connectionRef: null, environment: 'RND' });
  const v = { serverId: 3, name: 'db7', version: null, cdbMode: null, role: null, connectionRef: null, environment: 'DEV', sid: 'DB7', credManaged: 1, provisioned: 1, roUser: null, wrUser: null };
  await repo.insertDatabase(c, v);
  await repo.insertPdb(c, 7, 'PDB3');
  assert.deepEqual(sent(c), [[SQL.ADD_SERVER_INSERT_SERVERS, ['h5', null, null, 0, null, 'RND']],
    [SQL.ADD_DATABASE_INSERT_DATABASES, [3, 'db7', null, null, null, null, 'DEV', 'DB7', 1, 1, null, null]], [SQL.ADD_PDB_INSERT_PDBS, [7, 'PDB3']]]);
  assert.equal(await repo.newDatabaseId(one([['7']]), 3, 'db7'), 7);
  await assert.rejects(repo.newDatabaseId(fakeConn(), 3, 'db7'));
  const s = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.setDatabaseSid(s, 7, null), 1);
  assert.deepEqual(s.calls[0].binds, [null, 7]);
  const p = one([['/u01/dbops']]);
  assert.equal(await repo.serverInstallPath(p, '3'), '/u01/dbops');
  assert.deepEqual(p.calls[0].binds, [3]);
  assert.equal(await repo.serverInstallPath(fakeConn(), 3), null);
});
test('PDB sync, abandoned set-ups, removal (new / base), cascades, ids', async () => {
  assert.deepEqual(await repo.registeredPdbNames(one([['PDB1']]), '7'), ['PDB1']);
  const c = fakeConn();
  await repo.insertRegisteredPdb(c, '7', 'pdb2'); await repo.deleteServerRow(c, 44);
  await repo.removeDatabaseCascade(c, 7); await repo.deleteDbLogtables(c, 7); await repo.removeServerCascade(c, 3);
  assert.deepEqual(sent(c), [[SQL.SYNC_PDBS_INSERT_PDBS, { d: 7, n: 'pdb2' }], [SQL.SWEEP_ABANDONED_SETUPS_DELETE_SERVERS, { s: 44 }],
    [SQL.REMOVE_DATABASE_BEGIN_REMOVE_DATABASE, { id: 7 }], [SQL.REMOVE_DATABASE_DELETE_DB_LOGTABLES, { id: 7 }], [SQL.REMOVE_SERVER_BEGIN_REMOVE_SERVER, { id: 3 }]]);
  const a = one([[44], ['45']]);
  assert.deepEqual(await repo.abandonedSetupIds(a, 90), [44, 45]);
  assert.deepEqual(a.calls[0].binds, { mins: 90 });
  const r = one([['3', 'DEV', 'db7', 'DB7', '1']]);
  assert.deepEqual(await repo.databaseForRemoval(r, 7), { serverId: '3', environment: 'DEV', name: 'db7', sid: 'DB7', credManaged: '1' });
  assert.deepEqual(await repo.databaseForRemovalBase(r, 7), { serverId: '3', environment: 'DEV', name: 'db7', sid: 'DB7', credManaged: '1' });
  assert.deepEqual(r.calls.map((x) => x.sql), [SQL.REMOVE_DATABASE_SELECT_DATABASES, SQL.REMOVE_DATABASE_SELECT_DATABASES_2]);
  assert.equal(await repo.databaseForRemoval(fakeConn(), 7), null);
  assert.deepEqual(await repo.serverForRemoval(one([['h3', 'DEV', 'agent_pull']]), 3), { hostname: 'h3', environment: 'DEV', connectionMethod: 'agent_pull' });
  assert.equal(await repo.serverForRemoval(fakeConn(), 3), null);
  assert.deepEqual(await repo.serverDatabaseNames(one([['db7'], [8]]), 3), ['db7', '8']);
  assert.deepEqual(await repo.databaseIdsOfServer(one([['7']]), '3'), [7]);
});
test('agent set-up: exists, verification, host facts (new / base binds), labels, quick add, set-up state, statuses', async () => {
  assert.equal(await repo.serverExists(one([[3]]), 3), true);
  assert.equal(await repo.serverExists(fakeConn(), 3), false);
  assert.equal(await repo.verificationStatus(one([['PENDING']]), 3), 'PENDING');
  assert.equal(await repo.verificationStatus(fakeConn(), 3), null);
  assert.deepEqual(await repo.serverNameEnv(one([['h3', 'DEV']]), 3), { hostname: 'h3', environment: 'DEV' });
  assert.equal(await repo.serverNameEnv(fakeConn(), 3), null);
  const c = fakeConn();
  const v = { sid: 3, host: 'h3.local', ip: '1.2.3.4', os: 'Linux', path: '/u01', tier: 'systemd' };
  await repo.markServerVerified(c, 3); await repo.markServerPending(c, 3);
  await repo.recordAgentHost(c, v); await repo.recordAgentHostBase(c, v);
  await repo.insertPendingServer(c, { name: 'h12', environment: 'DEV', createdBy: undefined });
  assert.deepEqual(sent(c), [[SQL.INGEST_TELEMETRY_UPDATE_SERVERS, { sid: 3 }], [SQL.REVOKE_CREDENTIAL_UPDATE_SERVERS, { s: 3 }], [SQL.RECORD_AGENT_HOST_UPDATE_SERVERS, v],
    [SQL.RECORD_AGENT_HOST_UPDATE_SERVERS_2, { sid: 3, ip: '1.2.3.4', os: 'Linux', path: '/u01', tier: 'systemd' }], [SQL.QUICK_ADD_SERVER_INSERT_SERVERS, { n: 'h12', e: 'DEV', u: null }]]);
  assert.match(SQL.RECORD_AGENT_HOST_UPDATE_SERVERS, /NVL\(:host, agent_hostname\)/, 'a missing fact keeps the stored value');
  assert.equal(await repo.labelTaken(one([[1]]), 'h3'), true);
  assert.equal(await repo.labelTaken(fakeConn(), 'h3'), false);
  const o = one([[1]]);
  assert.equal(await repo.labelTakenByOther(o, 'h3', 4), true);
  assert.deepEqual(o.calls[0].binds, { n: 'h3', s: 4 });
  assert.equal(await repo.newestServerIdByName(one([['12']]), 'h12'), 12);
  await assert.rejects(repo.newestServerIdByName(fakeConn(), 'h12'));
  const row = ['h3', 'DEV', 1, 'h3.local', 'ip', 'os', '/u01', 'systemd', 'VERIFIED', 'ann', 't', 'ACTIVE', '1.22', T0];
  const st = one([row]);
  const want = { hostname: 'h3', environment: 'DEV', setupDone: 1, agentHostname: 'h3.local', ip: 'ip', os: 'os', installPath: '/u01', tier: 'systemd', verification: 'VERIFIED', owner: 'ann', tags: 't', credentialStatus: 'ACTIVE', agentVersion: '1.22', tokenExpiresAt: T0 };
  assert.deepEqual(await repo.setupState(st, 3), want);
  assert.deepEqual(await repo.setupStateBase(st, 3), want);
  assert.deepEqual(st.calls.map((x) => [x.sql, x.binds]), [[SQL.SERVER_SETUP_STATE_SELECT_SERVERS, { sid: 3 }], [SQL.SERVER_SETUP_STATE_SELECT_SERVERS_OLD, { sid: 3 }]]);
  assert.equal(await repo.setupState(fakeConn(), 3), null);
  const u = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.completeSetup(u, { name: 'h3', environment: 'DEV', owner: null, tags: 't', serverId: 3 }), 1);
  assert.deepEqual(u.calls[0].binds, { n: 'h3', e: 'DEV', o: null, t: 't', s: 3 });
  assert.deepEqual(await repo.agentStatusRows(one([['3', 'VERIFIED', '1.22', T0]])), [{ serverId: 3, status: 'VERIFIED', reportedVersion: '1.22', lastHeartbeatAt: T0 }]);
});
test('agent config targets (new / base) as stored — the caller validates DSN and SID', async () => {
  const c = one([['7', ' h3:1521/db7 ', 'bad sid!']]);
  assert.deepEqual(await repo.agentDbTargets(c, '3'), [{ id: 7, connectionRef: ' h3:1521/db7 ', sid: 'bad sid!' }]);
  assert.deepEqual(await repo.agentDbTargetsBase(c, 3), [{ id: 7, connectionRef: ' h3:1521/db7 ', sid: 'bad sid!' }]);
  assert.deepEqual(sent(c), [[SQL.AGENT_CONFIG_SELECT_DATABASES, { s: 3 }], [SQL.AGENT_CONFIG_SELECT_DATABASES_2, { s: 3 }]]);
});
test('Data Guard: sibling by live db_unique_name, name / sid / role, LOCAL primaries, registered role', async () => {
  const s = one([[8, 'db8', 'DB8', 3, 'DEV', 'S8', 'PHYSICAL STANDBY', 'MOUNTED', 'OK', T0, 12.5]]);
  assert.deepEqual(await repo.dgSibling(s, 7, 'S8', 'S8'), { id: 8, name: 'db8', sid: 'DB8', serverId: 3, environment: 'DEV', dbUniqueName: 'S8', liveRole: 'PHYSICAL STANDBY', openMode: 'MOUNTED', status: 'OK', collectedAt: T0, ageSecs: 12.5 });
  assert.deepEqual(s.calls[0].binds, { aid: 7, k1: 'S8', k2: 'S8' });
  assert.equal(await repo.dgSibling(fakeConn(), 7, 'A', 'B'), null);
  assert.deepEqual(await repo.dbNameSidRole(one([['DB', 'DB7S', 'PHYSICAL STANDBY']]), 8), { dbName: 'DB', sid: 'DB7S', role: 'PHYSICAL STANDBY' });
  assert.equal(await repo.dbNameSidRole(fakeConn(), 8), null);
  assert.deepEqual(await repo.localPrimaries(one([[7, 'DB', 'DB7']])), [{ id: 7, dbName: 'DB', sid: 'DB7' }]);
  assert.deepEqual(await repo.localPrimaries(fakeConn(() => ({ rows: undefined }))), []);
  assert.equal(await repo.registeredRole(one([['PRIMARY']]), 7), 'PRIMARY');
  assert.equal(await repo.registeredRole(fakeConn(), 7), null);
});
test('DBOps accounts: database brief, rotation result on the account rows, lists as stored', async () => {
  const b = one([['7', 'db7', 'DEV', '3', 'DB7', 'LOCAL']]);
  assert.deepEqual(await repo.databaseBrief(b, '7'), { id: 7, name: 'db7', env: 'DEV', serverId: 3, sid: 'DB7', type: 'LOCAL' });
  assert.deepEqual(b.calls[0].binds, [7]);
  assert.equal(await repo.databaseBrief(fakeConn(), 7), null);
  const c = fakeConn();
  await repo.updateCredentialMetaAfterRotation(c, { result: 'OK x', ok: true, rotateAfterDays: 150, databaseId: 7 });
  await repo.updateCredentialMetaAfterRotation(c, { result: 'FAILED y', ok: false, rotateAfterDays: 150, databaseId: 7 });
  assert.deepEqual(c.calls.map((x) => x.binds), [{ r: 'OK x', ok: 1, rot: 150, d: 7 }, { r: 'FAILED y', ok: 0, rot: 150, d: 7 }]);
  assert.match(SQL.FINISH_ROTATION_UPDATE_DB_CREDENTIAL_META, /CASE WHEN :ok = 1 THEN SYSDATE \+ :rot ELSE next_due END/, 'a failed rotation keeps the due date');
  assert.deepEqual(await repo.credentialDatabases(one([[7, 'db7', 'DEV', 'h3', 'DB7', 'LOCAL']])), [{ id: 7, name: 'db7', env: 'DEV', host: 'h3', sid: 'DB7', type: 'LOCAL' }]);
  const [m] = await repo.credentialMeta(one([[7, 'DBOPS_DB_MON', 'mon', 0, 1, 'OPEN', 'P', T0, T0, null, null, T0, 'ok', T0]]));
  assert.deepEqual(m, { databaseId: 7, username: 'DBOPS_DB_MON', kind: 'mon', isLegacy: 0, inUse: 1, accountStatus: 'OPEN', profile: 'P', createdAt: T0, expiryDate: T0, lockDate: null, lastRotatedAt: null, nextDue: T0, lastResult: 'ok', reportedAt: T0 });
  assert.deepEqual(await repo.dueCredentialDatabases(one([[7, 'db7', 'PROD', 3, 'DB7', 'LOCAL', T0]])), [{ id: 7, name: 'db7', env: 'PROD', serverId: 3, sid: 'DB7', type: 'LOCAL', nextDue: T0 }]);
});
test('a repository never commits, rolls back or releases', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SWEEP_ABANDONED_SETUPS_SELECT_SERVERS, [[44]]]])));
  for (const id of await repo.abandonedSetupIds(c, 90)) await repo.deleteServerRow(c, id);
  await repo.removeServerCascade(c, 3); await repo.markServerVerified(c, 3);
  assert.ok(c.calls.every((x) => x.sql && !x.commit && !x.rollback));
});
