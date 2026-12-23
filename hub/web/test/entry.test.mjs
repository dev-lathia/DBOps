// web/test/entry.test.mjs — Brand 2: the entry moments. The speed guard (features/entry/cinePerf.js), the 404 rules and address trace
// (lib/routes.js), the art cut from the masters (entryArt.js), the cinematic background module (cineArt.js) and the CSS (entryStyle.js).
// Run from hub/web: node --test test/entry.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const tmp = mkdtempSync(join(tmpdir(), 'dbops-brand2-'));
const src = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const load = async (rel, name) => { const dst = join(tmp, name); copyFileSync(src(rel), dst); return import(pathToFileURL(dst).href); };
const P = await load('../src/features/entry/cinePerf.js', 'cinePerf.mjs');
const R = await load('../src/lib/routes.js', 'routes.mjs');
const A = (await load('../src/features/entry/entryArt.js', 'entryArt.mjs')).ENTRY_ART;
const C = await load('../src/features/entry/cineArt.js', 'cineArt.mjs');
const S = await load('../src/features/entry/entryStyle.js', 'entryStyle.mjs');
const B = await load('../src/design/brandArt.js', 'brandArt2.mjs');

test('speed guard: smooth frames keep the moving background; stutter or a slow first paint calms it; far too slow = plain', () => {
  const frames = (ms, n = 120) => Array(n).fill(ms);
  assert.equal(P.judge({ intervals: frames(16.7), firstPaintMs: 300 }).level, 'full');
  assert.equal(P.judge({ intervals: frames(33), firstPaintMs: 300 }).level, 'calm');                       // ~30 fps
  const spiky = frames(16.7).map((x, i) => (i % 8 === 0 ? 60 : x));                                        // 1 frame in 8 stutters
  assert.equal(P.judge({ intervals: spiky, firstPaintMs: 300 }).level, 'calm');
  assert.equal(P.judge({ intervals: frames(16.7), firstPaintMs: 1200 }).level, 'calm');
  assert.equal(P.judge({ intervals: frames(90), firstPaintMs: 300 }).level, 'plain');
  assert.equal(P.judge({ intervals: frames(16.7), firstPaintMs: 3000 }).level, 'plain');
  // the first frames (the first paint) are not counted as stutter
  assert.equal(P.judge({ intervals: [400, 200, 100, ...frames(16.7)], firstPaintMs: 300 }).level, 'full');
  assert.equal(P.judge({ intervals: [], firstPaintMs: 100 }).level, 'full');
  // a handful of frames over seconds (under 10 a second) is not "smooth": it is far too slow
  assert.equal(P.judge({ intervals: Array(6).fill(1000), firstPaintMs: 300 }).level, 'plain');
  assert.equal(P.judge({ intervals: Array(20).fill(120), firstPaintMs: 300 }).level, 'plain');
});

test('speed guard: what a browser starts with', () => {
  const now = 1e12;
  assert.equal(P.decide({ choice: 'plain', saved: null, reduced: false, cores: 8, now }), 'plain');
  assert.equal(P.decide({ choice: 'cine', saved: null, reduced: false, cores: 8, now }), 'full');
  assert.equal(P.decide({ choice: 'cine', saved: null, reduced: true, cores: 8, now }), 'calm');
  assert.equal(P.decide({ choice: 'cine', saved: null, reduced: false, cores: 2, now }), 'calm');
  assert.equal(P.decide({ choice: 'cine', saved: { level: 'calm', at: now - 1000 }, reduced: false, cores: 8, now }), 'calm');
  assert.equal(P.decide({ choice: 'cine', saved: { level: 'plain', at: now - 1000 }, reduced: false, cores: 8, now }), 'plain');
  assert.equal(P.decide({ choice: 'cine', saved: { level: 'plain', at: now - P.PERF_TTL - 1 }, reduced: false, cores: 8, now }), 'full');   // measured again after 30 days
  assert.equal(P.lower('full', 'calm'), 'calm'); assert.equal(P.lower('plain', 'calm'), 'plain'); assert.equal(P.lower('calm', 'full'), 'calm');
});

test('404: unknown addresses and tabs are not pages; every real page still is', () => {
  for (const p of ['/', '/servers', '/alerts', '/admin/users', '/admin/notifications', '/reports', '/db/10', '/db/10/tablespaces', '/pdb/101/sessions', '/server/3', '/server/3/cron', '/server/3/bucket'])
    assert.ok(R.isKnownPath(p), p);
  for (const p of ['/alrets', '/db/10/tablespacez', '/db/abc', '/server/3/crom', '/admin/userz', '/foo/bar', '/db/10/sessions/x'])
    assert.ok(!R.isKnownPath(p), p);
  // every tab the database page can show is a known tab (when a tab is added there, add it to DB_TABS)
  const detail = readFileSync(src('../src/features/database/DatabaseDetail.jsx'), 'utf8');
  const tabs = [...new Set([...detail.matchAll(/\bT\('([a-z_]+)'/g)].map((m) => m[1]))];
  assert.ok(tabs.length >= 15);
  for (const t of tabs) assert.ok(R.DB_TABS.includes(t), 'DB_TABS is missing ' + t);
  assert.equal(R.stateToPath('db-10', 'sessions'), '/db/10/sessions');
});

test('404: the address trace lights the parts that exist, fails the first that does not, and offers the closest page', () => {
  const servers = [{ id: 3, hostname: 'appsrv03', databases: [{ id: 10, name: 'APPDB9', pdbs: [] }, { id: 11, name: 'HRPROD', pdbs: [{ id: 101, name: 'HRPDB1' }] }] }];
  const st = (t) => t.parts.map((p) => p.state[0]).join('');
  let t = R.traceAddress('/db/10/tablespacez', servers);
  assert.equal(st(t), 'oob'); assert.equal(t.parts[1].note, 'APPDB9'); assert.deepEqual(t.closest, { path: '/db/10/tablespaces', label: 'Tablespaces' }); assert.equal(t.gone, null);
  t = R.traceAddress('/alrets', servers); assert.equal(st(t), 'b'); assert.equal(t.closest.path, '/alerts');
  t = R.traceAddress('/db/99/sessions', servers); assert.equal(st(t), 'obs'); assert.equal(t.closest, null); assert.equal(t.gone, 'database');
  t = R.traceAddress('/pdb/101/sesions', servers); assert.equal(t.parts[1].note, 'HRPROD › HRPDB1'); assert.equal(t.closest.path, '/pdb/101/sessions');
  t = R.traceAddress('/server/3/crom', servers); assert.equal(st(t), 'oob'); assert.equal(t.parts[1].note, 'appsrv03'); assert.equal(t.closest.path, '/server/3/cron');
  t = R.traceAddress('/server/8', servers); assert.equal(t.gone, 'server');
  t = R.traceAddress('/admin/userz', servers); assert.equal(st(t), 'ob'); assert.equal(t.closest.path, '/admin/users');
  t = R.traceAddress('/alerts/extra', servers); assert.equal(st(t), 'ob'); assert.equal(t.closest.path, '/alerts');
  t = R.traceAddress('/db/10/sessions/x', servers); assert.equal(st(t), 'ooob'); assert.equal(t.closest.path, '/db/10/sessions');
  t = R.traceAddress('/completely-unrelated-thing', servers); assert.equal(t.closest, null);
  t = R.traceAddress('/db/10/tablespacez', null); assert.equal(st(t), 'oob');          // registry unreadable: ids taken on trust
  assert.equal(R.nearest('sesions', R.DB_TABS), 'sessions'); assert.equal(R.nearest('xyz', ['alerts']), null);
});

test('the symbol is split from the master: four bars (the top one keeps the dot cut-out), the light sits in the dot', () => {
  assert.equal(A.barD.length, 4);
  assert.equal((A.barD[0].match(/M/g) || []).length, 2, 'b1 = the top block + its hole');
  assert.ok(A.barD.slice(1).every((d) => (d.match(/M/g) || []).length === 1));
  const [x, y, s] = A.inLockup; assert.ok(Math.abs(s - 0.2063) < 0.001 && x > 40 && x < 50 && y > 795 && y < 805);
  assert.equal(A.trail.length, 3); assert.equal(A.led.length, 3);
  assert.ok(B.LOCKUP.text.includes(A.ring), 'the 404 O is the wordmark\'s real power O');
  assert.deepEqual(A.power, B.LOCKUP.power, '... with its real power bar');
});

test('the cinematic background module: one SVG string, ids unique per copy, nothing touches the page on import', () => {
  const a = C.cineSvg('xa1'), b = C.cineSvg('xb2');
  assert.ok(a.startsWith('<svg') && a.trim().endsWith('</svg>') && a.length > 50000);
  const ids = [...a.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]).filter((id) => id !== 'n');      // 'n' lives inside the fog's own data-URI picture
  assert.ok(ids.length > 10 && ids.every((id) => id.startsWith('xa1')), 'every id carries the prefix');
  assert.ok(!b.includes('xa1'));
  const code = readFileSync(src('../src/features/entry/cineArt.js'), 'utf8');
  assert.ok(!/document\.|window\./.test(code));
});

test('entry CSS: every animation it names is defined, everything is dx- scoped, and reduced motion is covered', () => {
  const css = S.ENTRY_CSS;
  const defined = new Set([...css.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/animation:\s*([^;}]+)/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim().split(/\s+/)[0])).filter((n) => n && n !== 'none'));
  for (const n of used) assert.ok(defined.has(n), 'missing @keyframes ' + n);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '').replace(/@import[^;]+;/, '').replace(/@media[^{]+\{/g, '');
  const selectors = [...rules.matchAll(/(^|\})\s*([^{}@]+)\{/g)].flatMap((m) => m[2].split(',')).map((x) => x.trim()).filter(Boolean);
  assert.ok(selectors.length > 80);
  for (const sel of selectors) assert.ok(sel.startsWith('.dx-'), 'not scoped: ' + sel);
  for (const k of ['.dx-reduced .dx-cine', '.dx-reduced .dx-boot', '.dx-reduced .dx-power', '.dx-reduced .dx-seek', '.dx-reduced .dx-olit', '.dx-cine.dx-calm']) assert.ok(css.includes(k), k);
});

test('App wiring: the 0.4 s rule, Power on only after signing in, the stage shared by login and Power on', () => {
  const app = readFileSync(src('../src/App.jsx'), 'utf8');
  assert.ok(/const BOOT_AFTER_MS = 400;/.test(app));
  assert.ok(/handleLogin[\s\S]{0,200}setEntry\('power'\)/.test(app), 'Power on starts from handleLogin only');
  assert.equal((app.match(/setEntry\('power'\)/g) || []).length, 1);
  assert.ok(/<Backdrop choice=\{choice\} \/>\s*\{user === null && <LoginPage/.test(app), 'one Backdrop for login and Power on');
  const login = readFileSync(src('../src/LoginPage.jsx'), 'utf8');
  assert.ok(!/<header|<footer/.test(login), 'the login page has no header or footer');
});
