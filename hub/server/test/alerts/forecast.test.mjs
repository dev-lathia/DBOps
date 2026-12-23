// Unit tests for lib/forecast.js (Batch 79, smart thresholds). Run: node --test test/alerts/forecast.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regress, forecastSeries, forecastAlerts, inDays, fraSeriesOf, diskSeriesOf, MIN_DAYS } from '../../lib/forecast.js';
import { effectiveThresholds, validateThresholdPatch, validateEnvPatch, withEnvironments, envAllowed } from '../../config/alertThresholds.js';
import { KIND_FAMILY, plan } from '../../lib/alertPlan.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const day = (n) => new Date(NOW.getTime() - n * 86400000).toISOString().slice(0, 10);
const series = (vals) => vals.map((pct, i) => ({ day: day(vals.length - 1 - i), pct }));
const T = withEnvironments(effectiveThresholds({}), { PROD: { forecast_warn_days: 14 } });
const tFor = (env) => T.forEnv(env);

test('regression: slope, intercept and fit', () => {
  const r = regress([{ x: 0, y: 10 }, { x: 1, y: 12 }, { x: 2, y: 14 }, { x: 3, y: 16 }]);
  assert.equal(r.slope, 2); assert.equal(r.intercept, 10); assert.equal(r.r2, 1); assert.equal(r.n, 4);
  assert.equal(regress([{ x: 0, y: 5 }]).n, 1);
  assert.equal(regress([{ x: 1, y: 5 }, { x: 1, y: 7 }]).slope, 0);   // all on one day: no slope
});

test('a series is forecast only when the daily peaks really climb', () => {
  const up = forecastSeries(series([70, 72, 74, 76, 78]));
  assert.ok(up); assert.equal(Math.round(up.days), 11); assert.equal(up.now_pct, 78); assert.equal(up.n, 5);
  assert.equal(forecastSeries(series([70, 72, 74])), null, `fewer than ${MIN_DAYS} days`);
  assert.equal(forecastSeries(series([70, 70.1, 70, 70.1, 70.05])), null, 'flat');
  assert.equal(forecastSeries(series([60, 90, 55, 92, 58, 95])), null, 'saw-tooth noise: poor fit');
  assert.equal(forecastSeries(series([90, 85, 80, 75])), null, 'going down');
  assert.equal(forecastSeries(series([97, 98, 99, 100])), null, 'already full: the % alert says so');
  assert.equal(forecastSeries([{ day: 'nonsense', pct: 5 }, { day: day(1), pct: 'x' }]), null);
});

test('words for the time left', () => {
  assert.equal(inDays(0.4), 'within a day'); assert.equal(inDays(1.2), 'in about 1 day'); assert.equal(inDays(5.6), 'in about 6 days');
});

test('tablespace forecast from the capacity view: severity, environment, and no repeat of a live % alert', () => {
  const dbs = new Map([[1, { name: 'APPDB', env: 'TEST', host: 'h1' }], [2, { name: 'PRODDB', env: 'PROD', host: 'h2' }]]);
  const at = (d) => new Date(NOW.getTime() + d * 86400000).toISOString();
  const ts = [
    { database_id: 1, tablespace_name: 'USERS', avg_used_pct: 80, hist_days: 30, growth_pct_per_day: 3, predicted_full_date: at(1.5) },   // crit (≤ 2)
    { database_id: 1, tablespace_name: 'DATA', avg_used_pct: 60, hist_days: 30, growth_pct_per_day: 6, predicted_full_date: at(6) },      // warn (≤ 7)
    { database_id: 1, tablespace_name: 'IDX', avg_used_pct: 50, hist_days: 30, growth_pct_per_day: 1, predicted_full_date: at(50) },      // too far
    { database_id: 1, tablespace_name: 'NEW', avg_used_pct: 50, hist_days: 3, growth_pct_per_day: 9, predicted_full_date: at(1) },        // too little history
    { database_id: 1, tablespace_name: 'HOT', avg_used_pct: 90, hist_days: 30, growth_pct_per_day: 2, predicted_full_date: at(1) },       // % alert live
    { database_id: 2, tablespace_name: 'USERS', avg_used_pct: 70, hist_days: 30, growth_pct_per_day: 3, predicted_full_date: at(10) },    // PROD: warn within 14
    { database_id: 9, tablespace_name: 'GONE', avg_used_pct: 70, hist_days: 30, growth_pct_per_day: 3, predicted_full_date: at(1) },      // not registered
  ];
  const out = forecastAlerts({ ts, dbs, tFor, liveKeys: new Set(['tablespace:db:1:HOT']), now: NOW });
  assert.deepEqual(out.map((a) => [a.key, a.sev]), [['forecast:db:1:ts:USERS', 'crit'], ['forecast:db:1:ts:DATA', 'warn'], ['forecast:db:2:ts:USERS', 'warn']]);
  const a = out[0];
  assert.equal(a.kind, 'forecast'); assert.equal(a.db_id, 1); assert.equal(a.env, 'TEST');
  assert.match(a.msg, /^Tablespace USERS will be full in about 2 days at its current growth \(now 80%, \+3% a day\)$/);
  assert.equal(a.forecast.what, 'tablespace'); assert.equal(a.forecast.basis, '30 days of history');
});

test('FRA and filesystem forecasts from the daily peaks', () => {
  const dbs = new Map([[3, { name: 'ORDERS', env: 'PROD', host: 'h3' }]]);
  const servers = new Map([[7, { hostname: 'db-srv-07', env: 'TEST' }]]);
  const fra = { 3: series([70, 74, 78, 82, 86]) };                                   // +4 %/day -> 3.5 days
  const disk = { 7: { '/': series([40, 40, 40, 40]), '/u01': series([80, 85, 90, 95]) } }; // /u01 +5 %/day -> 1 day
  const out = forecastAlerts({ fra, disk, dbs, servers, tFor, liveKeys: new Set(), now: NOW });
  assert.deepEqual(out.map((a) => [a.key, a.sev]), [['forecast:db:3:fra', 'warn'], ['forecast:srv:7:/u01', 'crit']]);
  assert.match(out[0].msg, /^Fast Recovery Area will be full in about 4 days .*archiving stops when it fills$/);
  assert.equal(out[1].server_id, 7); assert.match(out[1].msg, /^Filesystem \/u01 will be full in about 1 day/);
  // the % alert for the same target is live: nothing more
  assert.equal(forecastAlerts({ fra, disk, dbs, servers, tFor, liveKeys: new Set(['fra:db:3', 'disk:srv:7:/u01']), now: NOW }).length, 0);
});

test('series builders read the repository rows', () => {
  assert.deepEqual(fraSeriesOf([[3, 'd1', 50], [3, 'd2', null], [4, 'd1', '7']]), { 3: [{ day: 'd1', pct: 50 }], 4: [{ day: 'd1', pct: 7 }] });
  assert.deepEqual(diskSeriesOf([[7, 'd1', 10, null], [7, 'd2', 11, 80]]), { 7: { '/': [{ day: 'd1', pct: 10 }, { day: 'd2', pct: 11 }], '/u01': [{ day: 'd2', pct: 80 }] } });
});

test('thresholds: forecast days (critical is the smaller number) and the DBOps-itself setting', () => {
  const t = effectiveThresholds({});
  assert.equal(t.forecast_warn_days, 7); assert.equal(t.forecast_crit_days, 2); assert.equal(t.dbops_job_late_h, 3);
  const bad = validateThresholdPatch({ forecast_crit_days: 9 }, t);
  assert.equal(bad.ok, false); assert.match(bad.errors[0], /critical \(9 days\) must be fewer days than the warning \(7 days\)/);
  assert.equal(validateThresholdPatch({ forecast_crit_days: 3, forecast_warn_days: 10 }, t).ok, true);
  assert.deepEqual(effectiveThresholds({ forecast_crit_days: 9 }).forecast_crit_days, 2, 'a broken stored pair falls back to the defaults');
  assert.equal(envAllowed('forecast_warn_days'), true); assert.equal(envAllowed('dbops_job_late_h'), false);
  assert.match(validateEnvPatch({ forecast_crit_days: 8 }, t, {}).errors[0], /fewer days/);
  assert.match(validateEnvPatch({ dbops_job_late_h: 5 }, t, {}).errors[0], /applies to every environment/);
});

test('the lifecycle knows the new families: unseen alerts are held when their check did not run', () => {
  assert.equal(KIND_FAMILY.forecast, 'forecast'); assert.equal(KIND_FAMILY.dbops_health, 'dbops');
  const open = [{ id: 1, key: 'forecast:db:1:ts:USERS', kind: 'forecast', entity_type: 'DATABASE', entity_id: 1, peak_sev: 'warn' },
    { id: 2, key: 'dbops_health:maint', kind: 'dbops_health', entity_type: 'OTHER', entity_id: null, peak_sev: 'warn' }];
  const known = { DATABASE: new Set([1]) };
  const held = plan({ open, recent: [], live: [], evaluated: new Set(['db']), known });
  assert.deepEqual(held.held.sort(), [1, 2]);
  const ran = plan({ open, recent: [], live: [], evaluated: new Set(['db', 'forecast', 'dbops']), known });
  assert.deepEqual(ran.clearing.sort(), [1, 2]);
});
