// Batch 84 web tests: the ATP area — verdicts turn a read section into an answer (lib/atpVerdicts.js), the service hints,
// the Checks findings, the Overview tiles, the new tab ids (routes, right-click), and that the app is wired (the ATP node page,
// the ATP tabs on the database page, the old pack view gone, the cloud node's menu knows it is the cloud node).
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ATP_TABS, rowsOf, oraText, serviceTier, verdict, serviceHints, checkFindings, overviewTiles, worstTone } from '../src/lib/atpVerdicts.js';
import { DB_TABS } from '../src/lib/routes.js';
import { dbTabsFor } from '../src/lib/menuModel.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');
const sec = (id, cols, rows, extra = {}) => ({ id, ok: true, columns: cols, rows, ...extra });

test('rowsOf turns columns + rows into objects, and is empty for a section that did not run', () => {
  assert.deepEqual(rowsOf(sec('x', ['a', 'b'], [[1, 2]])), [{ a: 1, b: 2 }]);
  assert.deepEqual(rowsOf({ id: 'x', ok: false, kind: 'privilege' }), []);
  assert.deepEqual(rowsOf(null), []);
});

test('serviceTier reads the tier from an ATP service name', () => {
  assert.equal(serviceTier('finatp_high.adb.oraclecloud.com'), 'HIGH');
  assert.equal(serviceTier('finatp_tpurgent'), 'TPURGENT');
  assert.equal(serviceTier('FINATP_TP.adb.oraclecloud.com'), 'TP');
  assert.equal(serviceTier('SYS$USERS'), null);
  assert.equal(oraText(1017), 'wrong user name or password');
  assert.equal(oraText('x'), '');
});

test('a section that did not run says why, without a scary tone (only a timeout or a failure warns)', () => {
  assert.equal(verdict({ id: 'advisor', ok: false, kind: 'on_request' }).tone, 'none');
  assert.match(verdict({ id: 'advisor', ok: false, kind: 'on_request' }).headline, /Runs when you ask/);
  assert.match(verdict({ id: 'stats_ops', ok: false, kind: 'privilege' }).headline, /grant/);
  assert.equal(verdict({ id: 'x', ok: false, kind: 'unsupported' }).tone, 'none');
  assert.equal(verdict({ id: 'x', ok: false, kind: 'timeout' }).tone, 'warn');
  assert.equal(verdict({ id: 'x', ok: false, kind: 'error', message: 'ORA-1' }).tone, 'warn');
});

test('CPU: fine, busy, and at its ceiling with a queue', () => {
  const C = ['cpu_util_pct', 'cpu_limit_pct', 'queued', 'num_cpus'];
  assert.equal(verdict(sec('cpu_now', C, [[30, 100, 0, 4]])).tone, 'ok');
  assert.equal(verdict(sec('cpu_now', C, [[85, 100, 0, 4]])).tone, 'warn');
  const v = verdict(sec('cpu_now', C, [[98, 100, 0.5, 4]]));
  assert.equal(v.tone, 'crit'); assert.match(v.headline, /ceiling/); assert.match(v.why, /waiting for CPU/);
  assert.equal(verdict(sec('cpu_now', C, [[null, null, null, null]])).tone, 'none');
});

test('the last hour: minutes with a queue decide the tone', () => {
  const C = ['cpu_util_pct', 'queued'];
  assert.equal(verdict(sec('cpu_hour', C, [[20, 0], [40, 0]])).tone, 'ok');
  assert.equal(verdict(sec('cpu_hour', C, [[20, 1], [40, 0]])).tone, 'warn');
  assert.equal(verdict(sec('cpu_hour', C, Array.from({ length: 6 }, () => [90, 2]))).tone, 'crit');
});

test('storage: 80 % warns, 90 % is critical, no limit is information', () => {
  const C = ['used_gb', 'limit_gb'];
  assert.equal(verdict(sec('storage', C, [[500, 1024]])).tone, 'ok');
  assert.equal(verdict(sec('storage', C, [[850, 1024]])).tone, 'warn');
  assert.equal(verdict(sec('storage', C, [[950, 1024]])).tone, 'crit');
  assert.equal(verdict(sec('storage', C, [[50, null]])).tone, 'info');
});

test('undo, client errors, automatic indexing and statistics read as plain sentences', () => {
  assert.equal(verdict(sec('undo', ['ora_01555_count', 'undo_space_errors'], [[0, 2]])).tone, 'crit');
  assert.equal(verdict(sec('undo', ['ora_01555_count', 'undo_space_errors'], [[3, 0]])).tone, 'warn');
  assert.equal(verdict(sec('client_errors_sum', ['errors', 'login_errors'], [[0, 0]])).tone, 'ok');
  assert.equal(verdict(sec('client_errors_sum', ['errors', 'login_errors'], [[40, 25]])).tone, 'crit');
  assert.match(verdict(sec('client_errors', ['error_number', 'occurrences'], [[1017, 9]])).headline, /ORA-01017 \(wrong user name or password\)/);
  assert.match(verdict(sec('auto_index', ['parameter_name', 'parameter_value'], [['AUTO_INDEX_MODE', 'IMPLEMENT']])).headline, /by itself/);
  assert.equal(verdict(sec('autotask', ['client_name', 'status'], [['auto optimizer stats collection', 'DISABLED']])).tone, 'warn');
  assert.equal(verdict(sec('stats_ops', ['operation', 'status', 'started_at'], [['gather_database_stats', 'FAILED', 'x']])).tone, 'warn');
});

test('service hints: HIGH crowded, a pool on HIGH, quiet services give none', () => {
  const svc = [{ service: 'finatp_high.adb', sessions: 9, active: 7, queued: 0 }, { service: 'finatp_tp.adb', sessions: 42, active: 6, queued: 0 }];
  const prog = [{ program: 'node-oracledb', username: 'BILLING_SVC', service: 'finatp_high.adb', sessions: 12 }];
  const h = serviceHints(svc, prog);
  assert.equal(h.length, 2);
  assert.match(h[0].text, /HIGH runs at most 3/);
  assert.match(h[1].text, /belongs on TP/);
  assert.deepEqual(serviceHints([{ service: 'x_tp', sessions: 50, active: 10, queued: 0 }], []), []);
});

test('Checks findings: a non-cycling sequence near its end is critical and comes first', () => {
  const f = checkFindings([
    sec('tables_no_pk', ['owner', 'table_name'], [['A', 'T1'], ['A', 'T2']]),
    sec('seq_near_max', ['sequence_owner', 'sequence_name', 'pct_used', 'cycle_flag'], [['FIN', 'RUN_SEQ', 84, 'Y'], ['BILL', 'INV_SEQ', 96.1, 'N']]),
    sec('reclaim_estimate', ['owner', 'table_name', 'wasted_gb'], [['B', 'EV', 56.8], ['B', 'X', 12]]),
    { id: 'advisor', ok: false, kind: 'on_request' },
  ]);
  assert.deepEqual(f.map((x) => x.tone), ['crit', 'warn', 'info', 'info']);
  assert.match(f[0].title, /BILL\.INV_SEQ is 96\.1% used/);
  assert.match(f[1].text, /cycles/);
  assert.match(f[3].title, /About 68\.8 GB/);
});

test('Overview tiles: eight in a fixed order, each with a tone and a foot line', () => {
  const t = overviewTiles([
    sec('cpu_now', ['cpu_util_pct', 'cpu_limit_pct', 'queued', 'num_cpus'], [[88, 100, 0.6, 6]]),
    sec('cpu_hour', ['cpu_util_pct', 'queued'], [[70, 0], [92, 1]]),
    sec('storage', ['used_gb', 'limit_gb'], [[850, 1024]]),
    sec('services', ['service', 'sessions', 'active', 'queued'], [['f_tp', 42, 3, 0], ['f_high', 9, 2, 0]]),
    { id: 'client_errors_sum', ok: false, kind: 'privilege' },
  ]);
  assert.deepEqual(t.map((x) => x.id), ['cpu', 'queued', 'storage', 'sessions', 'errors', 'undo', 'autoindex', 'version']);
  assert.equal(t[0].value, '88'); assert.equal(t[0].tone, 'warn'); assert.deepEqual(t[0].spark, [70, 92]);
  assert.equal(t[2].unit, '%'); assert.equal(Math.round(t[2].pct), 83);
  assert.equal(t[3].value, '51'); assert.deepEqual(t[3].bars.map((b) => b.label), ['TP', 'HIGH']);
  assert.equal(t[4].value, '—'); assert.equal(t[4].tone, 'none'); assert.match(t[4].foot, /grant/);
  assert.ok(t.every((x) => typeof x.foot === 'string'));
});

test('worstTone picks the most serious tone; an empty list is none', () => {
  assert.equal(worstTone(['ok', 'warn', 'info']), 'warn');
  assert.equal(worstTone(['ok', 'crit', 'warn']), 'crit');
  assert.equal(worstTone([]), 'none');
});

test('the six ATP tabs are real routes and in the right-click "Open tab" list', () => {
  assert.deepEqual(ATP_TABS.map((x) => x[0]), ['overview', 'compute', 'workload', 'storage', 'autonomous', 'checks']);
  for (const [id] of ATP_TABS) assert.ok(DB_TABS.includes(id), id);
  assert.ok(DB_TABS.includes('resources') && DB_TABS.includes('analysis'), 'old links still resolve');
  const tabs = dbTabsFor({ atp: true }).map((x) => x[0]);
  for (const [id] of ATP_TABS) assert.ok(tabs.includes(id), id);
  assert.ok(tabs.includes('bucket'));
  assert.ok(!dbTabsFor({ atp: false }).map((x) => x[0]).includes('autonomous'));
});

test('wiring: the ATP node page, the ATP tabs, the old pack view gone, the cloud node menu', () => {
  assert.ok(!existsSync(path.join(WEB, 'src/features/atp/AtpPackView.jsx')));
  const dd = src('src/features/database/DatabaseDetail.jsx');
  assert.ok(!/AtpPackView/.test(dd));
  assert.match(dd, /import \{ AtpTab \} from '\.\.\/atp\/AtpArea'/);
  assert.match(dd, /tab="storage"[\s\S]{0,200}<TablespacesTab/);
  const shell = src('src/OpsDashboard.jsx');
  assert.match(shell, /import \{ AtpNodePage \}/);
  assert.match(shell, /selectedServer\.connectionMethod === 'hub_direct'\) content = <AtpNodePage/);
  assert.match(shell, /cloud: s\.connectionMethod === 'hub_direct'/);
  assert.ok(!/isOci/.test(shell));
  assert.ok(!/isCloud/.test(src('src/features/servers/ServerDetail.jsx')));
  const area = src('src/features/atp/AtpArea.jsx');
  assert.match(area, /Run the checks/);
  assert.match(area, /Not run yet/);
  assert.match(src('src/hooks/useDbDetail.js'), /storage: \['tablespaces'\]/);
});
