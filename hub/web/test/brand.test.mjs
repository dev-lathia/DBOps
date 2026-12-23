// web/test/brand.test.mjs — Brand 1: the logo drawing (design/brandArt.js, generated from references/brand) and the status rules
// (lib/brandStatus.js). Run from hub/web: node --test test/brand.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const tmp = mkdtempSync(join(tmpdir(), 'dbops-brand1-'));
const load = async (rel, name) => { const dst = join(tmp, name); copyFileSync(fileURLToPath(new URL(rel, import.meta.url)), dst); return import(pathToFileURL(dst).href); };
const A = await load('../src/design/brandArt.js', 'brandArt.mjs');
const S = await load('../src/lib/brandStatus.js', 'brandStatus.mjs');

test('the tone follows the worst open alert; the title and badge count both kinds', () => {
  assert.equal(S.brandTone(0, 0), 'brand'); assert.equal(S.brandTone(0, 3), 'warn'); assert.equal(S.brandTone(1, 3), 'crit');
  assert.equal(S.brandTone(undefined, null), 'brand');
  assert.equal(S.openCount(1, 3), 4); assert.equal(S.openCount(-1, 'x'), 0);
  assert.equal(S.titleWithCount('Overview · DBOps', 0), 'Overview · DBOps');
  assert.equal(S.titleWithCount('Overview · DBOps', 2), '(2) Overview · DBOps');
  assert.equal(S.titleWithCount('DBOps', 250), '(99+) DBOps');
});

test('critical is the user\'s red master, and its icon swaps the play triangle for a stop square', () => {
  assert.deepEqual(A.TONES.crit.a, ['#FFF0D0', '#FF6B4A', '#E6002A', '#C4001A']);
  assert.deepEqual(A.TONES.brand.a, ['#FEFFC4', '#BAFC6E', '#22D146', '#00AE45']);
  const ok = A.faviconSvg('brand'), crit = A.faviconSvg('crit'), warn = A.faviconSvg('warn');
  assert.ok(ok.includes(A.SYMBOL.triangle) && !ok.includes('<rect'));
  assert.ok(!crit.includes(A.SYMBOL.triangle) && crit.includes('<rect') && crit.includes('#E6002A'));
  assert.ok(warn.includes('#F5B53D') && warn.includes(A.SYMBOL.triangle));
});

test('the tab icon has no dot hole (one pixel at 16 px); the in-app symbol keeps the cut-out', () => {
  const ok = A.faviconSvg('brand');
  assert.ok(ok.includes(A.SYMBOL.barsSolid) && !ok.includes(A.SYMBOL.bars));
  assert.equal((A.SYMBOL.bars.match(/M/g) || []).length, 5);        // 4 bars + the hole
  assert.equal((A.SYMBOL.barsSolid.match(/M/g) || []).length, 4);
  assert.ok(ok.includes('prefers-color-scheme: light'));               // deeper pale stops on a light tab strip
});

test('the lockup is the master\'s real extent and the public files point at real icons', () => {
  assert.equal(A.LOCKUP.text.length, 5);
  assert.ok(A.LOCKUP.aspect > 5 && A.LOCKUP.aspect < 5.4);
  const m = JSON.parse(readFileSync(fileURLToPath(new URL('../public/manifest.webmanifest', import.meta.url)), 'utf8'));
  assert.equal(m.short_name, 'DBOps'); assert.equal(m.display, 'standalone');
  assert.deepEqual(m.icons.map((i) => i.purpose || 'any').sort(), ['any', 'any', 'any', 'maskable']);
  for (const i of m.icons) {
    const b = readFileSync(fileURLToPath(new URL('../public' + i.src, import.meta.url)));
    if (i.type === 'image/png') {
      assert.equal(b.subarray(1, 4).toString(), 'PNG', i.src);
      const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)]; assert.equal(w + 'x' + h, i.sizes, i.src);
    }
  }
  const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
  for (const f of ['/favicon.svg', '/favicon.ico', '/apple-touch-icon.png', '/manifest.webmanifest']) assert.ok(html.includes(f), f);
});
