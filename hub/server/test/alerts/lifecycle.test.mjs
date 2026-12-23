// Unit tests for the alert lifecycle decision (lib/alertPlan.js plan) and the thresholds (config/alertThresholds.js).
// Batch 54. Run: node --test test/alerts/lifecycle.test.mjs   (pure functions: no database, no hub)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, worseSev, KIND_FAMILY } from '../../lib/alertPlan.js';
import { ALERT_THRESHOLDS, defaultThresholds, effectiveThresholds, validateThresholdPatch } from '../../config/alertThresholds.js';

const ALL = new Set(['db', 'tablespace', 'arch', 'backup', 'server', 'account', 'rotation']);
const KNOWN = { DATABASE: new Set([7, 8]), SERVER: new Set([3]) };
const ts = (pct, sev = 'warn') => ({ key: 'tablespace:db:7:USERS', kind: 'tablespace', sev, db_id: 7, source: 'db7', msg: `Tablespace USERS is ${pct}% full` });
const row = (o) => ({ id: 1, key: 'tablespace:db:7:USERS', kind: 'tablespace', sev: 'warn', peak_sev: 'warn', entity_type: 'DATABASE', entity_id: 7, clear_since: null, reopen_count: 0, ...o });
const run = (o) => plan({ open: [], recent: [], live: [], evaluated: ALL, known: KNOWN, ...o });

test('a new problem is inserted; an open one is touched with the worse peak', () => {
  assert.deepEqual(run({ live: [ts(90)] }).insert.map((a) => [a.key, a.entity_type, a.entity_id]), [['tablespace:db:7:USERS', 'DATABASE', 7]]);
  const p = run({ open: [row({ peak_sev: 'warn' })], live: [ts(96, 'crit')] });
  assert.deepEqual(p.touch.map((x) => [x.id, x.a.sev, x.peak]), [[1, 'crit', 'crit']]);
  const q = run({ open: [row({ sev: 'crit', peak_sev: 'crit' })], live: [ts(88)] });
  assert.equal(q.touch[0].peak, 'crit', 'the peak never goes down');
  assert.equal(q.insert.length, 0);
});
test('gone: first clearing, then (clear_since set) resolve — the SQL checks the resolve-after time', () => {
  assert.deepEqual(run({ open: [row({})] }).clearing, [1]);
  assert.deepEqual(run({ open: [row({ clear_since: '2026-11-26T10:00:00.000Z' })] }).resolve, [1]);
});
test('back within the re-open window: the resolved row re-opens (no new row)', () => {
  const p = run({ recent: [row({ id: 9, peak_sev: 'crit' }), row({ id: 5 })], live: [ts(90)] });
  assert.deepEqual(p.reopen.map((x) => [x.id, x.peak]), [[9, 'crit']], 'the newest resolved row is used');
  assert.equal(p.insert.length, 0);
});
test('missing information never resolves: a family that did not run holds its alerts', () => {
  const p = run({ open: [row({}), row({ id: 2, key: 'dbbackup:db:7', kind: 'backup_stale' })], evaluated: new Set(['db', 'tablespace', 'server']) });
  assert.deepEqual(p.clearing, [1]); assert.deepEqual(p.held, [2]);
  assert.deepEqual(run({ open: [row({ kind: 'something_new' })] }).held, [1], 'an unknown kind is held');
});
test('a blind target (server offline, database down / no data / stale) holds its other alerts, not the blind one', () => {
  const disk = row({ id: 4, key: 'disk:srv:3:/u01', kind: 'disk', entity_type: 'SERVER', entity_id: 3 });
  const off = { key: 'server_offline:srv:3', kind: 'server_offline', sev: 'crit', server_id: 3 };
  assert.deepEqual(run({ open: [disk], live: [off] }).held, [4]);
  assert.deepEqual(run({ open: [disk] }).clearing, [4], 'online again and the disk alert is gone: it clears normally');
  const down = { key: 'dbstate:db:7', kind: 'db_down', sev: 'crit', db_id: 7 };
  const p = run({ open: [row({}), row({ id: 6, key: 'dbstate:db:7', kind: 'db_down', sev: 'crit', clear_since: 'x' })], live: [down] });
  assert.deepEqual(p.held, [1]); assert.deepEqual(p.touch.map((x) => x.id), [6]);
  const stale = { key: 'stale:db:7', kind: 'stale', sev: 'warn', db_id: 7 };
  assert.deepEqual(run({ open: [row({})], live: [stale] }).held, [1]);
});
test('a target no longer registered is resolved as removed (only when its check ran)', () => {
  const gone = row({ entity_id: 99 });
  assert.deepEqual(run({ open: [gone] }).removed, [1]);
  assert.deepEqual(run({ open: [gone], evaluated: new Set(['db']) }).held, [1]);
});
test('every open row ends in exactly one bucket; duplicates of a key keep the worse severity', () => {
  const p = run({ open: [row({}), row({ id: 2, key: 'cpu:srv:3', kind: 'cpu', entity_type: 'SERVER', entity_id: 3 })],
    live: [ts(90), ts(97, 'crit')] });
  assert.equal(p.touch.length, 1); assert.equal(p.touch[0].a.sev, 'crit'); assert.deepEqual(p.clearing, [2]);
  const all = [...p.touch.map((x) => x.id), ...p.clearing, ...p.resolve, ...p.removed, ...p.held];
  assert.deepEqual(all.sort(), [1, 2]);
});
test('worseSev and the family map', () => {
  assert.equal(worseSev('warn', 'crit'), 'crit'); assert.equal(worseSev('crit', 'info'), 'crit'); assert.equal(worseSev('info', 'warn'), 'warn');
  for (const k of ['db_down', 'tablespace', 'fra', 'backup_failed', 'disk', 'db_account', 'db_rotation']) assert.ok(KIND_FAMILY[k], k);
});

test('thresholds: defaults are the old constants', () => {
  const d = defaultThresholds();
  assert.deepEqual([d.ts_warn_pct, d.ts_crit_pct, d.fra_warn_pct, d.disk_crit_pct, d.cpu_warn_pct, d.mem_warn_pct, d.stale_factor, d.backup_db_warn_h, d.backup_db_crit_h, d.backup_arch_warn_h, d.backup_arch_crit_h, d.backup_fail_window_h, d.redo_switch_per_day, d.redo_interval_min, d.account_crit_days],
    [85, 95, 85, 95, 90, 92, 4, 36, 72, 6, 24, 48, 50, 10, 3]);
  for (const s of ALERT_THRESHOLDS) assert.ok(s.def >= s.min && s.def <= s.max, s.key);
});
test('thresholds: stored overrides — unknown keys ignored, out of range = default, a broken pair = both defaults', () => {
  assert.equal(effectiveThresholds({ ts_warn_pct: 80 }).ts_warn_pct, 80);
  assert.equal(effectiveThresholds({ nope: 1, cpu_warn_pct: 500 }).cpu_warn_pct, 90);
  const t = effectiveThresholds({ ts_warn_pct: 96, ts_crit_pct: 90 });
  assert.deepEqual([t.ts_warn_pct, t.ts_crit_pct], [85, 95]);
});
test('thresholds: validation of an admin change', () => {
  const cur = defaultThresholds();
  assert.deepEqual(validateThresholdPatch({ ts_warn_pct: 80, cpu_warn_pct: '95', mem_warn_pct: null }, cur), { ok: true, set: { ts_warn_pct: 80, cpu_warn_pct: 95 }, reset: ['mem_warn_pct'] });
  const bad = validateThresholdPatch({ ts_warn_pct: 99.5, nope: 1, stale_factor: 1 }, cur);
  assert.equal(bad.ok, false); assert.equal(bad.errors.length, 3);
  const pair = validateThresholdPatch({ ts_warn_pct: 96 }, cur);
  assert.equal(pair.ok, false); assert.match(pair.errors[0], /lower than its critical value \(95\)/);
  assert.equal(validateThresholdPatch({ ts_warn_pct: 96, ts_crit_pct: 98 }, cur).ok, true, 'both sides in one change');
  assert.equal(validateThresholdPatch({ ts_warn_pct: 82.25 }, cur).ok, false, 'one decimal at most');
  assert.equal(validateThresholdPatch(null, cur).ok, false); assert.equal(validateThresholdPatch([], cur).ok, false);
});
