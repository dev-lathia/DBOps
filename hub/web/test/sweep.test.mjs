// Batch 82 web tests: the designed tooltip (what it says, where it goes), and the design-kit sweep — no browser tooltip (`title=` on a
// page element), no browser <select>, checkbox or radio anywhere in web/src (the kit's own hidden input aside); the reach test is wired.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { tipContent, tipPlace } from '../src/lib/tipText.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(WEB, 'src');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');
const files = (d) => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? files(p) : /\.(jsx?|mjs)$/.test(n) ? [p] : []; });
const ALL = files(SRC).map((p) => ({ rel: path.relative(SRC, p).replace(/\\/g, '/'), s: readFileSync(p, 'utf8') }));

test('the tooltip text: key hints from data-tip-keys or a trailing "(R)"; units in brackets stay text', () => {
  const t = (attrs) => tipContent((a) => attrs[a] || '');
  assert.deepEqual(t({ 'data-tip': 'Refresh now (R)' }), { title: '', text: 'Refresh now', keys: ['R'] });
  assert.deepEqual(t({ 'data-tip': 'Search (Ctrl K)' }).keys, ['Ctrl K']);
  assert.deepEqual(t({ 'data-tip': 'Broadcasts (G B)' }).keys, ['G B']);
  assert.deepEqual(t({ 'data-tip': 'Interval (s)' }), { title: '', text: 'Interval (s)', keys: [] });
  assert.deepEqual(t({ 'data-tip': 'Tell the team', 'data-tip-keys': 'T' }).keys, ['T']);
  assert.deepEqual(t({ 'data-tip-title': 'FRA', 'data-tip': 'Fast recovery area' }), { title: 'FRA', text: 'Fast recovery area', keys: [] });
  assert.equal(t({ 'data-tip': '   ' }), null, 'an empty tip shows nothing');
});

test('the tooltip goes above, flips below at the top edge, and stays inside the window', () => {
  const win = { w: 1400, h: 900 }; const box = { w: 200, h: 40 };
  const a = tipPlace({ top: 400, bottom: 424, left: 600, width: 30 }, box, win);
  assert.deepEqual([a.side, a.top, a.left], ['top', 352, 515]);
  assert.equal(tipPlace({ top: 20, bottom: 44, left: 600, width: 30 }, box, win).side, 'bottom', 'no room above');
  assert.equal(tipPlace({ top: 870, bottom: 890, left: 600, width: 30 }, box, win, 'bottom').side, 'top', 'no room below');
  const edge = tipPlace({ top: 400, bottom: 424, left: 1390, width: 10 }, box, win);
  assert.equal(edge.left, 1400 - 8 - 200, 'kept 8 px inside'); assert.ok(edge.arrow > 100, 'the arrow still points at the element');
});

// the codemod's rule, re-checked: walk back from `title=` to the tag that holds it
function tagOf(s, pos) {
  let depth = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const ch = s[i];
    if (depth === 0 && (ch === '"' || ch === "'")) { const q = ch; i--; while (i >= 0 && s[i] !== q) i--; }
    else if (ch === '}') depth++;
    else if (ch === '{') { depth--; if (depth < 0) return null; }
    else if (depth === 0 && ch === '>') return null;
    else if (depth === 0 && ch === '<' && /[A-Za-z]/.test(s[i + 1] || '')) return /^[A-Za-z][\w.-]*/.exec(s.slice(i + 1))[0];
  }
  return null;
}
test('no browser tooltip: `title=` only on components (their prop) and iframes (a name screen readers need)', () => {
  const bad = [];
  for (const { rel, s } of ALL) for (const m of s.matchAll(/(?<=[\s{])title=(?!=)/g)) { const tag = tagOf(s, m.index); if (tag && /^[a-z]/.test(tag) && tag !== 'iframe') bad.push(rel + ' <' + tag + '>'); }
  assert.deepEqual(bad, []);
});

test('no browser select, checkbox or radio is left (the kit Check keeps one hidden input for keyboard and forms)', () => {
  const bad = [];
  for (const { rel, s } of ALL) {
    if (/<select\b/.test(s)) bad.push(rel + ' <select>');
    if (/type="radio"/.test(s)) bad.push(rel + ' radio');
    for (const m of s.matchAll(/<input type="checkbox"[^>]*>/g)) if (!(rel === 'design/components/forms.jsx' && /className="sr-only"/.test(m[0]))) bad.push(rel + ' checkbox');
  }
  assert.deepEqual(bad, []);
});

test('the kit parts and where they are mounted', () => {
  const forms = src('src/design/components/forms.jsx');
  assert.match(forms, /export function Select\(/); assert.match(forms, /role="listbox"/); assert.match(forms, /onChange\(\{ target: \{ value: o\.value/);
  assert.match(src('src/App.jsx'), /<TipLayer \/>/);
  const team = src('src/features/team/TeamShell.jsx');
  assert.match(team, /data-tip="Tell the team" data-tip-keys="T"/); assert.doesNotMatch(team, /role="tooltip"/, 'the hand-made tooltip moved onto the kit');
  assert.match(src('src/design/components/tip.jsx'), /aria-describedby/);
  assert.match(src('src/OpsDashboard.jsx'), /'--c-shadow-pop': c\.shadowPop/);
});

test('the reach test is on Admin › External notifications', () => {
  const np = src('src/features/admin/NotificationsPage.jsx');
  assert.match(np, /\['reach', 'Reach test'\]/); assert.match(np, /<ReachTest c=\{c\} d=\{d\} \/>/);
  const rt = src('src/features/admin/ReachTest.jsx');
  assert.match(rt, /\/api\/admin\/notify\/reach-test'/); assert.match(rt, /\/api\/admin\/notify\/reach-tests'/);
});
