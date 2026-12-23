// Unit tests for lib/maintenance.js (Batch 75). Run: node --test test/alerts/maintenance.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeFor, covers, occurrences, overrun, plannedSpan, validateWindow } from '../../lib/maintenance.js';

const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);
const once = { id: 1, scope_type: 'DATABASE', scope_id: 10, reason: 'OS patch', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 3), recur: 'NONE' };
const weekly = { id: 2, scope_type: 'SERVER', scope_id: 4, reason: 'weekly reboot', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 2), recur: 'WEEKLY', recur_days: 'SUN' };   // 6 Dec 2026 is a Sunday
test('occurrences: one-off, weekly, ended early', () => {
  assert.equal(occurrences(once, L(2026, 12, 1, 0), L(2026, 12, 31, 0)).length, 1);
  const w = occurrences(weekly, L(2026, 12, 1, 0), L(2026, 12, 31, 0));
  assert.deepEqual(w.map((o) => o.start.getDate()), [6, 13, 20, 27]);
  assert.equal(occurrences({ ...weekly, ended_at: L(2026, 12, 14, 0) }, L(2026, 12, 1, 0), L(2026, 12, 31, 0)).length, 2);
  assert.equal(occurrences({ ...once, ended_at: L(2026, 12, 6, 2) }, L(2026, 12, 1, 0), L(2026, 12, 31, 0))[0].end.getHours(), 2);
});
test('covers and activeFor', () => {
  assert.equal(covers(weekly, { db_id: 10, server_id: 4 }), true);
  assert.equal(covers({ scope_type: 'ENVIRONMENT', environment: 'test' }, { env: 'TEST' }), true);
  assert.equal(activeFor([once, weekly], { db_id: 10, server_id: 9 }, L(2026, 12, 6, 2)).id, 1);
  assert.equal(activeFor([once, weekly], { db_id: 11, server_id: 4 }, L(2026, 12, 13, 1, 30)).id, 2);
  assert.equal(activeFor([once, weekly], { db_id: 11, server_id: 4 }, L(2026, 12, 13, 2, 30)), null);
});
test('plannedSpan: mostly inside counts; mostly outside does not', () => {
  assert.equal(plannedSpan([once], { db_id: 10 }, L(2026, 12, 6, 1, 10), L(2026, 12, 6, 3, 20)).id, 1);
  assert.equal(plannedSpan([once], { db_id: 10 }, L(2026, 12, 5, 22), L(2026, 12, 6, 1, 30)), null);
});
test('overrun: ended more than 5 min ago, within 24 h', () => {
  assert.equal(overrun([once], { db_id: 10 }, L(2026, 12, 6, 3, 2)), null);
  assert.equal(overrun([once], { db_id: 10 }, L(2026, 12, 6, 3, 10)).id, 1);
});
test('validateWindow', () => {
  const now = L(2026, 12, 3, 10);
  assert.equal(validateWindow({ scope_type: 'DATABASE', scope_id: 10, reason: 'patch', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 3) }, now).ok, true);
  assert.equal(validateWindow({ scope_type: 'DATABASE', scope_id: 10, reason: '', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 3) }, now).ok, false);
  assert.equal(validateWindow({ scope_type: 'SERVER', scope_id: 4, reason: 'r', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 2), recur: 'WEEKLY' }, now).ok, false);
  assert.equal(validateWindow({ scope_type: 'ENVIRONMENT', environment: 'test', reason: 'r', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 2), recur: 'WEEKLY', recur_days: 'sun' }, now).w.recur_days, 'SUN');
  assert.equal(validateWindow({ scope_type: 'DATABASE', scope_id: 10, reason: 'r', starts_at: L(2026, 12, 1, 1), ends_at: L(2026, 12, 1, 2) }, now).ok, false, 'already over');
});
test('a tentative window changes nothing until it is confirmed', () => {
  const t = { ...once, status: 'TENTATIVE' };
  assert.equal(activeFor([t], { db_id: 10 }, L(2026, 12, 6, 2)), null);
  assert.equal(plannedSpan([t], { db_id: 10 }, L(2026, 12, 6, 1, 10), L(2026, 12, 6, 2, 50)), null);
  assert.equal(activeFor([{ ...t, status: 'CONFIRMED' }], { db_id: 10 }, L(2026, 12, 6, 2)).id, 1);
  assert.equal(validateWindow({ scope_type: 'DATABASE', scope_id: 10, reason: 'patch?', starts_at: L(2026, 12, 6, 1), ends_at: L(2026, 12, 6, 3), status: 'tentative' }, L(2026, 12, 3, 10)).w.status, 'TENTATIVE');
});
