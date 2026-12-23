// routes/alerts.js — alert thresholds (Admin > Settings). Batch 54.
// GET  /api/admin/alert-thresholds   every setting: definition, effective value, default, who changed it   (view.dashboards)
// PUT  /api/admin/alert-thresholds   { values: { <key>: number | null } } — null = back to the default    (manage.settings)
// PUT  /api/admin/alert-thresholds/env   { environment, values: { <key>: number | null } } — per-environment override; null = global (Batch 71)
// Every change is in the audit trail (SETTINGS / alert_thresholds_changed) with the values before and after.
// Batch 79 (migration 055): POST /api/alerts/:id/fix  { text, script? } — "What fixed it?"   (ack.alerts)
//   GET /api/runbooks · GET /api/runbooks/:kind   the runbook list / one kind with its saved versions, starter, fixes   (view.details)
//   PUT /api/runbooks { kind, environment|null, title, body } · DELETE /api/runbooks/:kind/:ENV|ALL   (manage.settings; audited)
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import * as audit from '../audit.js';
import { setAlertThresholdsEnv } from '../services/alertLifecycle.js';   // Batch 71
import { alertAction, alertDetail } from '../services/alertActions.js';   // Batch 74
import { alertWatch } from '../services/alertLogEvents.js';   // Batch 78
import { deleteRunbook, listRunbooks, recordFix, runbookDetail, saveRunbook } from '../services/runbooks.js';   // Batch 79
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
  // Batch 74: one alert with its timeline; and what a person does with it (anyone who can see the target, D12)
  let m;
  // Batch 78: is DBOps watching this database's alert log, whose ignore list, how it last went down, block corruption (the Alert log tab)
  if ((m = /^\/api\/databases\/(\d{1,12})\/alert-watch$/.exec(pathname)) && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await alertWatch(m[1], guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if ((m = /^\/api\/alerts\/(\d{1,12})$/.exec(pathname)) && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await alertDetail(m[1], guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if ((m = /^\/api\/alerts\/(\d{1,12})\/(ack|unack|note|assign|snooze|unsnooze|close)$/.exec(pathname)) && req.method === 'POST') {
    const guard = requirePerm(req, 'ack.alerts');   // DBAs and admins; read-only and auditor roles can look, not act
    if (guard.err) return send(guard.err.code, guard.err);
    try { audit.annotate({ label: ('alert ' + m[1] + ' ' + m[2]).slice(0, 200) }); return send(200, await alertAction(m[1], m[2], body || {}, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Batch 79: "What fixed it?" — on an open or a resolved alert (people who may act on alerts)
  if ((m = /^\/api\/alerts\/(\d{1,12})\/fix$/.exec(pathname)) && req.method === 'POST') {
    const guard = requirePerm(req, 'ack.alerts');
    if (guard.err) return send(guard.err.code, guard.err);
    try { audit.annotate({ label: ('alert ' + m[1] + ' fix').slice(0, 200) }); return send(200, await recordFix(m[1], body || {}, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Batch 79: runbooks — everyone who sees details may read them; admins (manage.settings) write them
  if (pathname === '/api/runbooks' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await listRunbooks()); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if ((m = /^\/api\/runbooks\/([a-z_]{1,40})$/.exec(pathname)) && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await runbookDetail(m[1])); } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/runbooks' && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { audit.annotate({ label: (String((body && body.kind) || '') + ' · ' + String((body && body.environment) || 'every environment')).slice(0, 200) }); return send(200, await saveRunbook(body || {}, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message, errors: e.errors }); }
  }
  if ((m = /^\/api\/runbooks\/([a-z_]{1,40})\/([A-Z]{1,20})$/.exec(pathname)) && req.method === 'DELETE') {   // env 'ALL' = the general runbook
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { audit.annotate({ label: (m[1] + ' · ' + (m[2] === 'ALL' ? 'every environment' : m[2])).slice(0, 200) }); return send(200, await deleteRunbook(m[1], m[2] === 'ALL' ? null : m[2], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  return NOT_HANDLED;
}
