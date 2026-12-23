// routes/authUsers.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside authUserRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Sign-in, own password, set-password links, users and roles.
import { HERE as __dirname } from '../paths.js';   // = path.dirname(index.js) — both files are in server/
import * as auth from '../auth.js';
import * as audit from '../audit.js';
import { cookieToken, deliverLink, requirePerm } from '../http/helpers.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NOT_HANDLED } from './notHandled.js';

export async function authUserRoutes({ req, res, pathname, body, sess0, send }) {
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
    // Batch 49: read the page FIRST. Before, the 200 header went out before the read; a failed read then tried to send
    // a 500 on top ("headers already sent"), which nothing caught, and Node stopped the whole hub.
    let page;
    try { page = await readFile(path.join(__dirname, 'set_password.html'), 'utf8'); }
    catch (_) { return send(500, { error: 'page not available' }); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    return res.end(page);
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

  return NOT_HANDLED;
}
