// db/repositories/agt.js — agent credentials and enrollment tokens: AGT_CREDENTIALS, AGT_ENROLLMENT_TOKENS.
// Code reform D3c3 (Batch 55). A repository function takes an open connection, runs its catalogue statement(s), and turns
// rows into plain objects (and objects into binds). It does NOT open, commit or release connections.
// SECURITY: only hashes ever reach these functions (SHA-256 of the token / credential, computed by the caller); the
// comparison of a presented credential with the stored hash, and every identity check, stay in the services
// (services/agentBus.js authenticateAgent, services/ingest.js), where they are reviewed as one piece.
// Unit tests: server/test/repositories/agt.test.mjs (node --test).
import * as SQL from '../sql/agt.js';

// The ACTIVE credential of a server: { id, serverId, hash } (values as stored), or null.
export async function activeCredential(conn, serverId) {
  const c = await conn.execute(SQL.AUTHENTICATE_AGENT_SELECT_CREDENTIALS, { sid: serverId });
  const r = c.rows[0];
  return r ? { id: r[0], serverId: r[1], hash: r[2] } : null;
}
// A telemetry push: heartbeat now, and the version the agent reports (null when it reports none).
export async function touchHeartbeat(conn, credentialId, version) {
  await conn.execute(SQL.INGEST_TELEMETRY_UPDATE_CREDENTIALS, { rv: version != null ? String(version) : null, id: credentialId });
}
// Issue a credential (hash only) for a server: AGT_CREDENTIALS has one row per server, so an existing row is replaced
// (ACTIVE again, revocation cleared) and a missing one is inserted.
export async function issueCredential(conn, serverId, credentialHash) {
  const existing = await conn.execute(SQL.ENROLL_SELECT_CREDENTIALS, { sid: serverId });
  if (existing.rows.length) await conn.execute(SQL.ENROLL_UPDATE_CREDENTIALS, { ch: credentialHash, sid: serverId });
  else await conn.execute(SQL.ENROLL_INSERT_CREDENTIALS, { sid: serverId, ch: credentialHash });
}
// Revoke the server's ACTIVE credential; returns how many rows changed.
export async function revokeActiveCredential(conn, serverId) {
  return (await conn.execute(SQL.REVOKE_CREDENTIAL_UPDATE_CREDENTIALS, { s: serverId })).rowsAffected || 0;
}

// ---- enrollment (bootstrap) tokens: single use, short-lived, stored as hashes
export async function insertEnrollmentToken(conn, { serverId, tokenHash, createdBy, expiresAt }) {
  await conn.execute(SQL.GENERATE_INSTALL_INSERT_ENROLLMENT_TOKENS, { sid: serverId, th: tokenHash, cb: createdBy, exp: expiresAt });
}
// The id of an unused, unexpired token of this server with this hash, or null.
export async function usableTokenId(conn, serverId, tokenHash) {
  const t = await conn.execute(SQL.ENROLL_SELECT_ENROLLMENT_TOKENS, { sid: serverId, th: tokenHash });
  return t.rows[0] ? t.rows[0][0] : null;
}
// Is there an unused, unexpired token of this server with this hash? (does not use it up)
export async function hasUsableToken(conn, serverId, tokenHash) {
  const r = await conn.execute(SQL.CHECK_BOOTSTRAP_TOKEN_SELECT_ENROLLMENT_TOKENS, { sid: serverId, th: tokenHash });
  return Number(r.rows[0][0]) > 0;
}
// Use up one token.
export async function burnToken(conn, tokenId) {
  await conn.execute(SQL.ENROLL_UPDATE_ENROLLMENT_TOKENS, { id: tokenId });
}
// Use up every still-unused token of a server (a newer install link, or a revoke).
export async function burnOpenTokens(conn, serverId) {
  await conn.execute(SQL.REGENERATE_INSTALL_UPDATE_ENROLLMENT_TOKENS, { s: serverId });
}

// ---- removal of an abandoned Add-Server trail (children before the REG_SERVERS row)
export async function deleteTokensForServer(conn, serverId) {
  await conn.execute(SQL.SWEEP_ABANDONED_SETUPS_DELETE_ENROLLMENT_TOKENS, { s: serverId });
}
export async function deleteCredentialsForServer(conn, serverId) {
  await conn.execute(SQL.SWEEP_ABANDONED_SETUPS_DELETE_CREDENTIALS, { s: serverId });
}
