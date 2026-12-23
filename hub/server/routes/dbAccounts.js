// routes/dbAccounts.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside dbAccountRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Phase C2: DBOps database accounts (credentials.js).
import { requirePerm } from '../http/helpers.js';
import * as creds from '../credentials.js';
import { NOT_HANDLED } from './notHandled.js';

export async function dbAccountRoutes({ req, res, pathname, body, sess0, send }) {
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

  return NOT_HANDLED;
}
