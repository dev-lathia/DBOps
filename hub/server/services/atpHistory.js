// services/atpHistory.js — Batch 86 (feature plan 14.5 AT-4, AT-5): the ATP sampler, the roll-ups, the auto-scaling timeline.
//   startAtpSampler   every ATP_SAMPLE_MS (5 min), two ATP databases at a time: `atp_tools.py sample` (fixed SELECTs, the last hour of
//                     V$RSRCPDBMETRIC_HISTORY + storage, TEMP, sessions now) -> MET_ATP_RAW, then the touched hours -> MET_ATP_1H and
//                     the touched days -> MET_ATP_1D (lib/atpHistory.js). Like the telemetry collector: no person, not in ACT_RUN_LOG;
//                     paused when the database collector is switched off (Admin › Collectors).
//   historyView       GET /api/atp/history       one database: the timeline of a day / week / month, the model, the state, storage
//   historyAll        GET /api/atp/history/all   the ATP node page: a 24-hour spark and the state of every ATP card
//   setAutoscale      PUT /api/atp/history/autoscale   auto-scaling on / off / not set for one ATP (manage.settings, audited)
//   loadAlertRows     services/alerts.js: what lib/atpHistory.js loadAlerts needs (kinds atp_load, atp_storage)
// Times are UTC ('YYYY-MM-DD HH:MI') everywhere between the ATP, the tables and the screen; the screen shows them in local time.
import * as atp from '../atp.js';
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { ATP_SAMPLE_MS } from '../config/constants.js';
import { loadSchedule } from './collectorsConfig.js';
import { envScoped } from './agentBus.js';
import { RANGES, bucketMinutes, coverage, daysTouched, flagsOf, hourPoints, hoursTouched, rollDay, rollHour, rowsFromSample, scaleModel, scaleModelFrom,
  scaleState, storageForecast, summarize } from '../lib/atpHistory.js';
import * as metRepo from '../db/repositories/met.js';
import * as regRepo from '../db/repositories/reg.js';

async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }
export const utcMin = (d) => new Date(d).toISOString().slice(0, 16).replace('T', ' ');
const utcDay = (d) => new Date(d).toISOString().slice(0, 10);
const parseMin = (s) => Date.parse(String(s).replace(' ', 'T') + ':00Z');
const addMin = (s, m) => utcMin(parseMin(s) + m * 60000);
const SCALE_DAYS = 30;
export const lastSample = new Map();      // database id -> { at, ok, message, minutes } of the last sampler run (shown on the timeline card)

// ---------------------------------------------------------------- the sampler
export async function sampleOne(db, autoscale = null) {
  const id = Number(db.id);
  const r = await atp.runSample(id);
  if (!r || !r.ok) { const m = ((r && r.kind) ? r.kind + ': ' : '') + String((r && r.message) || 'no answer').slice(0, 200); lastSample.set(id, { at: new Date().toISOString(), ok: false, message: m }); throw new Error(m); }
  const rows = rowsFromSample(r);
  await withConn(async (conn) => {
    for (const x of rows) await metRepo.mergeAtpMinute(conn, id, x);
    await conn.commit();
    if (rows.length) {
      const s = (await metRepo.atpScaleAll(conn, utcMin(Date.now() - SCALE_DAYS * 86400000))).get(id) || {};
      const model = scaleModelFrom({ cpuCount: rows[rows.length - 1].cpuCount || s.cpuCount, above: !!s.above || scaleModel(rows).how === 'count_is_base' }, autoscale);
      await rollUp(conn, id, hoursTouched(rows), model.how);
      await conn.commit();
    }
  });
  const miss = Object.keys(r.missing || {});
  lastSample.set(id, { at: new Date().toISOString(), ok: true, minutes: rows.length, message: miss.length ? 'not readable: ' + miss.join(', ') : null });
  return rows.length;
}
// re-roll the given hours (and their days) of one database from what is stored
export async function rollUp(conn, id, hours, how) {
  for (const h of hours) {
    const ms = await metRepo.atpMinutes(conn, id, addMin(h, -1), addMin(h, 60));
    const prev = ms.length && ms[0].t < h ? ms.shift() : null;
    const prevCeil = prev ? flagsOf(prev, how).ceiling : false;
    const roll = rollHour(ms, how, prevCeil);
    if (roll) await metRepo.mergeAtpHour(conn, id, roll);
  }
  for (const d of daysTouched(hours)) {
    const roll = rollDay(await metRepo.atpHours(conn, id, d + ' 00:00', addMin(d + ' 00:00', 1440)));
    if (roll) await metRepo.mergeAtpDay(conn, id, roll);
  }
}
export let samplerBusy = false;
export async function atpSampleOnce() {
  if (samplerBusy) return 0;
  samplerBusy = true;
  try {
    const sch = await loadSchedule();
    if (sch.db && sch.db.enabled === false) return 0;
    let list; try { list = await withConn((c) => regRepo.atpAutoscaleAll(c)); } catch (e) { if (/ORA-00904|ORA-00942/.test(String(e.message))) return 0; throw e; }   // migration 060 not applied
    const queue = list.filter((d) => atp.hasFiles(d.id));
    let n = 0;
    const worker = async () => {
      while (queue.length) {
        const d = queue.shift();
        try { await sampleOne(d, d.autoscale); n++; }
        catch (e) { console.error(`[atp-sample] database ${d.id} (${d.name}): ${String(e.message).split(/\r?\n/)[0]}`); }
      }
    };
    await Promise.all([worker(), worker()]);     // at most two ATP connections at a time (like the collector)
    return n;
  } finally { samplerBusy = false; }
}
export function startAtpSampler() {
  const loop = async () => {
    try { await atpSampleOnce(); } catch (e) { console.error('[atp-sample] sampler error:', String(e.message).split(/\r?\n/)[0]); }
    setTimeout(loop, ATP_SAMPLE_MS).unref();
  };
  setTimeout(loop, 45 * 1000).unref();
}

// ---------------------------------------------------------------- what the screens read
async function target(dbId, user) {
  dbId = Number(dbId);
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id is required', 400);
  const list = await withConn((c) => regRepo.atpAutoscaleAll(c)).catch((e) => { throw /ORA-00904|ORA-00942/.test(String(e.message)) ? httpErr('apply migration 060 first (ATP history)', 500) : e; });
  const d = list.find((x) => x.id === dbId);
  if (!d) throw httpErr('not an ATP database', 404);
  if (user && !envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
  return d;
}
const modelOf = (scale, rows, autoscale) => (scale && scale.cpuCount ? scaleModelFrom({ cpuCount: scale.cpuCount, above: scale.above || scaleModel(rows || []).how === 'count_is_base' }, autoscale) : scaleModel(rows || [], autoscale));
const latestWith = (rows, k) => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i][k] != null) return rows[i]; return null; };

export async function historyView(dbId, range, user, now = Date.now()) {
  const d = await target(dbId, user);
  const rg = RANGES[range] ? range : 'day';
  const from = utcMin(now - RANGES[rg].hours * 3600000); const until = utcMin(now + 60000);
  return withConn(async (conn) => {
    const scale = (await metRepo.atpScaleAll(conn, utcMin(now - SCALE_DAYS * 86400000))).get(d.id);
    const recent = await metRepo.atpMinutes(conn, d.id, utcMin(now - 3 * 3600000), until);
    const model = modelOf(scale, recent, d.autoscale);
    let points; let summary; let samples;
    if (RANGES[rg].from === 'raw') {
      const rows = rg === 'day' && recent.length && recent[0].t <= from ? recent : await metRepo.atpMinutes(conn, d.id, from, until);
      points = bucketMinutes(rows, rg === 'day' ? 5 : 60, model.how); summary = summarize({ rows, how: model.how, range: rg }); samples = rows.length;
    } else {
      const hours = await metRepo.atpHours(conn, d.id, from, until);
      points = hourPoints(hours, model.how); summary = summarize({ hours, how: model.how, range: rg }); samples = summary.samples;
    }
    const last = recent.length ? recent[recent.length - 1] : null;
    const fresh = last && now - parseMin(last.t) <= 20 * 60000;
    const days = await metRepo.atpDays(conn, d.id, utcDay(now - 60 * 86400000));
    const stRow = latestWith(recent, 'storageUsedGb');
    const storage = storageForecast([...days.map((x) => ({ day: x.day, usedGb: x.storageUsedGb, limitGb: x.storageLimitGb })),
      ...(stRow ? [{ day: stRow.t.slice(0, 10), usedGb: stRow.storageUsedGb, limitGb: stRow.storageLimitGb }] : [])].filter((x, i, a) => i === a.length - 1 || x.day !== a[i + 1].day));
    const svRow = latestWith(recent, 'services');
    return {
      database: { id: d.id, name: d.name, environment: d.environment }, range: rg, autoscale: d.autoscale,
      model, state: fresh ? scaleState(last, model) : { key: 'unknown', label: last ? 'No sample for ' + Math.round((now - parseMin(last.t)) / 60000) + ' min' : 'No sample yet', tone: 'none', factor: null },
      now: last ? { t: last.t, running: last.running, queued: last.queued, cpu_pct: last.cpuPct, cpu_count: last.cpuCount } : null,
      points, summary, coverage: Math.round(coverage(samples, RANGES[rg].hours) * 100) / 100,
      storage: { ...storage, used_gb: stRow ? stRow.storageUsedGb : null, limit_gb: stRow ? stRow.storageLimitGb : null, temp_gb: stRow ? stRow.tempGb : null, at: stRow ? stRow.t : null },
      services: svRow ? { at: svRow.t, list: svRow.services } : null,
      last_sample: lastSample.get(d.id) || null, sample_every_min: Math.round(ATP_SAMPLE_MS / 60000),
    };
  });
}

export async function historyAll(user, now = Date.now()) {
  let list; try { list = await withConn((c) => regRepo.atpAutoscaleAll(c)); } catch (e) { if (/ORA-00904|ORA-00942/.test(String(e.message))) return { databases: [], ready: false }; throw e; }
  list = list.filter((d) => envScoped(user, d.environment));
  return withConn(async (conn) => {
    const hours = await metRepo.atpRecentHoursAll(conn, utcMin(now - 24 * 3600000));
    const scale = await metRepo.atpScaleAll(conn, utcMin(now - SCALE_DAYS * 86400000));
    const recent = await metRepo.atpRecentMinutesAll(conn, utcMin(now - 20 * 60000));
    return { ready: true, databases: list.map((d) => {
      const hs = hours.get(d.id) || []; const rs = recent.get(d.id) || [];
      const model = modelOf(scale.get(d.id), rs, d.autoscale);
      const last = rs.length ? rs[rs.length - 1] : null;
      return { database_id: d.id, autoscale: d.autoscale, model: { how: model.how, base: model.base, ceiling: model.ceiling, assumed: model.assumed },
        state: last ? scaleState(last, model) : { key: 'unknown', label: 'No sample yet', tone: 'none', factor: null },
        spark: hourPoints(hs, model.how).map((p) => ({ t: p.t, running: p.running, queued: p.queued })),
        summary: summarize({ hours: hs, how: model.how, range: 'day' }) };
    }) };
  });
}

export async function setAutoscale(dbId, value, user) {
  const d = await target(dbId, user);
  const v = value === true || value === 1 || value === 'on' ? true : value === false || value === 0 || value === 'off' ? false : value == null || value === 'unset' ? null : undefined;
  if (v === undefined) throw httpErr('autoscale must be on, off or unset', 400);
  await withConn(async (c) => { await regRepo.setAtpAutoscale(c, d.id, v); await c.commit(); });
  return { ok: true, database: { id: d.id, name: d.name }, autoscale: v };
}

// services/alerts.js: [{ databaseId, dbName, env, rows (last minutes), how, days }] for lib/atpHistory.js loadAlerts
export async function loadAlertRows(conn, now = Date.now()) {
  const dbs = await regRepo.atpAutoscaleAll(conn);
  const recent = await metRepo.atpRecentMinutesAll(conn, utcMin(now - 20 * 60000));
  const scale = await metRepo.atpScaleAll(conn, utcMin(now - SCALE_DAYS * 86400000));
  const days = await metRepo.atpStorageDaysAll(conn, utcDay(now - 60 * 86400000));
  return dbs.map((d) => { const rows = recent.get(d.id) || [];
    return { databaseId: d.id, dbName: d.name, env: d.environment, rows, how: modelOf(scale.get(d.id), rows, d.autoscale).how, days: days.get(d.id) || [] }; });
}
