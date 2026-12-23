// routes/collectors.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside collectorRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function collectorRoutes({ req, res, pathname, body, sess0, send }) {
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
  return NOT_HANDLED;
}
