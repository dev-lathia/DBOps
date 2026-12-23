// Batch 86 web tests: the auto-scaling timeline (rows, axis, the model note, the numbers, the sample line), storage outlook, the nightly
// check line, the node-card spark, and the wiring (Compute / Overview / Storage / Checks tabs, the node page, the API calls).
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RANGES, AUTOSCALE_OPTIONS, autoscaleBody, autoscaleValue, axisLabel, chartRows, coverageNote, headline, modelNote, nightlyLine, sampleLine, sinceLine,
  sparkPaths, stateLine, storageView, utcDate, yTop, SOURCE_TAB } from '../src/lib/atpHistory.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');
const NOW = Date.parse('2026-12-09T09:42:00Z');

test('UTC minutes become local times; axis labels per range', () => {
  const d = utcDate('2026-12-09 09:40');
  assert.equal(d.toISOString(), '2026-12-09T09:40:00.000Z');
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  assert.equal(axisLabel('2026-12-09 09:40', 'day'), hm);
  assert.match(axisLabel('2026-12-09 09:00', 'week'), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:00$/);
  assert.match(axisLabel('2026-12-09 09:00', 'month'), /^\d\d-12$/);
  assert.equal(axisLabel(null, 'day'), '');
  assert.deepEqual(RANGES.map((r) => r[0]), ['day', 'week', 'month']);
});

test('chartRows: the band [base, ceiling], waits default to 0; yTop above the ceiling', () => {
  const rows = chartRows([{ t: '2026-12-09 09:40', running: 4, peak: 5, queued: null, base: 6, ceiling: 18 }, { t: '2026-12-09 09:45', running: 18, queued: 2, base: 6, ceiling: 18 }], 'day');
  assert.deepEqual(rows[0].band, [6, 18]); assert.equal(rows[0].queued, 0); assert.equal(rows[1].queued, 2);
  assert.equal(yTop(rows), 20);
  assert.equal(chartRows([{ t: '2026-12-09 09:40', running: 1, base: null, ceiling: 2 }], 'day')[0].band, null);
  assert.equal(yTop([]), 2);
});

test('the model note says how base and ceiling were read', () => {
  assert.match(modelNote({ how: 'count_is_base', cpuCount: 6, base: 6, ceiling: 18 }), /^CPU_COUNT \(6\) is this ATP's base: .* up to 3 × = 18\.$/);
  assert.match(modelNote({ how: 'count_is_ceiling', cpuCount: 6, base: 2, ceiling: 6 }), /^Base about 2, ceiling 6: DBOps takes CPU_COUNT \(6\) as the ceiling/);
  assert.match(modelNote({ how: 'no_autoscale', cpuCount: 2, base: 2, ceiling: 2 }), /never uses more than its 2 CPUs/);
  assert.match(modelNote(null), /first samples/);
});

test('state, the four numbers, the sample line, coverage', () => {
  const view = { state: { key: 'ceiling', label: 'At its ceiling', tone: 'crit' }, now: { running: 17.46, queued: 1.2 },
    model: { how: 'count_is_base', base: 6, ceiling: 18, cpuCount: 6, assumed: false }, summary: { peak: 18, avg: 5.4, scaledMin: 600, ceilMin: 40, episodes: 2, queuedMin: 120 },
    last_sample: { at: new Date(NOW - 2 * 60000).toISOString(), ok: true }, sample_every_min: 5, coverage: 0.5 };
  assert.deepEqual(stateLine(view), { tone: 'crit', label: 'At its ceiling', now: '17.5 on CPU · 1.2 waiting', key: 'ceiling' });
  const h = headline(view);
  assert.deepEqual(h.map((x) => [x.label, x.value]), [['Base', '6'], ['Ceiling', '18'], ['Peak on CPU', '18'], ['Scaled up', '10 h']]);
  assert.equal(h[3].tone, 'warn'); assert.equal(h[3].foot, '2 × at the ceiling');
  const off = headline({ ...view, model: { how: 'no_autoscale', base: 2, ceiling: 2 }, summary: { ...view.summary, ceilMin: 40 } });
  assert.deepEqual(off.map((x) => x.label), ['CPUs', 'Limit', 'Peak on CPU', 'At the limit']); assert.equal(off[3].value, '40 min');
  assert.equal(sampleLine(view, NOW).text, 'Sampled every 5 min · last 2 min ago');
  assert.equal(sampleLine({ ...view, last_sample: { at: new Date(NOW - 60000).toISOString(), ok: false, message: 'auth: ORA-01017' } }, NOW).tone, 'warn');
  assert.match(sampleLine({}, NOW).text, /no sample since it started/);
  assert.match(coverageNote(view), /^History covers 50% of this range/); assert.equal(coverageNote({ coverage: 1 }), null);
  assert.equal(stateLine(null).label, 'No sample yet');
});

test('auto-scaling setting: value <-> body', () => {
  assert.deepEqual(AUTOSCALE_OPTIONS.map((o) => o[0]), ['on', 'off', 'unset']);
  assert.equal(autoscaleValue(true), 'on'); assert.equal(autoscaleValue(false), 'off'); assert.equal(autoscaleValue(null), 'unset');
  assert.deepEqual(autoscaleBody('on'), { autoscale: true }); assert.deepEqual(autoscaleBody('off'), { autoscale: false }); assert.deepEqual(autoscaleBody('unset'), { autoscale: null });
});

test('storage outlook: full in N days, % and growth; alert-level tones', () => {
  const v = storageView({ used_gb: 1661.2, limit_gb: 2000, fullInDays: 73, perDayGb: 4.6, temp_gb: 3.2 });
  assert.equal(v.headline, 'Full in about 73 days'); assert.equal(Math.round(v.pct), 83); assert.equal(v.tone, 'ok');
  assert.equal(v.why, '1661.2 GB of 2000 GB · growing about 4.6 GB a day · TEMP 3.2 GB');
  assert.equal(storageView({ used_gb: 90, limit_gb: 100 }).tone, 'warn');
  assert.equal(storageView({ used_gb: 96, limit_gb: 100 }).tone, 'crit');
  assert.equal(storageView({ used_gb: 50, limit_gb: 100, fullInDays: 20 }).tone, 'warn');
  assert.equal(storageView({ used_gb: 50, limit_gb: 100, fullInDays: 5 }).tone, 'crit');
  assert.equal(storageView({ used_gb: 50, limit_gb: 100 }).headline, '50% of the limit, no steady growth');
  assert.equal(storageView(null).tone, 'none');
});

test('the nightly line and a finding\'s age', () => {
  assert.match(nightlyLine({ sweep: null, window: { from_hour: 3, to_hour: 6 } }, NOW).text, /^Not checked yet\. DBOps checks every ATP each night between 03:00–06:00/);
  const n = nightlyLine({ sweep: { run_at: new Date(NOW - 7 * 3600000).toISOString(), run_by: 'DBOps (nightly)', ok: true, findings: 7 }, window: { from_hour: 3, to_hour: 6 } }, NOW);
  assert.equal(n.text, 'Last checked 7 h ago by the nightly check · 7 findings. Next: tonight 03:00–06:00.'); assert.equal(n.tone, 'ok');
  assert.equal(nightlyLine({ sweep: { run_at: new Date(NOW - 7 * 3600000).toISOString(), run_by: 'DBOps (nightly)', ok: false, message: 'not read: checks: timeout' } }, NOW).tone, 'warn');
  assert.equal(nightlyLine({ sweep: { run_at: new Date(NOW - 40 * 3600000).toISOString(), run_by: 'DBOps (nightly)', ok: true } }, NOW).tone, 'warn', 'a missed night');
  assert.match(nightlyLine({ sweep: { run_at: new Date(NOW - 60000).toISOString(), run_by: 'axar', ok: true, findings: 1 } }, NOW).text, /by axar · 1 finding\./);
  assert.equal(sinceLine({ first_seen: new Date(NOW - 3 * 86400000).toISOString() }, NOW), 'found 3 days ago');
  assert.equal(sinceLine({ first_seen: new Date(NOW - 3600000).toISOString() }, NOW), 'found today');
  assert.equal(SOURCE_TAB.undo, 'storage'); assert.equal(SOURCE_TAB.stats_ops, 'autonomous');
});

test('card spark: a path for 24 hourly points, the ceiling line, no base line without auto-scaling', () => {
  const spark = Array.from({ length: 24 }, (_, i) => ({ t: 't' + i, running: i % 6, queued: i === 5 ? 1 : 0 }));
  const p = sparkPaths(spark, { how: 'count_is_base', base: 6, ceiling: 18 });
  assert.match(p.line, /^M0\.00 /); assert.ok(p.area.endsWith('Z')); assert.ok(p.ceilY != null && p.baseY != null); assert.equal(p.waited, true);
  assert.equal(sparkPaths(spark, { how: 'no_autoscale', base: 2, ceiling: 2 }).baseY, null);
  assert.equal(sparkPaths([{ running: 1 }], {}), null);
});

test('wiring: the four tabs, the node page, the calls, nothing native', () => {
  const h = src('src/features/atp/AtpHistory.jsx');
  for (const x of ['export function ScaleTimeline', 'export function ScaleStrip', 'export function StorageOutlook', 'export function KeptChecks', 'export function CardSpark']) assert.ok(h.includes(x), x);
  assert.match(h, /'\/api\/atp\/history\?database_id='/); assert.match(h, /'\/api\/atp\/history\/autoscale', \{ method: 'PUT'/);
  assert.match(h, /'\/api\/atp\/findings\?database_id='/); assert.match(h, /'\/api\/atp\/findings\/run', \{ method: 'POST'/);
  assert.match(h, /canManage \? <Segmented/, 'only manage.settings can change the switch');
  assert.doesNotMatch(h, /<select|<input type="checkbox"|window\.confirm/);
  const a = src('src/features/atp/AtpArea.jsx');
  assert.match(a, /tab === 'compute' && <ScaleTimeline c=\{c\} dbId=\{dbId\} canManage=\{canManage\} \/>/);
  assert.match(a, /tab === 'storage' && <StorageOutlook /); assert.match(a, /tab === 'checks' && <KeptChecks /); assert.match(a, /<ScaleStrip c=\{c\} dbId=\{dbId\} onTab=\{onTab\} \/>/);
  assert.match(src('src/features/database/DatabaseDetail.jsx'), /tab=\{activeTab\} onTab=\{setTab\} canManage=\{canAdmin\} \/>/);
  const n = src('src/features/atp/AtpNodePage.jsx');
  assert.match(n, /'\/api\/atp\/history\/all'/); assert.match(n, /<CardSpark c=\{c\} h=\{hist\} \/>/); assert.match(n, /'At the ceiling', ceil/);
});
