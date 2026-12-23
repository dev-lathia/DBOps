// Ops Console — backend (zero-dependency Node)
// Serves the built SPA (../web/dist) + JSON API under /api.
// (Batch 18: the hub-local OS collector, hub-local script runner, /api/about and mock routes were removed —
//  everything that touches a monitored host goes through the agent as a named, audited action.)

import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as auth from './auth.js';
import * as agent from './agent.js';
import * as audit from './audit.js';
import * as creds from './credentials.js';   // Phase C2 (batch 42): DBOps database accounts — rotation, approvals, migration
import { cleanPrivParams } from './privparams.js';
import { cleanRelParams } from './relparams.js';
import { cleanAlertParams } from './alertparams.js';
import { als } from './reqctx.js';
audit.init(agent.getPool);
import * as atp from './atp.js';
import * as mailer from './mailer.js';

// R6a: the logical-backup "runs" page is paginated. Only `limit`/`offset` (integers, clamped) are
// forwarded to the agent; the agent keeps 60 as the first-page default and 500 as the page cap.
// batch 26b: the only browser-supplied value the Data Guard read takes is the history window (days), clamped to an integer
function cleanDgParams(sp) {
  const out = {};
  const d = parseInt(sp.days, 10);
  if (Number.isFinite(d)) out.days = Math.max(1, Math.min(d, 365));
  const lg = parseInt(sp.logs, 10);
  if (Number.isFinite(lg)) out.logs = Math.max(1, Math.min(lg, 100));
  return out;
}
function cleanBackupPageParams(sp) {
  const out = {};
  const limit = parseInt(sp.limit, 10);
  const offset = parseInt(sp.offset, 10);
  if (Number.isFinite(limit)) out.limit = Math.max(1, Math.min(limit, 500));
  if (Number.isFinite(offset)) out.offset = Math.max(0, Math.min(offset, 100000));
  if (typeof sp.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.since)) out.since = sp.since;   // window start (ISO date), applied agent-side
  return out;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'web', 'dist');
const PORT = process.env.PORT || 8090;
const hubBase = () => process.env.HUB_PUBLIC_URL || `http://${process.env.HUB_HOST || '127.0.0.1'}:${PORT}`;

// Send (or fall back to returning) a one-time set-password link. The link is only handed back to the
// admin when email could NOT be sent — if the mail went out, no admin ever sees the link.
async function deliverLink({ name, email, token, purpose, expiresHours, invitedBy }) {
  const link = `${hubBase()}/set-password?token=${token}`;
  if (!mailer.validEmail(email)) return { emailed: false, reason: 'no valid email address on the account', inviteLink: link };
  const msg = mailer.buildInviteMessage({ name, link, kind: purpose, expiresHours, invitedBy });
  const r = await mailer.sendMail({ to: email, ...msg });
  if (r.ok) {
    console.log(`[invite] ${purpose} link emailed to ${email} for ${name}`);
    agent.notifyEvent({ severity: 'info', category: 'admin', title: (purpose === 'reset' ? 'Password link emailed to ' : 'Invitation emailed to ') + name,
      message: 'Sent to ' + email + (invitedBy ? ' by ' + invitedBy : '') + '. Link valid for ' + (expiresHours || '?') + ' h.' });
    return { emailed: true };
  }
  console.warn(`[invite] email to ${email} failed: ${r.error}`);
  return { emailed: false, reason: r.error, inviteLink: link };
}

// ===========================================================================
// ===========================================================================
// Auth: DB-backed (SEC_* tables) via auth.js as DBOPS_APP. No static users.
// Role -> permission mapping and sessions live in auth.js. The old static
// USERS/sha256/sha256-hash model is gone; passwords are scrypt in the DB.
// ===========================================================================
// (PERMS / ROLE_PERMS / hasPerm / permsFor / sessions all come from auth.js)

// Cookie helpers
function parseCookies(req) {
  const h = req.headers.cookie || '';
  const out = {};
  h.split(';').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > -1) out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1).trim());
  });
  return out;
}
function cookieToken(req) { return parseCookies(req)['ops_session'] || null; }
function requirePerm(req, perm) {
  const s = auth.getSession(cookieToken(req));
  if (!s) return { err: { code: 401, msg: 'Not authenticated' }, user: null };
  if (!(s.perms || []).includes(perm))
    return { err: { code: 403, msg: `Requires permission ${perm}` }, user: s };
  return { user: s };
}

// ===========================================================================
// Routing
// ===========================================================================
async function handleApiImpl(req, res, pathname, body) {
  const sess0 = auth.getSession(cookieToken(req));     // who is asking (captured before the handler can end the session, e.g. logout)
  const send = (code, obj, extraHeaders = {}) => {
    audit.hook(req, pathname, body, code, obj, sess0);   // one central place records every mutating request (batch 19)
    const headers = { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders };
    res.writeHead(code, headers);
    res.end(JSON.stringify(obj));
  };

  // --- auth (public) ---
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const { username, password } = body || {};
    const ip = req.socket && req.socket.remoteAddress;
    // audit: a failed attempt is attributed to the account only if it really exists; otherwise the typed text is NOT stored
    // (people sometimes type a password into the user-name box). Unknown names fold into one "(unknown account)" bucket.
    const hideUnknown = async () => { let known = false; try { known = await auth.userExists(username); } catch (_e) {} if (!known) audit.annotate({ actor: '(unknown account)', label: '(unknown account)', flags: { typed_name_not_recorded: true } }); };
    if (auth.loginBlocked(username, ip)) { await hideUnknown(); return send(429, { error: 'Too many failed logins. Try again in a few minutes.' }); }
    try {
      const user = await auth.authenticate(username, password);
      if (!user) { auth.loginFailed(username, ip); await hideUnknown(); return send(401, { error: 'Invalid credentials' }); }
      auth.loginSucceeded(username, ip);
      const token = auth.newSession(user, ip);
      const sess = auth.getSession(token);
      return send(200, { ok: true, username: user.name, roles: user.roles, perms: sess ? sess.perms : [], envs: user.envs }, {
        'Set-Cookie': `ops_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${60*60*8}`,
      });
    } catch (e) { return send(500, { error: 'auth error: ' + e.message }); }
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    auth.deleteSession(cookieToken(req));
    return send(200, { ok: true }, { 'Set-Cookie': 'ops_session=; HttpOnly; Path=/; Max-Age=0' });
  }
  if (pathname === '/api/auth/me') {
    const s = auth.getSession(cookieToken(req));
    if (!s) return send(401, { error: 'Not authenticated' });
    return send(200, { username: s.username, roles: s.roles, perms: s.perms, envs: s.envs });
  }
  if (pathname === '/api/auth/password' && req.method === 'POST') {
    const tok = cookieToken(req); const s = auth.getSession(tok);
    if (!s) return send(401, { error: 'Not authenticated' });
    const ip = req.socket && req.socket.remoteAddress;
    if (auth.loginBlocked(s.username, ip)) return send(429, { error: 'Too many attempts. Try again in a few minutes.' });
    const { current, next } = body || {};
    try {
      await auth.changeOwnPassword(s.userId, s.username, String(current || ''), next, tok);
      auth.loginSucceeded(s.username, ip);
      return send(200, { ok: true });
    } catch (e) {
      if (e.wrongCurrent) auth.loginFailed(s.username, ip);   // counts toward the same throttle as login
      return send(e.status || 500, { error: e.message });
    }
  }
  if (pathname === '/api/auth/permissions') {
    const s = auth.getSession(cookieToken(req));
    if (!s) return send(401, { error: 'Not authenticated' });
    return send(200, { roles: s.roles, perms: s.perms, envs: s.envs });
  }

  // ===== Admin: user management (DB-backed, Admin-only, never exposes password_hash) =====
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, { users: await auth.listUsers() }); }
    catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/admin/users' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    const { name, email, password, roles, envs } = body || {};
    try {
      if (password) return send(201, { user: await auth.createUser({ name, email, password, roles, envs }) });   // legacy: admin-set password
      const inv = await auth.inviteUser({ name, email, roles, envs }, guard.user.userId);
      const d = await deliverLink({ name: inv.user.name || name, email, token: inv.token, purpose: inv.purpose, expiresHours: inv.expiresHours, invitedBy: guard.user.username });
      return send(201, { user: inv.user, ...d });
    }
    catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  const linkMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/reset-link$/);
  if (linkMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      try { const was = await auth.userBrief(linkMatch[1]); if (was) audit.annotate({ label: was.name }); } catch (_e) {}
      const l = await auth.issueUserLink(linkMatch[1], guard.user.userId);
      return send(200, { purpose: l.purpose, ...(await deliverLink({ name: l.name, email: l.email, token: l.token, purpose: l.purpose, expiresHours: l.expiresHours, invitedBy: guard.user.username })) });
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // ---- public set-password flow (invite / reset links) ----
  if (pathname === '/set-password' && req.method === 'GET') {
    try { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); return res.end(await readFile(path.join(__dirname, 'set_password.html'), 'utf8')); }
    catch (_) { return send(500, { error: 'page not available' }); }
  }
  if (pathname === '/api/auth/setup-info' && req.method === 'GET') {
    const ip = req.socket && req.socket.remoteAddress;
    if (auth.loginBlocked('setup-link', ip)) return send(429, { error: 'Too many attempts. Try again in a few minutes.' });
    try {
      const info = await auth.describeToken(new URL(req.url, 'http://x').searchParams.get('token'));
      if (!info) { auth.loginFailed('setup-link', ip); return send(404, { error: 'invalid or expired link' }); }
      return send(200, info);
    } catch (e) { return send(500, { error: 'lookup failed' }); }
  }
  if (pathname === '/api/auth/set-password' && req.method === 'POST') {
    const ip = req.socket && req.socket.remoteAddress;
    if (auth.loginBlocked('setup-link', ip)) return send(429, { error: 'Too many attempts. Try again in a few minutes.' });
    const { token, password } = body || {};
    try { const r = await auth.redeemToken(token, String(password || '')); auth.loginSucceeded('setup-link', ip); return send(200, { ok: true, name: r.name }); }
    catch (e) { auth.loginFailed('setup-link', ip); return send(e.status || 500, { error: e.status ? e.message : 'could not set password' }); }
  }
  if (pathname.startsWith('/api/admin/users/') && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = Number(pathname.split('/').pop());
    const { email, password, roles, envs, status } = body || {};
    // audit: snapshot the person's name and what they had BEFORE the change (the trail keeps the old values, not only the new ones)
    try { const was = await auth.userBrief(id); if (was) audit.annotate({ label: was.name, before: { status: was.status, roles: was.roles, envs: was.envs }, flags: password ? { password_reset_by_admin: true } : undefined }); } catch (_e) {}
    try { return send(200, { user: await auth.updateUser(id, { email, password, roles, envs, status }) }); }
    catch (e) { return send(400, { error: e.message }); }
  }
  if (pathname.startsWith('/api/admin/users/') && req.method === 'DELETE') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = Number(pathname.split('/').pop());
    try { const was = await auth.userBrief(id); if (was) audit.annotate({ label: was.name, before: { status: was.status, roles: was.roles, envs: was.envs } }); } catch (_e) {}
    try { await auth.deleteUser(id); return send(200, { ok: true, id: id }); } catch (e) { return send(400, { error: e.message }); }
  }
  if (pathname === '/api/admin/roles' && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.users');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, { roles: await auth.listRoles(), rolePerms: auth.ROLE_PERMS }); }
    catch (e) { return send(500, { error: e.message }); }
  }

  // ===== Registry (REG_SERVERS / REG_DATABASES / REG_PDBS) - "add things" =====
  // Read: any authenticated (view.details). Write: Admin (manage.settings).
  if (pathname === '/api/registry/servers' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const [servers, st] = await Promise.all([auth.listServers(), agent.agentStatuses().catch(() => ({}))]);
      return send(200, { servers: servers.map((x) => ({ ...x, agent: st[x.id] || null })),
                         latestAgentVersion: agent.latestAgentVersion() });
    }
    catch (e) { return send(500, { error: e.message }); }
  }

  if (pathname === '/api/registry/servers' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const { hostname, ip, os, isOci, connectionRef, environment } = body || {};
    try { return send(201, await auth.addServer({ hostname, ip, os, isOci, connectionRef, environment })); }
    catch (e) { return send(400, { error: e.message }); }
  }
  if (pathname === '/api/registry/databases' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const { serverId, name, version, cdbMode, role, connectionRef, environment, sid, credManaged, roUser, wrUser } = body || {};
    if (sid && !/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(String(sid))) return send(400, { error: 'invalid SID' });
    if (connectionRef && !/^[A-Za-z0-9_.\-]+:\d{1,5}\/[A-Za-z0-9_.$#\-]+$/.test(String(connectionRef).trim()))
      return send(400, { error: 'Connection string must look like host:port/service (no user or password in it — credentials live on the server).' });
    try { agent.invalidateAgentConfig(); return send(201, await auth.addDatabase({ serverId, name, version, cdbMode, role, connectionRef, environment, sid, credManaged, roUser, wrUser })); }
    catch (e) { return send(400, { error: e.message }); }
  }
  if (/^\/api\/registry\/databases\/\d+\/sid$/.test(pathname) && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await auth.setDatabaseSid(pathname.split('/')[4], (body || {}).sid); agent.invalidateAgentConfig(); return send(200, r); }
    catch (e) { return send(400, { error: e.message }); }
  }
  if (pathname === '/api/registry/pdbs' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const { databaseId, pdbName } = body || {};
    try { return send(201, await auth.addPdb({ databaseId, pdbName })); }
    catch (e) { return send(400, { error: e.message }); }
  }

  // ---- Add Database: oratab candidates + real connection check (agent-run, read-only) ----
  const oraMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/oratab$/);
  if (oraMatch && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await agent.listOratab(oraMatch[1], guard.user); return send(200, r.data || { entries: [] }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const detMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/detect-database$/);
  if (detMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await agent.detectDatabase(detMatch[1], (body || {}).sid, guard.user); return send(200, r.data); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const tcMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/test-connection$/);
  if (tcMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await agent.testConnection(tcMatch[1], (body || {}).service, guard.user); return send(200, r.data); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // ---- Add / remove database: provision accounts, verify, remove (all agent-run, all audited) ----
  const provMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/provision-database$/);
  if (provMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    if (!(guard.user.perms || []).includes('run.actions')) return send(403, { error: 'Requires run.actions' });
    try { return send(200, await agent.provisionDatabase(provMatch[1], (body || {}).sid, (body || {}).with_write !== false, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const verMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)\/verify$/);
  if (verMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.verifyDatabase(verMatch[1], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const delMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)$/);
  if (delMatch && req.method === 'DELETE') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    if (!(guard.user.perms || []).includes('run.actions')) return send(403, { error: 'Requires run.actions' });
    try { return send(200, await agent.removeDatabase(delMatch[1], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const delSrv = pathname.match(/^\/api\/registry\/servers\/(\d+)$/);
  if (delSrv && req.method === 'DELETE') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    if (!(guard.user.perms || []).includes('run.actions')) return send(403, { error: 'Requires run.actions' });
    try { return send(200, await agent.removeServer(delSrv[1], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message, ...(e.databases ? { databases: e.databases } : {}) }); }
  }
  // ---- Collectors (Admin) ----
  if (pathname === '/api/admin/collectors' && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, { collectors: await agent.listCollectors() }); } catch (e) { return send(500, { error: e.message }); }
  }
  const colMatch = pathname.match(/^\/api\/admin\/collectors\/([a-z]+)$/);
  if (colMatch && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, { collector: await agent.setCollector(colMatch[1], body || {}, guard.user) }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // batch 24: where does each of the DBA's own log tables live on this database? (owner differs per database; stored per database)
  if (pathname === '/api/cur/logtables' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const sp = new URL(req.url, 'http://x').searchParams; return send(200, await agent.listLogTables(sp.get('database_id'), sp.get('pdb_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const logtMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)\/logtables\/resolve$/);
  if (logtMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.resolveLogTables(logtMatch[1], body && body.pdb_id ? Number(body.pdb_id) : null, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const syncMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)\/sync-pdbs$/);
  if (syncMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.syncPdbs(syncMatch[1], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== Agent installer (public by design: contains no secrets) =====
  // install.sh is a static script; the package is gated on a live, unused bootstrap token.
  if (pathname === '/install.sh' && req.method === 'GET') {
    try {   // legacy / update flow: same template, no embedded package (it downloads it with the token)
      const txt = await agent.renderInstaller({ hub: '', serverId: '', token: '', dbIds: '', embed: false });
      res.writeHead(200, { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(txt);
    } catch (_) { return send(500, { error: 'installer not available' }); }
  }
  // PACKAGE: a self-contained script (hub URL + server id + one-time token + the agent itself baked in). A box has no
  // dashboard session, so the single-use token in the URL IS the authorization (same exposure as `--token`).
  const pkgMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/install-package$/);
  if (pkgMatch && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const id = Number(pkgMatch[1]);
    try {
      if (!(await agent.checkBootstrapToken(id, q.get('token')))) {
        console.warn(`[install] package refused for server ${id}: token expired, used or wrong (from ${req.socket.remoteAddress})`);
        res.writeHead(200, { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(agent.installerErrorScript('this install link is expired or already used - open the server in the dashboard and press Regenerate package'));
      }
      const dbIds = (await agent.dbIdsForServer(id)).join(',');
      const txt = await agent.renderInstaller({ hub: hubBase(), serverId: id, token: q.get('token'), dbIds, embed: true });
      const h = { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' };
      if (q.get('dl') === '1') h['Content-Disposition'] = `attachment; filename="dbops-install-${id}.sh"`;
      res.writeHead(200, h);
      return res.end(txt);
    } catch (e) {
      res.writeHead(200, { 'Content-Type': 'text/x-shellscript; charset=utf-8' });
      return res.end(agent.installerErrorScript('the hub could not build the install package: ' + e.message));
    }
  }
  if (pathname === '/agent/package.tgz' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    try {
      if (!(await agent.checkBootstrapToken(q.get('server'), q.get('token')))) return send(401, { error: 'invalid or expired token' });
      if (!agent.streamAgentPackage(res)) return send(500, { error: 'agent package source not found on hub' });
      return;
    } catch (e) { return send(500, { error: e.message }); }
  }

  // ===== Batch 30 (F-2a): ATP Object-Storage "Bucket" view — READ-ONLY (a SELECT over DBMS_CLOUD.LIST_OBJECTS), manual trigger only =====
  // view.details like every other live read; env-scoped to the ATP database; audited in ACT_RUN_LOG. The browser sends IDs only.
  if (pathname === '/api/atp/buckets' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.listAtpBuckets(guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/bucket-objects' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpBucket(sp.get('database_id'), sp.get('bucket_id'), guard.user, { limit: sp.get('limit') })); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Batch 31b (F-2c): ATP Bucket browser — every active bucket in one read (same SELECT-only path, one audit row, busy lock shared).
  if (pathname === '/api/atp/bucket-objects/all' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpBucketsAll(sp.get('database_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // Batch 31 (F-2b): ATP Resources / Analysis packs — fixed SELECT-only queries, manual trigger, env-scoped, audited.
  if (pathname === '/api/atp/pack' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpPack(sp.get('database_id'), sp.get('pack'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== Batch 15: Oracle ATP (wallet) — all admin-only; secrets never returned =====
  if (pathname === '/api/atp/wallet' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await atp.stageWallet(body && body.__raw, body && body.filename)); }
    catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  if (pathname === '/api/atp/test' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await atp.testStage(body || {})); }
    catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  if (pathname === '/api/atp/databases' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const b = body || {}; let reg = null;
    try {
      if (!b.stage_id || !b.alias || !b.user || !b.password) return send(400, { error: 'wallet, service, user and password are required' });
      const t = b.skip_test ? null : await atp.testStage(b);          // identity is learned from the database when it is reachable
      reg = await agent.registerAtpDatabase({ name: b.name, environment: b.environment, alias: b.alias, user: b.user, identity: t && t.ok ? t.identity : null, createdBy: guard.user.userId });
      const { walletName } = atp.commitStage({ stage_id: b.stage_id, dbId: reg.id, alias: b.alias, user: b.user, password: b.password, wallet_password: b.wallet_password });
      await agent.setAtpWalletName(reg.id, walletName);
      agent.atpPollOnce().catch(() => {});                              // first telemetry right away, not after the next cycle
      return send(200, { ok: true, database: reg, verified: !!(t && t.ok), test: t ? { ok: t.ok, kind: t.kind, message: t.message } : null });
    } catch (e) {
      if (reg) { try { await agent.removeDatabase(reg.id, guard.user); } catch (_) { /* best effort rollback of the registry row */ } }
      return send(e.status || 400, { error: e.message });
    }
  }
  if (/^\/api\/atp\/stage\/[a-f0-9]{24}$/.test(pathname) && req.method === 'DELETE') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    atp.discardStage(pathname.split('/')[4]); return send(200, { ok: true });
  }

  // ===== Batch 14: minimal Add Server, setup state, regenerate / revoke, post-connect form =====
  const installCmds = (id, token) => {
    const base = hubBase(); const url = `${base}/api/registry/servers/${id}/install-package?token=${token}`;
    return { url, default_cmd: `curl -fsSL "${url}" | bash`, override_cmd: `curl -fsSL "${url}" | bash -s -- --install-dir /your/path`,
             download_url: url + '&dl=1', default_dir: agent.DEFAULT_AGENT_HOME };
  };
  if (pathname === '/api/registry/servers/quick' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const srv = await agent.quickAddServer({ label: (body || {}).label, environment: (body || {}).environment, createdBy: guard.user.userId });
      const { rawToken, expiresAt } = await agent.generateInstall(srv.id, guard.user.userId);
      return send(200, { ok: true, server: srv, token_expires_at: expiresAt.toISOString(), ...installCmds(srv.id, rawToken) });
    } catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  const srvMatch = pathname.match(/^\/api\/registry\/servers\/(\d+)\/(setup-state|regenerate|revoke|setup)$/);
  if (srvMatch) {
    const id = Number(srvMatch[1]); const what = srvMatch[2];
    const guard = requirePerm(req, what === 'setup-state' ? 'view.details' : 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      if (what === 'setup-state' && req.method === 'GET') return send(200, await agent.serverSetupState(id));
      if (what === 'regenerate' && req.method === 'POST') {
        const { rawToken, expiresAt } = await agent.regenerateInstall(id, guard.user.userId);
        return send(200, { ok: true, server_id: id, token_expires_at: expiresAt.toISOString(), ...installCmds(id, rawToken) });
      }
      if (what === 'revoke' && req.method === 'POST') return send(200, { ok: true, ...(await agent.revokeCredential(id)) });
      if (what === 'setup' && req.method === 'POST') return send(200, { ok: true, ...(await agent.completeServerSetup(id, body || {})) });
    } catch (e) { return send(e.status || 400, { error: e.message }); }
  }

  // ===== Phase 1: agent enrollment + OS telemetry =====
  // (1) generate-install — Admin-only. Creates a one-use bootstrap token, stores
  //     only its SHA-256 hash, returns the raw token once + a copy-paste install cmd.
  if (pathname.startsWith('/api/registry/servers/') && pathname.endsWith('/generate-install') && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = Number(pathname.split('/')[4]);
    if (!Number.isInteger(id) || id <= 0) return send(400, { error: 'invalid server id' });
    try {
      const { rawToken, expiresAt } = await agent.generateInstall(id, guard.user.userId);
      const base = `http://${process.env.HUB_HOST || '127.0.0.1'}:${PORT}`;
      // update goes to the directory the agent REPORTED for itself (batch 14); env/legacy default only for agents that never reported one
      const installDir = (await auth.serverInstallPath(id)) || process.env.AGENT_INSTALL_DIR || '/backup/dbops_agent';
      const dbIds = (await agent.dbIdsForServer(id)).join(',');
      // The same command installs a new agent and re-runs as an update (idempotent).
      const installCmd = `curl -sSL ${base}/install.sh | bash -s -- --hub ${base} --server ${id} --token ${rawToken} --install-dir ${installDir}` + (dbIds ? ` --db-ids ${dbIds}` : '');
      return send(200, {
        ok: true, server_id: id,
        token: rawToken,                 // shown EXACTLY ONCE
        token_expires_at: expiresAt.toISOString(),
        install_cmd: installCmd,
        install_path: installDir,        // Batch 17: show the install path in the UI
        note: 'Copy the token/install command now. It is shown only once and is single-use.',
      });
    } catch (e) { return send(400, { error: e.message }); }
  }

  // (2) enroll — public (agent self-auth via bootstrap token; no session).
  //     Returns the raw long-lived credential EXACTLY ONCE.
  if (pathname === '/api/agent/enroll' && req.method === 'POST') {
    try {
      const { rawCred } = await agent.enroll(body || {});
      return send(200, { ok: true, credential: rawCred });
    } catch (e) {
      const code = e.status === 401 ? 401 : 400;
      return send(code, { error: e.message });
    }
  }

  // (3) telemetry — public (agent self-auth via long-lived credential).
  if (pathname === '/api/agent/telemetry' && req.method === 'POST') {
    try {
      const out = await agent.ingestTelemetry(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // (4) db-telemetry — public (agent self-auth via long-lived credential, Phase 2).
  //     Separate from OS telemetry: a DB-less server pushes OS only; a DB host
  //     pushes both. Identity-binding: every database_id must belong to the
  //     authenticated server_id, else the whole payload is rejected (400).
  if (pathname === '/api/agent/db-telemetry' && req.method === 'POST') {
    try {
      const out = await agent.ingestDbTelemetry(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // ===== Phase 2: DB current-state reads (frontend Database Health + Tablespace) =====
  // GET /api/cur/database?id=  -> { db: {...} }   (matches listCurDb shape the UI uses)
  if (pathname === '/api/cur/database' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    if (!id) return send(400, { error: 'id required' });
    try { return send(200, { db: await auth.listCurDb(id) }); }
    catch (e) { return send(500, { error: e.message }); }
  }
  // GET /api/cur/tablespaces?database_id= -> { tablespaces: [...] } (listCurTablespaces shape)
  if (pathname === '/api/cur/tablespaces' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    if (!id) return send(400, { error: 'database_id required' });
    try { return send(200, { tablespaces: await auth.listCurTablespaces(id) }); }
    catch (e) { return send(500, { error: e.message }); }
  }

  // GET /api/cur/backup-history?database_id=&days= -> { days, jobs:[...], current, missing } (batch 22)
  if (pathname === '/api/cur/backup-history' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const q = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.backupHistory(q.get('database_id'), q.get('days'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // GET /api/cur/arch-history?database_id=&days= -> { days, points:[{t,fra_pct,...}], current, missing } (batch 21)
  if (pathname === '/api/cur/arch-history' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const q = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.archHistory(q.get('database_id'), q.get('days'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== PHASE 3: job-poll/write-action channel =====
  // (1) LONG-POLL — agent asks "anything pending for me?". Held open up to 25s;
  //     returns the claimed job immediately, or 204 at the ceiling so the agent
  //     reconnects (firewall-timeout avoidance, §6.2 — NOT a delay).
  //     Auth: server_id + credential (SHA-256, identity-bound), same as telemetry.
  //     POST with the credential in the BODY (not a query string) so the secret
  //     can't leak into access logs / reverse-proxy logs — same discipline as the
  //     other three agent endpoints.
  if (pathname === '/api/agent/update-package' && req.method === 'POST') {
    // Batch 17: one-click self-update. The agent authenticates with its long-lived credential;
    // the hub streams the current package. The agent then replaces its own code + self-restarts.
    try {
      const code = await agent.updatePackage(res, body);
      if (code !== 200) send(code, { error: code === 401 ? 'unauthorized' : 'could not build the package' });
    } catch (e) { try { send(500, { error: e.message }); } catch (_) {} }
    return;
  }
  if (pathname === '/api/agent/poll-jobs' && req.method === 'POST') {
    const b = body || {};
    const sid = b.server_id != null ? b.server_id : b.serverId;
    const credential = b.credential;
    const catalogVersion = b.catalog_version != null ? b.catalog_version : b.catalogVersion;
    try {
      const out = await agent.pollJobs(credential, sid, catalogVersion);
      const cfg = { schedule: out.schedule, db_targets: out.db_targets };
      if (!out.job) {
        // idle: still 200 so the collector schedule / database targets reach the agent within one poll
        return send(200, { job: null, catalog_version: out.catalog_version, catalog_delta: out.catalog_delta || null, ...cfg });
      }
      // a job was claimed — send it (+ catalog_delta if the agent is out of date)
      return send(200, {
        job: out.job,
        catalog_version: out.catalog_version,
        catalog_delta: out.catalog_delta || null,
        ...cfg,
      });
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // (2) JOB-RESULT — agent reports COMPLETED/FAILED for a job it was handed.
  //     Identity-bound; rejects double-reporting (terminal state).
  if (pathname === '/api/agent/job-result' && req.method === 'POST') {
    try {
      const out = await agent.reportJobResult(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : (e.status === 404 ? 404 : 500));
      return send(code, { error: e.message });
    }
  }

  // (3) TRIGGER — a UI/admin action creates a PENDING job. RBAC-gated on the
  //     string permission 'run.actions' (the live RBAC model), env-scoped.
  if (pathname === '/api/actions/trigger' && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const b = body || {};
      if (/_cron_entry$/.test(String(b.action_name || '')) && !(guard.user.perms || []).includes('manage.crontab'))
        return send(403, { error: 'Requires manage.crontab' });
      const out = await agent.triggerAction({
        serverId: b.server_id, databaseId: b.database_id,
        actionName: b.action_name, parameters: b.parameters,
      }, guard.user);
      return send(201, out);
    } catch (e) {
      const code = e.status === 403 ? 403 : (e.status === 404 ? 404 : (e.status === 409 ? 409 : 400));
      return send(code, { error: e.message });
    }
  }

  // Phase C2 (batch 42): DBOps database accounts. Reading needs view.details; every change needs run.actions and the
  // environment scope (checked inside credentials.js). The changes themselves run as audited WRITE actions on the agent.
  if (pathname === '/api/credentials' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await creds.listCredentials(guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/credentials/action' && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const b = body || {};
      return send(200, await creds.runCredentialAction(String(b.kind || ''), Number(b.db_id), b.dry_run === true, guard.user));
    } catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  if ((pathname === '/api/credentials/approve' || pathname === '/api/credentials/cancel') && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const id = Number((body || {}).request_id);
      return send(200, pathname.endsWith('approve') ? await creds.approveRotation(id, guard.user) : await creds.cancelRotation(id, guard.user));
    } catch (e) { return send(e.status || 400, { error: e.message }); }
  }

  // (4) RECENT JOBS — the UI polls this to display action history + live status.
  if (pathname === '/api/actions/recent' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const url = new URL(req.url, 'http://x');
      const limit = Number(url.searchParams.get('limit') || 50);
      return send(200, { jobs: await agent.listRecentJobs(limit) });
    } catch (e) { return send(500, { error: e.message }); }
  }

  // ===== PHASE 5: capacity planning (Layer 2 rollups) =====
  // (B) TABLESPACE CAPACITY — current state (CUR_TABLESPACE_STATUS) + latest
  //     day's growth/prediction (MET_TABLESPACE_DAILY_MV). Auth: view.details
  //     (same as the other current-state reads). database_id is optional: omit
  //     it to get the whole fleet.
  if (pathname === '/api/capacity/tablespaces' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    try {
      const rows = await agent.listCapacityTablespaces(id ? Number(id) : null);
      return send(200, { tablespaces: rows });
    } catch (e) { return send(500, { error: e.message }); }
  }



  // ===== Batch 12: fleet overview, derived alerts, PDB inventory =====
  if (pathname === '/api/overview' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.fleetOverview()); } catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/alerts' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.listAlerts()); } catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/cur/pdbs' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    if (!id) return send(400, { error: 'database_id required' });
    try { return send(200, { pdbs: await auth.listCurPdbs(id) }); } catch (e) { return send(500, { error: e.message }); }
  }

  // ===== Live DB-detail reads — routed THROUGH THE AGENT (read-lane jobs) =====
  // The hub never connects into a monitored DB. database_id is required; the job
  // runs on the agent of the server that owns it and is env-scoped + audited.
  const LIVE_KEYS = { sessions: 'sessions', objects: 'objects', users: 'users',
                      fragmentation: 'fragmentation', dataguard: 'dataguard', dggroup: 'dggroup', datafiles: 'datafiles', tablespaces: 'tablespaces', health: 'health', pdbs: 'pdbs', archivelog: 'archivelog', redo: 'redo', backups: 'backups',
                      logicalbackups: 'logicalbackups', instance: 'instance', parameters: 'parameters', privileges: 'privileges', alerthistory: 'alerthistory', alerttail: 'alerttail', profiles: 'profiles', downtime: 'downtime', relations: 'relations' };
  const liveMatch = pathname.match(/^\/api\/cur\/live\/([a-z]+)$/);
  if (liveMatch && LIVE_KEYS[liveMatch[1]] && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const sp = new URL(req.url, 'http://x').searchParams;
      const r = await agent.readLive(liveMatch[1], sp.get('database_id'), guard.user, { fresh: sp.get('fresh') === '1', pdbId: sp.get('pdb_id'),
        params: liveMatch[1] === 'privileges' ? cleanPrivParams(Object.fromEntries(sp)) : (liveMatch[1] === 'alerthistory' || liveMatch[1] === 'alerttail') ? cleanAlertParams(liveMatch[1], Object.fromEntries(sp)) : liveMatch[1] === 'logicalbackups' ? cleanBackupPageParams(Object.fromEntries(sp)) : (liveMatch[1] === 'dataguard' || liveMatch[1] === 'dggroup') ? cleanDgParams(Object.fromEntries(sp)) : (liveMatch[1] === 'relations') ? cleanRelParams(Object.fromEntries(sp)) : undefined });
      return send(200, { [liveMatch[1]]: r.data, job_id: r.job_id });
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Server cron inventory (agent-run `crontab -l`). Requires view.crontab.
  const cronMatch = pathname.match(/^\/api\/servers\/(\d+)\/cron$/);
  if (cronMatch && req.method === 'GET') {
    const guard = requirePerm(req, 'view.crontab');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await agent.readCron(cronMatch[1], guard.user); return send(200, { entries: (r.data && r.data.entries) || [], job_id: r.job_id }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // The script a cron line runs (agent reads it; the line must exist in the crontab, secrets are masked on the box).
  // Scripts can contain sensitive detail, so this needs manage.crontab (user/admin), not just view.crontab.
  const cronScriptMatch = pathname.match(/^\/api\/servers\/(\d+)\/cron\/script$/);
  if (cronScriptMatch && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.crontab');
    if (guard.err) return send(guard.err.code, guard.err);
    const line = new URL(req.url, 'http://x').searchParams.get('line') || '';
    if (!line.trim() || line.length > 1000 || /[\x00-\x1f\x7f]/.test(line)) return send(400, { error: 'invalid cron line' });
    try { const r = await agent.readCronScript(cronScriptMatch[1], line, guard.user); return send(200, { ...(r.data || {}), job_id: r.job_id }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // ===== Audit viewer (batch 19): one merged timeline of actions (ACT_RUN_LOG) + security/admin events (AUDIT_EVENTS) =====
  // shared by every audit read: range + the Batch-23 filters, parsed from the query string
  const auditOpts = (sp) => ({ limit: sp.get('limit'), before: sp.get('before'), from: sp.get('from'), to: sp.get('to'),
    cats: (sp.get('cat') || '').split(',').filter(Boolean), includeReads: sp.get('reads') === '1', q: sp.get('q'),
    actor: sp.get('actor'), outcome: sp.get('outcome'), action: sp.get('action'), ip: sp.get('ip'), targetType: sp.get('tt'), targetId: sp.get('tid') });
  const auditRoute = async (name, fn) => {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await fn(new URL(req.url, 'http://x').searchParams, guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  };
  if (req.method === 'GET' && pathname === '/api/audit') return auditRoute('list', (sp) => audit.list(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/summary') return auditRoute('summary', () => audit.summary());
  if (req.method === 'GET' && pathname === '/api/audit/entry') return auditRoute('entry', (sp) => audit.getEntry(sp.get('key')));
  if (req.method === 'GET' && pathname === '/api/audit/facets') return auditRoute('facets', (sp) => audit.facets(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/people') return auditRoute('people', (sp) => audit.people(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/signins') return auditRoute('signins', (sp) => audit.signins(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/sessions') return auditRoute('sessions', () => ({ sessions: auth.listSessions() }));
  if (req.method === 'GET' && pathname === '/api/audit/export') {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const sp = new URL(req.url, 'http://x').searchParams;
      const opts = auditOpts(sp); const r = await audit.exportRows(opts);
      // exporting the trail is itself recorded (who took a copy, of what, how many rows)
      audit.record({ category: 'AUDIT', action: 'audit_exported', outcome: 'OK', actorUserId: guard.user.userId != null ? Number(guard.user.userId) : null, actorName: guard.user.username,
        targetType: null, targetId: null, targetLabel: null, detail: JSON.stringify({ rows: r.rows.length, capped: r.capped, from: opts.from || null, to: opts.to || null, cats: opts.cats.join(',') || null, actor: opts.actor || null, outcome: opts.outcome || null, q: opts.q ? String(opts.q).slice(0, 80) : null }),
        ip: req.socket && req.socket.remoteAddress, ua: String(req.headers['user-agent'] || '').slice(0, 200) });
      const csv = audit.toCsv(r.rows, r.capped);
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dbops-audit.csv"', 'Cache-Control': 'no-store' });
      return res.end(csv);
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Notification & Events center (events, not alerts). Visibility is environment-scoped inside listNotifications.
  if (pathname === '/api/notifications' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.dashboards');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const sp = new URL(req.url, 'http://x').searchParams;
      return send(200, await agent.listNotifications(guard.user, { limit: sp.get('limit'), severity: sp.get('severity') }));
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/notifications/read' && req.method === 'POST') {
    const guard = requirePerm(req, 'view.dashboards');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.markNotificationsRead(guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // One job's status/output — the UI polls this after triggering a write.
  if (pathname === '/api/actions/job' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.getJob(new URL(req.url, 'http://x').searchParams.get('id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== PHASE 5 (Part C): full audit log — for the Auditor role =====
  // Full ACT_RUN_LOG detail (actor, timestamps, parameters, output, before/
  // after state, action version, Ticket). Auth: view.audit — a DEDICATED
  // permission held only by admin + auditor (NOT readonly/user). This is what
  // makes the Auditor role meaningful: the full action trail is visible to a
  // compliance viewer without giving them Admin power or trigger ability.
  // (The trimmed /api/actions/recent stays on view.details for all roles.)
  // database_id + limit are optional filters.
  if (pathname === '/api/actions/audit' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    const url = new URL(req.url, 'http://x');
    const limit = Number(url.searchParams.get('limit') || 100);
    const dbId = url.searchParams.get('database_id');
    try {
      const rows = await agent.listAuditLog(limit, dbId ? Number(dbId) : null);
      return send(200, { entries: rows });
    } catch (e) { return send(500, { error: e.message }); }
  }



// ===== Current-state (CUR_*) telemetry reads =====
  if (pathname === '/api/cur/server' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    if (!id) return send(400, { error: 'id required' });
    try { return send(200, { server: await auth.listCurServer(id) }); }
    catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/cur/db' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    if (!id) return send(400, { error: 'id required' });
    try {
      const db = await auth.listCurDb(id);
      const ts = await auth.listCurTablespaces(id);
      const sess = await auth.listCurSessions(id);
      return send(200, { db, tablespaces: ts, sessions: sess });
    } catch (e) { return send(500, { error: e.message }); }
  }

  // Public health probe
  if (pathname === '/api/health')
    return send(200, { ok: true, time: new Date().toISOString() });

  // --- everything below requires auth (Viewer+) ---
  const guard = requirePerm(req, 'view.dashboards');
  if (guard.err) return send(guard.err.code, guard.err);

  return send(404, { error: 'Not found' });
}

// ===========================================================================
// Static SPA serving
// ===========================================================================
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.jsx':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png',
  '.jpg':'image/jpeg', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2',
  '.map':'application/json', '.txt':'text/plain; charset=utf-8' };

async function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const isAsset = urlPath.includes('.') && urlPath !== '/';
  let filePath = path.join(DIST, isAsset ? urlPath : 'index.html');
  if (!filePath.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (!existsSync(filePath) || !(await stat(filePath)).isFile()) filePath = path.join(DIST, 'index.html');
  try {
    const b = await readFile(filePath);
    const isHtml = path.extname(filePath) === '.html';
    const cc = isHtml ? 'no-cache' : 'max-age=31536000, immutable';   // hashed assets are content-hashed -> safe to cache forever; index.html always revalidates so a new build is picked up
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': cc });
    res.end(b);
  } catch { res.writeHead(500); res.end('Server error'); }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const rctx = { ip: req.socket && req.socket.remoteAddress, ua: String(req.headers['user-agent'] || '').slice(0, 200) };
  const handleApi = (...args) => als.run(rctx, () => handleApiImpl(...args));
  // SPA and API are served from the same origin, so no CORS headers are needed.
  // (Was: Allow-Origin '*' + Allow-Credentials, which invites cross-site abuse.)
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // These routes are NOT under /api/ but are handled by handleApi (must be checked before the SPA static fallback).
  if (pathname === '/install.sh' || pathname === '/agent/package.tgz' || pathname === '/set-password') {
    return handleApi(req, res, pathname, null);
  }

  if (pathname.startsWith('/api/')) {
    let body = null;
    if (pathname === '/api/atp/wallet' && req.method === 'POST') {
      // raw zip upload (a JSON parser would corrupt it): authenticate FIRST, then read at most MAX_ZIP bytes
      const g = requirePerm(req, 'manage.settings');
      if (g.err) { res.writeHead(g.err.code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(g.err)); return; }
      const chunks = []; let n = 0; let big = false;
      await new Promise((r) => { req.on('data', (c) => { n += c.length; if (n > atp.MAX_ZIP) { big = true; req.destroy(); r(); } else chunks.push(c); }); req.on('end', r); req.on('error', r); });
      if (big) { res.writeHead(413, { 'Content-Type': 'application/json' }); res.end('{"error":"the file is too large to be a wallet (limit 2 MB)"}'); return; }
      return handleApi(req, res, pathname, { __raw: Buffer.concat(chunks), filename: String(req.headers['x-filename'] || 'wallet.zip') });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const MAX_BODY = 1024 * 1024;   // 1 MB - largest legit body is a job-result output
      let tooBig = false;
      try { body = JSON.parse(await new Promise((r) => {
        let d = '';
        req.on('data', (c) => { d += c; if (d.length > MAX_BODY) { tooBig = true; req.destroy(); r('{}'); } });
        req.on('end', () => r(d || '{}'));
        req.on('error', () => r('{}'));
      })); } catch { body = null; }
      if (tooBig) { res.writeHead(413, { 'Content-Type': 'application/json' }); res.end('{"error":"payload too large"}'); return; }
    }
    return handleApi(req, res, pathname, body);
  }
  return serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`[ops-console] on http://0.0.0.0:${PORT}  (dist: ${DIST})`);
  agent.startAtpCollector();        // agentless ATP databases: the hub polls them on the shared db cadence
  creds.startCredentialScheduler(); // Phase C2: hourly — finish rotation records, open new rotations that are due
});

let _sweepTick = 0;
// Phase 3: hub-side sweep — flip DISPATCHED/RUNNING jobs past the action timeout
// to TIMED_OUT so a silent agent doesn't leave ACT_RUN_LOG stuck. Every 30s.
setInterval(() => {
  agent.sweepTimedOut().catch((e) => console.error('[agent] sweep error:', e.message));
  agent.sweepExpiredPending().catch((e) => console.error('[agent] pending sweep error:', e.message));
  agent.sweepOffline().catch((e) => console.error('[agent] offline sweep error:', e.message));
  agent.sweepAbandonedSetups().catch((e) => console.error('[sweep] abandoned-setup error:', e.message));   // remove abandoned Add-Server trails
  if (++_sweepTick % 120 === 1) agent.purgeNotifications().catch((e) => console.error('[notify] purge error:', e.message));   // ~hourly
  auth.sweepExpiredInvites().then((n) => { if (n) console.log('[auth] removed ' + n + ' expired, unanswered invitation(s)'); }).catch((e) => console.error('[auth] invite sweep error:', e.message));
}, 30000).unref();

