// Unit tests for lib/dgChecks.js (Batch 72). Run: node --test test/alerts/dgChecks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffMembers, groupChecks, membersFromRead, readiness } from '../../lib/dgChecks.js';

const byU = { PRODDB: { id: 10 }, PRODDB_DR: { id: 11 } };
test('membersFromRead: own role from V$DATABASE, others from V$DATAGUARD_CONFIG, unregistered kept', () => {
  const m = membersFromRead({ facts: { db_unique_name: 'proddb_dr', role: 'PHYSICAL STANDBY', primary_db_unique_name: 'PRODDB' },
    dg_config: [{ db_unique_name: 'PRODDB', parent: 'NONE', dest_role: 'PRIMARY' }, { db_unique_name: 'PRODDB_DR', parent: 'PRODDB', dest_role: 'PHYSICAL STANDBY' }, { db_unique_name: 'PRODDB_FAR', parent: 'PRODDB_DR', dest_role: 'PHYSICAL STANDBY' }] }, byU);
  const by = Object.fromEntries(m.map((x) => [x.db_unique_name, x]));
  assert.equal(by.PRODDB_DR.self, true); assert.equal(by.PRODDB_DR.database_id, 11); assert.equal(by.PRODDB.parent, null);
  assert.equal(by.PRODDB_FAR.database_id, null); assert.equal(by.PRODDB_FAR.parent, 'PRODDB_DR');
});
test('membersFromRead: older version (names only) still links the standby to its primary', () => {
  const m = membersFromRead({ facts: { db_unique_name: 'B', role: 'PHYSICAL STANDBY', primary_db_unique_name: 'A' }, dg_config: [] }, { A: { id: 1 } });
  assert.deepEqual(m.map((x) => x.db_unique_name).sort(), ['A', 'B']); assert.equal(m.find((x) => x.db_unique_name === 'A').role, 'PRIMARY');
});
test('diffMembers: a role change only counts when a member reports it for itself', () => {
  const stored = [{ db_unique_name: 'A', role: 'PRIMARY' }, { db_unique_name: 'B', role: 'PHYSICAL STANDBY' }];
  const d = diffMembers(stored, [{ db_unique_name: 'B', role: 'PRIMARY', self: true }, { db_unique_name: 'A', role: 'PHYSICAL STANDBY', self: false }, { db_unique_name: 'C', role: null, self: false }]);
  assert.equal(d.changes.length, 1); assert.equal(d.changes[0].old_role, 'PHYSICAL STANDBY'); assert.deepEqual(d.added.map((x) => x.db_unique_name), ['C']);
});
test('groupChecks: two primaries, unregistered member, unmonitored primary', () => {
  const c = groupChecks([{ db_unique_name: 'A', role: 'PRIMARY', database_id: 1 }, { db_unique_name: 'B', role: 'PRIMARY', database_id: 2 },
    { db_unique_name: 'C', role: 'PHYSICAL STANDBY', database_id: null, parent: 'X' }]);
  assert.ok(c.some((x) => x.kind === 'two_primaries' && x.level === 'crit'));
  assert.ok(c.some((x) => x.kind === 'unregistered' && x.member === 'C'));
  assert.ok(c.some((x) => x.kind === 'primary_unmonitored' && x.member === 'C'));
  assert.equal(groupChecks([{ db_unique_name: 'A', role: 'PRIMARY', database_id: 1 }, { db_unique_name: 'B', role: 'PHYSICAL STANDBY', database_id: 2, parent: 'A' }]).length, 0);
});
test('readiness: ready, not ready, unknown', () => {
  const p = { facts: { switchover_status: 'TO STANDBY', force_logging: 'YES' } };
  const good = { name: 'B', facts: { switchover_status: 'NOT ALLOWED', flashback_on: 'YES' }, apply_lag_s: 2, apply_gap: 0, mrp_state: 'applying', redo_logs: [{ thread: 1, online_groups: 3, standby_logs: 4 }] };
  const r1 = readiness(p, { ...good, facts: { ...good.facts, switchover_status: 'TO PRIMARY' } });
  assert.equal(r1.verdict, 'ready');
  const r2 = readiness(p, { ...good, redo_logs: [{ thread: 1, online_groups: 3, standby_logs: 3 }], apply_lag_s: 900 });
  assert.equal(r2.verdict, 'not_ready'); assert.equal(r2.items.find((i) => i.check.startsWith('Apply lag')).ok, false);
  const r3 = readiness({ facts: {} }, { name: 'B', facts: {} });
  assert.equal(r3.verdict, 'unknown');
});
