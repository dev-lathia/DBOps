// services/auditLog.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
import { getPool } from '../db/pool.js';
import * as ACT_SQL from '../db/sql/act.js';   // D3c: SQL catalogue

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
    const params = { n: Number(limit) };
    if (dbId) { params.db = Number(dbId); }
    const r = await conn.execute(ACT_SQL.selectRunLogRecent(!!dbId), params);   // D3c2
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
    return Promise.all((r.rows || []).map(async (row) => ({
      id: Number(row[0]),
      action_name: row[1] || null,
      action_version: row[2] != null ? Number(row[2]) : null,
      target_type: row[3] || null,
      target_id: row[4] != null ? Number(row[4]) : null,
      status: row[5] || null,
      actor_user_id: row[6] != null ? Number(row[6]) : null,
      actor_name: row[7] || null,
      started_at: row[8] ? new Date(row[8]).toISOString() : null,
      dispatched_at: row[9] ? new Date(row[9]).toISOString() : null,
      finished_at: row[10] ? new Date(row[10]).toISOString() : null,
      ticket_ref: row[11] || null,
      parameters_used: await clip(row[12]),
      output: await clip(row[13]),
      before_state: await clip(row[14]),
      after_state: await clip(row[15]),
    })));
  } finally { conn.release(); }
}
