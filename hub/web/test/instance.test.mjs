// Batch 81 web tests: the start / stop buttons draw exactly the steps and commands the hub will accept, refuse the shutdown modes
// the agent refuses (with the reason), use the kit (no native select, no ConfirmDialog), and are wired into the database page.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as web from '../src/lib/instanceSteps.js';
import * as hub from '../../server/lib/instanceControl.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');

const STATES = [{ status: null }, { status: 'DOWN' }, { status: 'STARTED' }, { status: 'MOUNTED', role: 'PRIMARY' }, { status: 'MOUNTED', role: 'PHYSICAL STANDBY' },
  { status: 'OPEN', open_mode: 'READ WRITE' }, { status: 'OPEN MIGRATE' }, { status: 'WEIRD' }];

test('the page offers the same steps and shows the same commands as the hub', () => {
  for (const s of STATES) { assert.deepEqual(web.steps(s), hub.steps(s), JSON.stringify(s)); assert.equal(web.phaseOf(s), hub.phaseOf(s)); }
  for (const [op, m] of [['start', 'open'], ['start', 'mount'], ['start', 'nomount'], ['mount'], ['open'], ['open_read_only'], ...hub.SHUTDOWN_MODES.map((x) => ['shutdown', x])])
    assert.equal(web.command(op, m), hub.command(op, m), op + ' ' + m);
  for (const op of hub.OPS) assert.equal(web.labelOf(op), hub.labelOf(op));
  assert.deepEqual([web.PLAN_MIN, web.PLAN_MAX], [hub.PLAN_MIN, hub.PLAN_MAX]);
  for (const p of web.PLAN_PRESETS) assert.ok(p >= hub.PLAN_MIN && p <= hub.PLAN_MAX);
  assert.deepEqual(web.jobResult('x\n{"ok": true}\n[error] y'), hub.jobResult('x\n{"ok": true}\n[error] y'));
});

test('shutdown modes and steps are refused for the same reasons the agent refuses them', () => {
  const busy = { status: 'OPEN', sessions: 3, transactions: 1 };
  assert.match(web.modeRefusal('normal', busy, true), /3 user sessions are connected/);
  assert.match(web.modeRefusal('transactional', busy, true), /1 transaction is open/);
  assert.equal(web.modeRefusal('immediate', busy, false), null, 'IMMEDIATE is always offered');
  assert.equal(web.modeRefusal('abort', busy, false), 'Admins only');
  assert.equal(web.modeRefusal('abort', busy, true), null);
  assert.equal(web.modeRefusal('normal', { sessions: 0, transactions: 0 }, false), null);
  assert.match(web.stepRefusal('shutdown', { cluster: true }), /srvctl/);
  assert.match(web.stepRefusal('open_read_only', { role: 'PHYSICAL STANDBY', apply: true }), /Active Data Guard/);
  assert.equal(web.stepRefusal('open_read_only', { role: 'PHYSICAL STANDBY', apply: false }), null);
  assert.equal(web.fromTelemetry({ instance_status: 'LISTENER_DOWN' }).status, 'DOWN');
  assert.equal(web.fromTelemetry({ instance_status: 'MOUNTED', db_role: 'PHYSICAL STANDBY' }).role, 'PHYSICAL STANDBY');
});

test('the start / stop screens use the kit: no native select, no ConfirmDialog, no runAction for the start', () => {
  const ic = src('src/features/database/InstanceControl.jsx'); const dd = src('src/features/database/DatabaseDetail.jsx');
  for (const [n, t] of [['InstanceControl', ic], ['DatabaseDetail', dd]]) {
    assert.doesNotMatch(t, /<select\b/, n + ': no native select');
    assert.doesNotMatch(t, /<input type="checkbox"/, n + ': no native checkbox');
    assert.doesNotMatch(t, /ConfirmDialog/, n + ': the dialog is the kit Modal');
  }
  assert.doesNotMatch(dd, /startup_database/, 'the start goes through /api/databases/:id/instance, not the generic action route');
  assert.match(ic, /ChoiceTiles/); assert.match(ic, /NumberStepper/); assert.match(ic, /PickChips/); assert.match(ic, /Check /);
  assert.match(ic, /\/api\/databases\/\$\{db\.id\}\/instance/);
  assert.match(src('src/design/components/forms.jsx'), /export function ChoiceTiles/);
});

test('wired into the database page: Instance tab, standby Status tab, the down panel; perms passed from the shell', () => {
  const dd = src('src/features/database/DatabaseDetail.jsx'); const ops = src('src/OpsDashboard.jsx');
  assert.match(dd, /activeTab === 'instance' && !isPdb\) \|\| \(activeTab === 'status' && mountedStandby\)\) && !isAtp/);
  assert.match(dd, /<InstanceDialog c=\{c\} open=\{confirm\} op="start"/);
  assert.match(ops, /<DatabaseDetail db=\{selectedDb\}[^\n]*canMaint=\{canMaint\} isAdmin=/);
});
