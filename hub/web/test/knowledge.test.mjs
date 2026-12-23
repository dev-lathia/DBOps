// Batch 79 web tests: the runbook editor reads the marks exactly like the hub; the alert panel and Admin › Runbooks use the kit
// (no native selects / confirm dialogs); the Runbooks page is reachable from everywhere a page is. Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runbookBlocks as webBlocks, textLooksSecret } from '../src/lib/runbookText.js';
import { runbookBlocks as hubBlocks, STARTERS, validateRunbook } from '../../server/lib/runbooks.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');

test('the editor preview reads a runbook exactly like the hub (alert panel, emails)', () => {
  const samples = [...Object.values(STARTERS).map((s) => s.body),
    '# A\ntext\n1. one\n$ cmd a\n  more of one\n2) two\n! careful\n$ loose\n- three\n\n\n$ after blank', '', '$ only a command', '1. x\r\n$ y\r\n'];
  for (const s of samples) assert.deepEqual(webBlocks(s), hubBlocks(s), s.slice(0, 40));
});

test('the editor warns about the same secrets the hub refuses', () => {
  const ENVS = ['RND', 'DEV', 'TEST', 'PROD'];
  for (const body of ['1. password=Tiger123', '$ sqlplus system/manager@db01:1521/ORCL', '$ ALTER USER x IDENTIFIED BY s3cret;', '1. fine', '$ ALTER USER x IDENTIFIED BY <password>;']) {
    assert.equal(textLooksSecret(body), !validateRunbook({ kind: 'fra', body }, ENVS).ok, body);
  }
});

test('the alert panel: runbook, last time, what fixed it — and no native select left', () => {
  const p = src('src/features/alerts/AlertsPage.jsx');
  assert.doesNotMatch(p, /<select\b/);
  for (const k of ['RunbookView', 'FixCards', 'FixForm', "'/fix'", 'PickChips', 'Segmented', 'canRunbook']) assert.ok(p.includes(k), k);
  const k = src('src/features/alerts/Knowledge.jsx');
  for (const x of ['export function RunbookView', 'export function FixCards', 'export function FixForm', 'export function ForecastBar', 'export function CodeLines', 'clipboard']) assert.ok(k.includes(x), x);
  assert.match(src('src/features/overview/Overview.jsx'), /ForecastBar c=\{c\} f=\{a\.forecast\}/);
});

test('Admin › Runbooks: kit controls only, wired into routes, sidebar, palette, breadcrumbs and the page switch', () => {
  const p = src('src/features/admin/AdminRunbooksPage.jsx');
  assert.doesNotMatch(p, /window\.confirm|<select\b/);
  assert.ok(p.includes("api('/api/runbooks'") && p.includes("method: 'PUT'") && p.includes("method: 'DELETE'"));
  assert.match(src('src/lib/routes.js'), /'admin-runbooks': '\/admin\/runbooks'/);
  assert.match(src('src/features/sidebar/InfraNav.jsx'), /\['admin-runbooks', 'Runbooks', BookOpen\]/);
  const nav = src('src/features/shell/navigation.jsx');
  assert.match(nav, /selectedId === 'admin-runbooks'/); assert.match(nav, /\['admin-runbooks', 'Runbooks — what to do per alert', BookOpen\]/);
  assert.match(src('src/OpsDashboard.jsx'), /selectedId === 'admin-runbooks'\) content = <AdminRunbooksPage/);
});

test('the kit grew two pieces: PickChips (one of many) and TextArea', () => {
  const f = src('src/design/components/forms.jsx');
  assert.match(f, /export function PickChips\(/); assert.match(f, /role="radiogroup"/);
  assert.match(f, /export function TextArea\(/); assert.match(f, /e\.key === 'Enter' && \(e\.ctrlKey \|\| e\.metaKey\)/);
});

test('every dialog body is padded (the Modal leaves padding to its content)', () => {
  const p = src('src/features/alerts/AlertsPage.jsx');
  assert.match(p, /width=\{680\}>\s*<div className="p-5">/);
  assert.match(src('src/features/alerts/Knowledge.jsx'), /whitespace-pre-wrap/);   // long commands wrap, never hide behind a scrollbar
});

test('in-app grouping: a server offline holds its databases\' alerts, order kept, others untouched', async () => {
  const { groupByOutage, affectedText } = await import('../src/lib/alertGroups.js');
  const list = [{ kind: 'tablespace', host: 'a', db_id: 1 }, { kind: 'server_offline', host: 'B' }, { kind: 'db_down', host: 'b', db_id: 2 }, { kind: 'stale', host: 'b', db_id: 3 }, { kind: 'disk', host: 'b', server_id: 9 }, { kind: 'cpu', host: 'c' }];
  const g = groupByOutage(list);
  assert.deepEqual(g.map((x) => [x.a.kind, x.children.length]), [['tablespace', 0], ['server_offline', 3], ['cpu', 0]]);
  assert.equal(affectedText(g[1].children), '2 databases affected · 1 more alert on the server');
  assert.deepEqual(groupByOutage([{ kind: 'cpu', host: 'x' }]).map((x) => x.children.length), [0]);
  assert.match(src('src/features/alerts/AlertsPage.jsx'), /groupByOutage\(list\)/);
});
