// routes/installPackages.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside installPackageRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// install.sh, the per-server install package, the agent package.
import * as agent from '../agent.js';
import { hubBase } from '../http/helpers.js';
import { NOT_HANDLED } from './notHandled.js';

export async function installPackageRoutes({ req, res, pathname, body, sess0, send }) {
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

  return NOT_HANDLED;
}
