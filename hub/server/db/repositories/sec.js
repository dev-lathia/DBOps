// db/repositories/sec.js — security: users, roles, environment scopes, one-time links (SEC_USERS, SEC_ROLES,
// SEC_USER_ROLES, SEC_USER_ENV_SCOPES, SEC_USER_TOKENS) and password-rotation requests (SEC_CRED_ROTATIONS).
// Code reform D3c3 (Batch 57). A repository function takes an open connection, runs its catalogue statement(s), and turns
// rows into plain objects (and objects into binds, cut to the column sizes). It does NOT open, commit or release
// connections, and it does not decide what a missing table means: errors go back to the caller.
// SECURITY: only HASHES reach these functions — the scrypt hash of a password (auth.js hashPassword) and the SHA-256 of a
// one-time link (auth.js tokHash). Verifying a password, the password policy, "never remove the last active Admin",
// ending sessions and every permission check stay in auth.js / credentials.js, where they are reviewed as one piece.
// A password hash is returned by exactly two functions (loginRecord, activePasswordHash), only for auth.js to verify.
// Unit tests: server/test/repositories/sec.test.mjs (node --test).
import oracledb from 'oracledb';
import * as SQL from '../sql/sec.js';

// ---- users (no password hash in any of these)
// { id, name, email, status } by name (case-insensitive), or null.
export async function userByName(conn, name) {
  const r = await conn.execute(SQL.LOAD_USER_SELECT_USERS, [name]);
  if (r.rows.length === 0) return null;
  const row = r.rows[0];
  return { id: Number(row[0]), name: row[1], email: row[2], status: row[3] };
}
// The user's role names (A–Z) and environment scopes (A–Z).
export async function userRoleNames(conn, userId) {
  return (await conn.execute(SQL.LOAD_USER_SELECT_ROLES, [userId])).rows.map((x) => x[0]);
}
export async function userEnvScopes(conn, userId) {
  return (await conn.execute(SQL.LOAD_USER_SELECT_USER_ENV_SCOPES, [userId])).rows.map((x) => x[0]);
}
// Does an account with this name exist?
export async function userExists(conn, name) {
  return (await conn.execute(SQL.USER_EXISTS_SELECT_USERS, [String(name)])).rows[0][0] > 0;
}
// The name of user #id, or null.
export async function userNameById(conn, id) {
  const r = await conn.execute(SQL.USER_BRIEF_SELECT_USERS, [Number(id)]);
  return r.rows.length ? r.rows[0][0] : null;
}
// Every user: [{ id, name, email, status, createdAt }] (oldest first).
export async function listUsers(conn) {
  return (await conn.execute(SQL.LIST_USERS_SELECT_USERS)).rows
    .map((r) => ({ id: Number(r[0]), name: r[1], email: r[2], status: r[3], createdAt: r[4] ? new Date(r[4]).toISOString() : null }));
}
// The id of the user with this name (as stored), or null.
export async function userIdByName(conn, name) {
  const r = await conn.execute(SQL.CREATE_USER_SELECT_USERS, [name]);
  return r.rows.length ? r.rows[0][0] : null;
}
// The id of a user just inserted (the row must be there: read as before, so a missing row still fails loudly).
export async function newUserId(conn, name) {
  return Number((await conn.execute(SQL.CREATE_USER_SELECT_USERS, [name])).rows[0][0]);
}
// A new ACTIVE user (passwordHash from hashPassword), or a new INVITED one (a random, unknown password hash).
export async function insertUser(conn, { name, email, passwordHash }) {
  await conn.execute(SQL.CREATE_USER_INSERT_USERS, [name, email || null, passwordHash]);
}
export async function insertInvitedUser(conn, { name, email, passwordHash, createdBy }) {
  await conn.execute(SQL.INVITE_USER_INSERT_USERS, [name, email, passwordHash, createdBy || null]);
}
// ---- roles and scopes
export async function roleIdByName(conn, roleName) {
  const rq = await conn.execute(SQL.ASSIGN_ROLE_SELECT_ROLES, [roleName]);
  return rq.rows.length ? Number(rq.rows[0][0]) : null;
}
export async function addUserRole(conn, userId, roleId) {
  await conn.execute(SQL.ASSIGN_ROLE_INSERT_USER_ROLES, [userId, roleId]);
}
export async function addEnvScope(conn, userId, env) {
  await conn.execute(SQL.CREATE_USER_INSERT_USER_ENV_SCOPES, [userId, env]);
}
export async function deleteUserRoles(conn, userId) {
  await conn.execute(SQL.UPDATE_USER_DELETE_USER_ROLES, [userId]);
}
export async function deleteUserEnvScopes(conn, userId) {
  await conn.execute(SQL.UPDATE_USER_DELETE_USER_ENV_SCOPES, [userId]);
}
// Every role: [{ id, name }]
export async function listRoles(conn) {
  return (await conn.execute(SQL.LIST_ROLES_SELECT_ROLES)).rows.map((x) => ({ id: Number(x[0]), name: x[1] }));
}

// ---- passwords (hashes only; auth.js verifies)
// For sign-in: { passwordHash, status } by name, or null.
export async function loginRecord(conn, name) {
  const r = await conn.execute(SQL.AUTHENTICATE_SELECT_USERS, [name]);
  if (r.rows.length === 0) return null;
  const [passwordHash, status] = r.rows[0];
  return { passwordHash, status };
}
// For a self-service change: the stored hash of an ACTIVE user, or null.
export async function activePasswordHash(conn, userId) {
  const r = await conn.execute(SQL.CHANGE_OWN_PASSWORD_SELECT_USERS, [userId]);
  return r.rows.length ? r.rows[0][0] : null;
}
export async function setOwnPasswordHash(conn, userId, passwordHash) {
  await conn.execute(SQL.CHANGE_OWN_PASSWORD_UPDATE_USERS, [passwordHash, userId]);
}

// ---- admin edits (auth.js updateUser / deleteUser keep the last-Admin rule)
// { id, status } of user #id, or null.
export async function userStatusRow(conn, id) {
  const cur = await conn.execute(SQL.UPDATE_USER_SELECT_USERS, [id]);
  return cur.rows.length ? { id: cur.rows[0][0], status: cur.rows[0][1] } : null;
}
// The user's role names as stored (no order) — the input of wouldRemoveLastAdmin.
export async function currentRoleNames(conn, id) {
  return (await conn.execute(SQL.UPDATE_USER_SELECT_ROLES, [id])).rows.map((x) => x[0]);
}
// ACTIVE users holding the Admin role (as the driver returns it, for wouldRemoveLastAdmin).
export async function activeAdminCount(conn) {
  return (await conn.execute(SQL.UPDATE_USER_SELECT_USERS_2)).rows[0][0];
}
export async function setEmail(conn, id, email) { await conn.execute(SQL.UPDATE_USER_UPDATE_USERS, [email, id]); }
export async function setStatus(conn, id, status) { await conn.execute(SQL.UPDATE_USER_UPDATE_USERS_2, [status, id]); }
export async function setPasswordHash(conn, id, passwordHash) { await conn.execute(SQL.UPDATE_USER_UPDATE_USERS_3, [passwordHash, id]); }
// The name of user #id after an edit (the user must exist).
export async function userNameAfterEdit(conn, id) {
  return (await conn.execute(SQL.UPDATE_USER_SELECT_USERS_3, [id])).rows[0][0];
}
// For a delete: is user #id an ACTIVE Admin, and how many ACTIVE Admins are there? { isActiveAdmin, activeAdmins }
// (both statements are sent before either answer is read, as before)
export async function adminCountsForDelete(conn, id) {
  const am = await conn.execute(SQL.DELETE_USER_SELECT_USERS, [id]);
  const activeAdmins = (await conn.execute(SQL.DELETE_USER_SELECT_USERS_2)).rows[0][0];
  return { isActiveAdmin: Number(am.rows[0][0]) === 1, activeAdmins: Number(activeAdmins) };
}
// The user row itself (roles and scopes are deleted first by the caller).
export async function deleteUserRow(conn, id) {
  await conn.execute(SQL.DELETE_USER_DELETE_USERS, [id]);
}

// ---- one-time links (SHA-256 of the link only)
// A newer link supersedes the user's older, unused ones.
export async function supersedeOpenTokens(conn, userId) {
  await conn.execute(SQL.ISSUE_TOKEN_TX_UPDATE_USER_TOKENS, [userId]);
}
export async function insertToken(conn, { userId, tokenHash, purpose, createdBy, ttlHours }) {
  await conn.execute(SQL.ISSUE_TOKEN_TX_INSERT_USER_TOKENS, [userId, tokenHash, purpose, createdBy || null, ttlHours]);
}
// { name, email, status } of user #id (who gets a link), or null.
export async function userLinkInfo(conn, userId) {
  const r = await conn.execute(SQL.ISSUE_USER_LINK_SELECT_USERS, [Number(userId)]);
  if (!r.rows.length) return null;
  const [name, email, status] = r.rows[0];
  return { name, email, status };
}
// An unused, unexpired link of an INVITED / ACTIVE user: { name, purpose }, or null. No side effects.
export async function openTokenInfo(conn, tokenHash) {
  const r = await conn.execute(SQL.DESCRIBE_TOKEN_SELECT_USER_TOKENS, [tokenHash]);
  return r.rows.length ? { name: r.rows[0][0], purpose: r.rows[0][1] } : null;
}
// Use the link up: one conditional UPDATE; returns the rows changed (the caller accepts only exactly 1).
export async function claimToken(conn, tokenHash) {
  return (await conn.execute(SQL.REDEEM_TOKEN_UPDATE_USER_TOKENS, [tokenHash])).rowsAffected;
}
// The user a (claimed) link belongs to.
export async function tokenUserId(conn, tokenHash) {
  return Number((await conn.execute(SQL.REDEEM_TOKEN_SELECT_USER_TOKENS, [tokenHash])).rows[0][0]);
}
// Set the password of an INVITED / ACTIVE user and make it ACTIVE; returns the rows changed.
export async function activateWithPassword(conn, userId, passwordHash) {
  return (await conn.execute(SQL.REDEEM_TOKEN_UPDATE_USERS, [passwordHash, userId])).rowsAffected;
}
// INVITED users whose links have all expired unused, and the removal of one such user with its trail
// (links, roles, scopes, then the user row — only while it is still INVITED).
export async function expiredInviteIds(conn) {
  return (await conn.execute(SQL.SWEEP_EXPIRED_INVITES_SELECT_USERS)).rows.map((r) => Number(r[0]));
}
export async function deleteExpiredInvite(conn, id) {
  await conn.execute(SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_TOKENS, [id]);
  await conn.execute(SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ROLES, [id]);
  await conn.execute(SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ENV_SCOPES, [id]);
  await conn.execute(SQL.SWEEP_EXPIRED_INVITES_DELETE_USERS, [id]);
}

// ---- password-rotation requests (SEC_CRED_ROTATIONS, migration 046)
// Close a request: status DONE / FAILED and its result (cut to the column size).
export async function finishRotationRequest(conn, reqId, status, result) {
  await conn.execute(SQL.FINISH_ROTATION_UPDATE_CRED_ROTATIONS, { s: status, r: String(result || '').slice(0, 1000), i: reqId });
}
// An approved request gets its job: QUEUED.
export async function markRotationQueued(conn, reqId, jobId, approvedBy) {
  await conn.execute(SQL.QUEUE_ROTATION_UPDATE_CRED_ROTATIONS, { j: jobId, a: approvedBy, i: reqId });
}
// A new QUEUED request with its job; returns its id. requestedBy is cut to the column size.
export async function insertQueuedRotation(conn, { databaseId, reason, requestedBy, approvedBy, jobId }) {
  const ins = await conn.execute(SQL.QUEUE_ROTATION_INSERT_CRED_ROTATIONS,
    { d: databaseId, re: reason, rb: String(requestedBy || '').slice(0, 100), a: approvedBy, j: jobId,
      rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
  return Number(ins.outBinds.rid[0] != null ? ins.outBinds.rid[0] : ins.outBinds.rid);
}
// Open requests and those of the last 90 days, newest first (values as stored).
export async function recentRotationRequests(conn) {
  return (await conn.execute(SQL.LIST_CREDENTIALS_SELECT_CRED_ROTATIONS)).rows.map((q) => ({
    id: q[0], databaseId: q[1], reason: q[2], status: q[3], requestedAt: q[4], requestedBy: q[5], approvedBy: q[6], approvedAt: q[7], jobId: q[8], result: q[9] }));
}
// Ids of QUEUED requests of a database; the newest AWAITING_APPROVAL request of a database (its id, or null).
export async function queuedRotationIds(conn, databaseId) {
  return (await conn.execute(SQL.RUN_CREDENTIAL_ACTION_SELECT_CRED_ROTATIONS, { d: databaseId })).rows.map((x) => x[0]);
}
export async function awaitingRotationId(conn, databaseId) {
  const r = await conn.execute(SQL.RUN_CREDENTIAL_ACTION_SELECT_CRED_ROTATIONS_2, { d: databaseId });
  return r.rows.length ? Number(r.rows[0][0]) : null;
}
// One request: { id, databaseId, status } (for an approval) or { databaseId, status } (for a cancel), or null.
export async function rotationRequest(conn, reqId) {
  const row = (await conn.execute(SQL.APPROVE_ROTATION_SELECT_CRED_ROTATIONS, { i: Number(reqId) })).rows[0];
  return row ? { id: row[0], databaseId: row[1], status: row[2] } : null;
}
export async function rotationRequestForCancel(conn, reqId) {
  const row = (await conn.execute(SQL.CANCEL_ROTATION_SELECT_CRED_ROTATIONS, { i: Number(reqId) })).rows[0];
  return row ? { databaseId: row[0], status: row[1] } : null;
}
export async function cancelRotationRequest(conn, reqId, reason) {
  await conn.execute(SQL.CANCEL_ROTATION_UPDATE_CRED_ROTATIONS, { r: reason, i: Number(reqId) });
}
// The scheduler's own (DISABLED) account: { id, name }, or null.
export async function schedulerAccount(conn) {
  const r = (await conn.execute(SQL.SCHEDULER_USER_SELECT_USERS)).rows;
  return r.length ? { id: Number(r[0][0]), name: r[0][1] } : null;
}
// QUEUED requests with their job's state and output (as text), and hours since the request last changed.
export async function queuedRotationsWithJobs(conn) {
  return (await conn.execute(SQL.ROTATION_TICK_SELECT_CRED_ROTATIONS, {}, { fetchInfo: { OUTPUT: { type: oracledb.STRING } } })).rows
    .map(([id, databaseId, jobId, jobStatus, output, ageHours]) => ({ id, databaseId, jobId, jobStatus, output, ageHours }));
}
// A due rotation that needs a person: AWAITING_APPROVAL, requested by the scheduler.
export async function insertAwaitingRotation(conn, databaseId, result) {
  await conn.execute(SQL.ROTATION_TICK_INSERT_CRED_ROTATIONS, { d: databaseId, r: result });
}
// For the alerts: rotations waiting for an approval, and failed ones of the last 7 days with no later success.
export async function rotationsNeedingAttention(conn) {
  return (await conn.execute(SQL.BUILD_ALERTS_SELECT_CRED_ROTATIONS)).rows
    .map(([databaseId, dbName, environment, hostname, status, result, requestedAt]) => ({ databaseId, dbName, environment, hostname, status, result, requestedAt }));
}
