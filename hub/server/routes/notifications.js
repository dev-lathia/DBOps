// routes/notifications.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside notificationRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function notificationRoutes({ req, res, pathname, body, sess0, send }) {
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
  return NOT_HANDLED;
}
