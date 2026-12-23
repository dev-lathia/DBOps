// Layering guard (code reform D3c3 complete, Batch 59). Run: node --test test/repositories/layering.test.mjs
// Only db/repositories/ may import the SQL catalogue (db/sql/). Services, routes and the rest of the hub go through a
// repository. This test reads the hub's .js files (no database, nothing is run) and fails on a catalogue import outside db/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return ['node_modules', 'test', 'db'].includes(e.name) && d === SRV ? [] : walk(p);
  return e.name.endsWith('.js') ? [p] : [];
});

test('no SQL catalogue import outside db/ (services, routes, auth … use a repository)', () => {
  const bad = [];
  for (const f of walk(SRV)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/from\s+['"]([^'"]*db\/sql\/[^'"]+)['"]/g)) bad.push(path.relative(SRV, f) + ' imports ' + m[1]);
  }
  assert.deepEqual(bad, []);
});
test('repositories import only the catalogue (and the driver for bind types), never a service', () => {
  const dir = path.join(SRV, 'db', 'repositories');
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) if (!/^\.\.\/sql\/[a-z]+\.js$/.test(m[1]) && m[1] !== 'oracledb') bad.push(f + ' imports ' + m[1]);
  }
  assert.deepEqual(bad, []);
});
