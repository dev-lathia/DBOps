// lib/forecast.js — Batch 79 (feature plan 1.7 #5, smart thresholds): warn BEFORE something fills up, not when it is already 85 %.
// Pure functions: no database, no clock of their own (the caller passes `now`). Tests: test/alerts/forecast.test.mjs.
//
// Three kinds of space are forecast:
//   * tablespaces — from MET_TABLESPACE_CAPACITY_V (migration 044): its regression slope over up to 90 days and its predicted
//     full date (it needs at least 7 days of history, so a new database never gets a forecast on a guess);
//   * the Fast Recovery Area and the server filesystems / and /u01 — from the highest value of each day over the last 7 days
//     (MET_ARCH_RAW, MET_SERVER_RAW). Archivelogs and backups make these saw-toothed, so the daily PEAK is what matters, and a
//     forecast is only made when the peaks really climb: at least 4 days, a slope of at least 0.2 % a day, and a fit (r²) of
//     at least 0.6. A flat or noisy series never raises anything.
// The alert is kind `forecast` (category Space). Severity from the thresholds forecast_warn_days / forecast_crit_days (per
// environment). When the ordinary % alert for the same target is already live, the forecast says nothing more.
export const MIN_DAYS = 4;          // daily peaks needed for FRA / disk
export const MIN_SLOPE = 0.2;       // % a day
export const MIN_R2 = 0.6;
export const TS_MIN_HIST = 7;       // days of history the tablespace view needs
const DAY = 86400000;

// Least-squares line through points [{ x, y }] -> { slope, intercept, r2, n } (r2 = 1 when every y is equal and slope 0).
export function regress(points) {
  const p = (points || []).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  const n = p.length;
  if (n < 2) return { slope: 0, intercept: n ? p[0].y : 0, r2: 0, n };
  const mx = p.reduce((s, q) => s + q.x, 0) / n, my = p.reduce((s, q) => s + q.y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const q of p) { sxy += (q.x - mx) * (q.y - my); sxx += (q.x - mx) ** 2; syy += (q.y - my) ** 2; }
  if (sxx === 0) return { slope: 0, intercept: my, r2: 0, n };
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n };
}

// series = [{ day: Date | string, pct }] (one value per day, any order). -> null (no forecast) or
// { days, slope, r2, n, now_pct } where days = how long until 100 % at the current pace, from the latest day's peak.
export function forecastSeries(series, cap = 100) {
  const pts = (series || []).map((s) => ({ t: new Date(s.day).getTime(), y: Number(s.pct) })).filter((q) => Number.isFinite(q.t) && Number.isFinite(q.y)).sort((a, b) => a.t - b.t);
  if (pts.length < MIN_DAYS) return null;
  const t0 = pts[0].t;
  const fit = regress(pts.map((q) => ({ x: (q.t - t0) / DAY, y: q.y })));
  if (!(fit.slope >= MIN_SLOPE) || fit.r2 < MIN_R2) return null;
  const nowPct = pts[pts.length - 1].y;
  if (nowPct >= cap) return null;                   // already full: the ordinary alert says so
  return { days: (cap - nowPct) / fit.slope, slope: fit.slope, r2: fit.r2, n: fit.n, now_pct: nowPct };
}

// The words for "in about N days".
export function inDays(days) {
  if (days < 1) return 'within a day';
  const d = Math.round(days);
  return `in about ${d} day${d === 1 ? '' : 's'}`;
}
const r1 = (x) => Math.round(x * 10) / 10;
const sevFor = (days, te) => (days <= te.forecast_crit_days ? 'crit' : days <= te.forecast_warn_days ? 'warn' : null);

// All forecast alerts.
//   ts:     rows of MET_TABLESPACE_CAPACITY_V { database_id, tablespace_name, avg_used_pct, hist_days, growth_pct_per_day, predicted_full_date }
//   fra:    { [database_id]: [{ day, pct }] }         disk: { [server_id]: { '/': [{ day, pct }], '/u01': [...] } }
//   dbs:    Map(id -> { name, env, host })             servers: Map(id -> { hostname, env })
//   tFor:   env -> thresholds                          liveKeys: Set of the keys of the alerts already raised this round
export function forecastAlerts({ ts = [], fra = {}, disk = {}, dbs = new Map(), servers = new Map(), tFor, liveKeys = new Set(), now = new Date() }) {
  const out = [];
  for (const r of ts) {
    const id = Number(r.database_id); const db = dbs.get(id); if (!db) continue;
    const name = r.tablespace_name; const te = tFor(db.env);
    if (liveKeys.has('tablespace:db:' + id + ':' + name)) continue;
    if (!(Number(r.hist_days) >= TS_MIN_HIST) || !(Number(r.growth_pct_per_day) > 0) || !r.predicted_full_date) continue;
    const days = (new Date(r.predicted_full_date).getTime() - now.getTime()) / DAY;
    if (!Number.isFinite(days) || days < 0) continue;
    const sev = sevFor(days, te); if (!sev) continue;
    out.push({ source: db.name, host: db.host, env: db.env, db_id: id, key: 'forecast:db:' + id + ':ts:' + name, sev, kind: 'forecast', since: null,
      msg: `Tablespace ${name} will be full ${inDays(days)} at its current growth (now ${r1(Number(r.avg_used_pct))}%, +${r1(Number(r.growth_pct_per_day))}% a day)`,
      forecast: { what: 'tablespace', target: name, days: r1(days), slope: r1(Number(r.growth_pct_per_day)), now_pct: r1(Number(r.avg_used_pct)), basis: `${Math.round(Number(r.hist_days))} days of history` } });
  }
  for (const [k, series] of Object.entries(fra || {})) {
    const id = Number(k); const db = dbs.get(id); if (!db) continue;
    if (liveKeys.has('fra:db:' + id)) continue;
    const f = forecastSeries(series); if (!f) continue;
    const sev = sevFor(f.days, tFor(db.env)); if (!sev) continue;
    out.push({ source: db.name, host: db.host, env: db.env, db_id: id, key: 'forecast:db:' + id + ':fra', sev, kind: 'forecast', since: null,
      msg: `Fast Recovery Area will be full ${inDays(f.days)} at the current pace (daily peak now ${r1(f.now_pct)}%, +${r1(f.slope)}% a day) — archiving stops when it fills`,
      forecast: { what: 'fra', target: 'FRA', days: r1(f.days), slope: r1(f.slope), now_pct: r1(f.now_pct), basis: `daily peaks of the last ${f.n} days` } });
  }
  for (const [k, mounts] of Object.entries(disk || {})) {
    const id = Number(k); const s = servers.get(id); if (!s) continue;
    for (const [mnt, series] of Object.entries(mounts || {})) {
      if (liveKeys.has('disk:srv:' + id + ':' + mnt)) continue;
      const f = forecastSeries(series); if (!f) continue;
      const sev = sevFor(f.days, tFor(s.env)); if (!sev) continue;
      out.push({ source: s.hostname, host: s.hostname, env: s.env, server_id: id, key: 'forecast:srv:' + id + ':' + mnt, sev, kind: 'forecast', since: null,
        msg: `Filesystem ${mnt} will be full ${inDays(f.days)} at the current pace (daily peak now ${r1(f.now_pct)}%, +${r1(f.slope)}% a day)`,
        forecast: { what: 'disk', target: mnt, days: r1(f.days), slope: r1(f.slope), now_pct: r1(f.now_pct), basis: `daily peaks of the last ${f.n} days` } });
    }
  }
  return out;
}

// Rows [id, day, pct] (FRA) -> { id: [{ day, pct }] };  rows [id, day, root, u01] (disk) -> { id: { '/': [...], '/u01': [...] } }
export function fraSeriesOf(rows) {
  const out = {};
  for (const [id, day, pct] of rows || []) if (pct != null) (out[Number(id)] = out[Number(id)] || []).push({ day, pct: Number(pct) });
  return out;
}
export function diskSeriesOf(rows) {
  const out = {};
  for (const [id, day, root, u01] of rows || []) {
    const m = (out[Number(id)] = out[Number(id)] || { '/': [], '/u01': [] });
    if (root != null) m['/'].push({ day, pct: Number(root) });
    if (u01 != null) m['/u01'].push({ day, pct: Number(u01) });
  }
  return out;
}
