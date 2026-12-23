// web/test/addresses.test.mjs — Batch 76 rev 2: the Gmail-style address field (RecipientInput). Run from hub/web: node --test test/addresses.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dst = join(mkdtempSync(join(tmpdir(), 'dbops-b76-')), 'addresses.mjs'); copyFileSync(fileURLToPath(new URL('../src/lib/addresses.js', import.meta.url)), dst);
const { isEmail, splitAddresses } = await import(pathToFileURL(dst).href);
test('a pasted list in any common shape becomes clean addresses', () => {
  assert.deepEqual(splitAddresses('Asha Mehta <Asha@Example.com>, ravi@example.com; meera@example.com\nmailto:neel@example.com'),
    ['asha@example.com', 'ravi@example.com', 'meera@example.com', 'neel@example.com']);
  assert.deepEqual(splitAddresses('a@x.com b@y.com'), ['a@x.com', 'b@y.com']);
  assert.deepEqual(splitAddresses(' , ;'), []);
});
test('address check matches the hub rule', () => {
  assert.equal(isEmail('asha@example.com'), true);
  for (const bad of ['bad-address', 'a@b', 'a b@x.com', 'x@y.com\r\nBcc: z@z.com', 'a@' + 'x'.repeat(260) + '.com']) assert.equal(isEmail(bad), false, bad);
});
