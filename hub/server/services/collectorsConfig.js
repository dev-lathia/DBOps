// services/collectorsConfig.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Collector schedule (CFG_*) and the per-server agent configuration.
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { COLLECTOR_DEFS, DSN_RE, SCHED_CACHE_MS, SID_RE } from '../config/constants.js';
import * as cfgRepo from '../db/repositories/cfg.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository
import * as curRepo from '../db/repositories/cur.js';   // D3c3: repository
import { ignoreConfigForServer } from './alertLogEvents.js';   // Batch 78

export let schedCache = { at: 0, rows: null };
export function invalidateAgentConfig() { schedCache = { at: 0, rows: null }; cfgCache.clear(); }
export async function loadSchedule() {
  if (schedCache.rows && Date.now() - schedCache.at < SCHED_CACHE_MS) return schedCache.rows;
  const conn = await (await getPool()).getConnection();
  try {
    const rows = await cfgRepo.readCollectorSchedule(conn);   // D3c3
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
    let t;
    try { t = await regRepo.agentDbTargets(conn, serverId); }   // D3c3
    catch (_) { t = await regRepo.agentDbTargetsBase(conn, serverId); }
    // Batch 78: for the agent's alert-log watch — the database's own ignore table (owner.table, from the log-table registry), and when it
    // is in a Data Guard group, its primary's rules as the fallback (a mounted standby cannot read its own table)
    let ign = { own: {}, primary: {} };
    try { ign = await ignoreConfigForServer(conn, serverId); } catch (e) { console.warn('[agent] ignore-list configuration skipped: ' + String(e.message).split(/\r?\n/)[0]); }
    db_targets = t.map((x) => {
      const o = { id: x.id, dsn: x.connectionRef && DSN_RE.test(String(x.connectionRef).trim()) ? String(x.connectionRef).trim() : null, sid: x.sid && SID_RE.test(String(x.sid)) ? String(x.sid) : null };
      if (ign.own[x.id]) o.ignore = ign.own[x.id];
      const pr = ign.primary[x.id];
      if (pr) { o.ignore_rules = pr.rules.map((r) => ({ code: r.code, role: r.role, enabled: r.enabled === true })); o.ignore_from = pr.from; }
      return o;
    });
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
        ({ last, total, fresh } = await curRepo.collectorFreshness(conn, tbl, thr));   // D3c3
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
    await cfgRepo.upsertCollector(conn, { key, interval: iv, enabled: en, by: user.username || String(user.userId) });   // D3c3
    await conn.commit();
  } finally { conn.release(); }
  invalidateAgentConfig();
  return (await listCollectors()).find((c) => c.key === key);
}
