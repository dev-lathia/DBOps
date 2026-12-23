// services/capacity.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
import { getPool } from '../db/pool.js';

// ===========================================================================
// PHASE 5: capacity planning (Layer 2 rollups) reads
// ===========================================================================
// Part B: GET /api/capacity/tablespaces. Returns per-tablespace CURRENT state
// (from CUR_TABLESPACE_STATUS — don't recompute what's already tracked live)
// joined with the LATEST day's growth/prediction from MET_TABLESPACE_DAILY_MV
// (the REGR_SLOPE-based capacity MV). growth/predicted are NULL below the
// 7-day minimum history (graceful degradation, per the MV).
// dbId is optional: when omitted, return the whole fleet (grouped by db).
export async function listCapacityTablespaces(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    // 1) current state per tablespace
    const cur = dbId
      ? `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c
         WHERE c.db_id = :id ORDER BY c.ts_name`
      : `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c ORDER BY c.db_id, c.ts_name`;
    const cr = await conn.execute(cur, dbId ? [Number(dbId)] : []);
    // 2) growth/prediction per (db, tablespace). Batch 40 (migration 044): MET_TABLESPACE_CAPACITY_V, one row per tablespace,
    //    REGR_SLOPE of the daily used % (MET_TABLESPACE_1D) over the last 90 days. Before 044 is applied (view missing or not
    //    granted) the old MET_TABLESPACE_DAILY_MV query below is used, unchanged.
    const growV = `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_capacity_v m` + (dbId ? ` WHERE m.database_id = :id` : '');
    const grow = dbId
      ? `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.database_id = :id
           AND m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`
      : `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`;
    let gr;
    try { gr = await conn.execute(growV, dbId ? [Number(dbId)] : []); }
    catch (e) {
      if (!/ORA-00942|ORA-00904|ORA-01031|ORA-04063/.test(String(e.message))) throw e;
      gr = await conn.execute(grow, dbId ? [Number(dbId)] : []);
    }
    // index growth by (db_id|ts_name)
    const gmap = {};
    for (const g of (gr.rows || [])) {
      gmap[g[0] + '|' + g[1]] = {
        hist_days: g[5] ? Number(g[5]) : null,
        growth_pct_per_day: g[6] != null ? Number(g[6]) : null,
        predicted_full_date: g[7] ? g[7].toISOString().slice(0, 10) : null,
      };
    }
    // merge
    const out = (cr.rows || []).map((row) => {
      const [db_id, ts_name, ts_type, size_mb, used_mb, used_pct,
             autoextensible, free_gb, status, collected_at] = row;
      const g = gmap[Number(db_id) + '|' + ts_name] || null;
      return {
        database_id: Number(db_id),
        tablespace_name: ts_name,
        ts_type: ts_type || null,
        size_mb: size_mb != null ? Number(size_mb) : null,
        used_mb: used_mb != null ? Number(used_mb) : null,
        used_pct: used_pct != null ? Number(used_pct) : null,
        free_gb: free_gb != null ? Number(free_gb) : null,
        autoextensible: autoextensible || null,
        status: status || null,
        collected_at: collected_at || null,
        // capacity prediction (MET_TABLESPACE_CAPACITY_V, or the old MV before migration 044; null below 7 days of history)
        growth_pct_per_day: g ? g.growth_pct_per_day : null,
        predicted_full_date: g ? g.predicted_full_date : null,
        history_days: g ? g.hist_days : null,
      };
    });
    return out;
  } finally { conn.release(); }
}
