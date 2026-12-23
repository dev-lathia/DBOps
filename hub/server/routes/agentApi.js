// routes/agentApi.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside agentApiRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Called by agents: enroll, telemetry, DB telemetry.
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';
import { commandWindow } from '../services/maintenance.js';   // Batch 78

export async function agentApiRoutes({ req, res, pathname, body, sess0, send }) {
  // (2) enroll — public (agent self-auth via bootstrap token; no session).
  //     Returns the raw long-lived credential EXACTLY ONCE.
  if (pathname === '/api/agent/enroll' && req.method === 'POST') {
    try {
      const { rawCred } = await agent.enroll(body || {});
      return send(200, { ok: true, credential: rawCred });
    } catch (e) {
      const code = e.status === 401 ? 401 : 400;
      return send(code, { error: e.message });
    }
  }

  // (3) telemetry — public (agent self-auth via long-lived credential).
  if (pathname === '/api/agent/telemetry' && req.method === 'POST') {
    try {
      const out = await agent.ingestTelemetry(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // (4) db-telemetry — public (agent self-auth via long-lived credential, Phase 2).
  //     Separate from OS telemetry: a DB-less server pushes OS only; a DB host
  //     pushes both. Identity-binding: every database_id must belong to the
  //     authenticated server_id, else the whole payload is rejected (400).
  if (pathname === '/api/agent/db-telemetry' && req.method === 'POST') {
    try {
      const out = await agent.ingestDbTelemetry(body || {});
      return send(200, out);
    } catch (e) {
      const code = e.status === 401 ? 401 : (e.status === 400 ? 400 : 500);
      return send(code, { error: e.message });
    }
  }

  // (5) Batch 78: scripts/dbops_maint.py — planned downtime from the server itself (agent self-auth, like telemetry). Audited.
  if (pathname === '/api/agent/maintenance' && req.method === 'POST') {
    try { return send(200, await commandWindow(body || {})); }
    catch (e) { const code = [400, 401, 404, 409].includes(e.status) ? e.status : 500; return send(code, { error: e.message }); }
  }

  return NOT_HANDLED;
}
