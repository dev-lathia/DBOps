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
import * as agtRepo from '../db/repositories/agt.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository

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
    if (!(await regRepo.serverExists(conn, serverId))) throw new Error('server not found: ' + serverId);   // D3c3

    const rawToken = randomSecret(32);                       // 32 bytes -> 64 hex chars
    const tokenHash = sha256hex(rawToken);                   // store hash only
    const expiresAt = new Date(Date.now() + INSTALL_TOKEN_TTL_MIN * 60 * 1000); // now + INSTALL_TOKEN_TTL_MIN

    await agtRepo.insertEnrollmentToken(conn, { serverId, tokenHash, createdBy: createdById, expiresAt });   // D3c3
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
  let tokenId = null;
  try {
    tokenId = await agtRepo.usableTokenId(conn, serverId, tokenHash);   // D3c3
    if (tokenId == null) throw Object.assign(new Error('enrollment failed'), { status: 401 }); // generic

    // issue a long-lived credential; AGT_CREDENTIALS.UNIQUE(server_id) -> one row per server
    const rawCred = randomSecret(32);
    const credHash = sha256hex(rawCred);
    await agtRepo.issueCredential(conn, serverId, credHash);

    // burn the bootstrap token (single-use), same transaction
    await agtRepo.burnToken(conn, tokenId);

    // mark the server VERIFIED on first successful enrollment
    if ((await regRepo.verificationStatus(conn, serverId)) === 'PENDING') {   // D3c3
      await regRepo.markServerVerified(conn, serverId);
    }

    try { await recordAgentHost(conn, serverId, p2.host); } catch (_) { /* facts are best-effort; enrollment must not fail on them */ }
    try {
      const nm = await regRepo.serverNameEnv(conn, serverId);
      if (nm) await emitNotification(conn, { severity: 'ok', category: 'agent', title: 'Agent connected: ' + nm.hostname,
        message: 'The agent enrolled successfully and is now reporting.', env: nm.environment, serverId });
    } catch (_) { /* never fail enrollment on a notification */ }
    await conn.commit();
    return { rawCred };                                       // rawCred shown exactly once here
  } catch (e) {
    await conn.rollback();
    // If we found the token, burn it even on a later error (never leave a usable token).
    if (tokenId != null) {
      try {
        await agtRepo.burnToken(conn, tokenId);
        await conn.commit();
      } catch (_) { /* best effort */ }
    }
    throw e;
  } finally { conn.release(); }
}
export const AGENT_SRC_DIR = process.env.DBOPS_AGENT_SRC || '';   // Batch 67: no hard-coded fallback to another install's agent folder
export const PKG_ROOT_FILES = ['dbops_agent.py'];
// Only these get packaged. Credentials / catalog / pid / db_ids files in the agent dir are
// NEVER included: the file list is built from an explicit allow-pattern, not the directory.
export function packageFileList() {
  if (!AGENT_SRC_DIR) return [];   // Batch 67: DBOPS_AGENT_SRC not set -> nothing to package (never the hub's own working folder)
  const files = PKG_ROOT_FILES.filter((f) => fs.existsSync(path.join(AGENT_SRC_DIR, f)));
  const sd = path.join(AGENT_SRC_DIR, 'scripts');
  if (fs.existsSync(sd))
    for (const f of fs.readdirSync(sd).sort())
      if (/^[a-z0-9_]+\.py$/.test(f)) files.push('scripts/' + f);
  // Batch 60 (D4a, agent 1.23.0): the shared SQL folder. It lives under scripts/ because the updater already on every
  // server copies only dbops_agent.py and scripts/* — a top-level folder would never reach a self-updating agent.
  const qd = path.join(sd, 'sql');
  if (fs.existsSync(qd))
    for (const f of fs.readdirSync(qd).sort())
      if (/^[a-z0-9_]+\.sql$/.test(f)) files.push('scripts/sql/' + f);
  return files;
}
export function latestAgentVersion() {
  if (!AGENT_SRC_DIR) return null;   // Batch 67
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
    return await agtRepo.hasUsableToken(conn, sid, sha256hex(token));   // D3c3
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
    await regRepo.recordAgentHost(conn, vals);   // D3c3
  } catch (e) {
    if (!/ORA-00904/.test(String(e.message))) throw e;      // migration 022 not applied yet: everything except the new column
    await regRepo.recordAgentHostBase(conn, vals);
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
      if (await regRepo.labelTaken(conn, name)) throw Object.assign(new Error('a server with this label already exists'), { status: 409 });
    } else name = 'new-server-' + crypto.randomBytes(3).toString('hex');   // replaced by the post-connect form
    await regRepo.insertPendingServer(conn, { name, environment: env, createdBy });   // D3c3
    const id = await regRepo.newestServerIdByName(conn, name);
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
    await agtRepo.burnOpenTokens(conn, sid);   // D3c3
    await conn.commit();
  } finally { conn.release(); }
  return generateInstall(sid, userId);
}
export async function revokeCredential(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    const revoked = await agtRepo.revokeActiveCredential(conn, sid);   // D3c3
    await agtRepo.burnOpenTokens(conn, sid);
    await regRepo.markServerPending(conn, sid);
    await conn.commit();
    return { revoked };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}
export async function serverSetupState(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    let r;   // D3c3: both versions of the statement, in the repository
    try { r = await regRepo.setupState(conn, sid); }
    catch (e) { if (!/ORA-00904/.test(String(e.message))) throw e; r = await regRepo.setupStateBase(conn, sid); }
    if (!r) throw Object.assign(new Error('server not found'), { status: 404 });
    const { hostname: host, environment: env, setupDone, agentHostname: agentHost, ip, os, installPath: ipath, tier, verification: vs, owner, tags, credentialStatus: cred, agentVersion: ver, tokenExpiresAt: tokExp } = r;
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
    if (await regRepo.labelTakenByOther(conn, name, sid)) throw Object.assign(new Error('another server already uses this label'), { status: 409 });   // D3c3
    const changed = await regRepo.completeSetup(conn, { name, environment: env, owner: strOrNull(owner, 255), tags: strOrNull(tags, 1024), serverId: sid });
    if (!changed) throw Object.assign(new Error('server not found'), { status: 404 });
    await conn.commit();
    return { server_id: sid, label: name, environment: env };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}
export async function agentStatuses() {
  const conn = await (await getPool()).getConnection();
  try {
    const rows = await regRepo.agentStatusRows(conn);   // D3c3
    const latest = latestAgentVersion();
    const out = {};
    for (const x of rows) {
      const rv = x.reportedVersion || null;
      out[x.serverId] = {
        status: x.status, version: rv, latest,
        update_available: !!(rv && latest && rv !== latest),
        last_heartbeat_at: x.lastHeartbeatAt ? new Date(x.lastHeartbeatAt).toISOString() : null,
      };
    }
    return out;
  } finally { conn.release(); }
}
