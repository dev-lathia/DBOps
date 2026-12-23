// routes/currentDetail.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside currentDetailRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Current state of one server / database.
import { requirePerm } from '../http/helpers.js';
import * as auth from '../auth.js';
import { NOT_HANDLED } from './notHandled.js';

export async function currentDetailRoutes({ req, res, pathname, body, sess0, send }) {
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

  return NOT_HANDLED;
}
