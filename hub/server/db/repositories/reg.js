// db/repositories/reg.js — the registry: servers, databases, PDBs (REG_SERVERS, REG_DATABASES, REG_PDBS), the per-database
// account facts (REG_DB_CREDENTIAL_META, REG_DB_LOGTABLES) and the registry removal procedures.
// Code reform D3c3. Part 1 (Batch 58): registry management — auth.js, services/registry.js, services/install.js,
// credentials.js, services/collectorsConfig.js, services/dataguard.js. Part 2 (Batch 59, at the end of this file): the
// registry lookups of services/agentBus.js, alerts.js, atpHub.js, ingest.js and reads.js.
// A repository function takes an open connection, runs its catalogue statement(s), and turns rows into plain objects
// (and objects into binds). It does NOT open, commit or release connections, and it does not decide what a missing
// column or table means: the services keep every schema fallback (they call the "...Base" variant when the newer
// statement fails), every validation (SID / DSN patterns, labels, environments) and every rule (environment scope,
// "remove the databases before the server", one write at a time).
// Where the old code read a row it had just written with rows[0][0], the repository does the same (newServerId,
// newDatabaseId, newestServerIdByName): a missing row still fails loudly, as before.
// Unit tests: server/test/repositories/reg.test.mjs (node --test).
import * as SQL from '../sql/reg.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);

// ---------------------------------------------------------------- servers (Admin › Registry)
// Every server: [{ id, hostname, ip, os, isOci, connectionRef, environment, createdAt }]
export async function listServerRows(conn) {
  return (await conn.execute(SQL.LIST_SERVERS_SELECT_SERVERS)).rows.map((r) => ({ id: Number(r[0]), hostname: r[1], ip: r[2], os: r[3], isOci: Number(r[4]), connectionRef: r[5], environment: r[6], createdAt: iso(r[7]) }));
}
// Agent-reported facts per server id: { [id]: { installPath, persistenceTier, agentStatus, setupDone, agentHostname } }
// (Base: before migration 022 — no setup flag or agent hostname; setupDone is then true.)
export async function serverAgentFacts(conn) {
  const ex = (await conn.execute(SQL.LIST_SERVERS_SELECT_SERVERS_2)).rows;
  return Object.fromEntries(ex.map((r) => [Number(r[0]), { installPath: r[1], persistenceTier: r[2], agentStatus: r[3], setupDone: Number(r[4]) === 1, agentHostname: r[5] }]));
}
export async function serverAgentFactsBase(conn) {
  const ex = (await conn.execute(SQL.LIST_SERVERS_SELECT_SERVERS_3)).rows;
  return Object.fromEntries(ex.map((r) => [Number(r[0]), { installPath: r[1], persistenceTier: r[2], agentStatus: r[3], setupDone: true }]));
}
// How each server is reached: { [id]: connection_method }
export async function serverConnectionMethods(conn) {
  return Object.fromEntries((await conn.execute(SQL.LIST_SERVERS_SELECT_SERVERS_4)).rows.map((r) => [Number(r[0]), r[1]]));
}
// Database type facts per database id (migration 023): { [id]: { dbType, atpAlias, atpUser, atpWalletName } } (as stored)
export async function databaseTypes(conn) {
  return Object.fromEntries((await conn.execute(SQL.LIST_SERVERS_SELECT_DATABASES)).rows.map((r) => [Number(r[0]), { dbType: r[1], atpAlias: r[2], atpUser: r[3], atpWalletName: r[4] }]));
}
// The databases of a server: [{ id, name, version, cdbMode, role, environment, connectionRef, sid, credManaged, roUser, wrUser }]
// (Base: before migration 019 — no SID / account columns.)
const dbOfServer = (r) => ({ id: Number(r[0]), name: r[1], version: r[2], cdbMode: r[3], role: r[4], environment: r[5], connectionRef: r[6], sid: r[7], credManaged: Number(r[8]) === 1, roUser: r[9], wrUser: r[10] });
export async function serverDatabases(conn, serverId) {
  return (await conn.execute(SQL.LIST_SERVERS_SELECT_DATABASES_2, [serverId])).rows.map(dbOfServer);
}
export async function serverDatabasesBase(conn, serverId) {
  return (await conn.execute(SQL.LIST_SERVERS_SELECT_DATABASES_3, [serverId])).rows.map(dbOfServer);
}
// The registered PDBs of a database: [{ id, name }] (A–Z)
export async function databasePdbs(conn, databaseId) {
  return (await conn.execute(SQL.LIST_SERVERS_SELECT_PDBS, [databaseId])).rows.map((r) => ({ id: Number(r[0]), name: r[1] }));
}
// The id of the server with this hostname (case-insensitive), or null; the id of one just inserted (must be there).
export async function serverIdByHostname(conn, hostname) {
  const r = await conn.execute(SQL.ADD_SERVER_SELECT_SERVERS, [hostname]);
  return r.rows.length ? r.rows[0][0] : null;
}
export async function newServerId(conn, hostname) {
  return Number((await conn.execute(SQL.ADD_SERVER_SELECT_SERVERS, [hostname])).rows[0][0]);
}
// A new server row; v = the stored values { hostname, ip, os, isOci, connectionRef, environment } (defaults set by the caller).
export async function insertServer(conn, v) {
  await conn.execute(SQL.ADD_SERVER_INSERT_SERVERS, [v.hostname, v.ip, v.os, v.isOci, v.connectionRef, v.environment]);
}
// A new database row; v = the stored values (defaults set by the caller). provisioned = 1 stamps provisioned_at.
export async function insertDatabase(conn, v) {
  await conn.execute(SQL.ADD_DATABASE_INSERT_DATABASES,
    [v.serverId, v.name, v.version, v.cdbMode, v.role, v.connectionRef, v.environment, v.sid, v.credManaged, v.provisioned, v.roUser, v.wrUser]);
}
export async function newDatabaseId(conn, serverId, name) {
  return Number((await conn.execute(SQL.ADD_DATABASE_SELECT_DATABASES, [serverId, name])).rows[0][0]);
}
// The agent install path of a server, or null.
export async function serverInstallPath(conn, serverId) {
  const r = await conn.execute(SQL.SERVER_INSTALL_PATH_SELECT_SERVERS, [Number(serverId)]);
  return r.rows[0] ? r.rows[0][0] : null;
}
// Set (or clear, sid = null) a database's SID; returns the rows changed.
export async function setDatabaseSid(conn, databaseId, sid) {
  return (await conn.execute(SQL.SET_DATABASE_SID_UPDATE_DATABASES, [sid, databaseId])).rowsAffected;
}
export async function insertPdb(conn, databaseId, pdbName) {
  await conn.execute(SQL.ADD_PDB_INSERT_PDBS, [databaseId, pdbName]);
}

// ---------------------------------------------------------------- PDB sync, removal, sweeps (services/registry.js)
// PENDING servers never set up whose install links are all used or older than mins: their ids.
export async function abandonedSetupIds(conn, mins) {
  return (await conn.execute(SQL.SWEEP_ABANDONED_SETUPS_SELECT_SERVERS, { mins })).rows.map((x) => Number(x[0]));
}
// The server row itself (its tokens and credential are deleted first by the caller).
export async function deleteServerRow(conn, serverId) {
  await conn.execute(SQL.SWEEP_ABANDONED_SETUPS_DELETE_SERVERS, { s: serverId });
}
// Registered PDB names of a database, upper case; add one.
export async function registeredPdbNames(conn, databaseId) {
  return (await conn.execute(SQL.SYNC_PDBS_SELECT_PDBS, { d: Number(databaseId) })).rows.map((x) => x[0]);
}
export async function insertRegisteredPdb(conn, databaseId, name) {
  await conn.execute(SQL.SYNC_PDBS_INSERT_PDBS, { d: Number(databaseId), n: name });
}
// What a database removal needs: { serverId, environment, name, sid, credManaged } (as stored), or null.
// (Base: before migration 019 — no SID, never DBOps-managed.)
const forRemoval = (r) => (r.rows.length ? { serverId: r.rows[0][0], environment: r.rows[0][1], name: r.rows[0][2], sid: r.rows[0][3], credManaged: r.rows[0][4] } : null);
export async function databaseForRemoval(conn, databaseId) {
  return forRemoval(await conn.execute(SQL.REMOVE_DATABASE_SELECT_DATABASES, [databaseId]));
}
export async function databaseForRemovalBase(conn, databaseId) {
  return forRemoval(await conn.execute(SQL.REMOVE_DATABASE_SELECT_DATABASES_2, [databaseId]));
}
// The registry procedures that remove a database / a server with every row that refers to it.
export async function removeDatabaseCascade(conn, databaseId) {
  await conn.execute(SQL.REMOVE_DATABASE_BEGIN_REMOVE_DATABASE, { id: databaseId });
}
export async function deleteDbLogtables(conn, databaseId) {
  await conn.execute(SQL.REMOVE_DATABASE_DELETE_DB_LOGTABLES, { id: databaseId });
}
export async function removeServerCascade(conn, serverId) {
  await conn.execute(SQL.REMOVE_SERVER_BEGIN_REMOVE_SERVER, { id: serverId });
}
// What a server removal needs: { hostname, environment, connectionMethod }, or null; the names of its databases (A–Z).
export async function serverForRemoval(conn, serverId) {
  const r = await conn.execute(SQL.REMOVE_SERVER_SELECT_SERVERS, [serverId]);
  return r.rows.length ? { hostname: r.rows[0][0], environment: r.rows[0][1], connectionMethod: r.rows[0][2] } : null;
}
export async function serverDatabaseNames(conn, serverId) {
  return (await conn.execute(SQL.REMOVE_SERVER_SELECT_DATABASES, [serverId])).rows.map((x) => String(x[0]));
}
// Ids of a server's databases.
export async function databaseIdsOfServer(conn, serverId) {
  return (await conn.execute(SQL.DB_IDS_FOR_SERVER_SELECT_DATABASES, { s: Number(serverId) })).rows.map((x) => Number(x[0]));
}

// ---------------------------------------------------------------- agent set-up (services/install.js)
export async function serverExists(conn, serverId) {
  return (await conn.execute(SQL.GENERATE_INSTALL_SELECT_SERVERS, { id: serverId })).rows.length > 0;
}
// A server's verification status (PENDING / VERIFIED / OFFLINE), or null; PENDING -> VERIFIED; VERIFIED -> PENDING.
export async function verificationStatus(conn, serverId) {
  const r = await conn.execute(SQL.INGEST_TELEMETRY_SELECT_SERVERS, { sid: serverId });
  return r.rows.length ? r.rows[0][0] : null;
}
export async function markServerVerified(conn, serverId) {
  await conn.execute(SQL.INGEST_TELEMETRY_UPDATE_SERVERS, { sid: serverId });
}
export async function markServerPending(conn, serverId) {
  await conn.execute(SQL.REVOKE_CREDENTIAL_UPDATE_SERVERS, { s: serverId });
}
// { hostname, environment } of a server, or null.
export async function serverNameEnv(conn, serverId) {
  const r = await conn.execute(SQL.INGEST_TELEMETRY_SELECT_SERVERS_2, { sid: serverId });
  return r.rows.length ? { hostname: r.rows[0][0], environment: r.rows[0][1] } : null;
}
// The host facts the agent reports (v = { sid, host, ip, os, path, tier }, already cut by the caller; NULL keeps the
// stored value). Base: before migration 022 — no agent_hostname column.
export async function recordAgentHost(conn, v) {
  await conn.execute(SQL.RECORD_AGENT_HOST_UPDATE_SERVERS, v);
}
export async function recordAgentHostBase(conn, v) {
  await conn.execute(SQL.RECORD_AGENT_HOST_UPDATE_SERVERS_2, { sid: v.sid, ip: v.ip, os: v.os, path: v.path, tier: v.tier });
}
// Is this label (hostname) in use — by any server, or by another server than serverId?
export async function labelTaken(conn, name) {
  return (await conn.execute(SQL.QUICK_ADD_SERVER_SELECT_SERVERS, { n: name })).rows.length > 0;
}
export async function labelTakenByOther(conn, name, serverId) {
  return (await conn.execute(SQL.COMPLETE_SERVER_SETUP_SELECT_SERVERS, { n: name, s: serverId })).rows.length > 0;
}
// A new PENDING, not-yet-set-up server (Add Server), and the id of the newest server with this name (must be there).
export async function insertPendingServer(conn, { name, environment, createdBy }) {
  await conn.execute(SQL.QUICK_ADD_SERVER_INSERT_SERVERS, { n: name, e: environment, u: createdBy || null });
}
export async function newestServerIdByName(conn, name) {
  return Number((await conn.execute(SQL.QUICK_ADD_SERVER_SELECT_SERVERS_2, { n: name })).rows[0][0]);
}
// The set-up state of a server with its credential and newest token, or null. (Base: before migration 022.)
const setupRow = (r) => {
  if (!r.rows.length) return null;
  const [hostname, environment, setupDone, agentHostname, ip, os, installPath, tier, verification, owner, tags, credentialStatus, agentVersion, tokenExpiresAt] = r.rows[0];
  return { hostname, environment, setupDone, agentHostname, ip, os, installPath, tier, verification, owner, tags, credentialStatus, agentVersion, tokenExpiresAt };
};
export async function setupState(conn, serverId) {
  return setupRow(await conn.execute(SQL.SERVER_SETUP_STATE_SELECT_SERVERS, { sid: serverId }));
}
export async function setupStateBase(conn, serverId) {
  return setupRow(await conn.execute(SQL.SERVER_SETUP_STATE_SELECT_SERVERS_OLD, { sid: serverId }));
}
// Finish set-up: label, environment, owner, tags (already validated / cut); returns the rows changed.
export async function completeSetup(conn, { name, environment, owner, tags, serverId }) {
  return (await conn.execute(SQL.COMPLETE_SERVER_SETUP_UPDATE_SERVERS, { n: name, e: environment, o: owner, t: tags, s: serverId })).rowsAffected;
}
// Every server's verification status with its agent's reported version and last heartbeat.
export async function agentStatusRows(conn) {
  return (await conn.execute(SQL.AGENT_STATUSES_SELECT_SERVERS)).rows.map((x) => ({ serverId: Number(x[0]), status: x[1], reportedVersion: x[2], lastHeartbeatAt: x[3] }));
}

// ---------------------------------------------------------------- agent config (services/collectorsConfig.js)
// The databases an agent collects: [{ id, connectionRef, sid }] as stored (the caller validates DSN / SID).
// (Base: before migration 019 — no SID column.)
const target = (x) => ({ id: Number(x[0]), connectionRef: x[1], sid: x[2] });
export async function agentDbTargets(conn, serverId) {
  return (await conn.execute(SQL.AGENT_CONFIG_SELECT_DATABASES, { s: Number(serverId) })).rows.map(target);
}
export async function agentDbTargetsBase(conn, serverId) {
  return (await conn.execute(SQL.AGENT_CONFIG_SELECT_DATABASES_2, { s: Number(serverId) })).rows.map(target);
}

// ---------------------------------------------------------------- Data Guard (services/dataguard.js)
// Another registered database whose LIVE db_unique_name is k1 or k2, with its live state, or null.
export async function dgSibling(conn, anchorId, k1, k2) {
  const r = await conn.execute(SQL.DG_RESOLVE_SIBLING_SELECT_DATABASES, { aid: anchorId, k1, k2 });
  const x = r.rows[0];
  return x ? { id: x[0], name: x[1], sid: x[2], serverId: x[3], environment: x[4], dbUniqueName: x[5], liveRole: x[6], openMode: x[7], status: x[8], collectedAt: x[9], ageSecs: x[10] } : null;
}
// { dbName, sid, role } of a registered database, or null; every LOCAL primary: [{ id, dbName, sid }]
export async function dbNameSidRole(conn, databaseId) {
  const me = (await conn.execute(SQL.DG_FIND_PRIMARY_SELECT_DATABASES, { me: databaseId })).rows;
  return me && me.length ? { dbName: me[0][0], sid: me[0][1], role: me[0][2] } : null;
}
export async function localPrimaries(conn) {
  return ((await conn.execute(SQL.DG_FIND_PRIMARY_SELECT_DATABASES_2)).rows || []).map((r) => ({ id: r[0], dbName: r[1], sid: r[2] }));
}
// The registered role of a database (as stored), or null.
export async function registeredRole(conn, databaseId) {
  const reg = await conn.execute(SQL.READ_DG_GROUP_SELECT_DATABASES, { i: databaseId });
  return reg.rows.length ? reg.rows[0][0] : null;
}

// ---------------------------------------------------------------- DBOps accounts (credentials.js)
// { id, name, env, serverId, sid, type } of a database, or null.
export async function databaseBrief(conn, databaseId) {
  const r = (await conn.execute(SQL.DB_ROW_SELECT_DATABASES, [Number(databaseId)])).rows;
  if (!r.length) return null;
  const [did, name, env, serverId, sid, type] = r[0];
  return { id: Number(did), name, env, serverId: Number(serverId), sid, type };
}
// After a rotation: the in-use account rows of the database get the result (and, when ok, a new due date).
export async function updateCredentialMetaAfterRotation(conn, { result, ok, rotateAfterDays, databaseId }) {
  await conn.execute(SQL.FINISH_ROTATION_UPDATE_DB_CREDENTIAL_META, { r: result, ok: ok ? 1 : 0, rot: rotateAfterDays, d: databaseId });
}
// Every database with its host: [{ id, name, env, host, sid, type }] (values as stored).
export async function credentialDatabases(conn) {
  return (await conn.execute(SQL.LIST_CREDENTIALS_SELECT_DATABASES)).rows.map((d) => ({ id: d[0], name: d[1], env: d[2], host: d[3], sid: d[4], type: d[5] }));
}
// Every account row (migration 045), values as stored.
export async function credentialMeta(conn) {
  return (await conn.execute(SQL.LIST_CREDENTIALS_SELECT_DB_CREDENTIAL_META)).rows.map((m) => ({
    databaseId: m[0], username: m[1], kind: m[2], isLegacy: m[3], inUse: m[4], accountStatus: m[5], profile: m[6], createdAt: m[7], expiryDate: m[8],
    lockDate: m[9], lastRotatedAt: m[10], nextDue: m[11], lastResult: m[12], reportedAt: m[13] }));
}
// Databases with an in-use account due for rotation: [{ id, name, env, serverId, sid, type, nextDue }] (as stored).
export async function dueCredentialDatabases(conn) {
  return (await conn.execute(SQL.ROTATION_TICK_SELECT_DB_CREDENTIAL_META)).rows.map(([id, name, env, serverId, sid, type, nextDue]) => ({ id, name, env, serverId, sid, type, nextDue }));
}

// ================================================================ part 2 (Batch 59): the services' registry lookups
// ---------------------------------------------------------------- agents (services/agentBus.js, services/ingest.js)
// Is this a real REG_SERVERS row? (defence in depth after the credential check)
export async function serverRowExists(conn, serverId) {
  return (await conn.execute(SQL.AUTHENTICATE_AGENT_SELECT_SERVERS, { sid: serverId })).rows.length > 0;
}
// VERIFIED servers whose agent went silent for more than secs: [{ id, hostname, environment }] (id as stored),
// and the flip of those to OFFLINE (rows changed).
export async function serversGoingOffline(conn, secs) {
  return (await conn.execute(SQL.SWEEP_OFFLINE_SELECT_SERVERS, { secs })).rows.map((x) => ({ id: x[0], hostname: x[1], environment: x[2] }));
}
export async function markSilentServersOffline(conn, secs) {
  return (await conn.execute(SQL.SWEEP_OFFLINE_UPDATE_SERVERS, { secs })).rowsAffected;
}
// The ids of a server's databases (the DB-level identity binding of a telemetry push).
export async function serverDatabaseIds(conn, serverId) {
  return (await conn.execute(SQL.INGEST_DB_TELEMETRY_SELECT_DATABASES, { sid: serverId })).rows.map((r) => Number(r[0]));
}

// ---------------------------------------------------------------- action targets (services/agentBus.js triggerAction, services/reads.js)
// { id, serverId, environment } of a database (as stored), or null.
export async function databaseOwner(conn, databaseId) {
  const d = await conn.execute(SQL.TRIGGER_ACTION_SELECT_DATABASES, { id: databaseId });
  return d.rows.length ? { id: d.rows[0][0], serverId: d.rows[0][1], environment: d.rows[0][2] } : null;
}
// { id, environment } of a server (as stored), or null.
export async function serverEnv(conn, serverId) {
  const s = await conn.execute(SQL.TRIGGER_ACTION_SELECT_SERVERS, { id: serverId });
  return s.rows.length ? { id: s.rows[0][0], environment: s.rows[0][1] } : null;
}
// { status } (verification status) of the server that owns a job, or null when there is no such server.
export async function ownerServerState(conn, serverId) {
  const sv = await conn.execute(SQL.TRIGGER_ACTION_SELECT_SERVERS_2, { id: serverId });
  return sv.rows.length ? { status: sv.rows[0][0] } : null;
}
// A database's { sid, connectionRef } / { sid, dbType } (as stored), or null.
export async function databaseSidDsn(conn, databaseId) {
  const x = (await conn.execute(SQL.TRIGGER_ACTION_SELECT_DATABASES_2, [databaseId])).rows[0];
  return x ? { sid: x[0], connectionRef: x[1] } : null;
}
export async function databaseSidType(conn, databaseId) {
  const x = (await conn.execute(SQL.TRIGGER_ACTION_SELECT_DATABASES_3, [databaseId])).rows[0];
  return x ? { sid: x[0], dbType: x[1] } : null;
}
// Is a database with this SID registered on this server? (startup_database may only start one of those)
export async function sidRegisteredOnServer(conn, serverId, sid) {
  return (await conn.execute(SQL.TRIGGER_ACTION_SELECT_DATABASES_4, { s: serverId, x: sid })).rows.length > 0;
}
// What a live read of a database needs: { serverId, environment, connectionRef, sid, dbType } (as stored), or null.
// (Base: before migration 023 — no db_type; Base2: before 019 — no SID either.)
const readTarget = (d) => (d.rows.length ? { serverId: d.rows[0][0], environment: d.rows[0][1], connectionRef: d.rows[0][2], sid: d.rows[0][3], dbType: d.rows[0][4] } : null);
export async function readTargetDatabase(conn, databaseId) {
  return readTarget(await conn.execute(SQL.RUN_READ_SELECT_DATABASES, { id: databaseId }));
}
export async function readTargetDatabaseBase(conn, databaseId) {
  return readTarget(await conn.execute(SQL.RUN_READ_SELECT_DATABASES_2, { id: databaseId }));
}
export async function readTargetDatabaseBase2(conn, databaseId) {
  return readTarget(await conn.execute(SQL.RUN_READ_SELECT_DATABASES_3, { id: databaseId }));
}
// The name of registered PDB #pdbId of database #databaseId (as stored), or null. Binds as given by the caller.
export async function registeredPdbName(conn, pdbId, databaseId) {
  const pr = await conn.execute(SQL.RUN_READ_SELECT_PDBS, { p: pdbId, d: databaseId });
  return pr.rows.length ? pr.rows[0][0] : null;
}
// { environment } of a database, or null (the environment-scope checks). Two texts: the bind is named / positional.
export async function databaseScope(conn, databaseId) {
  const d = await conn.execute(SQL.ASSERT_DB_SCOPE_SELECT_DATABASES, { id: databaseId });
  return d.rows.length ? { environment: d.rows[0][0] } : null;
}
export async function databaseScopeForHistory(conn, databaseId) {
  const d = await conn.execute(SQL.ARCH_HISTORY_SELECT_DATABASES, [databaseId]);
  return d.rows.length ? { environment: d.rows[0][0] } : null;
}

// ---------------------------------------------------------------- log tables (REG_DB_LOGTABLES, services/reads.js)
// The stored locations of a database's log tables (per PDB name, '-' for the CDB / non-CDB).
export async function logTables(conn, databaseId, pdbName) {
  const r = await conn.execute(SQL.GET_LOG_TABLES_SELECT_DB_LOGTABLES, { d: Number(databaseId), p: pdbName });
  return r.rows.map((x) => ({ kind: x[0], owner: x[1], table: x[2], resolved: x[3] === 'Y', hasData: x[4] === 'Y' ? true : x[4] === 'N' ? false : null,
    status: x[5], candidates: x[6] ? String(x[6]).split(',') : [], resolvedAt: x[7] }));
}
// Store one resolved location (t = { kind, owner, table, resolved, hasData, status, candidates }); candidates are cut to the column size.
export async function storeLogTable(conn, databaseId, pdbName, t) {
  await conn.execute(SQL.STORE_LOG_TABLES_MERGE_DB_LOGTABLES,
    { dbid: Number(databaseId), pdb: pdbName, kind: t.kind, own: t.owner, tbl: t.table, res: t.resolved ? 'Y' : 'N',
      hasd: t.hasData === true ? 'Y' : t.hasData === false ? 'N' : null, stat: t.status, cand: t.candidates.join(',').slice(0, 400) || null });
}

// ---------------------------------------------------------------- alerts and the overview (services/alerts.js)
// Every registered database with its current state (as stored). Base: before migration 020 (no detail / down-since / role).
const alertDb = (r) => ({ id: r[0], name: r[1], env: r[2], host: r[3], status: r[4], instanceStatus: r[5], openMode: r[6], detail: r[7], downSince: r[8], collectedAt: r[9], role: r[10], ageSecs: r[11] });
export async function alertDatabases(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_DATABASES)).rows.map(alertDb);
}
export async function alertDatabasesBase(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_DATABASES_2)).rows.map(alertDb);
}
// Every agent server with its current state (as stored; the ATP cloud server is not one).
export async function alertServers(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_SERVERS)).rows
    .map(([id, hostname, env, verification, status, diskRoot, diskU01, cpu, mem]) => ({ id, hostname, env, verification, status, diskRoot, diskU01, cpu, mem }));
}
// DBOps accounts expiring within warnDays, expired or locked (as stored).
export async function alertAccounts(conn, warnDays) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_DB_CREDENTIAL_META, { w: warnDays })).rows
    .map(([databaseId, dbName, env, host, username, accountStatus, inUse, isLegacy, daysLeft]) => ({ databaseId, dbName, env, host, username, accountStatus, inUse, isLegacy, daysLeft }));
}
// The overview's servers, and databases (Base: before migration 020), shaped for the page.
export async function fleetServers(conn) {
  return (await conn.execute(SQL.FLEET_OVERVIEW_SELECT_SERVERS)).rows
    .map((r) => ({ id: Number(r[0]), hostname: r[1], env: r[2], os: r[3], agent: r[4], status: r[5], cpu: r[6], mem: r[7], disk_root: r[8], disk_u01: r[9], uptime: r[10] }));
}
export async function fleetDatabases(conn) {
  return (await conn.execute(SQL.FLEET_OVERVIEW_SELECT_DATABASES)).rows
    .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7],
                   role: r[8], version: r[9], cdb: r[10] == null ? null : Number(r[10]) === 1, size_gb: r[11], pdbs: r[12], uptime: r[13], log_mode: r[14], down_since: iso(r[15]) }));
}
export async function fleetDatabasesBase(conn) {
  return (await conn.execute(SQL.FLEET_OVERVIEW_SELECT_DATABASES_2)).rows
    .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7], uptime: r[8], log_mode: r[9] }));
}
// The access type of every database (migration 023): { [id]: db_type }
export async function dbTypeById(conn) {
  return Object.fromEntries((await conn.execute(SQL.FLEET_OVERVIEW_SELECT_DATABASES_3)).rows.map((r) => [Number(r[0]), r[1]]));
}

// ---------------------------------------------------------------- ATP (services/atpHub.js)
// The virtual "Oracle ATP (cloud)" server: its id, or null; create it; the newest server with that hostname (must be there).
export async function hubDirectServerId(conn) {
  const sv = await conn.execute(SQL.REGISTER_ATP_DATABASE_SELECT_SERVERS);
  return sv.rows.length ? Number(sv.rows[0][0]) : null;
}
export async function insertHubDirectServer(conn, hostname, createdBy) {
  await conn.execute(SQL.REGISTER_ATP_DATABASE_INSERT_SERVERS, { h: hostname, u: createdBy || null });
}
export async function newestServerIdByHostname(conn, hostname) {
  return Number((await conn.execute(SQL.REGISTER_ATP_DATABASE_SELECT_SERVERS_2, { h: hostname })).rows[0][0]);
}
// Is this ATP database name taken on the cloud server? A new ATP database (v = stored values, cut by the caller), and its id.
export async function atpNameTaken(conn, serverId, name) {
  return (await conn.execute(SQL.REGISTER_ATP_DATABASE_SELECT_DATABASES, { s: serverId, n: name })).rows.length > 0;
}
export async function insertAtpDatabase(conn, v) {
  await conn.execute(SQL.REGISTER_ATP_DATABASE_INSERT_DATABASES, { s: v.serverId, n: v.name, v: v.version, m: v.cdbMode, r: v.role, e: v.environment, a: v.alias, u: v.user });
}
export async function newAtpDatabaseId(conn, serverId, name) {
  return Number((await conn.execute(SQL.REGISTER_ATP_DATABASE_SELECT_DATABASES_2, { s: serverId, n: name })).rows[0][0]);
}
export async function setAtpWalletName(conn, databaseId, walletName) {
  await conn.execute(SQL.SET_ATP_WALLET_NAME_UPDATE_DATABASES, { w: walletName || null, i: Number(databaseId) });
}
// Every ATP database: [{ id, name, environment }]
export async function atpDatabases(conn) {
  return (await conn.execute(SQL.LIST_ATP_DATABASES_SELECT_DATABASES)).rows.map((r) => ({ id: Number(r[0]), name: r[1], environment: r[2] }));
}
// A database the hub would read through: { id, name, environment, dbType } (dbType as stored), or null.
export async function atpTarget(conn, databaseId) {
  const d = await conn.execute(SQL.READ_ATP_BUCKET_SELECT_DATABASES, { id: databaseId });
  return d.rows.length ? { id: Number(d.rows[0][0]), name: d.rows[0][1], environment: d.rows[0][2], dbType: d.rows[0][3] } : null;
}

// ---------------------------------------------------------------- database telemetry (services/ingest.js)
// { name, environment, dbType } of a database (for a state-change notice), or null.
export async function databaseNameEnvType(conn, databaseId) {
  const q = await conn.execute(SQL.INGEST_ONE_DB_SELECT_DATABASES, { id: databaseId });
  return q.rows.length ? { name: q.rows[0][0], environment: q.rows[0][1], dbType: q.rows[0][2] } : null;
}
// Register a PDB the CDB reports, unless it is registered already; drop every registered PDB of a database (a non-CDB).
export async function registerPdbIfMissing(conn, databaseId, name) {
  await conn.execute(SQL.INGEST_ONE_DB_INSERT_PDBS, { d: databaseId, n: name });
}
export async function deleteRegisteredPdbs(conn, databaseId) {
  await conn.execute(SQL.INGEST_ONE_DB_DELETE_PDBS, { d: databaseId });
}
// The DBOps account facts a database reports (b = the binds as the caller validated them), and the removal of the
// accounts the database no longer has (seen = the names it reported; none = all of them).
export async function upsertDbAccount(conn, b) {
  await conn.execute(SQL.SAVE_DB_ACCOUNTS_MERGE_DB_CREDENTIAL_META, b);
}
export async function deleteDbAccountsNotReported(conn, databaseId, seen) {
  if (seen.length) {
    const gone = SQL.deleteDbAccountsNotReported(databaseId, seen);
    await conn.execute(gone.sql, gone.binds);
  } else {
    await conn.execute(SQL.SAVE_DB_ACCOUNTS_DELETE_DB_CREDENTIAL_META, { d: databaseId });
  }
}

// ---------------------------------------------------------------- Batch 85: the ATP account and wallet
// { id, name, environment, dbType, alias, user, walletName } or null
export async function atpAccessTarget(conn, databaseId) {
  const r = (await conn.execute(SQL.ATP_ACCESS_SELECT_DATABASE, { id: Number(databaseId) })).rows[0];
  return r ? { id: Number(r[0]), name: r[1], environment: r[2], dbType: r[3], alias: r[4], user: r[5], walletName: r[6] } : null;
}
export async function setAtpUserAlias(conn, databaseId, user, alias) {
  await conn.execute(SQL.ATP_ACCESS_UPDATE_USER_ALIAS, { u: String(user).slice(0, 128), a: String(alias).slice(0, 256), i: Number(databaseId) });
}

// ---------------------------------------------------------------- Batch 86 (migration 060): ATP auto-scaling setting
// [{ id, name, environment, autoscale: true | false | null }]
export async function atpAutoscaleAll(conn) {
  return (await conn.execute(SQL.ATP_AUTOSCALE_SELECT_ALL)).rows.map((r) => ({ id: Number(r[0]), name: r[1], environment: r[2], autoscale: r[3] == null ? null : Number(r[3]) === 1 }));
}
// v: true | false | null; returns the rows changed (0 = not an ATP database)
export async function setAtpAutoscale(conn, databaseId, v) {
  const r = await conn.execute(SQL.ATP_AUTOSCALE_UPDATE, { d: Number(databaseId), v: v == null ? null : v ? 1 : 0 });
  return r.rowsAffected || 0;
}
