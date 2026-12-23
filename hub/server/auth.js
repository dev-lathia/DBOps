// auth.js — DB-backed authentication + user management for DBOps.
// Reads/writes SEC_* tables as DBOPS_APP (least-privilege: DML only).
// Passwords: scrypt (node:crypto built-in, no dep). Stored as 'salt:dk' hex.
// The password_hash column is NEVER returned to any client.
import oracledb from 'oracledb';
import crypto from 'node:crypto';
import { wouldRemoveLastAdmin } from './adminguard.js';
import * as CUR_SQL from './db/sql/cur.js';   // D3c: SQL catalogue
import * as REG_SQL from './db/sql/reg.js';   // D3c: SQL catalogue
import * as SEC_SQL from './db/sql/sec.js';   // D3c: SQL catalogue

const DB = {
  user: process.env.DBOPS_USER || 'DBOPS_APP',
  password: process.env.DBOPS_PASSWORD,
  connectString: process.env.DBOPS_CONN || '127.0.0.1:1523/dbops',
  thin: true,
};

if (!process.env.DBOPS_PASSWORD) {
  console.error('[auth] FATAL: DBOPS_PASSWORD is not set. Export it (see dbops_env.sh) and restart — the hub no longer starts with a built-in default password.');
  process.exit(1);
}
let pool;
async function getPool() {
  if (!pool) {
    pool = await oracledb.createPool({ ...DB, poolMin: 1, poolMax: 5, poolTimeout: 10000 });
    console.log('[auth] DB pool ready as', DB.user);
  }
  return pool;
}

// ---- scrypt (matches the seeder) ----
const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, 32, SCRYPT);
  return salt.toString('hex') + ':' + dk.toString('hex');
}
function verifyPassword(pw, stored) {
  try {
    const [saltHex, dkHex] = String(stored).split(':');
    const dk = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 32, SCRYPT);
    return crypto.timingSafeEqual(Buffer.from(dkHex, 'hex'), dk);
  } catch { return false; }
}

// ---- role -> permission mapping (3-tier capability model) ----
const PERMS = [
  'view.dashboards','view.details','view.alerts','view.reports','view.crontab',
  // PHASE 5: full ACT_RUN_LOG audit trail (parameters/output/before-after).
  // Deliberately NOT in readonly/user — only admin + auditor can read the full
  // audit detail. This is what makes the Auditor role mean something (a
  // compliance viewer who can see the whole action trail but has no Admin power
  // and can't trigger anything). The trimmed recent-jobs view stays on
  // view.details (all roles).
  'view.audit',
  'manage.crontab','ack.alerts','run.actions','manage.users','manage.settings',
];
const ROLE_PERMS = {
  // Same role names in DB (SEC_ROLES.name) and UI - no mapping layer.
  readonly: ['view.dashboards','view.details','view.alerts','view.reports','view.crontab'],
  user:     ['view.dashboards','view.details','view.alerts','view.reports','view.crontab','manage.crontab','ack.alerts','run.actions'],
  admin:    PERMS.slice(),
  // PHASE 5: Auditor — view-only, sees everything a Viewer/readonly can
  // (dashboards, details, alerts, reports, crontab, and the full audit log)
  // but can trigger NOTHING. Deliberately NO 'run.actions' (and no
  // manage.crontab / ack.alerts) — read-only, per the architecture doc's
  // deferred Auditor role (§3). Mirrors 'readonly' exactly.
  auditor:  ['view.dashboards','view.details','view.alerts','view.reports','view.crontab','view.audit'],
};
function permsForRoles(roles) {
  const set = new Set();
  (roles || []).forEach((r) => (ROLE_PERMS[r] || []).forEach((p) => set.add(p)));
  return [...set];
}

// ---- load a user's roles + envs from DB (no password hash) ----
async function loadUser(conn, name) {
  const r = await conn.execute(
    SEC_SQL.LOAD_USER_SELECT_USERS,
    [name]
  );
  if (r.rows.length === 0) return null;
  const row = r.rows[0];
  const roles = (await conn.execute(
    SEC_SQL.LOAD_USER_SELECT_ROLES,
    [row[0]]
  )).rows.map((x) => x[0]);
  const envs = (await conn.execute(
    SEC_SQL.LOAD_USER_SELECT_USER_ENV_SCOPES,
    [row[0]]
  )).rows.map((x) => x[0]);
  return { id: Number(row[0]), name: row[1], email: row[2], status: row[3], roles, envs };
}

// ---- authenticate: verify password, return user (no hash) ----
async function authenticate(name, password) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      SEC_SQL.AUTHENTICATE_SELECT_USERS,
      [name]
    );
    if (r.rows.length === 0) return null;
    const [hash, status] = r.rows[0];
    if (status !== 'ACTIVE') return null;
    if (!verifyPassword(password, hash)) return null;
    return await loadUser(conn, name); // roles+envs, no hash
  } finally { conn.release(); }
}

// ---- in-memory session store (token -> user snapshot) ----
const sessions = new Map();
function newSession(user, ip) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId: user.id, username: user.name, roles: user.roles, perms: permsForRoles(user.roles), envs: user.envs, created: Date.now(), lastSeen: Date.now(), ip: ip || null });
  return token;
}
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;   // matches the cookie Max-Age (8h)
function getSession(token) {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() - s.created > SESSION_TTL_MS) { sessions.delete(token); return null; }
  s.lastSeen = Date.now();
  return s;
}
// Who is signed in right now (batch 23). Never exposes the token — only what an auditor needs.
function listSessions() {
  const now = Date.now(); const out = [];
  for (const [t, s] of sessions) {
    if (now - s.created > SESSION_TTL_MS) { sessions.delete(t); continue; }
    out.push({ userId: s.userId, username: s.username, roles: s.roles, envs: s.envs, ip: s.ip || null, since: new Date(s.created).toISOString(), lastSeen: new Date(s.lastSeen || s.created).toISOString(), expiresAt: new Date(s.created + SESSION_TTL_MS).toISOString() });
  }
  return out.sort((x, y) => (x.lastSeen < y.lastSeen ? 1 : -1));
}
// Does this account exist? (used so the audit trail never stores a typed-in name that is not a real account)
async function userExists(name) {
  if (!name || String(name).length > 100) return false;
  const conn = await (await getPool()).getConnection();
  try { return (await conn.execute(SEC_SQL.USER_EXISTS_SELECT_USERS, [String(name)])).rows[0][0] > 0; }
  finally { conn.release(); }
}
// Brief, secret-free snapshot of a user (for the audit trail: name + roles/scope/status before a change or delete).
async function userBrief(id) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(SEC_SQL.USER_BRIEF_SELECT_USERS, [Number(id)]);
    if (!r.rows.length) return null;
    const u = await loadUser(conn, r.rows[0][0]);
    return u ? { name: u.name, status: u.status, roles: u.roles, envs: u.envs } : null;
  } finally { conn.release(); }
}
function deleteSession(token) { if (token) sessions.delete(token); }
// Drop every live session for a user (disable / delete / role or scope change) so the
// change takes effect immediately instead of when the 8h session happens to end.
function invalidateUserSessions(userId, exceptToken) {
  for (const [t, s] of sessions) if (s.userId === Number(userId) && t !== exceptToken) sessions.delete(t);
}

// Login throttle: 5 failures per username+IP inside 10 min -> 429 until the window passes.
const LOGIN_MAX_FAILS = 5, LOGIN_WINDOW_MS = 10 * 60 * 1000;
const loginFails = new Map();   // key -> { n, first }
function loginKey(name, ip) { return String(name || '').toLowerCase() + '|' + (ip || ''); }
function loginBlocked(name, ip) {
  const k = loginKey(name, ip), f = loginFails.get(k);
  if (!f) return false;
  if (Date.now() - f.first > LOGIN_WINDOW_MS) { loginFails.delete(k); return false; }
  return f.n >= LOGIN_MAX_FAILS;
}
function loginFailed(name, ip) {
  const k = loginKey(name, ip), f = loginFails.get(k);
  if (!f || Date.now() - f.first > LOGIN_WINDOW_MS) loginFails.set(k, { n: 1, first: Date.now() });
  else f.n += 1;
}
function loginSucceeded(name, ip) { loginFails.delete(loginKey(name, ip)); }

// ---- user management (Admin) — never returns password_hash ----
async function listUsers() {
  const conn = await (await getPool()).getConnection();
  try {
    const users = (await conn.execute(
      SEC_SQL.LIST_USERS_SELECT_USERS
    )).rows.map((r) => ({ id: Number(r[0]), name: r[1], email: r[2], status: r[3], createdAt: r[4] ? new Date(r[4]).toISOString() : null }));
    for (const u of users) {
      u.roles = (await conn.execute(
        SEC_SQL.LOAD_USER_SELECT_ROLES, [u.id]
      )).rows.map((x) => x[0]);
      u.envs = (await conn.execute(
        SEC_SQL.LOAD_USER_SELECT_USER_ENV_SCOPES, [u.id]
      )).rows.map((x) => x[0]);
    }
    return users; // NOTE: no password_hash
  } finally { conn.release(); }
}

async function createUser({ name, email, password, roles, envs }) {
  if (!name || !password) throw new Error('name and password are required');
  const conn = await (await getPool()).getConnection();
  try {
    const existing = await conn.execute(SEC_SQL.CREATE_USER_SELECT_USERS, [name]);
    if (existing.rows.length) throw new Error('username already exists');
    const stored = hashPassword(password);
    await conn.execute(
      SEC_SQL.CREATE_USER_INSERT_USERS,
      [name, email || null, stored]
    );
    const idq = await conn.execute(SEC_SQL.CREATE_USER_SELECT_USERS, [name]);
    const userId = Number(idq.rows[0][0]);
    for (const rn of roles || []) await assignRole(conn, userId, rn);
    for (const e of envs || []) await conn.execute(SEC_SQL.CREATE_USER_INSERT_USER_ENV_SCOPES, [userId, e]);
    await conn.commit();
    const u = (await loadUser(conn, name));
    return u; // no hash
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function assignRole(conn, userId, roleName) {
  const rq = await conn.execute(SEC_SQL.ASSIGN_ROLE_SELECT_ROLES, [roleName]);
  if (!rq.rows.length) throw new Error('unknown role: ' + roleName);
  await conn.execute(SEC_SQL.ASSIGN_ROLE_INSERT_USER_ROLES, [userId, Number(rq.rows[0][0])]);
}

function checkPasswordPolicy(next, username) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (typeof next !== 'string' || next.length < 10) throw bad('Password must be at least 10 characters.');
  if (next.length > 200) throw bad('Password is too long.');
  if (String(next).toLowerCase() === String(username || '').toLowerCase()) throw bad('Password must not be your username.');
}

// Self-service password change. Verifies the CURRENT password first; other sessions of this
// user are ended, the one making the change stays signed in.
async function changeOwnPassword(userId, username, current, next, keepToken) {
  checkPasswordPolicy(next, username);
  if (next === current) throw Object.assign(new Error('New password must be different from the current one.'), { status: 400 });
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(SEC_SQL.CHANGE_OWN_PASSWORD_SELECT_USERS, [userId]);
    if (!r.rows.length || !verifyPassword(current, r.rows[0][0])) throw Object.assign(new Error('Current password is incorrect.'), { status: 403, wrongCurrent: true });
    await conn.execute(SEC_SQL.CHANGE_OWN_PASSWORD_UPDATE_USERS, [hashPassword(next), userId]);
    await conn.commit();
    invalidateUserSessions(userId, keepToken);
    return true;
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}
// ---------------------------------------------------------------------------
// Invites / password reset: one-time emailed links. Only SHA-256(token) is stored.
// ---------------------------------------------------------------------------
const TOKEN_TTL_H = { INVITE: 72, RESET: 2 };
const tokHash = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');

// Create a user with NO usable password (status INVITED). Returns the user + a fresh INVITE token.
async function inviteUser({ name, email, roles, envs }, createdBy) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (!name || !/^[A-Za-z0-9._@-]{2,64}$/.test(name)) throw bad('Username must be 2-64 characters: letters, digits, . _ @ -');
  if (!email) throw bad('Email is required to send an invitation.');
  const conn = await (await getPool()).getConnection();
  try {
    const existing = await conn.execute(SEC_SQL.CREATE_USER_SELECT_USERS, [name]);
    if (existing.rows.length) throw bad('username already exists');
    await conn.execute(
      SEC_SQL.INVITE_USER_INSERT_USERS,
      [name, email, hashPassword(crypto.randomBytes(32).toString('hex')), createdBy || null]);   // random: nobody knows it
    const userId = Number((await conn.execute(SEC_SQL.CREATE_USER_SELECT_USERS, [name])).rows[0][0]);
    for (const rn of roles || []) await assignRole(conn, userId, rn);
    for (const e of envs || []) await conn.execute(SEC_SQL.CREATE_USER_INSERT_USER_ENV_SCOPES, [userId, e]);
    const raw = await issueTokenTx(conn, userId, 'INVITE', createdBy);
    await conn.commit();
    return { user: await loadUser(conn, name), token: raw, purpose: 'INVITE', expiresHours: TOKEN_TTL_H.INVITE };
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}
async function issueTokenTx(conn, userId, purpose, createdBy) {
  const raw = crypto.randomBytes(32).toString('hex');
  await conn.execute(SEC_SQL.ISSUE_TOKEN_TX_UPDATE_USER_TOKENS, [userId]);   // newer link supersedes older ones
  await conn.execute(
    SEC_SQL.ISSUE_TOKEN_TX_INSERT_USER_TOKENS,
    [userId, tokHash(raw), purpose, createdBy || null, TOKEN_TTL_H[purpose]]);
  return raw;
}
// Admin: (re)send a link. INVITED users get an INVITE, active users a RESET. Disabled users are refused.
async function issueUserLink(userId, createdBy) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(SEC_SQL.ISSUE_USER_LINK_SELECT_USERS, [Number(userId)]);
    if (!r.rows.length) throw Object.assign(new Error('unknown user'), { status: 404 });
    const [name, email, status] = r.rows[0];
    if (status === 'DISABLED') throw Object.assign(new Error('User is disabled — enable the account first.'), { status: 400 });
    const purpose = status === 'INVITED' ? 'INVITE' : 'RESET';
    const raw = await issueTokenTx(conn, Number(userId), purpose, createdBy);
    await conn.commit();
    return { name, email, status, token: raw, purpose, expiresHours: TOKEN_TTL_H[purpose] };
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}
// Public: what is this link for? (no side effects) -> {name, purpose} or null
async function describeToken(raw) {
  if (!raw || !/^[0-9a-f]{64}$/.test(String(raw))) return null;
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      SEC_SQL.DESCRIBE_TOKEN_SELECT_USER_TOKENS,
      [tokHash(raw)]);
    return r.rows.length ? { name: r.rows[0][0], purpose: r.rows[0][1] } : null;
  } finally { conn.release(); }
}
// Public: use the link to set a password. The claim is one conditional UPDATE (row count 1 = we won).
async function redeemToken(raw, password) {
  const info = await describeToken(raw);
  if (!info) throw Object.assign(new Error('This link is invalid, expired or already used.'), { status: 400 });
  checkPasswordPolicy(password, info.name);
  const conn = await (await getPool()).getConnection();
  try {
    const claim = await conn.execute(
      SEC_SQL.REDEEM_TOKEN_UPDATE_USER_TOKENS, [tokHash(raw)]);
    if (claim.rowsAffected !== 1) throw Object.assign(new Error('This link is invalid, expired or already used.'), { status: 400 });
    const uid = Number((await conn.execute(SEC_SQL.REDEEM_TOKEN_SELECT_USER_TOKENS, [tokHash(raw)])).rows[0][0]);
    const up = await conn.execute(
      SEC_SQL.REDEEM_TOKEN_UPDATE_USERS, [hashPassword(password), uid]);
    if (up.rowsAffected !== 1) throw Object.assign(new Error('This account cannot be activated.'), { status: 400 });
    await conn.commit();
    invalidateUserSessions(uid);
    return { name: info.name };
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}

async function updateUser(id, { email, password, roles, envs, status }) {
  const conn = await (await getPool()).getConnection();
  try {
    const cur = await conn.execute(SEC_SQL.UPDATE_USER_SELECT_USERS, [id]);
    if (!cur.rows.length) throw new Error('user not found');
    // never leave the system without an active Admin (disable / demote / re-role the last one) — same rule deleteUser already had
    if (status !== undefined || roles !== undefined) {
      const curRoles = (await conn.execute(SEC_SQL.UPDATE_USER_SELECT_ROLES, [id])).rows.map((x) => x[0]);
      const activeAdmins = (await conn.execute(
        SEC_SQL.UPDATE_USER_SELECT_USERS_2)).rows[0][0];
      if (wouldRemoveLastAdmin({ currentStatus: cur.rows[0][1], currentRoles: curRoles, activeAdmins, nextStatus: status !== undefined ? status : cur.rows[0][1], nextRoles: roles !== undefined ? roles : curRoles }))
        throw new Error('cannot disable or demote the only active Admin');
    }
    if (email !== undefined) await conn.execute(SEC_SQL.UPDATE_USER_UPDATE_USERS, [email, id]);
    if (status !== undefined) await conn.execute(SEC_SQL.UPDATE_USER_UPDATE_USERS_2, [status, id]);
    if (password) await conn.execute(SEC_SQL.UPDATE_USER_UPDATE_USERS_3, [hashPassword(password), id]);
    if (roles !== undefined) {
      await conn.execute(SEC_SQL.UPDATE_USER_DELETE_USER_ROLES, [id]);
      for (const rn of roles) await assignRole(conn, id, rn);
    }
    if (envs !== undefined) {
      await conn.execute(SEC_SQL.UPDATE_USER_DELETE_USER_ENV_SCOPES, [id]);
      for (const e of envs) await conn.execute(SEC_SQL.CREATE_USER_INSERT_USER_ENV_SCOPES, [id, e]);
    }
    await conn.commit();
    // status / role / scope / password changes must not leave stale sessions behind
    if (status !== undefined || roles !== undefined || envs !== undefined || password) invalidateUserSessions(id);
    const name = (await conn.execute(SEC_SQL.UPDATE_USER_SELECT_USERS_3, [id])).rows[0][0];
    return await loadUser(conn, name); // no hash
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function deleteUser(id) {
  const conn = await (await getPool()).getConnection();
  try {
    // prevent deleting the last active ADMIN (safety)
    const am = await conn.execute(
      SEC_SQL.DELETE_USER_SELECT_USERS, [id]);
    const activeAdmins = (await conn.execute(
      SEC_SQL.DELETE_USER_SELECT_USERS_2
    )).rows[0][0];
    if (Number(am.rows[0][0]) === 1 && Number(activeAdmins) === 1)
      throw new Error('cannot delete the only active Admin');
    await conn.execute(SEC_SQL.UPDATE_USER_DELETE_USER_ROLES, [id]);
    await conn.execute(SEC_SQL.UPDATE_USER_DELETE_USER_ENV_SCOPES, [id]);
    await conn.execute(SEC_SQL.DELETE_USER_DELETE_USERS, [id]);
    await conn.commit();
    invalidateUserSessions(id);
    return true;
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function listRoles() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = (await conn.execute(SEC_SQL.LIST_ROLES_SELECT_ROLES)).rows.map((x) => ({ id: Number(x[0]), name: x[1] }));
    return r;
  } finally { conn.release(); }
}

async function close() { if (pool) { await pool.close(); pool = null; } }


// ---- registry (REG_SERVERS / REG_DATABASES / REG_PDBS) - "add things" ----
async function listServers() {
  const conn = await (await getPool()).getConnection();
  try {
    const rows = (await conn.execute(
      REG_SQL.LIST_SERVERS_SELECT_SERVERS
    )).rows.map((r) => ({ id: Number(r[0]), hostname: r[1], ip: r[2], os: r[3], isOci: Number(r[4]), connectionRef: r[5], environment: r[6], createdAt: r[7] ? new Date(r[7]).toISOString() : null }));
    try {   // batch 14 facts (agent-reported path/tier, setup flag); older schema simply lacks them
      const ex = (await conn.execute(REG_SQL.LIST_SERVERS_SELECT_SERVERS_2)).rows;
      const by = Object.fromEntries(ex.map((r) => [Number(r[0]), r]));
      for (const s of rows) { const r = by[s.id]; if (r) Object.assign(s, { installPath: r[1], persistenceTier: r[2], agentStatus: r[3], setupDone: Number(r[4]) === 1, agentHostname: r[5] }); }
    } catch (_) {
      try {
        const ex = (await conn.execute(REG_SQL.LIST_SERVERS_SELECT_SERVERS_3)).rows;
        const by = Object.fromEntries(ex.map((r) => [Number(r[0]), r]));
        for (const s of rows) { const r = by[s.id]; if (r) Object.assign(s, { installPath: r[1], persistenceTier: r[2], agentStatus: r[3], setupDone: true }); }
      } catch (_2) { /* ignore */ }
    }
    try {   // batch 15: how a server/database is reached (agent vs hub-direct ATP)
      const cm = Object.fromEntries((await conn.execute(REG_SQL.LIST_SERVERS_SELECT_SERVERS_4)).rows.map((r) => [Number(r[0]), r[1]]));
      for (const s of rows) s.connectionMethod = cm[s.id] || 'agent_pull';
    } catch (_) { /* ignore */ }
    let dbx = {};
    try { dbx = Object.fromEntries((await conn.execute(REG_SQL.LIST_SERVERS_SELECT_DATABASES)).rows.map((r) => [Number(r[0]), r])); } catch (_) { /* migration 023 not applied */ }
    for (const s of rows) {
      let dbr;
      try {   // migration 019 columns; fall back cleanly if it has not been applied yet
        dbr = (await conn.execute(
          REG_SQL.LIST_SERVERS_SELECT_DATABASES_2, [s.id]
        )).rows;
      } catch (_) {
        dbr = (await conn.execute(
          REG_SQL.LIST_SERVERS_SELECT_DATABASES_3, [s.id]
        )).rows;
      }
      s.databases = dbr.map((r) => ({ id: Number(r[0]), name: r[1], version: r[2], cdbMode: r[3], role: r[4], environment: r[5],
        connectionRef: r[6], sid: r[7], credManaged: Number(r[8]) === 1, roUser: r[9], wrUser: r[10] }));
      for (const d of s.databases) {
        const x = dbx[d.id]; d.dbType = x ? x[1] || 'LOCAL' : 'LOCAL'; if (x && x[1] === 'ATP') { d.atpAlias = x[2]; d.atpUser = x[3]; d.atpWalletName = x[4]; }
        d.pdbs = (await conn.execute(
          REG_SQL.LIST_SERVERS_SELECT_PDBS, [d.id]
        )).rows.map((r) => ({ id: Number(r[0]), name: r[1] }));
      }
    }
    return rows;
  } finally { conn.release(); }
}

async function addServer({ hostname, ip, os, isOci, connectionRef, environment }) {
  if (!hostname) throw new Error('hostname is required');
  const conn = await (await getPool()).getConnection();
  try {
    const exists = await conn.execute(REG_SQL.ADD_SERVER_SELECT_SERVERS, [hostname]);
    if (exists.rows.length) throw new Error('server already exists: ' + hostname);
    await conn.execute(
      REG_SQL.ADD_SERVER_INSERT_SERVERS,
      [hostname, ip || null, os || null, isOci ? 1 : 0, connectionRef || null, environment || 'RND']
    );
    const id = Number((await conn.execute(REG_SQL.ADD_SERVER_SELECT_SERVERS, [hostname])).rows[0][0]);
    await conn.commit();
    return { id, hostname };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function addDatabase({ serverId, name, version, cdbMode, role, connectionRef, environment, sid, credManaged, roUser, wrUser }) {
  if (!serverId || !name) throw new Error('serverId and db name are required');
  const conn = await (await getPool()).getConnection();
  try {
    try {
      await conn.execute(
        REG_SQL.ADD_DATABASE_INSERT_DATABASES,
        [Number(serverId), name, version || null, cdbMode || null, role || null, connectionRef || null, environment || 'RND',
         sid || null, credManaged ? 1 : 0, credManaged ? 1 : 0, roUser || null, wrUser || null]
      );
    } catch (e) {
      if (/ORA-00904/.test(String(e.message))) throw new Error('Database onboarding columns are missing — apply migration 019_db_onboarding.sql first.');
      throw e;
    }
    const id = Number((await conn.execute(REG_SQL.ADD_DATABASE_SELECT_DATABASES, [Number(serverId), name])).rows[0][0]);
    await conn.commit();
    return { id, serverId: Number(serverId), name };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

// SID of a local database (needed for the agent's bequeath discovery). Plain identifier only; the agent validates it
// against the host's oratab and reports "unknown" rather than guessing, so a wrong value is harmless.
async function serverInstallPath(id) {
  const conn = await (await getPool()).getConnection();
  try { const r = await conn.execute(REG_SQL.SERVER_INSTALL_PATH_SELECT_SERVERS, [Number(id)]); return r.rows[0] ? r.rows[0][0] : null; }
  finally { conn.release(); }
}
async function setDatabaseSid(dbId, sid) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('invalid database id');
  const v = sid == null || String(sid).trim() === '' ? null : String(sid).trim();
  if (v && !/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(v)) throw new Error('invalid SID');
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(REG_SQL.SET_DATABASE_SID_UPDATE_DATABASES, [v, id]);
    if (!r.rowsAffected) throw new Error('database not found');
    await conn.commit();
    return { id, sid: v };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function addPdb({ databaseId, pdbName }) {
  if (!databaseId || !pdbName) throw new Error('databaseId and pdb name are required');
  const conn = await (await getPool()).getConnection();
  try {
    await conn.execute(REG_SQL.ADD_PDB_INSERT_PDBS, [Number(databaseId), pdbName]);
    await conn.commit();
    return { databaseId: Number(databaseId), pdbName };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

// ---- current-state (CUR_*) read helpers for the dashboard (rows -> objects) ----
async function listCurServer(serverId) {
  const conn = await (await getPool()).getConnection();
  try {
    const cols = ['server_id','hostname','os','cpu_pct','mem_used_pct','mem_used_gb','mem_total_gb',
                  'load_avg_1m','load_avg_5m','load_avg_15m','disk_root_pct','disk_u01_pct','uptime','status','collected_at'];
    const r = await conn.execute(
      CUR_SQL.LIST_CUR_SERVER_SELECT_SERVER_STATUS,
      [Number(serverId)]);
    const row = r.rows[0];
    if (!row) return null;
    const o = {}; cols.forEach((c,i)=>o[c]=row[i]);
    // batch 18: every real partition from CUR_FILESYSTEM_STATUS (older agents send none)
    let filesystems = [];
    try {
      const f = await conn.execute(
        CUR_SQL.LIST_CUR_SERVER_SELECT_FILESYSTEM_STATUS, [Number(serverId)]);
      filesystems = f.rows.map((x) => ({ mount: x[0], device: x[1], fstype: x[2], size_gb: x[3], used_gb: x[4], pct: x[5] }));
    } catch (_) { /* migration 025 not applied yet */ }
    o.filesystems = filesystems;
    return o;
  } finally { conn.release(); }
}
async function listCurDb(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    const base = ['db_id','db_name','instance_status','open_mode','log_mode','status','listener_status','uptime'];
    const ext = ['db_role','db_version','is_cdb','db_unique_name','host_name','startup_time','db_size_gb','pdb_count','status_detail','down_since'];
    let row, cols;
    try {   // batch 12 columns (migration 020)
      cols = [...base, ...ext, 'collected_at'];
      row = (await conn.execute(
        `SELECT ${base.join(', ')}, ${ext.slice(0, 9).join(', ')}, TO_CHAR(down_since,'YYYY-MM-DD"T"HH24:MI:SS'),
                TO_CHAR(collected_at,'YYYY-MM-DD"T"HH24:MI:SS') FROM dbops_admin.cur_db_status WHERE db_id = :1`, [Number(dbId)])).rows[0];
    } catch (_) {
      cols = [...base, 'collected_at'];
      row = (await conn.execute(
        `SELECT ${base.join(', ')}, TO_CHAR(collected_at,'YYYY-MM-DD"T"HH24:MI:SS') FROM dbops_admin.cur_db_status WHERE db_id = :1`, [Number(dbId)])).rows[0];
    }
    if (!row) return null;
    const o = {}; cols.forEach((c, i) => { o[c] = row[i]; });
    if (o.is_cdb != null) o.is_cdb = Number(o.is_cdb) === 1;
    try {   // 26c (migration 037): null = unknown (column missing / never reported) -> the UI keeps the Data Guard tab
      const g = await conn.execute(CUR_SQL.LIST_CUR_DB_SELECT_DB_STATUS, [Number(dbId)]);
      o.dg_configured = g.rows[0] && g.rows[0][0] != null ? Number(g.rows[0][0]) === 1 : null;
    } catch (_) { o.dg_configured = null; }
    return o;
  } finally { conn.release(); }
}
// PDB inventory as last reported by the CDB's own telemetry (new PDBs show up here within one DB poll)
async function listCurPdbs(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      CUR_SQL.LIST_CUR_PDBS_SELECT_PDB_STATUS, [Number(dbId)]);
    return r.rows.map((x) => ({ name: x[0], con_id: x[1], open_mode: x[2], restricted: x[3], open_since: x[4], size_gb: x[5],
                                recovery_status: x[6], collected_at: x[7], registered_id: x[8] == null ? null : Number(x[8]), is_seed: x[0] === 'PDB$SEED' }));
  } catch (e) { if (/ORA-00942/.test(String(e.message))) return []; throw e; }
  finally { conn.release(); }
}
// An invitation nobody answered must not sit in the user list forever: after the invite link expires the
// INVITED user (who never set a password, so never logged in) is removed together with its tokens/roles/scopes.
async function sweepExpiredInvites() {
  const conn = await (await getPool()).getConnection();
  try {
    const ids = (await conn.execute(
      SEC_SQL.SWEEP_EXPIRED_INVITES_SELECT_USERS)).rows.map((r) => Number(r[0]));
    for (const id of ids) {
      await conn.execute(SEC_SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_TOKENS, [id]);
      await conn.execute(SEC_SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ROLES, [id]);
      await conn.execute(SEC_SQL.SWEEP_EXPIRED_INVITES_DELETE_USER_ENV_SCOPES, [id]);
      await conn.execute(SEC_SQL.SWEEP_EXPIRED_INVITES_DELETE_USERS, [id]);
    }
    await conn.commit();
    return ids.length;
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}
async function listCurTablespaces(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    const cols = ['db_id','ts_name','ts_type','size_mb','used_mb','used_pct','autoextensible','free_gb','status','collected_at'];
    const r = await conn.execute(
      CUR_SQL.LIST_CUR_TABLESPACES_SELECT_TABLESPACE_STATUS,
      [Number(dbId)]);
    return r.rows.map(row => { const o={}; cols.forEach((c,i)=>o[c]=row[i]); return o; });
  } finally { conn.release(); }
}
async function listCurSessions(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    const cols = ['db_id','total_sessions','active_sessions','inactive_sessions','status','collected_at'];
    const r = await conn.execute(
      CUR_SQL.LIST_CUR_SESSIONS_SELECT_SESSION_STATUS,
      [Number(dbId)]);
    const row = r.rows[0]; if (!row) return null;
    const o = {}; cols.forEach((c,i)=>o[c]=row[i]); return o;
  } finally { conn.release(); }
}


// Collector status: latest collected_at per telemetry group + the intended cadence.
// Read-only. The "enabled" state is the real cron presence (checked by the server, not here).
async function collectorsStatus() {
  const conn = await (await getPool()).getConnection();
  const out = {};
  try {
    const q = (t, idcol, idval) => conn.execute(
      `SELECT MAX(TO_CHAR(collected_at, 'HH24:MI:SS')), MAX(collected_at) FROM dbops_admin.` + t + ` WHERE ` + idcol + ` = ` + Number(idval) + ``);
    // Server (OS) telemetry
    let r = await q('cur_server_status', 'server_id', 1);
    out.server = { last: r.rows[0][0] || null, at: r.rows[0][1] ? new Date(r.rows[0][1]).toISOString() : null };
    // DB telemetry
    r = await q('cur_db_status', 'db_id', 1);
    out.db = { last: r.rows[0][0] || null, at: r.rows[0][1] ? new Date(r.rows[0][1]).toISOString() : null };
    // Tablespace telemetry
    r = await q('cur_tablespace_status', 'db_id', 1);
    out.tablespace = { last: r.rows[0][0] || null, at: r.rows[0][1] ? new Date(r.rows[0][1]).toISOString() : null };
    // Session telemetry
    r = await q('cur_session_status', 'db_id', 1);
    out.session = { last: r.rows[0][0] || null, at: r.rows[0][1] ? new Date(r.rows[0][1]).toISOString() : null };
    // Data Guard + Backups: not collected yet (no CUR_ tables) -> null
    out.dataguard = { last: null, at: null, status: 'not_collected' };
    out.backup = { last: null, at: null, status: 'not_collected' };
  } finally { conn.release(); }
  return out;
}

export { userExists, listSessions, userBrief, inviteUser, issueUserLink, describeToken, redeemToken, changeOwnPassword, loginBlocked, loginFailed, loginSucceeded, invalidateUserSessions, authenticate, newSession, getSession, deleteSession, listUsers, createUser, updateUser, deleteUser, listRoles, listServers, addServer, addDatabase, addPdb, listCurServer, listCurDb, listCurPdbs, sweepExpiredInvites, setDatabaseSid, serverInstallPath, listCurTablespaces, listCurSessions, PERMS, ROLE_PERMS, close, collectorsStatus };
