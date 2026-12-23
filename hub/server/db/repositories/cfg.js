// db/repositories/cfg.js — configuration tables: CFG_CREDENTIAL_POLICY, CFG_ATP_BUCKETS, CFG_COLLECTOR_SCHEDULE.
// Code reform D3c3 (Batch 52). A repository function takes an open connection, runs its catalogue statement(s), and
// turns rows into plain objects (and objects into binds). It does NOT open, commit or release connections, and it does
// not decide what a missing table means: errors go back to the caller, which keeps its own fallback rules.
// Unit tests: server/test/repositories/cfg.test.mjs (node --test).
import * as SQL from '../sql/cfg.js';

// ---- credential policy (one row, id = 1). Three reads on purpose: each caller reads only the columns it needs, so a
// caller keeps working on a schema where a later column does not exist yet (warn_days before expiry_days, etc.).

// The whole policy; null when the row is missing. auto_envs is the upper-cased, trimmed list of AUTO_ROTATE_ENVS.
export async function readCredentialPolicy(conn) {
  const r = (await conn.execute(SQL.LOAD_POLICY_SELECT_CREDENTIAL_POLICY)).rows;
  if (!r.length) return null;
  return { expiry_days: Number(r[0][0]), rotate_after_days: Number(r[0][1]), warn_days: Number(r[0][2]),
           auto_envs: String(r[0][3] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), prod_requires_approval: Number(r[0][4]) === 1 };
}
// WARN_DAYS only; null when the row is missing or the value is NULL.
export async function readWarnDays(conn) {
  const p = (await conn.execute(SQL.BUILD_ALERTS_SELECT_CREDENTIAL_POLICY)).rows;
  return p.length && p[0][0] != null ? Number(p[0][0]) : null;
}
// EXPIRY_DAYS and ROTATE_AFTER_DAYS; null when the row is missing.
export async function readRotationDays(conn) {
  const p = (await conn.execute(SQL.SAVE_DB_ACCOUNTS_SELECT_CREDENTIAL_POLICY)).rows;
  return p.length ? { expiry_days: Number(p[0][0]), rotate_after_days: Number(p[0][1]) } : null;
}

// ---- ATP buckets (active ones only, in display order)

// For the bucket picker: [{ id, bucket, label }] (label falls back to the bucket name).
export async function listActiveBuckets(conn) {
  return (await conn.execute(SQL.LIST_ATP_BUCKETS_SELECT_ATP_BUCKETS)).rows
    .map((r) => ({ id: Number(r[0]), bucket: r[1], label: r[2] || r[1] }));
}
const bucketOf = (r) => ({ id: Number(r[0]), name: r[1], label: r[2] || r[1], location_uri: r[3], credential_name: r[4] });
// One active bucket with what is needed to list it; null when unknown or inactive.
export async function getActiveBucket(conn, id) {
  const b = await conn.execute(SQL.READ_ATP_BUCKET_SELECT_ATP_BUCKETS, { id });
  return b.rows.length ? bucketOf(b.rows[0]) : null;
}
// Every active bucket with what is needed to list it.
export async function listActiveBucketsFull(conn) {
  return (await conn.execute(SQL.READ_ATP_BUCKETS_ALL_SELECT_ATP_BUCKETS)).rows.map(bucketOf);
}

// ---- collector schedule

// { <collector_key>: { interval, enabled, updated_at (ISO or null), updated_by } }
export async function readCollectorSchedule(conn) {
  const r = await conn.execute(SQL.LOAD_SCHEDULE_SELECT_COLLECTOR_SCHEDULE);
  const rows = {};
  for (const [k, iv, en, at, by] of r.rows) rows[k] = { interval: Number(iv), enabled: Number(en) === 1, updated_at: at ? new Date(at).toISOString() : null, updated_by: by };
  return rows;
}
// Insert or update one collector's row. enabled: 1 / 0. by: who changed it (user name).
export async function upsertCollector(conn, { key, interval, enabled, by }) {
  await conn.execute(SQL.SET_COLLECTOR_MERGE_COLLECTOR_SCHEDULE,
    { k: key, iv: interval, en: enabled, byu: by, k2: key, iv2: interval, en2: enabled, byu2: by });
}

// ---- alert thresholds (Batch 54): the stored admin overrides
// { <setting_key>: { value, updated_at (ISO or null), updated_by } }
export async function readAlertThresholds(conn) {
  const r = await conn.execute(SQL.SELECT_ALERT_THRESHOLDS);
  const out = {};
  for (const [k, v, at, by] of r.rows) out[k] = { value: Number(v), updated_at: at ? new Date(at).toISOString() : null, updated_by: by || null };
  return out;
}
// Store one override.
export async function upsertAlertThreshold(conn, key, value, by) {
  await conn.execute(SQL.MERGE_ALERT_THRESHOLD, { k: key, v: value, byu: by, k2: key, v2: value, byu2: by });
}
// Remove one override (back to the default).
export async function deleteAlertThreshold(conn, key) {
  await conn.execute(SQL.DELETE_ALERT_THRESHOLD, { k: key });
}
