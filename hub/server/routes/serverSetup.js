// routes/serverSetup.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside serverSetupRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Quick add, set-up state, regenerate, revoke, generate install.
import { PORT, hubBase, requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import * as auth from '../auth.js';
import { NOT_HANDLED } from './notHandled.js';

export async function serverSetupRoutes({ req, res, pathname, body, sess0, send }) {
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

  return NOT_HANDLED;
}
