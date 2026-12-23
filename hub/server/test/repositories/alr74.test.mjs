// Unit tests for the Batch 74 additions to db/repositories/alr.js. Run: node --test test/repositories/alr74.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/alr.js';
import * as SQL from '../../db/sql/alr.js';

const T = new Date('2026-12-03T03:02:00Z');
const base = [7, 'outage_review:db:10:5', 'outage_review', 'warn', 'warn', 'DATABASE', 10, 'APPDB3', 'h1', 'PROD', 'Unplanned outage', T, T, null, null, null, 0];
test('openWorkflow and alertById map the workflow columns', async () => {
  const c = fakeConn(rowsFor(new Map([
    [SQL.SELECT_WORKFLOW_OPEN, [[7, 'B', 'axar', T, 'ravi', null, null, null, null], [8, null, null, null, null, T, 'warn', null, null]]],
    [SQL.SELECT_ALERT_BY_ID, [[...base, 'B', 'axar', T, 'ravi', null, null, null, null]]]])));
  const m = await repo.openWorkflow(c);
  assert.equal(m.get(7).alert_class, 'B'); assert.equal(m.get(7).ack_by, 'axar'); assert.equal(m.get(8).alert_class, 'A'); assert.equal(m.get(8).snooze_sev, 'warn');
  const a = await repo.alertById(c, 7);
  assert.equal(a.key, 'outage_review:db:10:5'); assert.equal(a.alert_class, 'B'); assert.equal(a.assigned_to, 'ravi'); assert.equal(a.first_seen, T.toISOString());
});
test('actions bind what they should', async () => {
  const c = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.ack(c, 7, 'axar'), 1);
  assert.equal(await repo.snooze(c, 7, 240), 1);
  assert.equal(await repo.closeEvent(c, 7, 'axar', 'expected'), 1);
  await repo.addEvent(c, 7, 'axar', 'review', 'cause: os patch');
  await repo.insertReview(c, { key: 'outage_review:db:10:5', entity_type: 'DATABASE', entity_id: 10, source: 'APPDB3', host: 'h1', env: 'PROD', msg: 'm' });
  assert.deepEqual(c.calls[0].binds, { u: 'axar', id: 7 }); assert.deepEqual(c.calls[1].binds, { m: 240, id: 7 });
  assert.deepEqual(c.calls[2].binds, { u: 'axar', r: 'expected', id: 7 });
  assert.equal(c.calls[3].sql, SQL.INSERT_ALERT_EVENT); assert.deepEqual(c.calls[3].binds, { id: 7, u: 'axar', a: 'review', t: 'cause: os patch' });
  assert.equal(c.calls[4].binds.k, 'outage_review:db:10:5');
});
