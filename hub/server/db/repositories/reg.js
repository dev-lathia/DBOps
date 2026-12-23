// db/repositories/reg.js — the registry: servers, databases, PDBs (REG_SERVERS, REG_DATABASES, REG_PDBS), the per-database
// account facts (REG_DB_CREDENTIAL_META, REG_DB_LOGTABLES) and the registry removal procedures.
// Code reform D3c3 (Batch 58, part 1 of the reg slice: registry management — auth.js, services/registry.js,
// services/install.js, credentials.js, services/collectorsConfig.js, services/dataguard.js). Part 2 (Batch 59) adds the
// registry lookups of the job, ingest, read, ATP and alert services.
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
