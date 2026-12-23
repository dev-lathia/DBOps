// services/install.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Agent install / enrolment / package / update / credentials, and server set-up state.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { HERE } from '../paths.js';
import { getPool } from '../db/pool.js';
import { randomSecret, sha256hex, strOrNull } from '../lib/util.js';
import { DEFAULT_AGENT_HOME, ENVIRONMENTS, INSTALL_TOKEN_TTL_MIN, TIER_MAP } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { authenticateAgent } from './agentBus.js';

// ===========================================================================
// 1. generateInstall(serverId, createdById)
//    Admin-only (enforced by the route). Creates a short-lived, single-use bootstrap
//    token; stores ONLY its SHA-256 hash; returns the raw token once + install command.
// ===========================================================================
export async function generateInstall(serverId, createdById) {
  serverId = Number(serverId);
  createdById = Number(createdById);
  const conn = await (await getPool()).getConnection();
  try {
    const s = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE id = :id`, { id: serverId });
    if (s.rows.length === 0) throw new Error('server not found: ' + serverId);

    const rawToken = randomSecret(32);                       // 32 bytes -> 64 hex chars
    const tokenHash = sha256hex(rawToken);                   // store hash only
    const expiresAt = new Date(Date.now() + INSTALL_TOKEN_TTL_MIN * 60 * 1000); // now + INSTALL_TOKEN_TTL_MIN

    await conn.execute(
      `INSERT INTO dbops_admin.agt_enrollment_tokens (server_id, token_hash, created_by, created_at, expires_at)
       VALUES (:sid, :th, :cb, SYSTIMESTAMP, :exp)`,
      { sid: serverId, th: tokenHash, cb: createdById, exp: expiresAt }
    );
    await conn.commit();
    return { rawToken, tokenHash, expiresAt };               // rawToken shown exactly once here
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}
// ===========================================================================
// 2. enroll({ serverId | server_id, bootstrapToken | bootstrap_token })
//    Agent's first call. Validates the bootstrap token (real, unexpired, unused),
//    issues a long-lived credential (UPDATE-if-exists because AGT_CREDENTIALS has
//    UNIQUE(server_id)), burns the token (always, via transaction), marks VERIFIED.
//    Returns the raw credential once.
// ===========================================================================
export async function enroll(p) {
  const p2 = p || {};
  // Accept both wire casings for consistency with telemetry (spec uses snake_case).
  const rawSid = p2.serverId != null ? p2.serverId : p2.server_id;
  const bootstrapToken = p2.bootstrapToken != null ? p2.bootstrapToken : p2.bootstrap_token;
  const serverId = Number(rawSid);
  if (!serverId || !bootstrapToken)
    throw Object.assign(new Error('enrollment failed'), { status: 401 }); // generic
  const tokenHash = sha256hex(bootstrapToken);
  const conn = await (await getPool()).getConnection();
  let tokenRow = null;
  try {
    const t = await conn.execute(
      `SELECT id FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`,
      { sid: serverId, th: tokenHash }
    );
    tokenRow = t.rows[0];
    if (!tokenRow) throw Object.assign(new Error('enrollment failed'), { status: 401 }); // generic

    // issue a long-lived credential; AGT_CREDENTIALS.UNIQUE(server_id) -> one row per server
    const rawCred = randomSecret(32);
    const credHash = sha256hex(rawCred);
    const existing = await conn.execute(
      `SELECT id FROM dbops_admin.agt_credentials WHERE server_id = :sid`, { sid: serverId }
    );
    if (existing.rows.length) {
      await conn.execute(
        `UPDATE dbops_admin.agt_credentials
         SET credential_hash = :ch, issued_at = SYSTIMESTAMP, status = 'ACTIVE', revoked_at = NULL
         WHERE server_id = :sid`,
        { ch: credHash, sid: serverId }
      );
    } else {
      await conn.execute(
        `INSERT INTO dbops_admin.agt_credentials (server_id, credential_hash, issued_at, status)
         VALUES (:sid, :ch, SYSTIMESTAMP, 'ACTIVE')`,
        { sid: serverId, ch: credHash }
      );
    }

    // burn the bootstrap token (single-use), same transaction
    await conn.execute(
      `UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE id = :id`,
      { id: tokenRow[0] }
    );

    // mark the server VERIFIED on first successful enrollment
    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: serverId }
    );
    if (sv.rows.length && sv.rows[0][0] === 'PENDING') {
      await conn.execute(
        `UPDATE dbops_admin.reg_servers SET verification_status = 'VERIFIED', verified_at = SYSTIMESTAMP WHERE id = :sid`,
        { sid: serverId }
      );
    }

    try { await recordAgentHost(conn, serverId, p2.host); } catch (_) { /* facts are best-effort; enrollment must not fail on them */ }
    try {
      const nm = await conn.execute(`SELECT hostname, environment FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: serverId });
      if (nm.rows.length) await emitNotification(conn, { severity: 'ok', category: 'agent', title: 'Agent connected: ' + nm.rows[0][0],
        message: 'The agent enrolled successfully and is now reporting.', env: nm.rows[0][1], serverId });
    } catch (_) { /* never fail enrollment on a notification */ }
    await conn.commit();
    return { rawCred };                                       // rawCred shown exactly once here
  } catch (e) {
    await conn.rollback();
    // If we found the token, burn it even on a later error (never leave a usable token).
    if (tokenRow) {
      try {
        await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE id = :id`, { id: tokenRow[0] });
        await conn.commit();
      } catch (_) { /* best effort */ }
    }
    throw e;
  } finally { conn.release(); }
}
export const AGENT_SRC_DIR = process.env.DBOPS_AGENT_SRC || '/u01/dev_files/scripts/dbops_agent';
export const PKG_ROOT_FILES = ['dbops_agent.py'];
// Only these get packaged. Credentials / catalog / pid / db_ids files in the agent dir are
// NEVER included: the file list is built from an explicit allow-pattern, not the directory.
export function packageFileList() {
  const files = PKG_ROOT_FILES.filter((f) => fs.existsSync(path.join(AGENT_SRC_DIR, f)));
  const sd = path.join(AGENT_SRC_DIR, 'scripts');
  if (fs.existsSync(sd))
    for (const f of fs.readdirSync(sd).sort())
      if (/^[a-z0-9_]+\.py$/.test(f)) files.push('scripts/' + f);
  return files;
}
export function latestAgentVersion() {
  try {
    const src = fs.readFileSync(path.join(AGENT_SRC_DIR, 'dbops_agent.py'), 'utf8');
    const m = src.match(/__version__\s*=\s*["']([^"']+)["']/);
    return m ? m[1] : null;
  } catch (_) { return null; }
}
// Stream the agent bundle (tar.gz) to `res`. Returns false if nothing to package.
export function streamAgentPackage(res) {
  const files = packageFileList();
  if (!files.includes('dbops_agent.py')) return false;
  res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="dbops-agent.tgz"' });
  const tar = spawn('tar', ['czf', '-', '-C', AGENT_SRC_DIR, ...files], { stdio: ['ignore', 'pipe', 'ignore'] });
  tar.stdout.pipe(res);
  tar.on('error', () => { try { res.end(); } catch (_) {} });
  return true;
}
// Batch 17 — one-click self-update: the RUNNING agent authenticates with its long-lived
// credential (body, same as poll-jobs) and downloads the current package to replace its own
// code. No bootstrap token, no browser session — only an already-VERIFIED agent can pull this.
// Streams the SAME package content the installer uses (streamAgentPackage). Returns true on
// success, false on 401/404 (the route then sends the appropriate status).
export async function updatePackage(res, body) {
  const b = body || {};
  let conn = null;
  try {
    conn = await authenticateAgent(b.credential, b.server_id != null ? b.server_id : b.serverId);
    conn.release();   // auth only; the stream doesn't need the conn
  } catch (e) {
    if (conn) { try { conn.release(); } catch (_) {} }
    return (e && e.status) || 401;
  }
  if (!streamAgentPackage(res)) return 500;
  return 200;
}
// Package/installer gate: a real, unexpired, UNUSED bootstrap token for this server
// (does not burn it — enrollment does that).
export async function checkBootstrapToken(serverId, token) {
  const sid = Number(serverId);
  if (!Number.isInteger(sid) || sid <= 0 || !token) return false;
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT COUNT(*) FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`,
      { sid, th: sha256hex(token) });
    return Number(r.rows[0][0]) > 0;
  } finally { conn.release(); }
}
// The agent is the only source of a server's hostname / ip / os / install path / tier.
export async function recordAgentHost(conn, serverId, h) {
  if (!h || typeof h !== 'object') return;
  const vals = {
    sid: Number(serverId), host: strOrNull(h.hostname, 256), ip: strOrNull(h.ip, 64), os: strOrNull(h.os, 256),
    path: strOrNull(h.install_dir, 512), tier: TIER_MAP[String(h.tier || '')] || null,
  };
  try {
    await conn.execute(
      `UPDATE dbops_admin.reg_servers SET agent_hostname = NVL(:host, agent_hostname), ip = NVL(:ip, ip), os = NVL(:os, os),
              install_path = NVL(:path, install_path), persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`, vals);
  } catch (e) {
    if (!/ORA-00904/.test(String(e.message))) throw e;      // migration 022 not applied yet: everything except the new column
    await conn.execute(
      `UPDATE dbops_admin.reg_servers SET ip = NVL(:ip, ip), os = NVL(:os, os), install_path = NVL(:path, install_path),
              persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`, { sid: vals.sid, ip: vals.ip, os: vals.os, path: vals.path, tier: vals.tier });
  }
}
export function agentPackageBuffer() {
  return new Promise((resolve, reject) => {
    const files = packageFileList();
    if (!files.includes('dbops_agent.py')) return reject(new Error('agent package source not found on hub'));
    const tar = spawn('tar', ['czf', '-', '-C', AGENT_SRC_DIR, ...files], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    tar.stdout.on('data', (d) => chunks.push(d));
    tar.on('error', reject);
    tar.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('tar failed'))));
  });
}
// One template, two renderings: embedded (package) or download-from-hub (legacy /install.sh).
export async function renderInstaller({ hub, serverId, token, dbIds, embed }) {
  const tpl = await fs.promises.readFile(path.join(HERE, 'agent_install.sh'), 'utf8');
  let fetchFn;
  if (embed) {
    const b64 = (await agentPackageBuffer()).toString('base64').replace(/(.{76})/g, '$1\n');
    fetchFn = `fetch_package() {\n  base64 -d > "$1" <<'__DBOPS_PAYLOAD__'\n${b64}\n__DBOPS_PAYLOAD__\n}`;
  } else {
    fetchFn = 'fetch_package() { curl -fsS "$HUB/agent/package.tgz?server=$SERVER&token=$TOKEN" -o "$1"; }';
  }
  const val = { HUB: hub || '', SERVER: serverId == null ? '' : String(serverId), TOKEN: token || '', DBIDS: dbIds || '', DEFAULT_DIR: DEFAULT_AGENT_HOME, PKG_MODE: embed ? '1' : '0' };
  let out = tpl;
  for (const [k, v] of Object.entries(val)) out = out.split(`@@${k}@@`).join(v);
  return out.split('@@FETCH_FN@@').join(fetchFn);
}
// Shown to the user instead of a script when the link is dead — `curl -f` would hide an HTTP error body.
export function installerErrorScript(msg) {
  return `#!/usr/bin/env bash\necho "[dbops-install] FAIL: ${String(msg).replace(/[^A-Za-z0-9 .,:;'\-]/g, '')}" >&2\nexit 1\n`;
}
export async function quickAddServer({ label, environment, createdBy }) {
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : 'RND';
  const conn = await (await getPool()).getConnection();
  try {
    let name = strOrNull(label, 256);
    if (name) {
      const ex = await conn.execute(`SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n)`, { n: name });
      if (ex.rows.length) throw Object.assign(new Error('a server with this label already exists'), { status: 409 });
    } else name = 'new-server-' + crypto.randomBytes(3).toString('hex');   // replaced by the post-connect form
    await conn.execute(
      `INSERT INTO dbops_admin.reg_servers (hostname, environment, connection_method, verification_status, created_by, setup_done)
       VALUES (:n, :e, 'agent_pull', 'PENDING', :u, 0)`, { n: name, e: env, u: createdBy || null });
    const id = Number((await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE hostname = :n ORDER BY id DESC FETCH FIRST 1 ROWS ONLY`, { n: name })).rows[0][0]);
    await conn.commit();
    return { id, hostname: name, environment: env };
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-00904/.test(String(e.message))) throw new Error('apply migration 022 first (setup_done column missing)');
    throw e;
  } finally { conn.release(); }
}
export async function regenerateInstall(serverId, userId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    // an older, still-unused link must stop working the moment a new one is issued
    await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE server_id = :s AND used_at IS NULL`, { s: sid });
    await conn.commit();
  } finally { conn.release(); }
  return generateInstall(sid, userId);
}
export async function revokeCredential(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`UPDATE dbops_admin.agt_credentials SET status = 'REVOKED', revoked_at = SYSTIMESTAMP WHERE server_id = :s AND status = 'ACTIVE'`, { s: sid });
    await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE server_id = :s AND used_at IS NULL`, { s: sid });
    await conn.execute(`UPDATE dbops_admin.reg_servers SET verification_status = 'PENDING' WHERE id = :s`, { s: sid });
    await conn.commit();
    return { revoked: r.rowsAffected || 0 };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}
export async function serverSetupState(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    const sql = (cols) => `SELECT s.hostname, s.environment, ${cols}, s.ip, s.os, s.install_path, s.persistence_tier, s.verification_status, s.owner, s.tags,
         (SELECT status FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT reported_version FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT MAX(t.expires_at) FROM dbops_admin.agt_enrollment_tokens t WHERE t.server_id = s.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP)
         FROM dbops_admin.reg_servers s WHERE s.id = :sid`;
    let r;
    try { r = await conn.execute(sql('s.setup_done, s.agent_hostname'), { sid }); }
    catch (e) { if (!/ORA-00904/.test(String(e.message))) throw e; r = await conn.execute(sql('1, NULL'), { sid }); }
    if (!r.rows.length) throw Object.assign(new Error('server not found'), { status: 404 });
    const [host, env, setupDone, agentHost, ip, os, ipath, tier, vs, owner, tags, cred, ver, tokExp] = r.rows[0];
    let state;
    if (cred === 'ACTIVE') state = vs === 'VERIFIED' ? 'ONLINE' : vs === 'OFFLINE' ? 'OFFLINE' : 'CONNECTING';
    else state = tokExp ? 'WAITING' : (cred === 'REVOKED' ? 'REVOKED' : 'EXPIRED');
    return {
      server_id: sid, state, label: host, environment: env, owner, tags,
      setup_done: Number(setupDone) === 1, setup_needed: Number(setupDone) !== 1 && (state === 'ONLINE' || state === 'CONNECTING'),
      token_expires_at: tokExp ? new Date(tokExp).toISOString() : null,
      agent: { hostname: agentHost, ip, os, install_dir: ipath, tier, version: ver },
    };
  } finally { conn.release(); }
}
export async function completeServerSetup(serverId, { label, environment, owner, tags }) {
  const sid = Number(serverId);
  const name = strOrNull(label, 256);
  if (!name) throw Object.assign(new Error('a label is required'), { status: 400 });
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : null;
  if (!env) throw Object.assign(new Error('environment must be RND, DEV, TEST or PROD'), { status: 400 });
  const conn = await (await getPool()).getConnection();
  try {
    const dup = await conn.execute(`SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n) AND id <> :s`, { n: name, s: sid });
    if (dup.rows.length) throw Object.assign(new Error('another server already uses this label'), { status: 409 });
    const r = await conn.execute(
      `UPDATE dbops_admin.reg_servers SET hostname = :n, environment = :e, owner = :o, tags = :t, setup_done = 1 WHERE id = :s`,
      { n: name, e: env, o: strOrNull(owner, 255), t: strOrNull(tags, 1024), s: sid });
    if (!r.rowsAffected) throw Object.assign(new Error('server not found'), { status: 404 });
    await conn.commit();
    return { server_id: sid, label: name, environment: env };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}
export async function agentStatuses() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT s.id, s.verification_status, c.reported_version, c.last_heartbeat_at
       FROM dbops_admin.reg_servers s
       LEFT JOIN dbops_admin.agt_credentials c ON c.server_id = s.id`);
    const latest = latestAgentVersion();
    const out = {};
    for (const x of r.rows) {
      const rv = x[2] || null;
      out[Number(x[0])] = {
        status: x[1], version: rv, latest,
        update_available: !!(rv && latest && rv !== latest),
        last_heartbeat_at: x[3] ? new Date(x[3]).toISOString() : null,
      };
    }
    return out;
  } finally { conn.release(); }
}
