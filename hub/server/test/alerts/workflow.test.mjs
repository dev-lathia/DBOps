// Unit tests for lib/alertWorkflow.js (Batch 74). Run: node --test test/alerts/workflow.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSnoozed, outageReview, snoozeBroken, snoozeMinutes, validateAction } from '../../lib/alertWorkflow.js';

test('snooze choices', () => {
  assert.equal(snoozeMinutes('1h'), 60); assert.equal(snoozeMinutes('4h'), 240); assert.equal(snoozeMinutes('2d'), null);
  const now = new Date(2026, 11, 3, 22, 0, 0); assert.equal(snoozeMinutes('tomorrow', now), 600);   // 22:00 -> 08:00 next day
});
test('a snoozed alert comes back when it gets worse', () => {
  assert.equal(snoozeBroken('warn', 'crit'), true); assert.equal(snoozeBroken('warn', 'warn'), false); assert.equal(snoozeBroken('crit', 'warn'), false); assert.equal(snoozeBroken(null, 'crit'), false);
  assert.equal(isSnoozed({ snoozed_until: new Date(Date.now() + 60000).toISOString() }), true); assert.equal(isSnoozed({ snoozed_until: null }), false);
});
test('validateAction', () => {
  const a = { alert_class: 'A', kind: 'tablespace' }, b = { alert_class: 'B', kind: 'outage_review' };
  assert.equal(validateAction('ack', {}, a).ok, true);
  assert.equal(validateAction('note', { text: '  ' }, a).ok, false);
  assert.equal(validateAction('assign', { to: 'axar' }, a).to, 'axar');
  assert.equal(validateAction('assign', { to: 'bad name;' }, a).ok, false);
  assert.equal(validateAction('snooze', { for: '4h' }, a).minutes, 240);
  assert.equal(validateAction('close', { reason: 'fixed' }, a).status, 409, 'class A closes by itself');
  assert.equal(validateAction('close', { reason: 'fixed' }, b).ok, false, 'an outage review needs a cause or a note');
  const ok = validateAction('close', { reason: 'expected', cause: 'os_patch', text: 'monthly patch' }, b);
  assert.equal(ok.ok, true); assert.equal(ok.text, 'cause: os patch — monthly patch');
  assert.equal(validateAction('ack', {}, { ...a, resolved_at: '2026-12-03T00:00:00Z' }).status, 409);
  assert.equal(validateAction('drop', {}, a).ok, false);
});
test('outageReview: only for a database-down alert', () => {
  const now = new Date(2026, 11, 3, 3, 7, 0);
  const r = outageReview({ id: 5, kind: 'db_down', entity_type: 'DATABASE', entity_id: 10, source: 'APPDB3', host: 'h', env: 'PROD', first_seen: new Date(2026, 11, 3, 3, 2, 0).toISOString() }, now);
  assert.equal(r.key, 'outage_review:db:10:5'); assert.match(r.msg, /03-12 03:02–03:07 \(5 min\)/);
  assert.equal(outageReview({ id: 6, kind: 'tablespace', entity_type: 'DATABASE', entity_id: 10 }, now), null);
});
