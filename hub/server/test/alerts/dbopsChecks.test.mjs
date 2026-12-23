// Unit tests for lib/dbopsChecks.js (Batch 79, alerts on DBOps itself). Run: node --test test/alerts/dbopsChecks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectorAlerts, spaceAlerts, notifyAlerts, maintAlerts, dbopsAlerts, scrubText } from '../../lib/dbopsChecks.js';
import { effectiveThresholds } from '../../config/alertThresholds.js';
import { categoryOf } from '../../lib/notifyMessage.js';
import { identify } from '../../lib/alertPlan.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const ago = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();
const t = effectiveThresholds({});

test('a collector is reported only when NONE of its targets reports', () => {
  const out = collectorAlerts([
    { key: 'os', label: 'OS', enabled: true, total: 5, reporting: 0, last_run: ago(0.5) },
    { key: 'db', label: 'Database', enabled: true, total: 9, reporting: 3, last_run: ago(0) },     // partial: the per-target "stale" alerts say which
    { key: 'x', label: 'Off', enabled: false, total: 2, reporting: 0 },                              // switched off on purpose
    { key: 'y', label: 'Empty', enabled: true, total: 0, reporting: 0 },                             // nothing to read
  ], NOW);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].key, out[0].sev, out[0].kind, out[0].source], ['dbops_health:collector:os', 'crit', 'dbops_health', 'DBOps']);
  assert.match(out[0].msg, /^OS collector: none of its 5 targets reported for 30 min/);
});

test("DBOps' own space uses the tablespace thresholds, and says which basis", () => {
  const out = spaceAlerts([
    { tablespace_name: 'DBOPS_DATA', used_mb: 9300, max_mb: 10000, used_pct: 93, basis: 'tablespace' },
    { tablespace_name: 'DBOPS_IDX', used_mb: 980, max_mb: 1000, used_pct: 98, basis: 'quota' },
    { tablespace_name: 'USERS', used_mb: 10, max_mb: 1000, used_pct: 1, basis: 'tablespace' },
    { tablespace_name: 'SEGS', used_mb: 50000, max_mb: null, used_pct: null, basis: 'segments' },   // size only: never an alert
  ], t);
  assert.deepEqual(out.map((a) => [a.key, a.sev]), [['dbops_health:space:DBOPS_DATA', 'warn'], ['dbops_health:space:DBOPS_IDX', 'crit']]);
  assert.match(out[0].msg, /of what it can grow to/); assert.match(out[1].msg, /of its quota/);
});

test('failing notification channels: latest result only, no address ever in the text', () => {
  const dests = new Map([[5, { id: 5, name: 'DBA room', active: true }], [6, { id: 6, name: 'Old hook', active: false }]]);
  const out = notifyAlerts([
    { channel: 'GCHAT', dest_id: 5, status: 'FAILED', error: 'HTTP 403: see https://chat.googleapis.com/v1/spaces/AAA/messages?key=SECRET', sent_at: ago(1) },
    { channel: 'EMAIL', dest_id: null, status: 'SENT', error: null, sent_at: ago(1) },
    { channel: 'WEBHOOK', dest_id: 6, status: 'FAILED', error: 'timeout', sent_at: ago(1) },        // switched off
    { channel: 'WEBHOOK', dest_id: 8, status: 'FAILED', error: 'timeout', sent_at: ago(1) },        // removed
    { channel: 'EMAIL', dest_id: null, status: 'FAILED', error: 'ECONNREFUSED', sent_at: ago(24 * 9) },   // a week old
  ], dests, NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].key, 'dbops_health:notify:gchat:5'); assert.equal(out[0].sev, 'warn');
  assert.match(out[0].msg, /Google Chat "DBA room" are failing: HTTP 403: see \[link\]/);
  assert.doesNotMatch(out[0].msg, /googleapis|SECRET|key=/);
  assert.equal(scrubText('a http://x.y/z?k=1 b'), 'a [link] b');
});

test('the hourly clean-up job: paused, late, failed', () => {
  assert.deepEqual(maintAlerts({ enabled: 'TRUE', last_start: ago(1), last_status: 'SUCCEEDED' }, { last_at: ago(1), failed: [] }, t, NOW), []);
  const paused = maintAlerts({ enabled: 'FALSE', last_start: ago(30) }, null, t, NOW)[0];
  assert.equal(paused.sev, 'info'); assert.match(paused.msg, /paused \(disabled\)/);
  const late = maintAlerts({ enabled: 'TRUE', last_start: ago(5), last_status: 'FAILED' }, null, t, NOW)[0];
  assert.equal(late.sev, 'warn'); assert.match(late.msg, /last ran 5 h ago; its last run failed/);
  const never = maintAlerts({ enabled: 'TRUE', last_start: null }, null, t, NOW)[0]; assert.match(never.msg, /never run/);
  const steps = maintAlerts(null, { last_at: ago(0.5), failed: [{ step: 'PURGE', table_name: 'MET_SERVER_RAW', message: 'ORA-01652 at https://x/y' }] }, t, NOW)[0];
  assert.match(steps.msg, /1 step failed \(PURGE MET_SERVER_RAW: ORA-01652 at \[link\]\)/);
  const oldLog = maintAlerts(null, { last_at: ago(7), failed: [] }, t, NOW)[0]; assert.match(oldLog.msg, /its log is 7 h old/);
  assert.equal(maintAlerts(null, { last_at: ago(7), failed: [] }, { ...t, dbops_job_late_h: 8 }, NOW).length, 0);
});

test('all together: kind dbops_health, category "DBOps itself", target OTHER', () => {
  const all = dbopsAlerts({ collectors: [{ key: 'os', label: 'OS', enabled: true, total: 1, reporting: 0 }], space: [], last: [], dests: new Map(),
    job: { enabled: 'TRUE', last_start: ago(9) }, log: null, t, now: NOW });
  assert.deepEqual(all.map((a) => a.key), ['dbops_health:collector:os', 'dbops_health:maint']);
  for (const a of all) { assert.equal(categoryOf(a.kind), 'dbops'); assert.equal(identify(a).entity_type, 'OTHER'); assert.equal(a.env, null); }
});
