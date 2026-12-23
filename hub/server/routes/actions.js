// routes/actions.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside actionRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function actionRoutes({ req, res, pathname, body, sess0, send }) {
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

  return NOT_HANDLED;
}
