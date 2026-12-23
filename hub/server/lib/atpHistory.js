// lib/atpHistory.js — Batch 86 (feature plan 14.5 AT-4, AT-5): stored ATP samples, the auto-scaling model, roll-ups, the timeline
// and the load alerts, as pure functions (no database, no clock of its own). Tests: test/atp/atpHistory.test.mjs.
//
// What SQL can tell about auto-scaling (the rest is only in the OCI console):
//   - running  = V$RSRCPDBMETRIC_HISTORY.AVG_RUNNING_SESSIONS: sessions on CPU, i.e. how many CPUs are in use that minute;
//   - queued   = AVG_WAITING_SESSIONS: sessions waiting for CPU (the sign of being at the ceiling);
//   - cpu_count = the CPU_COUNT parameter.
// Oracle's rule: with compute auto-scaling on, an ATP may use up to 3 × its base. Whether CPU_COUNT shows the base or the ceiling
// is not documented the same everywhere, so DBOps reads it from the data: if a minute ever ran MORE sessions on CPU than CPU_COUNT,
// CPU_COUNT is the base (ceiling = 3 × it); otherwise CPU_COUNT is taken as the ceiling (base = a third of it) and the screen says
// it is assumed. With auto-scaling set off for that ATP, base = ceiling = CPU_COUNT.
import { forecastSeries, inDays } from './forecast.js';

export const SCALE_FACTOR = 3;
export const RANGES = { day: { hours: 24, from: 'raw' }, week: { hours: 168, from: 'raw' }, month: { hours: 720, from: 'hour' } };
// a ceiling EPISODE starts when the ATP reaches its ceiling after at least EPISODE_GAP minutes below it (a one- or two-minute dip
// does not make a new one: real load flaps around the line)
export const EPISODE_GAP = 3;
export const LOAD = { window: 15, queuedMin: 10, queued: 0.5, queuedCrit: 2, ceilingMin: 10, stale: 20, storageWarn: 85, storageCrit: 95, fullWarnDays: 30, fullCritDays: 7 };
const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const plural = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');

// ---------------------------------------------------------------- one read of `atp_tools.py sample` -> rows for MET_ATP_RAW
// read = { minutes: [[ 'YYYY-MM-DD HH:MI', cpu_pct, cpu_limit_pct, running, queued, cpu_wait_s, io_throttle_ms ]], cpu_count, num_cpus,
//          storage: { used_gb, limit_gb }, temp_gb, services: [[ service, sessions, active ]] }
// The "now" values (storage, TEMP, sessions) belong to the newest minute only; the CPU count to every minute of this read.
export function rowsFromSample(read) {
  const ms = ((read && read.minutes) || []).filter((m) => Array.isArray(m) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(m[0])));
  const last = ms.length - 1;
  return ms.map((m, i) => {
    const row = { t: String(m[0]), cpuPct: n(m[1]), cpuLimitPct: n(m[2]), running: n(m[3]), queued: n(m[4]), cpuWaitS: n(m[5]), ioThrottleMs: n(m[6]),
      cpuCount: n(read.cpu_count), numCpus: n(read.num_cpus), storageUsedGb: null, storageLimitGb: null, tempGb: null, sessions: null, active: null, services: null };
    if (i === last) {
      const sv = Array.isArray(read.services) ? read.services.slice(0, 12).map((x) => [String(x[0]).slice(0, 64), Number(x[1]) || 0, Number(x[2]) || 0]) : null;
      Object.assign(row, { storageUsedGb: n(read.storage && read.storage.used_gb), storageLimitGb: n(read.storage && read.storage.limit_gb), tempGb: n(read.temp_gb),
        sessions: sv ? sv.reduce((a, x) => a + x[1], 0) : null, active: sv ? sv.reduce((a, x) => a + x[2], 0) : null, services: sv });
    }
    return row;
  });
}

// ---------------------------------------------------------------- the auto-scaling model
// rows: [{ running, cpuCount }]; autoscale: true | false | null (null = not set: on, Oracle's default)
export function scaleModel(rows, autoscale = null) {
  const withCount = (rows || []).filter((r) => n(r.cpuCount) > 0);
  const cpuCount = withCount.length ? n(withCount[withCount.length - 1].cpuCount) : null;
  const above = withCount.some((r) => n(r.running) != null && n(r.running) > n(r.cpuCount) * 1.05);
  return scaleModelFrom({ cpuCount, above }, autoscale);
}
// the same from what the hourly roll-up already says: { cpuCount (latest), above (any hour ran more on CPU than it) }
export function scaleModelFrom({ cpuCount, above } = {}, autoscale = null) {
  cpuCount = n(cpuCount);
  if (!(cpuCount > 0)) return { how: 'unknown', base: null, ceiling: null, cpuCount: null, assumed: true, autoscale };
  if (autoscale === false) return { how: 'no_autoscale', base: cpuCount, ceiling: cpuCount, cpuCount, assumed: false, autoscale };
  if (above) return { how: 'count_is_base', base: cpuCount, ceiling: cpuCount * SCALE_FACTOR, cpuCount, assumed: autoscale == null, autoscale };
  return { how: 'count_is_ceiling', base: r2(cpuCount / SCALE_FACTOR), ceiling: cpuCount, cpuCount, assumed: true, autoscale };
}
// base and ceiling for ONE row (its own CPU count, the model's reading of it)
export function limitsOf(row, how) {
  const cc = n(row && row.cpuCount); if (!(cc > 0)) return { base: null, ceiling: null };
  if (how === 'no_autoscale') return { base: cc, ceiling: cc };
  if (how === 'count_is_base') return { base: cc, ceiling: cc * SCALE_FACTOR };
  return { base: cc / SCALE_FACTOR, ceiling: cc };
}
// one minute: scaled above its base? at its ceiling? sessions waiting?
export function flagsOf(row, how) {
  const run = n(row && row.running); const q = n(row && row.queued) || 0; const { base, ceiling } = limitsOf(row, how);
  return {
    scaled: how !== 'no_autoscale' && run != null && base != null && run > base * 1.02,
    ceiling: run != null && ceiling != null && (run >= ceiling * 0.95 || (q >= LOAD.queued && run >= ceiling * 0.8)),
    queued: q >= 0.05,
  };
}
// what the ATP does right now -> { key: base | scaled | ceiling | unknown, label, tone, factor }
export function scaleState(row, model) {
  if (!row || n(row.running) == null || !model || model.base == null) return { key: 'unknown', label: 'No sample yet', tone: 'none', factor: null };
  const f = flagsOf(row, model.how); const { base } = limitsOf(row, model.how);
  const factor = base ? n(row.running) / base : null;
  if (f.ceiling) return { key: 'ceiling', label: 'At its ceiling', tone: n(row.queued) >= LOAD.queued ? 'crit' : 'warn', factor };
  if (f.scaled) return { key: 'scaled', label: 'Scaled up ×' + (Math.round(factor * 10) / 10).toFixed(1), tone: 'info', factor };
  return { key: 'base', label: 'At its base', tone: 'ok', factor };
}

// ---------------------------------------------------------------- roll-ups
const hourOf = (t) => String(t).slice(0, 13) + ':00';
const dayOf = (t) => String(t).slice(0, 10);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const max = (xs) => (xs.length ? Math.max(...xs) : null);
const lastOf = (rows, k) => { for (let i = rows.length - 1; i >= 0; i--) if (n(rows[i][k]) != null) return n(rows[i][k]); return null; };
// rows of ONE hour, oldest first; prevCeiling = whether the minute before this hour was at its ceiling (episodes do not double-count)
// counts the episodes of a list of minutes; `below` = minutes below the ceiling before the first one
function countEpisodes(flags, below) {
  let ep = 0; let gap = below;
  for (const c of flags) { if (c) { if (gap >= EPISODE_GAP) ep++; gap = 0; } else gap++; }
  return ep;
}
export function rollHour(rows, how, prevCeiling = false) {
  const rs = (rows || []).filter((r) => n(r.running) != null || n(r.cpuPct) != null);
  if (!rs.length) return null;
  let sc = 0, ce = 0, qu = 0; const cf = [];
  for (const r of rs) { const f = flagsOf(r, how); if (f.scaled) sc++; if (f.queued) qu++; if (f.ceiling) ce++; cf.push(f.ceiling); }
  const episodes = countEpisodes(cf, prevCeiling ? 0 : EPISODE_GAP);
  const v = (k) => rs.map((r) => n(r[k])).filter((x) => x != null);
  return {
    hour: hourOf(rs[0].t), samples: rs.length, cpuCount: max(v('cpuCount')),
    runningAvg: r2(avg(v('running'))), runningMax: r2(max(v('running'))), queuedAvg: r2(avg(v('queued'))), queuedMax: r2(max(v('queued'))),
    cpuPctAvg: r2(avg(v('cpuPct'))), cpuPctMax: r2(max(v('cpuPct'))),
    minScaled: sc, minCeiling: ce, ceilEpisodes: episodes, minQueued: qu,
    storageUsedGb: lastOf(rs, 'storageUsedGb'), storageLimitGb: lastOf(rs, 'storageLimitGb'), tempMaxGb: max(v('tempGb')), sessionsMax: max(v('sessions')),
  };
}
// hourly rows of ONE day -> the daily row (episodes that run across an hour boundary were already not double-counted)
export function rollDay(hours) {
  const hs = (hours || []).filter(Boolean); if (!hs.length) return null;
  const v = (k) => hs.map((h) => n(h[k])).filter((x) => x != null);
  const sum = (k) => v(k).reduce((a, b) => a + b, 0);
  const samples = sum('samples');
  const wavg = (k) => { const p = hs.filter((h) => n(h[k]) != null); const w = p.reduce((a, h) => a + (n(h.samples) || 1), 0); return w ? r2(p.reduce((a, h) => a + n(h[k]) * (n(h.samples) || 1), 0) / w) : null; };
  return {
    day: dayOf(hs[0].hour), samples, cpuCount: max(v('cpuCount')),
    runningAvg: wavg('runningAvg'), runningMax: max(v('runningMax')), queuedAvg: wavg('queuedAvg'), queuedMax: max(v('queuedMax')),
    cpuPctAvg: wavg('cpuPctAvg'), cpuPctMax: max(v('cpuPctMax')),
    minScaled: sum('minScaled'), minCeiling: sum('minCeiling'), ceilEpisodes: sum('ceilEpisodes'), minQueued: sum('minQueued'),
    storageUsedGb: lastOf(hs, 'storageUsedGb'), storageLimitGb: lastOf(hs, 'storageLimitGb'), tempMaxGb: max(v('tempMaxGb')), sessionsMax: max(v('sessionsMax')),
  };
}
// group minute rows by hour -> { 'YYYY-MM-DD HH:00': rows }
export function byHour(rows) { const m = new Map(); for (const r of rows || []) { const k = hourOf(r.t); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; }
export function hoursTouched(rows) { return [...new Set((rows || []).map((r) => hourOf(r.t)))].sort(); }
export function daysTouched(hours) { return [...new Set((hours || []).map((h) => dayOf(h)))].sort(); }

// ---------------------------------------------------------------- the timeline
// minute rows -> points of `step` minutes (5 for a day, 60 for a week): the average on CPU, the most waiting, the ceiling / base
export function bucketMinutes(rows, step, how) {
  const m = new Map();
  for (const r of rows || []) {
    const [d, hm] = String(r.t).split(' '); const [h, mi] = hm.split(':').map(Number);
    const slot = h * 60 + Math.floor(mi / step) * step;
    const k = d + ' ' + String(Math.floor(slot / 60)).padStart(2, '0') + ':' + String(slot % 60).padStart(2, '0');
    if (!m.has(k)) m.set(k, []); m.get(k).push(r);
  }
  return [...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, rs]) => {
    const run = rs.map((r) => n(r.running)).filter((x) => x != null); const q = rs.map((r) => n(r.queued) || 0);
    const lim = limitsOf(rs[rs.length - 1], how);
    return { t, running: r2(avg(run)), peak: r2(max(run)), queued: r2(max(q)), base: lim.base == null ? null : r2(lim.base), ceiling: lim.ceiling == null ? null : r2(lim.ceiling) };
  });
}
export function hourPoints(hours, how) {
  return (hours || []).map((h) => { const lim = limitsOf({ cpuCount: h.cpuCount }, how);
    return { t: h.hour, running: n(h.runningAvg), peak: n(h.runningMax), queued: n(h.queuedMax), base: lim.base == null ? null : r2(lim.base), ceiling: lim.ceiling == null ? null : r2(lim.ceiling) }; });
}
// what a range looks like, in numbers and one sentence ("Scaled up 14 h this week, hit the ceiling 3 times")
export function summarize({ rows = null, hours = null, how, range = 'day' }) {
  let scaledMin = 0, ceilMin = 0, episodes = 0, queuedMin = 0, peak = null, avgRun = null, samples = 0;
  if (rows) {
    const run = []; const cf = [];
    for (const r of rows) { const f = flagsOf(r, how); if (f.scaled) scaledMin++; if (f.queued) queuedMin++; if (f.ceiling) ceilMin++; cf.push(f.ceiling); if (n(r.running) != null) run.push(n(r.running)); }
    episodes = countEpisodes(cf, EPISODE_GAP);
    peak = max(run); avgRun = avg(run); samples = rows.length;
  } else {
    for (const h of hours || []) { scaledMin += n(h.minScaled) || 0; ceilMin += n(h.minCeiling) || 0; episodes += n(h.ceilEpisodes) || 0; queuedMin += n(h.minQueued) || 0; samples += n(h.samples) || 0; }
    peak = max((hours || []).map((h) => n(h.runningMax)).filter((x) => x != null));
    const w = (hours || []).filter((h) => n(h.runningAvg) != null); const ws = w.reduce((a, h) => a + (n(h.samples) || 1), 0);
    avgRun = ws ? w.reduce((a, h) => a + n(h.runningAvg) * (n(h.samples) || 1), 0) / ws : null;
  }
  const when = range === 'day' ? 'in the last 24 hours' : range === 'week' ? 'this week' : 'in the last 30 days';
  const hrs = (mins) => (mins >= 90 ? Math.round(mins / 60) + ' h' : mins + ' min');
  let sentence; let tone;
  if (!samples) { sentence = 'No samples ' + when + ' yet.'; tone = 'none'; }
  else if (how === 'no_autoscale') {
    sentence = (ceilMin ? 'At its CPU limit for ' + hrs(ceilMin) + ' ' + when + (episodes ? ' (' + plural(episodes, 'time') + ')' : '') : 'Never at its CPU limit ' + when) + (queuedMin ? '; sessions waited for CPU ' + (queuedMin >= 90 ? 'during ' + hrs(queuedMin) : 'in ' + plural(queuedMin, 'minute')) + '.' : '.');
    tone = queuedMin >= 30 ? 'warn' : ceilMin ? 'info' : 'ok';
  } else {
    const parts = [scaledMin ? 'Scaled up ' + hrs(scaledMin) + ' ' + when : 'Stayed at its base ' + when];
    parts.push(episodes ? 'hit the ceiling ' + plural(episodes, 'time') : 'never hit the ceiling');
    sentence = parts.join(', ') + (queuedMin ? '; sessions waited for CPU ' + (queuedMin >= 90 ? 'during ' + hrs(queuedMin) : 'in ' + plural(queuedMin, 'minute')) + '.' : '.');
    tone = episodes && queuedMin >= 30 ? 'warn' : episodes ? 'info' : 'ok';
  }
  return { scaledMin, ceilMin, episodes, queuedMin, peak: r2(peak), avg: r2(avgRun), samples, sentence, tone };
}
// how full the history is: samples against the minutes the range had (a hub that was down leaves holes)
export function coverage(samples, hoursSpan) { const exp = hoursSpan * 60; return exp ? Math.min(1, samples / exp) : 0; }

// ---------------------------------------------------------------- storage: against the limit, and when it will be full
// days = [{ day: 'YYYY-MM-DD', usedGb, limitGb }]
export function storageForecast(days) {
  const pts = (days || []).filter((d) => n(d.usedGb) != null && n(d.limitGb) > 0);
  const last = pts[pts.length - 1];
  if (!last) return { pct: null, fullInDays: null, sentence: 'No storage samples yet.' };
  const pct = (n(last.usedGb) / n(last.limitGb)) * 100;
  const f = forecastSeries(pts.map((d) => ({ day: d.day + 'T00:00:00Z', pct: (n(d.usedGb) / n(d.limitGb)) * 100 })));
  const fullInDays = f ? Math.max(0, Math.floor(f.days)) : null;
  return { pct: r2(pct), fullInDays, perDayGb: f ? r2((f.slope / 100) * n(last.limitGb)) : null,
    sentence: Math.round(pct) + '% of the storage limit' + (fullInDays != null ? '; full ' + inDays(fullInDays) + ' at the pace of the last ' + plural(f.n, 'day') : pts.length < 4 ? '; a forecast needs four days of samples' : '; no steady growth') + '.' };
}

// ---------------------------------------------------------------- load alerts (kind atp_load)
// dbs: [{ databaseId, dbName, env, rows (the last minutes, oldest first), how, days (daily storage) }]
export function loadAlerts(dbs, { now = new Date() } = {}) {
  const out = [];
  for (const d of dbs || []) {
    const id = Number(d.databaseId); const base = { source: d.dbName, host: 'Oracle ATP (cloud)', env: d.env || null, db_id: id, kind: 'atp_load', since: null };
    const rows = (d.rows || []).slice(-LOAD.window);
    const lastAt = rows.length ? new Date(String(rows[rows.length - 1].t).replace(' ', 'T') + ':00Z') : null;
    const fresh = lastAt && (now - lastAt) / 60000 <= LOAD.stale;
    if (fresh) {
      const qMin = rows.filter((r) => (n(r.queued) || 0) >= LOAD.queued).length;
      const qAvg = avg(rows.map((r) => n(r.queued) || 0));
      if (qMin >= LOAD.queuedMin) out.push({ ...base, key: 'atp_load:db:' + id + ':queue', sev: qAvg >= LOAD.queuedCrit && qMin >= rows.length - 2 ? 'crit' : 'warn',
        msg: `Sessions waited for CPU in ${qMin} of the last ${rows.length} minutes (about ${Math.round(qAvg * 10) / 10} on average)` });
      const cMin = rows.filter((r) => flagsOf(r, d.how).ceiling).length;
      if (cMin >= LOAD.ceilingMin) out.push({ ...base, key: 'atp_load:db:' + id + ':ceiling', sev: 'warn',
        msg: d.how === 'no_autoscale' ? `At its CPU limit for ${cMin} of the last ${rows.length} minutes (auto-scaling is off)` : `At its auto-scaling ceiling for ${cMin} of the last ${rows.length} minutes` });
    }
    const st = storageForecast(d.days || []);
    const lastRow = [...(d.rows || [])].reverse().find((r) => n(r.storageUsedGb) != null && n(r.storageLimitGb) > 0);
    const pct = lastRow ? (n(lastRow.storageUsedGb) / n(lastRow.storageLimitGb)) * 100 : st.pct;
    if (pct != null && pct >= LOAD.storageWarn) out.push({ ...base, kind: 'atp_storage', key: 'atp_storage:db:' + id + ':storage', sev: pct >= LOAD.storageCrit ? 'crit' : 'warn', msg: `ATP storage ${Math.round(pct)}% of its limit` });
    else if (st.fullInDays != null && st.fullInDays <= LOAD.fullWarnDays) out.push({ ...base, kind: 'atp_storage', key: 'atp_storage:db:' + id + ':full', sev: st.fullInDays <= LOAD.fullCritDays ? 'crit' : 'warn', forecast: true, msg: `ATP storage full ${inDays(st.fullInDays)} at the current pace (${Math.round(st.pct)}% now)` });
  }
  return out;
}
