// routes/registry.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside registryRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Servers, databases, PDBs: list, add, SID, oratab, detect, test, provision, verify, remove.
import { requirePerm } from '../http/helpers.js';
import * as auth from '../auth.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function registryRoutes({ req, res, pathname, body, sess0, send }) {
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
  return NOT_HANDLED;
}
