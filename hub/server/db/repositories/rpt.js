// db/repositories/rpt.js — report emails (Batch 77). Read-only. Takes an open connection; never commits or releases.
// Unit tests: server/test/repositories/rpt.test.mjs.
import * as SQL from '../sql/rpt.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const num = (v) => (v == null ? null : Number(v));

// alerts overlapping the last `days` days (same shape as db/repositories/alr.js rows)
export async function alertsInPeriod(conn, days) {
  return (await conn.execute(SQL.ALERTS_IN_PERIOD, { d: days, d2: days })).rows.map((r) => ({
    id: Number(r[0]), key: r[1], kind: r[2], sev: r[3], peak_sev: r[4], entity_type: r[5], entity_id: num(r[6]), source: r[7], host: r[8], env: r[9],
    msg: r[10], first_seen: iso(r[11]), last_seen: iso(r[12]), clear_since: iso(r[13]), resolved_at: iso(r[14]), resolve_note: r[15] || null, reopen_count: Number(r[16] || 0) }));
}
// Map(id -> { alert_class, ack_by, close_reason })
export async function workflowInPeriod(conn, days) {
  return new Map((await conn.execute(SQL.ALERT_WORKFLOW_IN_PERIOD, { d: days, d2: days })).rows.map((r) => [Number(r[0]), { alert_class: r[1] || 'A', ack_by: r[2] || null, close_reason: r[3] || null }]));
}
export async function transitionsInPeriod(conn, days) {
  return (await conn.execute(SQL.TRANSITIONS_IN_PERIOD, { d: days })).rows.map((r) => ({
    entity_type: r[0], entity_id: num(r[1]), name: r[2] || null, from: r[3] || null, to: r[4] || null, detail: r[5] || null, at: iso(r[6]) }));
}
// [{ db_id, status, count, last_at }]
export async function rmanJobsInPeriod(conn, days) {
  return (await conn.execute(SQL.RMAN_JOBS_IN_PERIOD, { d: days })).rows.map((r) => ({ db_id: Number(r[0]), status: r[1] || 'UNKNOWN', count: Number(r[2] || 0), last_at: iso(r[3]) }));
}
export async function registryChangesInPeriod(conn, days) {
  return (await conn.execute(SQL.REGISTRY_CHANGES_IN_PERIOD, { d: days })).rows.map((r) => ({
    at: iso(r[0]), action: r[1], target_type: r[2] || null, target_id: num(r[3]), label: r[4] || null, by: r[5] || null }));
}
