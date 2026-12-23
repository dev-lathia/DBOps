// Unit tests for db/repositories/rpt.js (Batch 77). Run: node --test test/repositories/rpt.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/rpt.js';
import * as SQL from '../../db/sql/rpt.js';

const T = new Date('2026-12-02T03:00:00Z');

test('alerts in a period: both binds, rows mapped like alr.js', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.ALERTS_IN_PERIOD, [[5, 'k', 'db_down', 'crit', 'crit', 'DATABASE', 12, 'APPDB3', 'db-srv-03', 'PROD', 'Database is DOWN', T, T, null, null, null, 2]]]])));
  const a = (await repo.alertsInPeriod(c, 15))[0];
  assert.deepEqual(c.calls[0].binds, { d: 15, d2: 15 });
  assert.equal(a.id, 5); assert.equal(a.entity_id, 12); assert.equal(a.env, 'PROD'); assert.equal(a.first_seen, T.toISOString()); assert.equal(a.resolved_at, null); assert.equal(a.reopen_count, 2);
});
test('workflow map, transitions, rman jobs, registry changes', async () => {
  const c = fakeConn(rowsFor(new Map([
    [SQL.ALERT_WORKFLOW_IN_PERIOD, [[5, 'B', 'asha', null], [6, null, null, 'expected']]],
    [SQL.TRANSITIONS_IN_PERIOD, [['DATABASE', 12, 'APPDB3', 'OPEN', 'DOWN', null, T]]],
    [SQL.RMAN_JOBS_IN_PERIOD, [[12, 'FAILED', 2, T]]],
    [SQL.REGISTRY_CHANGES_IN_PERIOD, [[T, 'database_added', 'DATABASE', 14, 'CRMDB', 'asha']]],
  ])));
  const wf = await repo.workflowInPeriod(c, 2); assert.equal(wf.get(5).alert_class, 'B'); assert.equal(wf.get(6).alert_class, 'A');
  assert.deepEqual(await repo.transitionsInPeriod(c, 1), [{ entity_type: 'DATABASE', entity_id: 12, name: 'APPDB3', from: 'OPEN', to: 'DOWN', detail: null, at: T.toISOString() }]);
  assert.deepEqual(await repo.rmanJobsInPeriod(c, 7), [{ db_id: 12, status: 'FAILED', count: 2, last_at: T.toISOString() }]);
  assert.equal((await repo.registryChangesInPeriod(c, 7))[0].label, 'CRMDB');
});
test('statements are read-only and bound (no string building)', () => {
  for (const [k, v] of Object.entries(SQL)) { assert.match(v, /^SELECT /, k); assert.ok(!/\$\{/.test(v), k); assert.match(v, /:d\b/, k); }
});
