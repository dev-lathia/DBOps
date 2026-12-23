// services/collectorsConfig.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Collector schedule (CFG_*) and the per-server agent configuration.
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { COLLECTOR_DEFS, DSN_RE, SCHED_CACHE_MS, SID_RE } from '../config/constants.js';

export let schedCache = { at: 0, rows: null };
export function invalidateAgentConfig() { schedCache = { at: 0, rows: null }; cfgCache.clear(); }
export async function loadSchedule() {
  if (schedCache.rows && Date.now() - schedCache.at < SCHED_CACHE_MS) return schedCache.rows;
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`SELECT collector_key, interval_seconds, enabled, updated_at, updated_by FROM dbops_admin.cfg_collector_schedule`);
    const rows = {};
    for (const [k, iv, en, at, by] of r.rows) rows[k] = { interval: Number(iv), enabled: Number(en) === 1, updated_at: at ? new Date(at).toISOString() : null, updated_by: by };
    schedCache = { at: Date.now(), rows };
    return rows;
  } catch (e) {
    // table not created yet (migration 018 pending): agents keep their built-in 20 s behaviour
    schedCache = { at: Date.now(), rows: {} };
    return {};
  } finally { conn.release(); }
}
export const cfgCache = new Map();    // server_id -> {at, cfg}
export async function agentConfig(serverId) {
  const hit = cfgCache.get(serverId);
  if (hit && Date.now() - hit.at < SCHED_CACHE_MS) return hit.cfg;
  const sched = await loadSchedule();
  const schedule = {};
  for (const k of Object.keys(COLLECTOR_DEFS)) if (sched[k]) schedule[k] = { interval: sched[k].interval, enabled: COLLECTOR_DEFS[k].lockedOn ? true : sched[k].enabled };
  const conn = await (await getPool()).getConnection();
  let db_targets = [];
  try {
    let r;
    try { r = await conn.execute(`SELECT id, connection_ref, sid FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`, { s: Number(serverId) }); }
    catch (_) { r = await conn.execute(`SELECT id, connection_ref, NULL FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`, { s: Number(serverId) }); }
    db_targets = r.rows.map((x) => ({ id: Number(x[0]), dsn: x[1] && DSN_RE.test(String(x[1]).trim()) ? String(x[1]).trim() : null, sid: x[2] && SID_RE.test(String(x[2])) ? String(x[2]) : null }));
  } finally { conn.release(); }
  const cfg = { schedule: Object.keys(schedule).length ? schedule : undefined, db_targets };
  cfgCache.set(serverId, { at: Date.now(), cfg });
  return cfg;
}
// Admin page data: config + how the fleet is actually reporting.
export async function listCollectors() {
  const sched = await loadSchedule();
  const conn = await (await getPool()).getConnection();
  const out = [];
  try {
    for (const [key, def] of Object.entries(COLLECTOR_DEFS)) {
      const cur = sched[key] || { interval: 20, enabled: true, updated_at: null, updated_by: null };
      const tbl = key === 'os' ? 'cur_server_status' : 'cur_db_status';
      const thr = 3 * cur.interval + 30;                  // "reporting" = heard from within 3 intervals
      let last = null, total = 0, fresh = 0;
      try {
        const r = await conn.execute(
          `SELECT MAX(collected_at), COUNT(*), NVL(SUM(CASE WHEN collected_at > SYSTIMESTAMP - NUMTODSINTERVAL(${thr}, 'SECOND') THEN 1 ELSE 0 END), 0) FROM dbops_admin.${tbl}`);
        last = r.rows[0][0] ? new Date(r.rows[0][0]).toISOString() : null; total = Number(r.rows[0][1]); fresh = Number(r.rows[0][2]);
      } catch (_) {}
      out.push({ key, label: def.label, description: def.desc, interval_seconds: cur.interval, enabled: def.lockedOn ? true : cur.enabled,
                 locked_on: !!def.lockedOn, min_seconds: def.min, max_seconds: def.max, last_run: last, reporting: fresh, total, updated_at: cur.updated_at, updated_by: cur.updated_by });
    }
  } finally { conn.release(); }
  return out;
}
export async function setCollector(key, { interval_seconds, enabled }, user) {
  const def = COLLECTOR_DEFS[key];
  if (!def) throw httpErr('unknown collector', 404);
  const iv = Number(interval_seconds);
  if (!Number.isInteger(iv) || iv < def.min || iv > def.max) throw httpErr(`interval must be a whole number of seconds between ${def.min} and ${def.max}`, 400);
  const en = def.lockedOn ? 1 : (enabled === false || enabled === 0 ? 0 : 1);
  const conn = await (await getPool()).getConnection();
  try {
    await conn.execute(
      `MERGE INTO dbops_admin.cfg_collector_schedule t USING (SELECT :k k FROM dual) s ON (t.collector_key = s.k)
       WHEN MATCHED THEN UPDATE SET interval_seconds = :iv, enabled = :en, updated_at = SYSTIMESTAMP, updated_by = :byu
       WHEN NOT MATCHED THEN INSERT (collector_key, interval_seconds, enabled, updated_by) VALUES (:k2, :iv2, :en2, :byu2)`,
      { k: key, iv, en, byu: user.username || String(user.userId), k2: key, iv2: iv, en2: en, byu2: user.username || String(user.userId) });
    await conn.commit();
  } finally { conn.release(); }
  invalidateAgentConfig();
  return (await listCollectors()).find((c) => c.key === key);
}
