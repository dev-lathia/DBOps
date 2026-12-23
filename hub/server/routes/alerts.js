// routes/alerts.js — alert thresholds (Admin > Settings). Batch 54.
// GET  /api/admin/alert-thresholds   every setting: definition, effective value, default, who changed it   (view.dashboards)
// PUT  /api/admin/alert-thresholds   { values: { <key>: number | null } } — null = back to the default    (manage.settings)
// PUT  /api/admin/alert-thresholds/env   { environment, values: { <key>: number | null } } — per-environment override; null = global (Batch 71)
// Every change is in the audit trail (SETTINGS / alert_thresholds_changed) with the values before and after.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import * as audit from '../audit.js';
import { setAlertThresholdsEnv } from '../services/alertLifecycle.js';   // Batch 71
import { NOT_HANDLED } from './notHandled.js';

export async function alertRoutes({ req, res, pathname, body, sess0, send }) {
  if (pathname === '/api/admin/alert-thresholds' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.dashboards');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.describeAlertThresholds()); } catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/admin/alert-thresholds' && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const values = body && body.values;
    try {
      const before = await agent.describeAlertThresholds();
      if (values && typeof values === 'object') {
        const was = {}; for (const s of before.settings) if (Object.prototype.hasOwnProperty.call(values, s.key)) was[s.key] = s.value;
        audit.annotate({ label: Object.keys(was).join(', ').slice(0, 200), before: was });
      }
      return send(200, await agent.setAlertThresholds(values, guard.user));
    } catch (e) { return send(e.status || 500, { error: e.message, errors: e.errors }); }
  }
  if (pathname === '/api/admin/alert-thresholds/env' && req.method === 'PUT') {   // Batch 71
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const env = body && body.environment; const values = body && body.values;
    try {
      const before = await agent.describeAlertThresholds();
      const cur = ((before.env_overrides || {})[String(env || '').toUpperCase()]) || {};
      if (values && typeof values === 'object') {
        const was = {}; for (const k of Object.keys(values)) was[k] = cur[k] ? cur[k].value : null;
        audit.annotate({ label: (String(env || '') + ': ' + Object.keys(was).join(', ')).slice(0, 200), before: was });
      }
      return send(200, await setAlertThresholdsEnv(env, values, guard.user));
    } catch (e) { return send(e.status || 500, { error: e.message, errors: e.errors }); }
  }
  return NOT_HANDLED;
}
