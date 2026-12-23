// db/repositories/intel.js — what the forecast and the DBOps-itself checks read (Batch 79). Takes an open connection; never commits
// or releases. A view of migration 055 that is not there yet throws (ORA-00942): the service then skips that check.
import * as SQL from '../sql/intel.js';
import { selectCapacityGrowthView } from '../sql/met.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
export async function fraDailyPeaks(conn) { return (await conn.execute(SQL.FRA_DAILY_PEAKS)).rows; }     // [id, day, pct]
export async function diskDailyPeaks(conn) { return (await conn.execute(SQL.DISK_DAILY_PEAKS)).rows; }   // [id, day, root, u01]
export async function dbopsSpace(conn) {
  return (await conn.execute(SQL.SELECT_DBOPS_SPACE)).rows.map(([ts, used, max, pct, basis]) => ({ tablespace_name: ts, used_mb: used == null ? null : Number(used),
    max_mb: max == null ? null : Number(max), used_pct: pct == null ? null : Number(pct), basis: basis || null }));
}
export async function maintJob(conn) {
  const r = (await conn.execute(SQL.SELECT_MAINT_JOB)).rows[0];
  return r ? { job_name: r[0], enabled: r[1], state: r[2], last_start: iso(r[3]), next_run: iso(r[4]), failure_count: r[5] == null ? null : Number(r[5]), last_status: r[6] || null } : null;
}
export async function maintLog(conn) {
  const last = (await conn.execute(SQL.MAINT_LOG_LAST)).rows[0];
  const failed = (await conn.execute(SQL.MAINT_LOG_FAILED)).rows.map(([step, table, message]) => ({ step: step || null, table_name: table || null, message: message || null }));
  return { last_at: last && last[0] ? iso(last[0]) : null, failed };
}
// Every tablespace's growth (MET_TABLESPACE_CAPACITY_V, migration 044), with its current used % (the forecast's "now").
export async function capacityAll(conn) {
  return ((await conn.execute(selectCapacityGrowthView(false))).rows || []).map((g) => ({ database_id: Number(g[0]), tablespace_name: g[1], avg_used_pct: g[2] == null ? null : Number(g[2]),
    hist_days: g[5] == null ? null : Number(g[5]), growth_pct_per_day: g[6] == null ? null : Number(g[6]), predicted_full_date: g[7] ? new Date(g[7]).toISOString() : null }));
}
