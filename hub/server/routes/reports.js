// routes/reports.js — Batch 77 (feature plan 1.5, DD1): the report page.
//   GET /api/reports/:kind?envs=PROD,TEST     the daily / weekly / monthly report as of now, for the environments the person may
//                                             see (view.details). The "Open in DBOps" button of every report email lands here.
import { requirePerm } from '../http/helpers.js';
import { reportForUser } from '../services/reports.js';
import { NOT_HANDLED } from './notHandled.js';

export async function reportRoutes({ req, pathname, send }) {
  const m = /^\/api\/reports\/(daily|weekly|monthly)$/.exec(pathname);
  if (!m || req.method !== 'GET') return NOT_HANDLED;
  const guard = requirePerm(req, 'view.details');
  if (guard.err) return send(guard.err.code, guard.err);
  const envs = String(new URL(req.url, 'http://x').searchParams.get('envs') || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 10);
  try { return send(200, await reportForUser(m[1], guard.user, envs)); } catch (e) { return send(e.status || 500, { error: e.message }); }
}
