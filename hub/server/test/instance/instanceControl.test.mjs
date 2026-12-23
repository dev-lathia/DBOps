// Batch 81: the rules of the database start / stop buttons (lib/instanceControl.js). Pure. Run: node --test test/instance/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterJob, auditLabel, command, jobResult, phaseOf, shutdownWindow, steps, validate } from '../../lib/instanceControl.js';

test('each state offers only its next steps', () => {
  assert.deepEqual(steps({ status: null }), ['start']);
  assert.deepEqual(steps({ status: 'DOWN' }), ['start']);
  assert.deepEqual(steps({ status: 'STARTED' }), ['mount', 'shutdown']);
  assert.deepEqual(steps({ status: 'MOUNTED', role: 'PRIMARY' }), ['open', 'open_read_only', 'shutdown']);
  assert.deepEqual(steps({ status: 'MOUNTED', role: 'PHYSICAL STANDBY' }), ['open_read_only', 'shutdown'], 'a standby is never opened read write');
  assert.deepEqual(steps({ status: 'OPEN', open_mode: 'READ WRITE' }), ['shutdown']);
  assert.deepEqual(steps({ status: 'WEIRD' }), []);
  assert.equal(phaseOf({ status: 'OPEN MIGRATE' }), 'open');
});

test('the exact words that run on the server', () => {
  assert.equal(command('start', 'open'), 'STARTUP');
  assert.equal(command('start', 'mount'), 'STARTUP MOUNT');
  assert.equal(command('start', 'nomount'), 'STARTUP NOMOUNT');
  assert.equal(command('mount'), 'ALTER DATABASE MOUNT');
  assert.equal(command('open_read_only'), 'ALTER DATABASE OPEN READ ONLY');
  assert.equal(command('shutdown', 'transactional'), 'SHUTDOWN TRANSACTIONAL');
});

const DEV = { db: { name: 'FINDEV', environment: 'DEV' }, isAdmin: false, canMaint: true };
const PROD = { db: { name: 'APPDB9', environment: 'PROD' }, isAdmin: false, canMaint: true };
test('a request is checked: step, mode, ABORT for admins, PROD typed name', () => {
  assert.equal(validate({ op: 'drop' }, DEV).ok, false);
  assert.deepEqual(validate({ op: 'shutdown' }, DEV).value, { op: 'shutdown', mode: 'immediate', planned: null }, 'IMMEDIATE is the default');
  assert.deepEqual(validate({ op: 'start' }, DEV).value.mode, 'open');
  assert.equal(validate({ op: 'start', mode: 'restrict' }, DEV).ok, false);
  assert.equal(validate({ op: 'shutdown', mode: 'now' }, DEV).ok, false);
  const ab = validate({ op: 'shutdown', mode: 'abort', confirm_abort: true }, DEV);
  assert.deepEqual([ab.ok, ab.status], [false, 403], 'ABORT refused for a non-admin');
  assert.equal(validate({ op: 'shutdown', mode: 'abort' }, { ...DEV, isAdmin: true }).ok, false, 'an admin must still confirm ABORT');
  assert.equal(validate({ op: 'shutdown', mode: 'abort', confirm_abort: true }, { ...DEV, isAdmin: true }).ok, true);
  assert.match(validate({ op: 'shutdown' }, PROD).error, /type its name \(APPDB9\)/);
  assert.equal(validate({ op: 'shutdown', confirm_name: 'appdb8' }, PROD).ok, false);
  assert.equal(validate({ op: 'shutdown', confirm_name: ' appdb9 ' }, PROD).ok, true, 'case and spaces do not matter');
  assert.equal(validate({ op: 'open', confirm_name: 'APPDB9' }, PROD).ok, true, 'every step on PROD needs the name');
});

test('planned downtime: only with a shutdown, needs manage.maintenance, 5 min to 24 h, one line', () => {
  const v = validate({ op: 'shutdown', planned: { minutes: 60, reason: 'Patch 19.25' } }, DEV);
  assert.deepEqual(v.value.planned, { minutes: 60, reason: 'Patch 19.25' });
  assert.equal(validate({ op: 'open', planned: { minutes: 60 } }, DEV).ok, false);
  const nm = validate({ op: 'shutdown', planned: { minutes: 60 } }, { ...DEV, canMaint: false });
  assert.deepEqual([nm.ok, nm.status], [false, 403]);
  for (const m of [4, 1441, 30.5, '60']) assert.equal(validate({ op: 'shutdown', planned: { minutes: m } }, DEV).ok, false, String(m));
  assert.equal(validate({ op: 'shutdown', planned: { minutes: 30, reason: 'a\nb' } }, DEV).ok, false);
  assert.equal(validate({ op: 'shutdown', planned: { minutes: 30, reason: 'x'.repeat(201) } }, DEV).ok, false);
  const w = shutdownWindow(7, 'immediate', { minutes: 45, reason: 'Patch' }, new Date('2026-12-06T10:00:00Z'));
  assert.deepEqual([w.scope_type, w.scope_id, w.status, w.recur, w.reason, w.ends_at.toISOString()], ['DATABASE', 7, 'CONFIRMED', 'NONE', 'Shutdown from DBOps (IMMEDIATE): Patch', '2026-12-06T10:45:00.000Z']);
  assert.equal(auditLabel('APPDB9', v.value), 'SHUTDOWN IMMEDIATE · APPDB9 · planned 60 min');
});

test('the agent answer, and what happens to the window afterwards', () => {
  assert.deepEqual(jobResult('noise\n{"ok": true, "noop": false}\n'), { ok: true, noop: false });
  assert.deepEqual(jobResult('{"ok": false}\n[error] traceback {x}'), { ok: false });
  assert.equal(jobResult('nothing'), null);
  assert.equal(afterJob('shutdown', 'COMPLETED', { ok: true }), 'keep', 'a done shutdown keeps its window');
  assert.equal(afterJob('shutdown', 'FAILED', { ok: false }), 'end_this', 'a failed shutdown ends it: the database is still up');
  assert.equal(afterJob('shutdown', 'TIMED_OUT', null), 'end_this');
  assert.equal(afterJob('open', 'COMPLETED', { ok: true }), 'end_shutdown_windows', 'back open: the downtime is over');
  assert.equal(afterJob('start', 'COMPLETED', { ok: true, instance_status: 'OPEN' }), 'end_shutdown_windows');
  assert.equal(afterJob('start', 'COMPLETED', { ok: true, instance_status: 'MOUNTED' }), 'keep', 'started in MOUNT: not back yet');
  assert.equal(afterJob('open', 'FAILED', { ok: false }), 'keep');
  assert.equal(afterJob('mount', 'COMPLETED', { ok: true }), 'keep');
});
