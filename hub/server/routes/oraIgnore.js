// routes/oraIgnore.js — Batch 78b (feature plan D13): the ORA ignore-list editor (one pop-up, opened from each database's Alert log tab).
// GET  /api/ora-ignore                every visible database's list + the "All databases" compare rows     (view.details)
// POST /api/ora-ignore/apply          write changes into the chosen databases' own tables, via their agents  (run.actions; PROD: typed word)
// GET  /api/ora-ignore/apply/:run     the run's progress, a result per database                             (view.details)
// The POST is in the audit trail with what was asked (changes or "same as", targets); each database's write is its own WRITE job.
import { requirePerm } from '../http/helpers.js';
import * as audit from '../audit.js';
import { getRun, ignoreOverview, startApply } from '../services/oraIgnoreEditor.js';
import { NOT_HANDLED } from './notHandled.js';

export async function oraIgnoreRoutes({ req, res, pathname, body, sess0, send }) {
  let m;
  if (pathname === '/api/ora-ignore' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await ignoreOverview(guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/ora-ignore/apply' && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    const b = body || {};
    const what = b.source_id != null ? 'same as database ' + Number(b.source_id) : (Array.isArray(b.changes) ? b.changes.length : 0) + ' change(s)';
    try {
      audit.annotate({ label: ('ora ignore list: ' + what + ' on database(s) ' + (Array.isArray(b.database_ids) ? b.database_ids.map(Number).join(',') : '')).slice(0, 200),
        before: { changes: Array.isArray(b.changes) ? b.changes.slice(0, 50) : null, source_id: b.source_id != null ? Number(b.source_id) : null } });
      return send(202, await startApply(b, guard.user));
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if ((m = /^\/api\/ora-ignore\/apply\/(r[0-9a-z]{1,40})$/.exec(pathname)) && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, getRun(m[1], guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  return NOT_HANDLED;
}
