// services/retention.js — Batch 71 (E12): Admin > Settings > Data retention. How long each kind of history is kept
// (CFG_RETENTION, used by the DBOPS_MAINT_HOURLY job), the space each table uses and what the last cleanup removed.
// Only KEEP_DAYS and IS_ACTIVE may change (migration 048 grants exactly those columns); the job reads them every hour.
import { getPool } from '../db/pool.js';
import * as cfgRepo from '../db/repositories/cfg.js';

import { KEEP_MAX, KEEP_MIN, RETENTION_FLOOR, validateRetentionChanges } from '../config/retentionRules.js';

export async function describeRetention() {
  const conn = await (await getPool()).getConnection();
  try {
    const rows = await cfgRepo.readRetention(conn);
    return { rows: rows.map((r) => ({ ...r, min_days: Math.max(KEEP_MIN, RETENTION_FLOOR[r.table] || KEEP_MIN), max_days: KEEP_MAX, can_disable: !RETENTION_FLOOR[r.table] })),
             space_known: rows.length ? rows[0].space_known : false };
  } finally { conn.release(); }
}
export async function setRetention(changes) {
  const cur = (await describeRetention()).rows;
  const v = validateRetentionChanges(changes, cur);
  if (!v.ok) throw Object.assign(new Error(v.errors.join('; ')), { status: 400, errors: v.errors });
  const conn = await (await getPool()).getConnection();
  try {
    for (const c of v.changes) {
      const n = await cfgRepo.updateRetention(conn, c.table, c.action, c.keep_days, c.active);
      if (n !== 1) throw Object.assign(new Error(`retention rule ${c.table} ${c.action} not found`), { status: 404 });
    }
    await conn.commit();
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-01031/.test(String(e.message))) throw Object.assign(new Error('apply migration 048 first (the hub may not change retention yet)'), { status: 409 });
    throw e;
  } finally { conn.release(); }
  return describeRetention();
}
