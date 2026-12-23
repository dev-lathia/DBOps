// db/repositories/met.js — history ("metrics") tables: MET_SERVER_RAW, MET_DB_RAW, MET_TABLESPACE_RAW, MET_ARCH_RAW,
// MET_RMAN_JOBS, MET_STATUS_TRANSITIONS, and the capacity read models (MET_TABLESPACE_CAPACITY_V, MET_TABLESPACE_DAILY_MV).
// Code reform D3c3 (Batch 53). A repository function takes an open connection, runs its catalogue statement(s), and turns
// rows into plain objects (and objects into binds). It does NOT open, commit or release connections, and it does not decide
// what a missing table or view means: errors go back to the caller (which keeps its fallbacks, e.g. the old capacity MV).
// Unit tests: server/test/repositories/met.test.mjs (node --test).
import * as SQL from '../sql/met.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);

// ---- raw samples (Layer 1, append-only) and their trims
// One server telemetry point. s = { serverId, cpu, mem, diskRoot, diskU01, load1, load5, load15 }
export async function insertServerSample(conn, s) {
  await conn.execute(SQL.INGEST_TELEMETRY_INSERT_SERVER_RAW,
    { sid: s.serverId, cpu: s.cpu, mem: s.mem, dr: s.diskRoot, du: s.diskU01, l1: s.load1, l5: s.load5, l15: s.load15 });
}
// One database status point. s = { databaseId, status, openMode }
export async function insertDbSample(conn, s) {
  await conn.execute(SQL.INGEST_ONE_DB_INSERT_DB_RAW, { dbid: s.databaseId, st: s.status, om: s.openMode });
}
// One tablespace usage point. s = { databaseId, name, usedPct, freeGb, totalGb }
export async function insertTablespaceSample(conn, s) {
  await conn.execute(SQL.INGEST_ONE_DB_INSERT_TABLESPACE_RAW, { dbid: s.databaseId, tsn: s.name, pct: s.usedPct, fgb: s.freeGb, tgb: s.totalGb });
}
// One archivelog / FRA point. s = { databaseId, fraPct, fraUsedGb, archLogs, archGb, switches24h }
export async function insertArchSample(conn, s) {
  await conn.execute(SQL.INGEST_ONE_DB_INSERT_ARCH_RAW, { d: s.databaseId, pct: s.fraPct, used: s.fraUsedGb, al: s.archLogs, ag: s.archGb, sw: s.switches24h });
}
// Drop this database's archivelog points older than the kept window (90 days).
export async function trimArchSamples(conn, databaseId) {
  await conn.execute(SQL.INGEST_ONE_DB_DELETE_ARCH_RAW, { d: databaseId });
}
// Insert or update one RMAN job. j = { databaseId, sessionKey, type, status, startAgeH, elapsedS, inputGb, outputGb, device }
export async function upsertRmanJob(conn, j) {
  await conn.execute(SQL.INGEST_ONE_DB_MERGE_RMAN_JOBS,
    { d: j.databaseId, k: j.sessionKey, ty: j.type, st: j.status, sa: j.startAgeH, el: j.elapsedS, ig: j.inputGb, og: j.outputGb, dv: j.device });
}
// Drop this database's RMAN jobs that started before `cutoff` (a Date: bound, never computed in SQL — see the ORA-01873 note).
export async function trimRmanJobs(conn, databaseId, cutoff) {
  await conn.execute(SQL.INGEST_ONE_DB_DELETE_RMAN_JOBS, { d: databaseId, cutoff });
}

// ---- status transitions
// A database changed state. t = { databaseId, from, to, detail }
export async function insertDbTransition(conn, t) {
  await conn.execute(SQL.INGEST_ONE_DB_INSERT_STATUS_TRANSITIONS, { id: t.databaseId, f: t.from, t: t.to, d: t.detail });
}
// A Data Guard role differs from the registry. t = { databaseId, name, from, to }
export async function insertDgRoleTransition(conn, t) {
  await conn.execute(SQL.READ_DG_GROUP_INSERT_STATUS_TRANSITIONS, { id: t.databaseId, nm: t.name, f: t.from, t: t.to });
}
// The latest transitions for the Alerts page: [{ entity_type, entity_id, name, from, to, detail, at }]
export async function listRecentTransitions(conn) {
  return (await conn.execute(SQL.LIST_ALERTS_SELECT_STATUS_TRANSITIONS)).rows
    .map((r) => ({ entity_type: r[0], entity_id: Number(r[1]), name: r[2], from: r[3], to: r[4], detail: r[5], at: r[6] ? new Date(r[6]).toISOString() : null }));
}

// ---- history reads for the tabs
// Archivelog / FRA points of the last `days` days, oldest first: [{ t, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h }]
export async function archHistory(conn, databaseId, days) {
  return (await conn.execute(SQL.ARCH_HISTORY_SELECT_ARCH_RAW, { d: databaseId, n: days })).rows
    .map((r) => ({ t: iso(r[0]), fra_pct: r[1], fra_used_gb: r[2], arch_logs: r[3], arch_gb: r[4], switches_24h: r[5] }));
}
// RMAN jobs that started in the last `days` days, oldest first: [{ session_key, type, status, start, elapsed_s, input_gb, output_gb }]
export async function rmanJobHistory(conn, databaseId, days) {
  return (await conn.execute(SQL.BACKUP_HISTORY_SELECT_RMAN_JOBS, { d: databaseId, n: days })).rows
    .map((r) => ({ session_key: r[0], type: r[1], status: r[2], start: iso(r[3]), elapsed_s: r[4], input_gb: r[5], output_gb: r[6] }));
}

// ---- capacity: growth / prediction per tablespace, for one database (dbId) or all (dbId falsy)
// [{ database_id, tablespace_name, hist_days, growth_pct_per_day, predicted_full_date ('YYYY-MM-DD') }]
const growthOf = (g) => ({ database_id: g[0], tablespace_name: g[1], hist_days: g[5] ? Number(g[5]) : null,
  growth_pct_per_day: g[6] != null ? Number(g[6]) : null, predicted_full_date: g[7] ? g[7].toISOString().slice(0, 10) : null });
// From MET_TABLESPACE_CAPACITY_V (migration 044). Throws when the view is not there (ORA-00942 / 00904 / 01031 / 04063).
export async function capacityGrowth(conn, dbId) {
  const gr = await conn.execute(SQL.selectCapacityGrowthView(!!dbId), dbId ? [Number(dbId)] : []);
  return (gr.rows || []).map(growthOf);
}
// The same from the older MET_TABLESPACE_DAILY_MV (before migration 044).
export async function capacityGrowthDailyMv(conn, dbId) {
  const gr = await conn.execute(dbId ? SQL.CAPACITY_SELECT_DAILY_MV_BY_DB : SQL.CAPACITY_SELECT_DAILY_MV_ALL, dbId ? [Number(dbId)] : []);
  return (gr.rows || []).map(growthOf);
}

// ---------------------------------------------------------------- Batch 86 (migration 060): ATP samples and roll-ups (times: UTC text)
const nn = (v) => (v == null ? null : Number(v));
const rawOf = (r, o = 0) => {
  let services = null; try { services = r[o + 14] ? JSON.parse(String(r[o + 14])) : null; } catch (_) { services = null; }
  return { t: r[o], cpuPct: nn(r[o + 1]), cpuLimitPct: nn(r[o + 2]), running: nn(r[o + 3]), queued: nn(r[o + 4]), cpuWaitS: nn(r[o + 5]), ioThrottleMs: nn(r[o + 6]),
    cpuCount: nn(r[o + 7]), numCpus: nn(r[o + 8]), storageUsedGb: nn(r[o + 9]), storageLimitGb: nn(r[o + 10]), tempGb: nn(r[o + 11]), sessions: nn(r[o + 12]), active: nn(r[o + 13]), services };
};
const rollOf = (r, o, key) => ({ [key]: r[o], samples: nn(r[o + 1]), cpuCount: nn(r[o + 2]), runningAvg: nn(r[o + 3]), runningMax: nn(r[o + 4]), queuedAvg: nn(r[o + 5]), queuedMax: nn(r[o + 6]),
  cpuPctAvg: nn(r[o + 7]), cpuPctMax: nn(r[o + 8]), minScaled: nn(r[o + 9]), minCeiling: nn(r[o + 10]), ceilEpisodes: nn(r[o + 11]), minQueued: nn(r[o + 12]),
  storageUsedGb: nn(r[o + 13]), storageLimitGb: nn(r[o + 14]), tempMaxGb: nn(r[o + 15]), sessionsMax: nn(r[o + 16]) });
const rollBinds = (x) => ({ n: x.samples, cc: x.cpuCount, ra: x.runningAvg, rm: x.runningMax, qa: x.queuedAvg, qm: x.queuedMax, pa: x.cpuPctAvg, pm: x.cpuPctMax,
  ms: x.minScaled, mc: x.minCeiling, ce: x.ceilEpisodes, mq: x.minQueued, su: x.storageUsedGb, sl: x.storageLimitGb, tm: x.tempMaxGb, sm: x.sessionsMax });
const groupBy = (rows, f) => { const m = new Map(); for (const r of rows) { const k = Number(r[0]); if (!m.has(k)) m.set(k, []); m.get(k).push(f(r)); } return m; };

// one minute of one ATP database (row from lib/atpHistory.js rowsFromSample)
export async function mergeAtpMinute(conn, databaseId, x) {
  await conn.execute(SQL.ATP_RAW_MERGE, { d: Number(databaseId), t: x.t, cpu: x.cpuPct, lim: x.cpuLimitPct, run: x.running, q: x.queued, cw: x.cpuWaitS, io: x.ioThrottleMs,
    cc: x.cpuCount, nc: x.numCpus, su: x.storageUsedGb, sl: x.storageLimitGb, tg: x.tempGb, ss: x.sessions, ac: x.active, sj: x.services ? JSON.stringify(x.services).slice(0, 4000) : null });
}
export async function atpMinutes(conn, databaseId, from, until) {
  return (await conn.execute(SQL.ATP_RAW_SELECT_RANGE, { d: Number(databaseId), f: from, u: until })).rows.map((r) => rawOf(r));
}
// Map(database id -> minutes since `from`)
export async function atpRecentMinutesAll(conn, from) {
  return groupBy((await conn.execute(SQL.ATP_RAW_SELECT_RECENT_ALL, { f: from })).rows, (r) => rawOf(r, 1));
}
export async function mergeAtpHour(conn, databaseId, h) { await conn.execute(SQL.ATP_1H_MERGE, { d: Number(databaseId), h: h.hour, ...rollBinds(h) }); }
export async function atpHours(conn, databaseId, from, until) {
  return (await conn.execute(SQL.ATP_1H_SELECT_RANGE, { d: Number(databaseId), f: from, u: until })).rows.map((r) => rollOf(r, 0, 'hour'));
}
export async function atpRecentHoursAll(conn, from) {
  return groupBy((await conn.execute(SQL.ATP_1H_SELECT_RECENT_ALL, { f: from })).rows, (r) => rollOf(r, 1, 'hour'));
}
// Map(database id -> { cpuCount, above }) — the input of lib/atpHistory.js scaleModelFrom
export async function atpScaleAll(conn, from) {
  const m = new Map();
  for (const r of (await conn.execute(SQL.ATP_1H_SELECT_SCALE_ALL, { f: from })).rows) m.set(Number(r[0]), { cpuCount: nn(r[1]), above: Number(r[2]) === 1 });
  return m;
}
export async function mergeAtpDay(conn, databaseId, d) { await conn.execute(SQL.ATP_1D_MERGE, { d: Number(databaseId), dy: d.day, ...rollBinds(d) }); }
export async function atpDays(conn, databaseId, from) {
  return (await conn.execute(SQL.ATP_1D_SELECT_RANGE, { d: Number(databaseId), f: from })).rows.map((r) => rollOf(r, 0, 'day'));
}
// Map(database id -> [{ day, usedGb, limitGb }]) — the storage forecast of every ATP database
export async function atpStorageDaysAll(conn, from) {
  return groupBy((await conn.execute(SQL.ATP_1D_SELECT_RECENT_ALL, { f: from })).rows, (r) => ({ day: r[1], usedGb: nn(r[2]), limitGb: nn(r[3]) }));
}
