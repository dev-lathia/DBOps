// routes/agentJobs.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside agentJobRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Called by agents: update package, poll jobs, job result.
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function agentJobRoutes({ req, res, pathname, body, sess0, send }) {
  // ===== PHASE 3: job-poll/write-action channel =====
  // (1) LONG-POLL — agent asks "anything pending for me?". Held open up to 25s;
  //     returns the claimed job immediately, or 204 at the ceiling so the agent
  //     reconnects (firewall-timeout avoidance, §6.2 — NOT a delay).
  //     Auth: server_id + credential (SHA-256, identity-bound), same as telemetry.
  //     POST with the credential in the BODY (not a query string) so the secret
  //     can't leak into access logs / reverse-proxy logs — same discipline as the
  //     other three agent endpoints.
  if (pathname === '/api/agent/update-package' && req.method === 'POST') {
    // Batch 17: one-click self-update. The agent authenticates with its long-lived credential;
    // the hub streams the current package. The agent then replaces its own code + self-restarts.
    try {
      const code = await agent.updatePackage(res, body);
      if (code !== 200) send(code, { error: code === 401 ? 'unauthorized' : 'could not build the package' });
    } catch (e) { try { send(500, { error: e.message }); } catch (_) {} }
    return;
  }
  if (pathname === '/api/agent/poll-jobs' && req.method === 'POST') {
    const b = body || {};
    const sid = b.server_id != null ? b.server_id : b.serverId;
    const credential = b.credential;
    const catalogVersion = b.catalog_version != null ? b.catalog_version : b.catalogVersion;
    try {
      const out = await agent.pollJobs(credential, sid, catalogVersion);
      const cfg = { schedule: out.schedule, db_targets: out.db_targets };
      if (!out.job) {
        // idle: still 200 so the collector schedule / database targets reach the agent within one poll
        return send(200, { job: null, catalog_version: out.catalog_version, catalog_delta: out.catalog_delta || null, ...cfg });
      }
      // a job was claimed — send it (+ catalog_delta if the agent is out of date)
      return send(200, {
        job: out.job,
        catalog_version: out.catalog_version,
        catalog_delta: out.catalog_delta || null,
        ...cfg,
      });
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // (2) JOB-RESULT — agent reports COMPLETED/FAILED for a job it was handed.
  //     Identity-bound; rejects double-reporting (terminal state).
  if (pathname === '/api/agent/job-result' && req.method === 'POST') {
    try {
      const out = await agent.reportJobResult(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : (e.status === 404 ? 404 : 500));
      return send(code, { error: e.message });
    }
  }

  return NOT_HANDLED;
}
