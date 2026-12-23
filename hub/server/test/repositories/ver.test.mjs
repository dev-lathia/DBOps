// Unit tests for db/repositories/ver.js (Batch 67). Run: node --test test/repositories/ver.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/ver.js';
import * as SQL from '../../db/sql/ver.js';

test('schemaVersionRows maps rows and the migration number', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SCHEMA_VERSION_ROWS, [['042_atp_packs.sql', 'BASELINE', '2026-12-03T10:00:00'], ['047_alert_lifecycle.sql', 'APPLIED', '2026-12-03T11:00:00'], ['043_dbops_schema_version.sql', 'APPLIED', null]]]])));
  const rows = await repo.schemaVersionRows(c);
  assert.equal(c.calls.length, 1); assert.equal(c.calls[0].sql, SQL.SCHEMA_VERSION_ROWS);
  assert.deepEqual(rows[0], { file: '042_atp_packs.sql', number: '042', kind: 'BASELINE', applied_at: '2026-12-03T10:00:00' });
  assert.equal(rows[2].applied_at, null);
  assert.equal(repo.newestNumber(rows), '047');
});
test('newestNumber is null for nothing recorded and ignores odd names', () => {
  assert.equal(repo.newestNumber([]), null);
  assert.equal(repo.newestNumber([{ number: null }, { number: '021' }]), '021');
});
