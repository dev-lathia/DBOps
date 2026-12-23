// web/test/motion.test.mjs — Brand 3: motion inside the app. The hub link and live-read store (lib/hubLink.js), the fetch wrapper's
// reporting (lib/api.js), the motion CSS (design/motionStyle.js), and source checks: no spinner left anywhere, the sidebar uses the
// status icons, charts follow reduced motion, the entry moments follow Profile › Reduce motion.
// Run from hub/web: node --test test/motion.test.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const tmp = mkdtempSync(join(tmpdir(), 'dbops-brand3-'));
const src = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel) => readFileSync(src(rel), 'utf8');
copyFileSync(src('../src/lib/hubLink.js'), join(tmp, 'hubLink.mjs'));
writeFileSync(join(tmp, 'api.mjs'), read('../src/lib/api.js').replace("from './hubLink'", "from './hubLink.mjs'"));
copyFileSync(src('../src/design/motionStyle.js'), join(tmp, 'motionStyle.mjs'));
copyFileSync(src('../src/design/brandArt.js'), join(tmp, 'brandArt3.mjs'));
const H = await import(pathToFileURL(join(tmp, 'hubLink.mjs')).href);
const M = await import(pathToFileURL(join(tmp, 'motionStyle.mjs')).href);
const B = await import(pathToFileURL(join(tmp, 'brandArt3.mjs')).href);
const flush = () => new Promise((r) => setImmediate(r));

test('hub link: which failures mean "the hub is unreachable", and the retry rhythm', () => {
  assert.equal(H.isLinkFailure({ error: new TypeError('Failed to fetch') }), true);
  assert.equal(H.isLinkFailure({ error: new Error('NetworkError when attempting to fetch resource.') }), true);
  for (const s of [502, 503, 504]) assert.equal(H.isLinkFailure({ status: s }), true, String(s));
  for (const s of [200, 400, 401, 403, 404, 409, 500]) assert.equal(H.isLinkFailure({ status: s }), false, String(s));   // the hub answered
  const abort = new Error('aborted'); abort.name = 'AbortError';
  assert.equal(H.isLinkFailure({ error: abort }), false);
  assert.equal(H.isLinkFailure({}), false);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(H.retryDelayMs), [2000, 4000, 8000, 15000, 30000, 30000]);
});

test('live reads: which database / PDB a request is for (the sidebar icon of that one runs)', () => {
  assert.equal(H.liveTarget('/api/cur/live/sessions?database_id=10'), 'db-10');
  assert.equal(H.liveTarget('/api/cur/live/tablespaces?database_id=11&pdb_id=101&fresh=1'), 'pdb-101');
  assert.equal(H.liveTarget('/api/cur/live/relations'), null);
  assert.equal(H.liveTarget('/api/registry/servers'), null);
  assert.equal(H.liveTarget('/api/capacity/tablespaces?database_id=10'), null);
  H._reset();
  const a = H.beginLive('db-10'), b = H.beginLive('db-10');
  assert.equal(H.isBusy('db-10'), true);
  a(); a();                                   // calling done twice counts once
  assert.equal(H.isBusy('db-10'), true);
  b(); assert.equal(H.isBusy('db-10'), false);
  assert.deepEqual(H.busyKeys(), []);
  H.beginLive(null)();                        // not a live read: nothing
});

test('hub link: lost -> asks /api/health again on the rhythm -> back (the app reloads once) -> ok', async () => {
  H._reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const answers = [false, true]; const asked = []; let reloads = 0; let t = 1000;
    H.configure({ ping: async () => { asked.push(t); return answers.shift(); }, now: () => t });
    const off = H.onReconnect(() => { reloads++; });
    H.noteLost();
    assert.equal(H.getLink().state, 'lost'); assert.equal(H.getLink().retryAt, 3000);
    H.noteLost();                                                 // a second failure changes nothing
    assert.equal(H.getLink().attempt, 0);
    t = 3000; mock.timers.tick(2000); await flush();
    assert.equal(asked.length, 1); assert.equal(H.getLink().state, 'lost'); assert.equal(H.getLink().attempt, 1); assert.equal(H.getLink().retryAt, 7000);
    t = 7000; mock.timers.tick(4000); await flush();
    assert.equal(H.getLink().state, 'back'); assert.equal(reloads, 1);
    mock.timers.tick(H.BACK_MS); await flush();
    assert.equal(H.getLink().state, 'ok');
    // any request that gets through while lost ends it at once, without waiting for the next try
    H.noteLost(); H.noteOk(); assert.equal(H.getLink().state, 'back'); assert.equal(reloads, 2);
    H.noteOk(); assert.equal(reloads, 2, 'ok while not lost: no extra reload');
    off();
  } finally { mock.timers.reset(); H._reset(); }
});

test('api(): reports a lost hub, a reachable hub and a live read in flight; its results are unchanged', async () => {
  const A = await import(pathToFileURL(join(tmp, 'api.mjs')).href);
  const L = await import(pathToFileURL(join(tmp, 'hubLink.mjs')).href);       // the same module instance api.mjs uses
  L._reset();
  const real = globalThis.fetch;
  try {
    let seenBusy = null;
    globalThis.fetch = async (url) => { seenBusy = L.isBusy('db-10'); if (url.includes('down')) throw new TypeError('Failed to fetch'); if (url.includes('proxy')) return { ok: false, status: 503, json: async () => ({}) }; if (url.includes('nope')) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }; return { ok: true, status: 200, json: async () => ({ x: 1 }) }; };
    assert.deepEqual(await A.api('/api/cur/live/sessions?database_id=10'), { x: 1 });
    assert.equal(seenBusy, true, 'busy while the read runs'); assert.equal(L.isBusy('db-10'), false, 'not busy after');
    await assert.rejects(A.api('/api/nope'), /not found/); assert.equal(L.getLink().state, 'ok', 'a 404 is an answer');
    await assert.rejects(A.api('/api/down'), /Failed to fetch/); assert.equal(L.getLink().state, 'lost');
    await assert.rejects(A.api('/api/cur/live/sessions?database_id=10&down=1')); assert.equal(L.isBusy('db-10'), false, 'a failed read is not left busy');
    await A.api('/api/fine'); assert.equal(L.getLink().state, 'back');
    L._reset(); await assert.rejects(A.api('/api/proxy')); assert.equal(L.getLink().state, 'lost', '503 from the proxy = the hub is not there');
  } finally { globalThis.fetch = real; L._reset(); }
});

test('motion CSS: every animation is defined, everything is mo- scoped, and reduced motion keeps only the breathing', () => {
  const css = M.MOTION_CSS;
  const defined = new Set([...css.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/animation(?:-name)?:\s*([^;}]+)/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim().split(/\s+/)[0])).filter((n) => n && n !== 'none' && !/^[\d.]/.test(n)));
  for (const n of used) assert.ok(defined.has(n), 'missing @keyframes ' + n);
  for (const n of defined) assert.ok(n.startsWith('mo-'), 'keyframes not scoped: ' + n);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '').replace(/@media[^{]+\{/g, '');
  const selectors = [...rules.matchAll(/(^|\})\s*([^{}@]+)\{/g)].flatMap((m) => m[2].split(',')).map((x) => x.trim()).filter(Boolean);
  assert.ok(selectors.length > 60);
  for (const sel of selectors) assert.ok(/^(\.reduce-motion |\[data-mode=light\] )?\.mo-/.test(sel), 'not scoped: ' + sel);
  // reduced motion: the same rules under the OS setting and under Profile › Reduce motion; each beats the app-wide stop rules
  const media = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(media.length > 0 && css.includes('.reduce-motion .mo-beat .mo-bar'));
  for (const sel of ['.mo-beat .mo-bar', '.mo-work .mo-bar', '.mo-run .mo-lanes i', '.mo-run .mo-ghost', '.mo-clear .mo-tri', '.mo-hub .mo-tri']) assert.ok(media.includes(sel), sel);
  const reducedRules = [...media.split('\n}\n')[0].matchAll(/([^{}\n]+)\{([^}]*)\}/g)];
  for (const [, sel, body] of reducedRules) {
    if (sel.includes('@media')) continue;
    assert.ok(body.includes('!important'), 'reduced rule must be !important: ' + sel);
    for (const s of sel.split(',')) assert.ok((s.match(/\.[\w-]+/g) || []).length >= 2, 'reduced rule needs 2+ classes to beat the app-wide rule: ' + s);
  }
  assert.match(media, /mo-breathe/); assert.match(media, /mo-streakfade/);
  assert.ok(!/mo-wave|mo-shake|mo-smear|mo-brake/.test(media.split('\n}\n')[0]), 'nothing moves under reduced motion');
  // light pages: the pale stops have deeper twins, each a real colour of the logo's tones
  const tones = JSON.stringify(B.TONES);
  for (const k of Object.keys(M.ON_LIGHT)) assert.ok(tones.includes(k), k);
});

const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const SRC = src('../src/');
const files = walk(SRC).filter((p) => /\.(jsx?|mjs)$/.test(p)).map((p) => [p.slice(SRC.length).replace(/\\/g, '/'), readFileSync(p, 'utf8')]);

test('no spinner left: every wait is the Heartbeat, every refresh button the Refresh mark', () => {
  for (const [rel, s] of files) {
    assert.ok(!/\bLoader2\b|spin-loop|spin-once|animate-spin|lp-spin/.test(s), 'spinner in ' + rel);
    if (/<RefreshCw\b/.test(s)) assert.ok(['design/components/ErrorBoundary.jsx', 'OpsDashboard.jsx'].includes(rel), 'circular-arrow icon on a button in ' + rel);   // + the top bar's Refresh (Batch 80: plain arrow so anyone sees it)   // "Try again" after a crash stays an arrow
  }
  const marks = files.reduce((n, [, s]) => n + (s.match(/<RefreshMark\b/g) || []).length, 0);
  assert.ok(marks >= 28, 'refresh buttons with the mark: ' + marks);
  const core = files.find(([r]) => r === 'design/components/core.jsx')[1];
  assert.match(core, /export function LiveSpinner[\s\S]{0,400}<Loading /);
});

test('the sidebar shows each database / PDB with its status icon; servers keep their dot', () => {
  const nav = files.find(([r]) => r === 'features/sidebar/InfraNav.jsx')[1];
  assert.equal((nav.match(/<DbMark status=\{(p|d)\.status\} id=\{(p|d)\.id\} \/>/g) || []).length, 3);
  assert.equal((nav.match(/<StatusDot status=\{s\.status\}/g) || []).length, 1);
});

test('reduced-motion audit: charts, the profile switch on <html>, the entry moments, the lost hub keeps the page', () => {
  for (const [rel, s] of files) for (const m of s.matchAll(/<(Area|Line|Bar|Pie|Scatter|Radar) [^>]*>/g)) assert.match(m[0], /isAnimationActive=/, rel + ': ' + m[0].slice(0, 60));
  const dash = files.find(([r]) => r === 'OpsDashboard.jsx')[1];
  assert.match(dash, /document\.documentElement\.classList\.toggle\('reduce-motion', !!prefs\.reduceMotion\)/);
  assert.match(dash, /<HubLinkCard c=\{c\} \/>/); assert.match(dash, /onReconnect\(/); assert.match(dash, /data-mode=\{c\.mode\}/);
  const rm = files.find(([r]) => r === 'features/entry/useReducedMotion.js')[1];
  assert.match(rm, /classList\.contains\('reduce-motion'\)/); assert.match(rm, /dbops_prefs/); assert.match(rm, /'dbops-motion'/);
  const reg = files.find(([r]) => r === 'hooks/useRegistry.js')[1];
  assert.ok(!/catch \(e\) \{ setServers\(\[\]\)/.test(reg), 'a failed reload must keep the servers on screen');
  const toast = files.find(([r]) => r === 'design/components/toast.jsx')[1];
  assert.match(toast, /className="toast-bar"/);
});
