// Batch 86 hub tests: stored ATP samples, the auto-scaling model and timeline, the load alerts, the kept findings and the nightly check.
//   - lib/atpHistory.js: one sample read -> minute rows, the model (count is base / ceiling / auto-scaling off), the roll-ups and their
//     ceiling episodes, the timeline points and its sentence, the storage forecast, the atp_load / atp_storage alerts;
//   - lib/atpFindings.js: the findings of each section (and parity with the web's rules), what to write, the atp_finding alerts, the window;
//   - atp_tools.py sample: constant SELECTs, minutes in UTC, the answer's shape (through a fake _dbread, no database);
//   - repositories, migration 060, the retention floor, and the wiring (alerts, category, runbooks, routes, audit, start-up).
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { LOAD, bucketMinutes, coverage, flagsOf, hourPoints, loadAlerts, rollDay, rollHour, rowsFromSample, scaleModel, scaleModelFrom, scaleState, storageForecast,
  summarize, hoursTouched, daysTouched } from '../../lib/atpHistory.js';
import { FINDING_SECTIONS, findingAlerts, findingsFromSections, findingsOfSection, planFindings, sweepDue, STALE_H } from '../../lib/atpFindings.js';
import { ATP_SAMPLE_MS, MIN_SCHEMA } from '../../config/constants.js';
import { RETENTION_FLOOR, validateRetentionChanges } from '../../config/retentionRules.js';
import { KIND_FAMILY } from '../../lib/alertPlan.js';
import { CATEGORIES, categoryOf } from '../../lib/notifyMessage.js';
import { validateRule } from '../../lib/notifyPlan.js';
import { RUNBOOK_KINDS, STARTERS } from '../../lib/runbooks.js';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as metRepo from '../../db/repositories/met.js';
import * as regRepo from '../../db/repositories/reg.js';
import * as MET from '../../db/sql/met.js';
import * as CUR from '../../db/sql/cur.js';
import * as REG from '../../db/sql/reg.js';
import { register } from 'node:module';

// db/repositories/cur.js imports `oracledb` (a bind type constant): a constants stand-in, as in test/repositories/cur.test.mjs
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const curRepo = await import('../../db/repositories/cur.js');

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.resolve(SERVER, '..');
const src = (p) => readFileSync(path.join(SERVER, p), 'utf8');

// minutes from 10:00 UTC; running / queued per minute; cpuCount 6
const mins = (vals, { start = '2026-12-09 10:00', cc = 6 } = {}) => vals.map(([run, q = 0], i) => {
  const t = new Date(Date.parse(start.replace(' ', 'T') + ':00Z') + i * 60000).toISOString().slice(0, 16).replace('T', ' ');
  return { t, running: run, queued: q, cpuPct: run * 10, cpuCount: cc };
});

// ---------------------------------------------------------------------------------------------------------- lib/atpHistory.js
test('rowsFromSample: one row per minute, the "now" values on the newest minute only, bad minutes dropped', () => {
  const rows = rowsFromSample({ minutes: [['2026-12-09 10:00', 20, 100, 1.2, 0, 0.5, 0], ['bad', 1], ['2026-12-09 10:01', 30, 100, 1.8, 0.2, 1, 0]], cpu_count: 6, num_cpus: 6,
    storage: { used_gb: 40, limit_gb: 100 }, temp_gb: 0.5, services: [['fin_tp', 30, 4], ['fin_low', 2, 1]] });
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].t, rows[0].running, rows[0].cpuCount, rows[0].storageUsedGb, rows[0].sessions], ['2026-12-09 10:00', 1.2, 6, null, null]);
  assert.deepEqual([rows[1].queued, rows[1].storageUsedGb, rows[1].storageLimitGb, rows[1].tempGb, rows[1].sessions, rows[1].active], [0.2, 40, 100, 0.5, 32, 5]);
  assert.deepEqual(rows[1].services, [['fin_tp', 30, 4], ['fin_low', 2, 1]]);
  assert.deepEqual(rowsFromSample(null), []);
  assert.deepEqual(rowsFromSample({ minutes: [] }), []);
});

test('scaleModel: CPU_COUNT read as the base when a minute ran above it, else as the ceiling (assumed); off -> both the same', () => {
  const calm = mins([[1], [2], [3]]);
  const m1 = scaleModel(calm);
  assert.deepEqual([m1.how, m1.base, m1.ceiling, m1.assumed], ['count_is_ceiling', 2, 6, true]);
  const busy = mins([[2], [9], [3]]);
  const m2 = scaleModel(busy, true);
  assert.deepEqual([m2.how, m2.base, m2.ceiling, m2.assumed], ['count_is_base', 6, 18, false]);
  assert.equal(scaleModel(busy).assumed, true, 'not set -> still says assumed');
  const off = scaleModel(busy, false);
  assert.deepEqual([off.how, off.base, off.ceiling], ['no_autoscale', 6, 6]);
  assert.equal(scaleModel([]).how, 'unknown');
  assert.deepEqual(scaleModelFrom({ cpuCount: 4, above: true }), { how: 'count_is_base', base: 4, ceiling: 12, cpuCount: 4, assumed: true, autoscale: null });
  assert.equal(scaleModelFrom({ cpuCount: 0 }).how, 'unknown');
});

test('flags and the state now: at base, scaled up ×n, at the ceiling (crit when sessions wait)', () => {
  const r = (run, q = 0) => ({ running: run, queued: q, cpuCount: 6 });
  assert.deepEqual(flagsOf(r(1), 'count_is_ceiling'), { scaled: false, ceiling: false, queued: false });
  assert.deepEqual(flagsOf(r(4), 'count_is_ceiling'), { scaled: true, ceiling: false, queued: false });
  assert.equal(flagsOf(r(5.8), 'count_is_ceiling').ceiling, true);
  assert.equal(flagsOf(r(5, 1), 'count_is_ceiling').ceiling, true, 'waiting near the ceiling counts');
  assert.equal(flagsOf(r(5.8), 'count_is_base').ceiling, false);
  assert.equal(flagsOf(r(6, 0), 'no_autoscale').scaled, false);
  const model = scaleModelFrom({ cpuCount: 6 });
  assert.equal(scaleState(r(1), model).key, 'base');
  const s = scaleState(r(4), model); assert.equal(s.key, 'scaled'); assert.equal(s.label, 'Scaled up ×2.0');
  assert.deepEqual([scaleState(r(6, 2), model).key, scaleState(r(6, 2), model).tone], ['ceiling', 'crit']);
  assert.equal(scaleState(r(6, 0), model).tone, 'warn');
  assert.equal(scaleState(null, model).key, 'unknown');
});

test('rollHour: averages, peaks, scaled / ceiling / queued minutes, an episode across the hour boundary counted once', () => {
  const how = 'count_is_ceiling';
  const rows = mins([[6], [6], [1], [6, 1], [1], [1], [1], [6]]);
  const h = rollHour(rows, how);
  assert.equal(h.hour, '2026-12-09 10:00'); assert.equal(h.samples, 8);
  assert.deepEqual([h.minCeiling, h.ceilEpisodes, h.minQueued, h.minScaled], [4, 2, 1, 4], 'a one-minute dip is the same episode; three minutes below start a new one');
  assert.equal(h.runningMax, 6); assert.equal(h.runningAvg, 3.5);
  assert.equal(rollHour(rows, how, true).ceilEpisodes, 1, 'the minute before was at the ceiling: the first run continues it');
  assert.equal(rollHour([], how), null);
  const d = rollDay([h, { ...h, hour: '2026-12-09 11:00', samples: 24, runningAvg: 2, runningMax: 3, storageUsedGb: 50, storageLimitGb: 100 }]);
  assert.equal(d.day, '2026-12-09'); assert.equal(d.samples, 32); assert.equal(d.runningAvg, 2.38, 'weighted by samples'); assert.equal(d.runningMax, 6);
  assert.equal(d.ceilEpisodes, 4); assert.equal(d.storageUsedGb, 50);
  assert.deepEqual(hoursTouched(mins([[1], [1]], { start: '2026-12-09 10:59' })), ['2026-12-09 10:00', '2026-12-09 11:00']);
  assert.deepEqual(daysTouched(['2026-12-09 23:00', '2026-12-10 00:00']), ['2026-12-09', '2026-12-10']);
});

test('timeline: 5-minute points with base / ceiling, hourly points, the sentence, coverage', () => {
  const rows = mins(Array.from({ length: 12 }, (_, i) => [i < 6 ? 1 : 6, i === 11 ? 1 : 0]));
  const p = bucketMinutes(rows, 5, 'count_is_ceiling');
  assert.equal(p.length, 3); assert.equal(p[0].t, '2026-12-09 10:00'); assert.equal(p[1].t, '2026-12-09 10:05');
  assert.deepEqual([p[0].running, p[0].base, p[0].ceiling], [1, 2, 6]);
  assert.equal(p[2].queued, 1);
  const s = summarize({ rows, how: 'count_is_ceiling', range: 'day' });
  assert.equal(s.episodes, 1); assert.equal(s.ceilMin, 6);
  assert.match(s.sentence, /^Scaled up 6 min in the last 24 hours, hit the ceiling 1 time; sessions waited for CPU in 1 minute\.$/);
  assert.match(summarize({ rows: mins([[1], [1]]), how: 'count_is_ceiling', range: 'week' }).sentence, /^Stayed at its base this week, never hit the ceiling\.$/);
  assert.match(summarize({ rows: mins([[6], [6]]), how: 'no_autoscale' }).sentence, /^At its CPU limit for 2 min in the last 24 hours \(1 time\)\.$/);
  assert.match(summarize({ hours: [{ samples: 60, minScaled: 840, minCeiling: 0, ceilEpisodes: 3, minQueued: 0, runningAvg: 2, runningMax: 5 }], how: 'count_is_ceiling', range: 'week' }).sentence,
    /^Scaled up 14 h this week, hit the ceiling 3 times\.$/);
  assert.equal(summarize({ rows: [], how: 'count_is_ceiling' }).tone, 'none');
  assert.deepEqual(hourPoints([{ hour: '2026-12-09 10:00', cpuCount: 6, runningAvg: 2, runningMax: 4, queuedMax: 0 }], 'count_is_base')[0], { t: '2026-12-09 10:00', running: 2, peak: 4, queued: 0, base: 6, ceiling: 18 });
  assert.equal(coverage(720, 24), 0.5); assert.equal(coverage(5000, 24), 1);
});

test('storageForecast: % of the limit and full in N days from the daily samples', () => {
  const days = Array.from({ length: 10 }, (_, i) => ({ day: '2026-12-' + String(i + 1).padStart(2, '0'), usedGb: 60 + i * 2, limitGb: 100 }));
  const f = storageForecast(days);
  assert.equal(f.pct, 78); assert.equal(f.fullInDays, 11); assert.equal(f.perDayGb, 2);
  assert.match(f.sentence, /^78% of the storage limit; full in about 11 days at the pace of the last 10 days\.$/);
  assert.match(storageForecast(days.slice(0, 2)).sentence, /a forecast needs four days/);
  assert.equal(storageForecast([]).pct, null);
});

test('loadAlerts: waiting for CPU (warn / crit), at the ceiling, storage % and full soon; stale samples raise nothing', () => {
  const now = new Date('2026-12-09T10:16:00Z');
  const q = mins(Array.from({ length: 15 }, () => [6, 1]));
  const a = loadAlerts([{ databaseId: 21, dbName: 'FINATP', env: 'PROD', rows: q, how: 'count_is_ceiling', days: [] }], { now });
  const by = Object.fromEntries(a.map((x) => [x.key, x]));
  assert.equal(by['atp_load:db:21:queue'].sev, 'warn'); assert.match(by['atp_load:db:21:queue'].msg, /^Sessions waited for CPU in 15 of the last 15 minutes/);
  assert.equal(by['atp_load:db:21:ceiling'].sev, 'warn'); assert.equal(by['atp_load:db:21:ceiling'].kind, 'atp_load');
  const crit = loadAlerts([{ databaseId: 21, dbName: 'FINATP', rows: mins(Array.from({ length: 15 }, () => [6, 3])), how: 'count_is_ceiling' }], { now });
  assert.equal(crit.find((x) => x.key.endsWith(':queue')).sev, 'crit');
  assert.deepEqual(loadAlerts([{ databaseId: 21, dbName: 'X', rows: q, how: 'count_is_ceiling' }], { now: new Date('2026-12-09T11:00:00Z') }), [], 'the newest minute is older than 20 min');
  assert.deepEqual(loadAlerts([{ databaseId: 21, dbName: 'X', rows: mins(Array.from({ length: 15 }, (_, i) => [1, i < 9 ? 1 : 0])), how: 'count_is_ceiling' }], { now }), [], '9 of 15 is not enough');
  const st = loadAlerts([{ databaseId: 22, dbName: 'HRATP', rows: [{ ...q[14], running: 1, queued: 0, storageUsedGb: 96, storageLimitGb: 100 }], how: 'count_is_ceiling' }], { now });
  assert.deepEqual(st.map((x) => [x.kind, x.key, x.sev]), [['atp_storage', 'atp_storage:db:22:storage', 'crit']]);
  const days = Array.from({ length: 10 }, (_, i) => ({ day: '2026-11-' + String(20 + i), usedGb: 60 + i * 2, limitGb: 100 }));
  const full = loadAlerts([{ databaseId: 22, dbName: 'HRATP', rows: [], how: 'count_is_ceiling', days }], { now });
  assert.deepEqual(full.map((x) => [x.key, x.sev]), [['atp_storage:db:22:full', 'warn']]); assert.match(full[0].msg, /^ATP storage full in about 11 days/);
  assert.equal(LOAD.window, 15);
});

// ---------------------------------------------------------------------------------------------------------- lib/atpFindings.js
const sec = (id, columns, rows, ok = true) => ({ id, ok, columns, rows });
const SECTIONS = [
  sec('seq_near_max', ['sequence_owner', 'sequence_name', 'pct_used', 'cycle_flag'], [['APP', 'ORD_SEQ', 97.2, 'N'], ['APP', 'TMP_SEQ', 88, 'Y']]),
  sec('tables_no_pk', ['owner', 'table_name'], [['APP', 'T1'], ['APP', 'T2']]),
  sec('reclaim_estimate', ['owner', 'table_name', 'wasted_gb'], [['APP', 'BIG', 3.5]]),
  sec('advisor', ['message'], [['Shrink APP.BIG']]),
  sec('undo', ['ora_01555_count', 'undo_space_errors', 'avg_tuned_retention_min'], [[3, 0, 900]]),
  sec('client_errors_sum', ['errors', 'login_errors', 'last_seen'], [[60, 0, '2026-12-09 09:00']]),
  sec('autotask', ['client_name', 'status'], [['auto optimizer stats collection', 'DISABLED'], ['auto space advisor', 'ENABLED']]),
  sec('stats_ops', ['operation', 'status', 'started_at'], [['gather_database_stats', 'FAILED', '2026-12-09 02:00'], ['x', 'COMPLETED', '2026-12-08']]),
  sec('auto_index_exec', ['started_at', 'status', 'error_message'], [['2026-12-09 01:00', 'FAILED', 'ORA-00001']]),
  sec('ts_quota', ['tablespace_name', 'pct_of_max'], [['DATA', 91], ['SYSAUX', 20]]),
  sec('storage', ['used_gb', 'limit_gb'], [[1, 2]]),
];

test('findings: each findings section -> its findings; others and unread sections give none', () => {
  const r = findingsFromSections(SECTIONS);
  assert.deepEqual(r.sources.sort(), [...FINDING_SECTIONS].sort());
  const by = Object.fromEntries(r.findings.map((f) => [f.id, f]));
  assert.equal(by['seq:APP.ORD_SEQ'].tone, 'crit'); assert.equal(by['seq:APP.TMP_SEQ'].tone, 'warn');
  assert.deepEqual([by.nopk.tone, by.reclaim.tone, by.advisor.tone], ['info', 'info', 'info']);
  assert.deepEqual([by.undo.tone, by.undo.title], ['warn', '3 × ORA-01555']);
  assert.equal(by.client_errors_sum.tone, 'warn');
  assert.equal(by.autotask.title, 'Automatic statistics are off');
  assert.equal(by.stats_ops.tone, 'warn'); assert.equal(by.auto_index_exec.tone, 'warn'); assert.equal(by.ts_quota.title, 'DATA above 85% of maximum');
  assert.equal(findingsOfSection(sec('undo', ['ora_01555_count', 'undo_space_errors'], [[0, 0]])).length, 0, 'read, nothing found -> []');
  assert.equal(findingsOfSection({ id: 'seq_near_max', ok: false, kind: 'privilege' }), null, 'not read -> null (keep what was found)');
  assert.equal(findingsOfSection(sec('storage', [], [])), null);
  assert.equal(findingsOfSection(sec('client_errors_sum', ['errors', 'login_errors'], [[5, 0]])).length, 0, 'a few client errors: info only on the tab, no finding');
});

test('parity: the server rules say what the web rules say (tone, title, detail)', async () => {
  const web = await import(pathToFileURL(path.join(ROOT, 'web/src/lib/atpVerdicts.js')).href);
  const checks = SECTIONS.filter((s) => ['seq_near_max', 'tables_no_pk', 'reclaim_estimate', 'advisor'].includes(s.id));
  const w = web.checkFindings(checks).map((f) => [f.id, f.tone, f.title, f.text]).sort();
  const s = findingsFromSections(checks).findings.map((f) => [f.id, f.tone, f.title, f.detail]).sort();
  assert.deepEqual(s, w);
  for (const x of SECTIONS.filter((y) => ['undo', 'client_errors_sum', 'autotask', 'stats_ops', 'auto_index_exec', 'ts_quota'].includes(y.id))) {
    const v = web.verdict(x); const f = findingsOfSection(x);
    if (v.tone === 'warn' || v.tone === 'crit') { assert.equal(f.length, 1, x.id); assert.equal(f[0].tone, v.tone, x.id); }
    else assert.equal(f.length, 0, x.id);
  }
});

test('planFindings: keeps first_seen (upsert), removes what a re-read section no longer finds, leaves other sections alone', () => {
  const existing = [{ id: 'seq:APP.OLD', source: 'seq_near_max' }, { id: 'undo', source: 'undo' }, { id: 'nopk', source: 'tables_no_pk' }];
  const read = findingsFromSections([SECTIONS[0]]);
  const p = planFindings(existing, read);
  assert.deepEqual(p.remove, ['seq:APP.OLD']);
  assert.deepEqual(p.upsert.map((f) => [f.id, f.isNew]), [['seq:APP.ORD_SEQ', true], ['seq:APP.TMP_SEQ', true]]);
});

test('findingAlerts: warn / crit only, a finding not seen for 48 h is dropped, the key names the finding', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const rows = [
    { databaseId: 21, findingId: 'seq:APP.ORD_SEQ', tone: 'crit', title: 'Sequence APP.ORD_SEQ is 97.2% used', detail: 'x', firstSeen: '2026-12-08T03:00:00Z', lastSeen: '2026-12-09T03:00:00Z' },
    { databaseId: 21, findingId: 'nopk', tone: 'info', title: '2 tables', lastSeen: '2026-12-09T03:00:00Z' },
    { databaseId: 21, findingId: 'undo', tone: 'warn', title: 'old', lastSeen: '2026-12-07T03:00:00Z' },
    { databaseId: 99, findingId: 'undo', tone: 'warn', title: 'unknown db', lastSeen: '2026-12-09T03:00:00Z' },
  ];
  const a = findingAlerts(rows, new Map([[21, { name: 'FINATP', env: 'PROD' }]]), { now });
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].key, a[0].kind, a[0].sev, a[0].db_id, a[0].since], ['atp_finding:db:21:seq:APP.ORD_SEQ', 'atp_finding', 'crit', 21, '2026-12-08T03:00:00.000Z']);
  assert.equal(STALE_H, 48);
});

test('the nightly window: 03:00–06:00 hub time, at most once in 20 hours', () => {
  const at = (h) => new Date(2026, 11, 9, h, 10);
  assert.equal(sweepDue(null, at(2)), false); assert.equal(sweepDue(null, at(3)), true); assert.equal(sweepDue(null, at(6)), false);
  assert.equal(sweepDue(new Date(2026, 11, 9, 3, 0).toISOString(), at(4)), false);
  assert.equal(sweepDue(new Date(2026, 11, 8, 3, 0).toISOString(), at(3)), true);
});

// ---------------------------------------------------------------------------------------------------------- atp_tools.py sample
const FAKE_SRC = mkdtempSync(path.join(os.tmpdir(), 'dbops-b86-'));
process.on('exit', () => { try { rmSync(FAKE_SRC, { recursive: true, force: true }); } catch { /* ignore */ } });
writeFileSync(path.join(FAKE_SRC, '_dbread.py'), [
  'class C:',
  '    def __init__(s): s.r = []',
  '    def execute(s, sql):',
  '        if "rsrcpdbmetric_history" in sql: s.r = [("2026-12-09 10:00", 20.5, 100, 1.2, 0, 0.5, 0), ("2026-12-09 10:01", 30, 100, 1.8, 0.2, 1, 0)]',
  '        elif "name = \'cpu_count\'" in sql and "tempseg" not in sql: s.r = [(6,)]',
  '        elif "num_cpus" in sql: raise Exception("ORA-00942: table or view does not exist")',
  '        elif "v$pdbs" in sql: s.r = [(40.5, 100)]',
  '        elif "tempseg" in sql: s.r = [(0.25,)]',
  '        elif "v$session" in sql: s.r = [("fin_tp", 30, 4)]',
  '    def fetchmany(s, n): return s.r[:n]',
  'class K:',
  '    def cursor(s): return C()',
  '    def close(s): pass',
  'def atp_connect(spec): return K()',
  '',
].join('\n'));
function py(code, input) {
  for (const exe of [process.env.DBOPS_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const r = spawnSync(exe, ['-c', code], { cwd: SERVER, input: input || '', encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', DBOPS_AGENT_SRC: FAKE_SRC, PYTHONPATH: FAKE_SRC } });
    if (!r.error && r.status === 0 && r.stdout.trim().startsWith('{')) return JSON.parse(r.stdout.trim().split('\n').pop());
    if (!r.error && r.status !== 0 && !/not found|No module named 'encodings'/.test(r.stderr || '')) throw new Error(exe + ': ' + r.stderr);
  }
  return null;
}
test('atp_tools.py sample: six constant SELECTs, minutes turned to UTC, the answer shape; an unreadable view is named, not fatal', (t) => {
  const tools = src('atp_tools.py');
  assert.match(tools, /CAST\(SYS_EXTRACT_UTC\(SYSTIMESTAMP\) AS DATE\) - SYSDATE/);
  assert.match(tools, /elif c == "sample":/);
  const r = py('import sys, json; sys.path.insert(0, "."); import atp_tools as a; print(json.dumps({"keys": sorted(a._SAMPLE), "sel": all(s.lstrip().upper().startswith("SELECT") for s in a._SAMPLE.values()), "res": a.cmd_sample({"spec": {}})}))');
  if (!r) { t.skip('no python on this machine'); return; }
  assert.deepEqual(r.keys, ['cpu_count', 'minutes', 'num_cpus', 'services', 'storage', 'temp']);
  assert.equal(r.sel, true);
  const x = r.res;
  assert.equal(x.ok, true); assert.equal(x.minutes.length, 2); assert.deepEqual(x.minutes[0], ['2026-12-09 10:00', 20.5, 100, 1.2, 0, 0.5, 0]);
  assert.equal(x.cpu_count, 6); assert.equal(x.num_cpus, null); assert.deepEqual(Object.keys(x.missing), ['num_cpus']); assert.deepEqual(x.storage, { used_gb: 40.5, limit_gb: 100 }); assert.equal(x.temp_gb, 0.25); assert.deepEqual(x.services, [['fin_tp', 30, 4]]);
  assert.deepEqual(rowsFromSample(x).length, 2);
});

// ---------------------------------------------------------------------------------------------------------- repositories
test('repositories: the ATP minute / hour / day writes and reads, findings, the sweep, the auto-scaling setting', async () => {
  const c = fakeConn();
  await metRepo.mergeAtpMinute(c, 21, { t: '2026-12-09 10:00', cpuPct: 20, cpuLimitPct: 100, running: 1.2, queued: 0, cpuWaitS: 0, ioThrottleMs: 0, cpuCount: 6, numCpus: 6,
    storageUsedGb: 40, storageLimitGb: 100, tempGb: 0.5, sessions: 32, active: 5, services: [['fin_tp', 30, 4]] });
  assert.equal(c.calls[0].sql, MET.ATP_RAW_MERGE);
  assert.deepEqual(c.calls[0].binds, { d: 21, t: '2026-12-09 10:00', cpu: 20, lim: 100, run: 1.2, q: 0, cw: 0, io: 0, cc: 6, nc: 6, su: 40, sl: 100, tg: 0.5, ss: 32, ac: 5, sj: '[["fin_tp",30,4]]' });
  const h = { hour: '2026-12-09 10:00', samples: 60, cpuCount: 6, runningAvg: 2, runningMax: 5, queuedAvg: 0, queuedMax: 0, cpuPctAvg: 20, cpuPctMax: 50, minScaled: 10, minCeiling: 0, ceilEpisodes: 0, minQueued: 0, storageUsedGb: 40, storageLimitGb: 100, tempMaxGb: 1, sessionsMax: 40 };
  await metRepo.mergeAtpHour(c, 21, h);
  assert.equal(c.calls[1].sql, MET.ATP_1H_MERGE); assert.equal(c.calls[1].binds.h, '2026-12-09 10:00'); assert.equal(c.calls[1].binds.mc, 0);
  await metRepo.mergeAtpDay(c, 21, { ...h, day: '2026-12-09' });
  assert.equal(c.calls[2].sql, MET.ATP_1D_MERGE); assert.equal(c.calls[2].binds.dy, '2026-12-09');
  const r = fakeConn(rowsFor(new Map([
    [MET.ATP_RAW_SELECT_RANGE, [['2026-12-09 10:00', 20, 100, 1.2, 0, 0, 0, 6, 6, null, null, null, null, null, null]]],
    [MET.ATP_1H_SELECT_SCALE_ALL, [[21, 6, 1], [22, 4, 0]]],
    [MET.ATP_1D_SELECT_RECENT_ALL, [[21, '2026-12-08', 39, 100], [21, '2026-12-09', 40, 100]]],
    [CUR.ATP_FINDINGS_SELECT_ONE, [[21, 'undo', 'undo', 'warn', '3 × ORA-01555', 'x', new Date('2026-12-08T03:00:00Z'), new Date('2026-12-09T03:00:00Z')]]],
    [CUR.ATP_SWEEP_SELECT_ALL, [[21, new Date('2026-12-09T03:05:00Z'), 'DBOps (nightly)', 1, null, 4]]],
    [REG.ATP_AUTOSCALE_SELECT_ALL, [[21, 'FINATP', 'PROD', null], [22, 'HRATP', 'DEV', 0]]],
  ])));
  const m = await metRepo.atpMinutes(r, 21, '2026-12-09 09:00', '2026-12-09 11:00');
  assert.deepEqual([m[0].t, m[0].running, m[0].cpuCount, m[0].services], ['2026-12-09 10:00', 1.2, 6, null]);
  assert.deepEqual(r.calls[0].binds, { d: 21, f: '2026-12-09 09:00', u: '2026-12-09 11:00' });
  assert.deepEqual([...(await metRepo.atpScaleAll(r, '2026-11-09 00:00')).entries()], [[21, { cpuCount: 6, above: true }], [22, { cpuCount: 4, above: false }]]);
  assert.deepEqual((await metRepo.atpStorageDaysAll(r, '2026-10-10')).get(21), [{ day: '2026-12-08', usedGb: 39, limitGb: 100 }, { day: '2026-12-09', usedGb: 40, limitGb: 100 }]);
  const f = await curRepo.atpFindings(r, 21);
  assert.deepEqual([f[0].findingId, f[0].tone, f[0].firstSeen], ['undo', 'warn', '2026-12-08T03:00:00.000Z']);
  assert.deepEqual((await curRepo.atpSweeps(r)).get(21), { runAt: '2026-12-09T03:05:00.000Z', runBy: 'DBOps (nightly)', ok: true, message: null, findings: 4 });
  assert.deepEqual(await regRepo.atpAutoscaleAll(r), [{ id: 21, name: 'FINATP', environment: 'PROD', autoscale: null }, { id: 22, name: 'HRATP', environment: 'DEV', autoscale: false }]);
  const w = fakeConn(() => ({ rowsAffected: 1 }));
  await curRepo.upsertAtpFinding(w, 21, { id: 'undo', source: 'undo', tone: 'warn', title: 't', detail: '' });
  assert.deepEqual(w.calls[0].binds, { d: 21, f: 'undo', src: 'undo', tn: 'warn', tt: 't', dt: null });
  await curRepo.saveAtpSweep(w, 21, { by: 'DBOps (nightly)', ok: false, message: 'not read: checks: timeout', findings: null });
  assert.deepEqual(w.calls[1].binds, { d: 21, by: 'DBOps (nightly)', ok: 0, msg: 'not read: checks: timeout', n: null });
  assert.equal(await regRepo.setAtpAutoscale(w, 21, false), 1); assert.deepEqual(w.calls[2].binds, { d: 21, v: 0 });
  await regRepo.setAtpAutoscale(w, 21, null); assert.deepEqual(w.calls[3].binds, { d: 21, v: null });
  for (const s of [MET.ATP_RAW_MERGE, MET.ATP_1H_MERGE, MET.ATP_1D_MERGE]) assert.match(s, /NVL|MERGE/);
  assert.match(MET.ATP_RAW_MERGE, /r\.storage_used_gb = NVL\(:su, r\.storage_used_gb\)/, 'a re-read minute keeps its storage values');
});

// ---------------------------------------------------------------------------------------------------------- migration, schema need, retention
test('migration 060: five tables, the column, retention rows, grants to DBOPS_APP, LF only, no container switch; the hub needs 060', () => {
  const m = readFileSync(path.join(ROOT, 'database/migrations/060_atp_history.sql'), 'utf8');
  assert.ok(!m.includes('\r'));
  assert.doesNotMatch(m, /ALTER SESSION SET CONTAINER|CONNECT /i);
  for (const t of ['MET_ATP_RAW', 'MET_ATP_1H', 'MET_ATP_1D', 'CUR_ATP_FINDINGS', 'CUR_ATP_SWEEP']) {
    assert.match(m, new RegExp(`mk\\('${t}', q'~CREATE TABLE ${t} \\(`), t);
    assert.match(m, new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO DBOPS_APP;`), t);
    assert.match(m, new RegExp(`CONSTRAINT ${t}_FK FOREIGN KEY \\(DATABASE_ID\\) REFERENCES REG_DATABASES \\(ID\\) ON DELETE CASCADE`), t);
  }
  assert.match(m, /ALTER TABLE REG_DATABASES ADD \(ATP_AUTOSCALE NUMBER\(1\)/);
  assert.match(m, /GRANT UPDATE \(ATP_AUTOSCALE\) ON REG_DATABASES TO DBOPS_APP;/);
  assert.match(m, /'MET_ATP_RAW' tn, 'PURGE' ac, 'SAMPLE_TIME' tc, 7 kd/);
  assert.match(m, /'MET_ATP_1H', 'PURGE', 'HOUR_START', 90/); assert.match(m, /'MET_ATP_1D', 'PURGE', 'DAY', 730/);
  assert.match(m, /WHEN NOT MATCHED THEN INSERT \(table_name, action, time_column, keep_days, is_active, note\)/);
  assert.match(m, /060: ATP history ready/);
  assert.equal(MIN_SCHEMA, '060');
  assert.equal(ATP_SAMPLE_MS, 300000);
  assert.deepEqual([RETENTION_FLOOR.MET_ATP_RAW, RETENTION_FLOOR.MET_ATP_1H], [7, 31]);
  const cur = [{ table: 'MET_ATP_RAW', action: 'PURGE', keep_days: 7, active: true }];
  assert.equal(validateRetentionChanges([{ table: 'MET_ATP_RAW', action: 'PURGE', keep_days: 3 }], cur).ok, false, 'the week view needs 7 days');
});

// ---------------------------------------------------------------------------------------------------------- wiring
test('wiring: alert families / categories / runbooks, the notify-rule categories, routes, audit, the listener, start-up', () => {
  assert.deepEqual([KIND_FAMILY.atp_load, KIND_FAMILY.atp_storage, KIND_FAMILY.atp_finding], ['atpload', 'atpload', 'atpcheck']);
  assert.deepEqual([categoryOf('atp_load'), categoryOf('atp_storage'), categoryOf('atp_finding')], ['performance', 'space', 'checks']);
  assert.ok(CATEGORIES.some(([k]) => k === 'checks'));
  const rule = (cats) => validateRule({ name: 'r', environments: 'ANY', min_sev: 'warn', categories: cats, group_ids: [1], via: ['EMAIL'] }, { groupIds: new Set([1]) });
  assert.equal(rule(['checks', 'errors']).ok, true, "'errors' (Batch 78) and 'checks' are both accepted now");
  assert.equal(rule(['nope']).ok, false);
  const kinds = new Set(RUNBOOK_KINDS.map(([k]) => k));
  for (const k of ['atp_load', 'atp_storage', 'atp_finding']) { assert.ok(kinds.has(k), k); assert.ok(STARTERS[k] && /What fixed it/.test(STARTERS[k].body), k); }
  const al = src('services/alerts.js');
  assert.match(al, /loadAlerts\(await loadAlertRows\(conn\)\)/); assert.match(al, /evaluated\.add\('atpload'\)/); assert.match(al, /evaluated\.add\('atpcheck'\)/);
  const rt = src('routes/atp.js');
  for (const r of ["'/api/atp/history'", "'/api/atp/history/all'", "'/api/atp/history/autoscale' && req.method === 'PUT'", "'/api/atp/findings'", "'/api/atp/findings/run' && req.method === 'POST'"]) assert.ok(rt.includes(r), r);
  assert.match(rt, /history\/autoscale' && req\.method === 'PUT'\) \{\n    const guard = requirePerm\(req, 'manage\.settings'\)/);
  assert.match(src('audit.js'), /action: 'atp_autoscale_set', tt: 'DATABASE', fields: \['database_id', 'autoscale'\]/);
  const hub = src('services/atpHub.js');
  assert.match(hub, /export function onPackRead\(fn\)/); assert.match(hub, /export async function sweepPack\(dbId, pack, heavy\)/);
  assert.match(hub, /tellListener\(dbId, value\.data\);\n    return value;/);
  const ix = src('index.js');
  assert.match(ix, /startAtpSampler\(\);/); assert.match(ix, /startAtpSweep\(\);/);
  assert.match(src('atp.js'), /async function runSample\(dbId, timeoutMs = 40000\)/);
  const svc = src('services/atpHistory.js');
  assert.doesNotMatch(svc, /startAtpJob|ACT_RUN_LOG\b.*insert/i, 'the sampler is telemetry: not audited');
  assert.match(src('services/atpFindings.js'), /readAtpPack\(d\.id, pack, user, \{ heavy, refresh: true \}\)/, '"Run all checks now" reads as the person (audited)');
});
