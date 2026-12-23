// routes/version.js — Batch 67: GET /api/version (the About page). Any signed-in user may see it (view.dashboards).
import { requirePerm } from '../http/helpers.js';
import { versionInfo } from '../services/version.js';
import { NOT_HANDLED } from './notHandled.js';

export async function versionRoutes({ req, pathname, send }) {
  if (pathname === '/api/version' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.dashboards');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await versionInfo()); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  return NOT_HANDLED;
}
