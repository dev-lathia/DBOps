// Unit tests for db/repositories/reg.js (code reform D3c3, Batches 58 and 59). Run: node --test test/repositories/reg.test.mjs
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
// ================================================================ part 2 (Batch 59)
test('agents: server row exists, the offline sweep, the databases of a pushing server', async () => {
  assert.equal(await repo.serverRowExists(one([[3]]), 3), true);
  assert.equal(await repo.serverRowExists(fakeConn(), 3), false);
  const g = one([['3', 'h3', 'DEV']]);
  assert.deepEqual(await repo.serversGoingOffline(g, 90), [{ id: '3', hostname: 'h3', environment: 'DEV' }]);
  assert.deepEqual(g.calls[0], { sql: SQL.SWEEP_OFFLINE_SELECT_SERVERS, binds: { secs: 90 } });
  assert.equal(await repo.markSilentServersOffline(fakeConn(() => ({ rowsAffected: 2 })), 90), 2);
  for (const s of [SQL.SWEEP_OFFLINE_SELECT_SERVERS, SQL.SWEEP_OFFLINE_UPDATE_SERVERS]) assert.match(s, /verification_status = 'VERIFIED' AND id IN \(/, 'only VERIFIED servers go OFFLINE');
  assert.deepEqual(await repo.serverDatabaseIds(one([[7], ['8']]), 3), [7, 8]);
});
test('action targets: database owner, server env, owner state, SID / DSN / type, SID on server', async () => {
  assert.deepEqual(await repo.databaseOwner(one([['7', '3', 'DEV']]), 7), { id: '7', serverId: '3', environment: 'DEV' });
  assert.equal(await repo.databaseOwner(fakeConn(), 7), null);
  assert.deepEqual(await repo.serverEnv(one([['3', 'DEV']]), 3), { id: '3', environment: 'DEV' });
  assert.equal(await repo.serverEnv(fakeConn(), 3), null);
  assert.deepEqual(await repo.ownerServerState(one([[null]]), 3), { status: null }, 'a row with no status is not "no server"');
  assert.equal(await repo.ownerServerState(fakeConn(), 3), null);
  const c = one([['DB7', 'h3/db7']]);
  assert.deepEqual(await repo.databaseSidDsn(c, 7), { sid: 'DB7', connectionRef: 'h3/db7' });
  assert.deepEqual(await repo.databaseSidType(c, 7), { sid: 'DB7', dbType: 'h3/db7' });
  assert.deepEqual(sent(c), [[SQL.TRIGGER_ACTION_SELECT_DATABASES_2, [7]], [SQL.TRIGGER_ACTION_SELECT_DATABASES_3, [7]]]);
  assert.equal(await repo.databaseSidDsn(fakeConn(), 7), null);
  assert.equal(await repo.databaseSidType(fakeConn(), 7), null);
  const s = one([[1]]);
  assert.equal(await repo.sidRegisteredOnServer(s, 3, 'DB7'), true);
  assert.deepEqual(s.calls[0].binds, { s: 3, x: 'DB7' });
  assert.equal(await repo.sidRegisteredOnServer(fakeConn(), 3, 'DB7'), false);
});
test('live-read targets (three schema versions), PDB name, scope checks', async () => {
  const c = one([['3', 'DEV', 'h3/db7', 'DB7', 'ATP']]);
  const want = { serverId: '3', environment: 'DEV', connectionRef: 'h3/db7', sid: 'DB7', dbType: 'ATP' };
  assert.deepEqual(await repo.readTargetDatabase(c, 7), want);
  assert.deepEqual(await repo.readTargetDatabaseBase(c, 7), want);
  assert.deepEqual(await repo.readTargetDatabaseBase2(c, 7), want);
  assert.deepEqual(c.calls.map((x) => x.sql), [SQL.RUN_READ_SELECT_DATABASES, SQL.RUN_READ_SELECT_DATABASES_2, SQL.RUN_READ_SELECT_DATABASES_3]);
  assert.equal(await repo.readTargetDatabase(fakeConn(), 7), null);
  const p = one([['pdb1']]);
  assert.equal(await repo.registeredPdbName(p, 11, '7'), 'pdb1');
  assert.deepEqual(p.calls[0].binds, { p: 11, d: '7' }, 'binds as the caller gives them');
  assert.equal(await repo.registeredPdbName(fakeConn(), 11, 7), null);
  const e = one([['DEV']]);
  assert.deepEqual(await repo.databaseScope(e, 7), { environment: 'DEV' });
  assert.deepEqual(await repo.databaseScopeForHistory(e, 7), { environment: 'DEV' });
  assert.deepEqual(sent(e), [[SQL.ASSERT_DB_SCOPE_SELECT_DATABASES, { id: 7 }], [SQL.ARCH_HISTORY_SELECT_DATABASES, [7]]]);
  assert.equal(await repo.databaseScope(fakeConn(), 7), null);
});
test('log tables: mapping (Y / N / unknown), store with candidates cut to the column', async () => {
  const r = one([['ALERT', 'APP', 'ALERT_LOG', 'Y', 'N', 'OK', 'A,B', 't'], ['JOB', null, null, 'N', null, 'MISSING', null, null]]);
  assert.deepEqual(await repo.logTables(r, '7', '-'), [
    { kind: 'ALERT', owner: 'APP', table: 'ALERT_LOG', resolved: true, hasData: false, status: 'OK', candidates: ['A', 'B'], resolvedAt: 't' },
    { kind: 'JOB', owner: null, table: null, resolved: false, hasData: null, status: 'MISSING', candidates: [], resolvedAt: null }]);
  assert.deepEqual(r.calls[0].binds, { d: 7, p: '-' });
  const c = fakeConn();
  await repo.storeLogTable(c, '7', 'PDB1', { kind: 'JOB', owner: 'A', table: 'T', resolved: false, hasData: true, status: 'OK', candidates: ['x'.repeat(500)] });
  await repo.storeLogTable(c, 7, '-', { kind: 'JOB', owner: null, table: null, resolved: true, hasData: null, status: 'MISSING', candidates: [] });
  assert.deepEqual(c.calls.map((x) => x.binds), [
    { dbid: 7, pdb: 'PDB1', kind: 'JOB', own: 'A', tbl: 'T', res: 'N', hasd: 'Y', stat: 'OK', cand: 'x'.repeat(400) },
    { dbid: 7, pdb: '-', kind: 'JOB', own: null, tbl: null, res: 'Y', hasd: null, stat: 'MISSING', cand: null }]);
});
test('alerts and overview: databases (new / base), servers, accounts, fleet rows, types', async () => {
  const row = [7, 'db7', 'DEV', 'h3', 'WARN', 'OPEN', 'RW', '[config] x', T0, T0, 'PRIMARY', 12];
  const want = { id: 7, name: 'db7', env: 'DEV', host: 'h3', status: 'WARN', instanceStatus: 'OPEN', openMode: 'RW', detail: '[config] x', downSince: T0, collectedAt: T0, role: 'PRIMARY', ageSecs: 12 };
  const d = one([row]);
  assert.deepEqual(await repo.alertDatabases(d), [want]);
  assert.deepEqual(await repo.alertDatabasesBase(d), [want]);
  assert.deepEqual(d.calls.map((x) => x.sql), [SQL.BUILD_ALERTS_SELECT_DATABASES, SQL.BUILD_ALERTS_SELECT_DATABASES_2]);
  assert.deepEqual(await repo.alertServers(one([[3, 'h3', 'DEV', 'VERIFIED', 'OK', 90, 20, 5, 10]])), [{ id: 3, hostname: 'h3', env: 'DEV', verification: 'VERIFIED', status: 'OK', diskRoot: 90, diskU01: 20, cpu: 5, mem: 10 }]);
  assert.match(SQL.BUILD_ALERTS_SELECT_SERVERS, /connection_method <> 'hub_direct'/, 'the ATP cloud server has no host to alert on');
  const a = one([[7, 'db7', 'DEV', 'h3', 'DBOPS_DB_MON', 'OPEN', 1, 0, 5]]);
  assert.deepEqual(await repo.alertAccounts(a, 14), [{ databaseId: 7, dbName: 'db7', env: 'DEV', host: 'h3', username: 'DBOPS_DB_MON', accountStatus: 'OPEN', inUse: 1, isLegacy: 0, daysLeft: 5 }]);
  assert.deepEqual(a.calls[0].binds, { w: 14 });
  assert.deepEqual(await repo.fleetServers(one([['3', 'h3', 'DEV', 'Linux', 'VERIFIED', 'OK', 5, 10, 20, 30, '3d']])),
    [{ id: 3, hostname: 'h3', env: 'DEV', os: 'Linux', agent: 'VERIFIED', status: 'OK', cpu: 5, mem: 10, disk_root: 20, disk_u01: 30, uptime: '3d' }]);
  const [fd] = await repo.fleetDatabases(one([['7', 'db7', 'DEV', '3', 'h3', 'OK', 'OPEN', 'RW', 'PRIMARY', '19c', '1', 12.5, 2, '3d', 'ARCHIVELOG', T0]]));
  assert.deepEqual(fd, { id: 7, name: 'db7', env: 'DEV', server_id: 3, host: 'h3', status: 'OK', instance_status: 'OPEN', open_mode: 'RW', role: 'PRIMARY', version: '19c', cdb: true, size_gb: 12.5, pdbs: 2, uptime: '3d', log_mode: 'ARCHIVELOG', down_since: T0.toISOString() });
  const [fn] = await repo.fleetDatabases(one([[8, 'x', 'DEV', 3, 'h', null, null, null, null, null, null, null, null, null, null, null]]));
  assert.equal(fn.cdb, null); assert.equal(fn.down_since, null);
  assert.deepEqual(await repo.fleetDatabasesBase(one([['7', 'db7', 'DEV', '3', 'h3', 'OK', 'OPEN', 'RW', '3d', 'NOARCHIVELOG']])),
    [{ id: 7, name: 'db7', env: 'DEV', server_id: 3, host: 'h3', status: 'OK', instance_status: 'OPEN', open_mode: 'RW', uptime: '3d', log_mode: 'NOARCHIVELOG' }]);
  assert.deepEqual(await repo.dbTypeById(one([['7', 'LOCAL'], [9, 'ATP']])), { 7: 'LOCAL', 9: 'ATP' });
});
test('ATP: cloud server id / create / newest, name taken, insert, new id, wallet name, list, target', async () => {
  assert.equal(await repo.hubDirectServerId(one([['50']])), 50);
  assert.equal(await repo.hubDirectServerId(fakeConn()), null);
  const c = fakeConn();
  await repo.insertHubDirectServer(c, 'Oracle ATP (cloud)', undefined);
  await repo.insertAtpDatabase(c, { serverId: 50, name: 'atp2', version: '19', cdbMode: null, role: 'PRIMARY', environment: 'PROD', alias: 'a_low', user: 'ADMIN' });
  await repo.setAtpWalletName(c, '9', '');
  assert.deepEqual(sent(c), [[SQL.REGISTER_ATP_DATABASE_INSERT_SERVERS, { h: 'Oracle ATP (cloud)', u: null }],
    [SQL.REGISTER_ATP_DATABASE_INSERT_DATABASES, { s: 50, n: 'atp2', v: '19', m: null, r: 'PRIMARY', e: 'PROD', a: 'a_low', u: 'ADMIN' }],
    [SQL.SET_ATP_WALLET_NAME_UPDATE_DATABASES, { w: null, i: 9 }]]);
  assert.match(SQL.REGISTER_ATP_DATABASE_INSERT_DATABASES, /'ATP', :a, :u, 0\)/, 'an ATP database is never DBOps-managed');
  assert.equal(await repo.newestServerIdByHostname(one([['50']]), 'x'), 50);
  await assert.rejects(repo.newestServerIdByHostname(fakeConn(), 'x'));
  assert.equal(await repo.atpNameTaken(one([[1]]), 50, 'atp2'), true);
  assert.equal(await repo.atpNameTaken(fakeConn(), 50, 'atp2'), false);
  assert.equal(await repo.newAtpDatabaseId(one([['60']]), 50, 'atp2'), 60);
  await assert.rejects(repo.newAtpDatabaseId(fakeConn(), 50, 'atp2'));
  assert.deepEqual(await repo.atpDatabases(one([['9', 'atp9', 'PROD']])), [{ id: 9, name: 'atp9', environment: 'PROD' }]);
  assert.deepEqual(await repo.atpTarget(one([['9', 'atp9', 'PROD', 'ATP']]), 9), { id: 9, name: 'atp9', environment: 'PROD', dbType: 'ATP' });
  assert.equal(await repo.atpTarget(fakeConn(), 9), null);
});
test('database telemetry: notice facts, PDB auto-register / clear, DBOps accounts (some / none reported)', async () => {
  assert.deepEqual(await repo.databaseNameEnvType(one([['db7', 'DEV', 'LOCAL']]), 7), { name: 'db7', environment: 'DEV', dbType: 'LOCAL' });
  assert.equal(await repo.databaseNameEnvType(fakeConn(), 7), null);
  const c = fakeConn();
  await repo.registerPdbIfMissing(c, 7, 'PDB1'); await repo.deleteRegisteredPdbs(c, 7);
  const b = { d: 7, u: 'DBOPS_DB_MON', k: 'mon' };
  await repo.upsertDbAccount(c, b);
  await repo.deleteDbAccountsNotReported(c, 7, ['DBOPS_DB_MON', 'DBOPS_DB_OPS']);
  await repo.deleteDbAccountsNotReported(c, 7, []);
  const g = SQL.deleteDbAccountsNotReported(7, ['DBOPS_DB_MON', 'DBOPS_DB_OPS']);
  assert.deepEqual(sent(c), [[SQL.INGEST_ONE_DB_INSERT_PDBS, { d: 7, n: 'PDB1' }], [SQL.INGEST_ONE_DB_DELETE_PDBS, { d: 7 }], [SQL.SAVE_DB_ACCOUNTS_MERGE_DB_CREDENTIAL_META, b],
    [g.sql, g.binds], [SQL.SAVE_DB_ACCOUNTS_DELETE_DB_CREDENTIAL_META, { d: 7 }]]);
  assert.match(SQL.INGEST_ONE_DB_INSERT_PDBS, /WHERE NOT EXISTS/, 'registering a PDB twice is a no-op');
});

test('a repository never commits, rolls back or releases', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SWEEP_ABANDONED_SETUPS_SELECT_SERVERS, [[44]]]])));
  for (const id of await repo.abandonedSetupIds(c, 90)) await repo.deleteServerRow(c, id);
  await repo.removeServerCascade(c, 3); await repo.markServerVerified(c, 3);
  assert.ok(c.calls.every((x) => x.sql && !x.commit && !x.rollback));
});
