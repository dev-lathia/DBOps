// routes/retention.js — Batch 71 (E12): GET /api/admin/retention (view.dashboards) · PUT /api/admin/retention { changes: [...] } (manage.settings).
// Every change is in the audit trail with the values before and after.
import { requirePerm } from '../http/helpers.js';
import * as audit from '../audit.js';
import { describeRetention, setRetention } from '../services/retention.js';
import { NOT_HANDLED } from './notHandled.js';

export async function retentionRoutes({ req, pathname, body, send }) {
  if (pathname === '/api/admin/retention' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.dashboards');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await describeRetention()); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/admin/retention' && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const changes = body && body.changes;
    try {
      const before = await describeRetention();
      if (Array.isArray(changes)) {
        const was = {}; for (const ch of changes) { const r = before.rows.find((x) => x.table === String(ch.table || '').toUpperCase() && x.action === String(ch.action || '').toUpperCase()); if (r) was[r.table + ' ' + r.action] = { keep_days: r.keep_days, active: r.active }; }
        audit.annotate({ label: Object.keys(was).join(', ').slice(0, 200), before: was });
      }
      return send(200, await setRetention(changes));
    } catch (e) { return send(e.status || 500, { error: e.message, errors: e.errors }); }
  }
  return NOT_HANDLED;
}
