// services/auditLog.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
import { getPool } from '../db/pool.js';
import * as actRepo from '../db/repositories/act.js';   // D3c3: repository

// ===========================================================================
// PHASE 5 (Part C): full audit-log read for the Auditor role
// ===========================================================================
// listRecentJobs (above) returns a trimmed summary (actor, timestamps, status)
// for the UI's live status view. The Auditor needs the FULL ACT_RUN_LOG detail:
// parameters, output, before/after state, action version, Ticket. This is
// a separate, additive endpoint — listRecentJobs is unchanged.
export async function listAuditLog(limit = 100, dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    // Fetch CLOBs as strings (oracledb returns CLOB as a CLOB object by default;
    // read it via .getString(1) — but for simplicity we let the driver coerce
    // small CLOBs; for larger ones we truncate to a sane cap).
    const rows = await actRepo.recentJobsFull(conn, limit, dbId);   // D3c3
    const cap = 20000; // truncate any single CLOB field to keep responses bounded
    // oracledb (Node, thin mode) returns CLOBs as a `Lob` object; read the
    // text via `await lob.getData()` (returns a string). Handle plain strings /
    // Buffers too in case the driver config differs.
    const clip = async (v) => {
      if (v == null) return null;
      let s;
      if (typeof v === 'string') s = v;
      else if (Buffer.isBuffer(v)) s = v.toString('utf8');
      else if (typeof v.getData === 'function') s = await v.getData();
      else s = String(v);
      return s.length > cap ? s.slice(0, cap) + '…[truncated]' : s;
    };
    return Promise.all(rows.map(async (row) => ({
      id: Number(row.id),
      action_name: row.actionName || null,
      action_version: row.actionVersion != null ? Number(row.actionVersion) : null,
      target_type: row.targetType || null,
      target_id: row.targetId != null ? Number(row.targetId) : null,
      status: row.status || null,
      actor_user_id: row.actorUserId != null ? Number(row.actorUserId) : null,
      actor_name: row.actorName || null,
      started_at: row.startedAt ? new Date(row.startedAt).toISOString() : null,
      dispatched_at: row.dispatchedAt ? new Date(row.dispatchedAt).toISOString() : null,
      finished_at: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
      ticket_ref: row.ticket || null,
      parameters_used: await clip(row.params),
      output: await clip(row.output),
      before_state: await clip(row.before),
      after_state: await clip(row.after),
    })));
  } finally { conn.release(); }
}
