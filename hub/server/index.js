// Ops Console — backend (zero-dependency Node)
// Serves the built SPA (../web/dist) + JSON API under /api.
// (Batch 18: the hub-local OS collector, hub-local script runner, /api/about and mock routes were removed —
//  everything that touches a monitored host goes through the agent as a named, audited action.)

import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as auth from './auth.js';
import * as agent from './agent.js';
import * as audit from './audit.js';
import * as creds from './credentials.js';   // Phase C2 (batch 42): DBOps database accounts — rotation, approvals, migration
import { cleanPrivParams } from './privparams.js';
import { cleanRelParams } from './relparams.js';
import { cleanAlertParams } from './alertparams.js';
import { als } from './reqctx.js';
audit.init(agent.getPool);
import * as atp from './atp.js';
import * as mailer from './mailer.js';
// ---- code reform D3b (Batch 48): HTTP helpers live in http/helpers.js, the API routes in routes/; this file is boot + static files + the route dispatch ----
import { PORT, cleanBackupPageParams, cleanDgParams, cookieToken, deliverLink, hubBase, requirePerm } from './http/helpers.js';
import { NOT_HANDLED } from './routes/notHandled.js';
import { authUserRoutes } from './routes/authUsers.js';
import { registryRoutes } from './routes/registry.js';
import { collectorRoutes } from './routes/collectors.js';
import { logTableRoutes } from './routes/logTables.js';
import { installPackageRoutes } from './routes/installPackages.js';
import { atpRoutes } from './routes/atp.js';
import { serverSetupRoutes } from './routes/serverSetup.js';
import { agentApiRoutes } from './routes/agentApi.js';
import { currentRoutes } from './routes/current.js';
import { agentJobRoutes } from './routes/agentJobs.js';
import { actionRoutes } from './routes/actions.js';
import { dbAccountRoutes } from './routes/dbAccounts.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { liveRoutes } from './routes/live.js';
import { auditRoutes } from './routes/audit.js';
import { notificationRoutes } from './routes/notifications.js';
import { jobRoutes } from './routes/jobs.js';
import { currentDetailRoutes } from './routes/currentDetail.js';
import { alertRoutes } from './routes/alerts.js';   // Batch 54: alert thresholds (Admin > Settings)
import { broadcastRoutes } from './routes/broadcasts.js';   // Batch 80
import { instanceRoutes } from './routes/instance.js';   // Batch 81
import { reachRoutes } from './routes/reach.js';   // Batch 82: the public reachability-test page
import { oraIgnoreRoutes } from './routes/oraIgnore.js';   // Batch 78b: the ORA ignore-list editor
import { versionRoutes } from './routes/version.js';   // Batch 67: the About page
import { retentionRoutes } from './routes/retention.js';   // Batch 71: data retention screen
import { maintenanceRoutes } from './routes/maintenance.js';   // Batch 75: planned downtime
import { notifyAdminRoutes } from './routes/notifyAdmin.js';   // Batch 76: external notifications
import { notifyTick } from './services/notifyOut.js';           // Batch 76
import { reportTick } from './services/reports.js';              // Batch 77: daily / weekly / monthly report emails
import { reportRoutes } from './routes/reports.js';             // Batch 77: the report page (any signed-in user)
import { startupVersionCheck } from './services/version.js';
import { startDgGroupSweep } from './services/dataguard.js';   // Batch 72
import { startAtpAccessDaily } from './services/atpAccess.js';   // Batch 85
import { startAtpSampler } from './services/atpHistory.js';   // Batch 86
import { startAtpSweep } from './services/atpFindings.js';   // Batch 86
const ROUTE_GROUPS = [authUserRoutes, registryRoutes, collectorRoutes, logTableRoutes, installPackageRoutes, atpRoutes, serverSetupRoutes, agentApiRoutes, currentRoutes, agentJobRoutes, actionRoutes, dbAccountRoutes, dashboardRoutes, liveRoutes, auditRoutes, notificationRoutes, jobRoutes, currentDetailRoutes, alertRoutes, broadcastRoutes, instanceRoutes, reachRoutes, versionRoutes, retentionRoutes, maintenanceRoutes, notifyAdminRoutes, reportRoutes, oraIgnoreRoutes];   // the original order of the route blocks (+ alertRoutes, Batch 54: new paths only)


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'web', 'dist');



// ===========================================================================
// Routing
// ===========================================================================
async function handleApiImpl(req, res, pathname, body) {
  const sess0 = auth.getSession(cookieToken(req));     // who is asking (captured before the handler can end the session, e.g. logout)
  const send = (code, obj, extraHeaders = {}) => {
    audit.hook(req, pathname, body, code, obj, sess0);   // one central place records every mutating request (batch 19)
    const headers = { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders };
    res.writeHead(code, headers);
    res.end(JSON.stringify(obj));
  };

  // ---- code reform D3b (Batch 48): the API routes live in routes/, called here in their original order. A group returns
  // NOT_HANDLED when none of its routes matched; anything else is the route's own return value, passed straight back.
  const ctx = { req, res, pathname, body, sess0, send };
  for (const group of ROUTE_GROUPS) { const r = await group(ctx); if (r !== NOT_HANDLED) return r; }
  // Public health probe
  if (pathname === '/api/health')
    return send(200, { ok: true, time: new Date().toISOString() });

  // --- everything below requires auth (Viewer+) ---
  const guard = requirePerm(req, 'view.dashboards');
  if (guard.err) return send(guard.err.code, guard.err);

  return send(404, { error: 'Not found' });
}

// ===========================================================================
// Static SPA serving
// ===========================================================================
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.jsx':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png',
  '.jpg':'image/jpeg', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2',
  '.map':'application/json', '.txt':'text/plain; charset=utf-8', '.webmanifest':'application/manifest+json; charset=utf-8' };   // Brand 1: the app manifest

async function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const isAsset = urlPath.includes('.') && urlPath !== '/';
  let filePath = path.join(DIST, isAsset ? urlPath : 'index.html');
  if (!filePath.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (!existsSync(filePath) || !(await stat(filePath)).isFile()) filePath = path.join(DIST, 'index.html');
  try {
    const b = await readFile(filePath);
    const isHtml = path.extname(filePath) === '.html';
    // hashed assets (/assets/…) are content-hashed -> safe to cache forever; index.html always revalidates so a new build is picked up.
    // Brand 1: the files from web/public (favicon, app icons, manifest) keep their names across builds, so they get one day, never "forever".
    const hashed = urlPath.startsWith('/assets/');
    const cc = isHtml ? 'no-cache' : hashed ? 'max-age=31536000, immutable' : 'max-age=86400';
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': cc });
    res.end(b);
  } catch { res.writeHead(500); res.end('Server error'); }
}

// Batch 49: every request runs inside ONE guard. Before, an error escaping a handler was an unhandled promise rejection
// and Node stopped the whole hub (seen: GET /% — the static handler's decodeURIComponent throws — and /set-password
// when its page could not be read; both public). Now only that request fails: 400 for a malformed address, 500
// otherwise, or the connection is closed when a response had already started. The error is logged; the hub keeps running.
function requestFailed(req, res, e) {
  const bad = e instanceof URIError;
  console.error(`[hub] ${req.method} ${String(req.url).slice(0, 200)} failed${bad ? ' (malformed address)' : ''}: ${(e && e.stack) || e}`);
  try {
    if (!res.headersSent) { res.writeHead(bad ? 400 : 500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: bad ? 'bad request' : 'internal error' })); }
    else res.destroy();
  } catch (_) { try { res.destroy(); } catch (_2) { /* already gone */ } }
}

const server = http.createServer((req, res) => { onRequest(req, res).catch((e) => requestFailed(req, res, e)); });

async function onRequest(req, res) {
  const { pathname } = new URL(req.url, 'http://x');
  const rctx = { ip: req.socket && req.socket.remoteAddress, ua: String(req.headers['user-agent'] || '').slice(0, 200) };
  const handleApi = (...args) => als.run(rctx, () => handleApiImpl(...args));
  // SPA and API are served from the same origin, so no CORS headers are needed.
  // (Was: Allow-Origin '*' + Allow-Credentials, which invites cross-site abuse.)
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // These routes are NOT under /api/ but are handled by handleApi (must be checked before the SPA static fallback).
  if (pathname === '/install.sh' || pathname === '/agent/package.tgz' || pathname === '/set-password' || pathname.startsWith('/reach/')) {   // /reach/: Batch 82
    return handleApi(req, res, pathname, null);
  }

  if (pathname.startsWith('/api/')) {
    let body = null;
    if (pathname === '/api/atp/wallet' && req.method === 'POST') {
      // raw zip upload (a JSON parser would corrupt it): authenticate FIRST, then read at most MAX_ZIP bytes
      const g = requirePerm(req, 'manage.settings');
      if (g.err) { res.writeHead(g.err.code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(g.err)); return; }
      const chunks = []; let n = 0; let big = false;
      await new Promise((r) => { req.on('data', (c) => { n += c.length; if (n > atp.MAX_ZIP) { big = true; req.destroy(); r(); } else chunks.push(c); }); req.on('end', r); req.on('error', r); });
      if (big) { res.writeHead(413, { 'Content-Type': 'application/json' }); res.end('{"error":"the file is too large to be a wallet (limit 2 MB)"}'); return; }
      return handleApi(req, res, pathname, { __raw: Buffer.concat(chunks), filename: String(req.headers['x-filename'] || 'wallet.zip') });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const MAX_BODY = 1024 * 1024;   // 1 MB - largest legit body is a job-result output
      let tooBig = false;
      try { body = JSON.parse(await new Promise((r) => {
        let d = '';
        req.on('data', (c) => { d += c; if (d.length > MAX_BODY) { tooBig = true; req.destroy(); r('{}'); } });
        req.on('end', () => r(d || '{}'));
        req.on('error', () => r('{}'));
      })); } catch { body = null; }
      if (tooBig) { res.writeHead(413, { 'Content-Type': 'application/json' }); res.end('{"error":"payload too large"}'); return; }
    }
    return handleApi(req, res, pathname, body);
  }
  return serveStatic(req, res);
}

// Batch 49: a promise that fails with nobody waiting (a background task) is logged instead of stopping the hub.
// (Synchronous uncaught exceptions keep Node's default: the process exits, so a truly broken state is not kept alive.)
process.on('unhandledRejection', (e) => { console.error('[hub] unhandled rejection (hub keeps running):', (e && e.stack) || e); });

server.listen(PORT, () => {
  console.log(`[ops-console] on http://0.0.0.0:${PORT}  (dist: ${DIST})`);
  agent.startAtpCollector();        // agentless ATP databases: the hub polls them on the shared db cadence
  startAtpAccessDaily();            // Batch 85: each ATP's account and wallet checked once a day
  startAtpSampler();                // Batch 86: ATP minutes every 5 min -> MET_ATP_RAW / 1H / 1D (the auto-scaling timeline)
  startAtpSweep();                  // Batch 86: findings kept from every ATP read + the nightly check (03:00-06:00)
  startupVersionCheck();            // Batch 67: one clear log line (version, schema, agent package) + warnings
  startDgGroupSweep();              // Batch 72: Data Guard groups refreshed daily
  creds.startCredentialScheduler(); // Phase C2: hourly — finish rotation records, open new rotations that are due
});

let _sweepTick = 0;
// Phase 3: hub-side sweep — flip DISPATCHED/RUNNING jobs past the action timeout
// to TIMED_OUT so a silent agent doesn't leave ACT_RUN_LOG stuck. Every 30s.
setInterval(() => {
  agent.sweepTimedOut().catch((e) => console.error('[agent] sweep error:', e.message));
  agent.sweepExpiredPending().catch((e) => console.error('[agent] pending sweep error:', e.message));
  agent.sweepOffline().catch((e) => console.error('[agent] offline sweep error:', e.message));
  agent.sweepAbandonedSetups().catch((e) => console.error('[sweep] abandoned-setup error:', e.message));   // remove abandoned Add-Server trails
  if (++_sweepTick % 120 === 1) agent.purgeNotifications().catch((e) => console.error('[notify] purge error:', e.message));   // ~hourly
  if (_sweepTick % 2 === 0) agent.evaluateAlerts().catch((e) => console.error('[alerts] lifecycle error:', e.message))   // Batch 54: about every 60 s
    .then(() => notifyTick()).catch((e) => console.error('[notify] dispatch error:', e.message))   // Batch 76: then send what changed (email / Chat / webhook)
    .then(() => reportTick()).catch((e) => console.error('[reports] error:', e.message));   // Batch 77: a report that is due goes out
  auth.sweepExpiredInvites().then((n) => { if (n) console.log('[auth] removed ' + n + ' expired, unanswered invitation(s)'); }).catch((e) => console.error('[auth] invite sweep error:', e.message));
}, 30000).unref();

