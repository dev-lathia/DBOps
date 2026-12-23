// Unit tests for config/retentionRules.js (Batch 71). Run: node --test test/alerts/retention.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRetentionChanges } from '../../config/retentionRules.js';

const cur = [{ table: 'MET_DB_RAW', action: 'PURGE', keep_days: 14, active: true }, { table: 'AUDIT_EVENTS', action: 'PURGE', keep_days: 730, active: true }];
test('a valid change passes', () => {
  const v = validateRetentionChanges([{ table: 'met_db_raw', action: 'purge', keep_days: 30 }], cur);
  assert.equal(v.ok, true); assert.deepEqual(v.changes, [{ table: 'MET_DB_RAW', action: 'PURGE', keep_days: 30, active: true }]);
});
test('unknown rule, bad days, floors and switching off evidence are refused', () => {
  assert.equal(validateRetentionChanges([{ table: 'NOPE', action: 'PURGE', keep_days: 5 }], cur).ok, false);
  assert.equal(validateRetentionChanges([{ table: 'MET_DB_RAW', action: 'PURGE', keep_days: 0 }], cur).ok, false);
  assert.equal(validateRetentionChanges([{ table: 'MET_DB_RAW', action: 'PURGE', keep_days: 1.5 }], cur).ok, false);
  assert.equal(validateRetentionChanges([{ table: 'AUDIT_EVENTS', action: 'PURGE', keep_days: 100 }], cur).ok, false);
  assert.equal(validateRetentionChanges([{ table: 'AUDIT_EVENTS', action: 'PURGE', keep_days: 800, active: false }], cur).ok, false);
  assert.equal(validateRetentionChanges([], cur).ok, false);
});
