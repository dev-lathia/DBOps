// web/test/oraIgnore.test.mjs — Batch 78b: the ORA ignore-list editor's rules in the browser (lib/oraIgnore.js). Run from hub/web: node --test test/oraIgnore.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dst = join(mkdtempSync(join(tmpdir(), 'dbops-b78b-')), 'oraIgnore.mjs'); copyFileSync(fileURLToPath(new URL('../src/lib/oraIgnore.js', import.meta.url)), dst);
const L = await import(pathToFileURL(dst).href);
const R = (code, role, enabled = true, info = null) => ({ code, role, enabled, info });

test('a typed code is read the way people type it; anything else gets a sentence', () => {
  for (const t of ['ORA-12008', 'ora-12008', ' ora 12008 ', 'ORA12008', 'ora_12008']) assert.deepEqual(L.readCode(t), { code: 'ORA-12008' }, t);
  assert.deepEqual(L.readCode('tns-12535'), { code: 'TNS-12535' });
  assert.deepEqual(L.readCode('ORA-0'), { code: 'ORA-0' });
  for (const t of ['', 'ORA-', 'ORA-1234567', 'XYZ-1', "ORA-1' OR 1=1"]) assert.ok(L.readCode(t).error, t);
  assert.equal(L.cleanNote('  two\nlines\t '), 'two lines');
  assert.equal(L.cleanNote('   '), null);
  assert.equal(L.cleanNote('x'.repeat(300)).length, 200);
});

test('pending changes: the last change to a rule wins and can be undone', () => {
  let l = L.pushChange([], { op: 'set', code: 'ORA-1', role: 'COMMON', enabled: true, info: null });
  l = L.pushChange(l, { op: 'del', code: 'ORA-1', role: 'COMMON' });
  l = L.pushChange(l, { op: 'set', code: 'ORA-1', role: 'STANDBY', enabled: false, info: null });
  assert.deepEqual(l.map((x) => x.op + ' ' + L.ruleKey(x)), ['del ORA-1|COMMON', 'set ORA-1|STANDBY']);
  assert.deepEqual(L.dropChange(l, 'ORA-1|COMMON').map(L.ruleKey), ['ORA-1|STANDBY']);
});

test('rows show what will happen, and each database gets an honest summary', () => {
  const rules = [R('ORA-12008', 'COMMON'), R('ORA-0', 'STANDBY', true, 'standby noise')];
  const changes = [{ op: 'set', code: 'ORA-12008', role: 'COMMON', enabled: false, info: null }, { op: 'del', code: 'ORA-0', role: 'STANDBY' }, { op: 'set', code: 'TNS-12535', role: 'COMMON', enabled: true, info: null }];
  assert.equal(L.rowState(rules[0], changes).state, 'changed'); assert.equal(L.rowState(rules[0], changes).rule.enabled, false);
  assert.equal(L.rowState(rules[1], changes).state, 'removed');
  assert.equal(L.rowState(R('ORA-1', 'COMMON'), changes).state, 'same');
  assert.equal(L.summarize(changes, rules).text, '1 added, 1 changed, 1 removed');
  assert.equal(L.summarize(changes, []).text, '2 added');
  assert.equal(L.summarize([{ op: 'del', code: 'ORA-9', role: 'COMMON' }], rules).text, 'already the same');
  assert.deepEqual(L.applyChanges(rules, changes).map((r) => L.ruleKey(r) + (r.enabled ? '' : ' off')), ['ORA-12008|COMMON off', 'TNS-12535|COMMON']);
});

test('"make the same as" = the source\'s list exactly (state and note included)', () => {
  const src = [R('ORA-12008', 'COMMON'), R('ORA-2396', 'PRIMARY', false, 'job noise')];
  const tgt = [R('ORA-12008', 'COMMON', false), R('ORA-0', 'STANDBY')];
  const d = L.diffToMatch(src, tgt);
  assert.deepEqual(L.applyChanges(tgt, d), L.sortRules(src));
  assert.deepEqual(L.diffToMatch(src, src), []);
});

test('PROD asks for its name, or PROD when several are chosen', () => {
  assert.equal(L.prodWord([{ name: 'APPDB4', env: 'TEST' }]), null);
  assert.equal(L.prodWord([{ name: 'APPDB1', env: 'PROD' }]), 'APPDB1');
  assert.equal(L.prodWord([{ name: 'APPDB1', env: 'PROD' }, { name: 'APPDB2', env: 'PROD' }]), 'PROD');
});
