// Batch 83 web tests: the right-click menu — the rules (lib/menuModel.js: when the browser keeps its own menu, how a menu is tidied,
// keyboard movement, where it goes on screen, the connect address never carries a user or password), what each place offers, and
// that the app is wired (MenuHost in the shell, data-cm on entities, the page menu, table rows, alerts, the bell, charts).
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  wantsNative, normalize, nextIndex, firstIndex, lastIndex, placeMenu, placeSub, connectAddress,
  pageItems, dbItems, serverItems, alertItems, tableItems, chartItems, broadcastItems, bellItems, SNOOZES,
} from '../src/lib/menuModel.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');
const ids = (spec) => spec.items.map((x) => (x === '-' ? '-' : x.id));
const calls = [];
const act = new Proxy({}, { get: (_t, k) => (...a) => calls.push([k, ...a]) });
const ALL = { maint: true, run: true, admin: true, ack: true, username: 'axar' };

test('the browser keeps its own menu in fields, links, code, selected text and on Shift + right-click', () => {
  assert.equal(wantsNative({ inNative: true }), true);
  assert.equal(wantsNative({ selected: true }), true);
  assert.equal(wantsNative({ shift: true, keyboard: false }), true);
  assert.equal(wantsNative({ shift: true, keyboard: true }), false, 'Shift+F10 is the keyboard way to OUR menu');
  assert.equal(wantsNative({}), false);
});

test('normalize drops hidden items, empty submenus and doubled separators, and puts risky items last on their own', () => {
  const n = normalize({ items: ['-', { id: 'a' }, { id: 'x', risky: true }, '-', '-', { id: 'h', show: false }, { id: 's', items: [{ id: 'q', show: false }] }, { id: 'b' }, '-'] });
  assert.deepEqual(ids(n), ['a', '-', 'b', '-', 'x']);
  assert.equal(normalize({ items: [{ id: 'h', show: false }, '-'] }), null, 'nothing left = no menu (the browser menu shows)');
  assert.equal(normalize(null), null);
});

test('keyboard movement skips separators and greyed rows, and wraps', () => {
  const items = [{ id: 'a' }, '-', { id: 'b', disabled: true }, { id: 'c' }];
  assert.equal(firstIndex(items), 0);
  assert.equal(nextIndex(items, 0, 1), 3);
  assert.equal(nextIndex(items, 3, 1), 0);
  assert.equal(nextIndex(items, 0, -1), 3);
  assert.equal(lastIndex(items), 3);
  assert.equal(firstIndex(['-', { id: 'z', disabled: true }]), -1);
});

test('the menu stays inside the window; a submenu flips left when there is no room', () => {
  assert.deepEqual(placeMenu({ x: 100, y: 100 }, { w: 240, h: 300 }, { w: 1400, h: 900 }), { left: 100, top: 100 });
  const p = placeMenu({ x: 1300, y: 800 }, { w: 240, h: 300 }, { w: 1400, h: 900 });
  assert.ok(p.left + 240 <= 1392 && p.top + 300 <= 892 && p.left >= 8 && p.top >= 8);
  assert.equal(placeSub({ left: 100, right: 340, top: 50 }, { w: 200, h: 100 }, { w: 1400, h: 900 }).side, 'right');
  assert.equal(placeSub({ left: 1100, right: 1340, top: 50 }, { w: 200, h: 100 }, { w: 1400, h: 900 }).side, 'left');
});

test('Copy connect address is host:port/service only — never a user, a password or a full URI', () => {
  assert.equal(connectAddress('appsrv03.corp.test:1521/APPDB9'), 'appsrv03.corp.test:1521/APPDB9');
  for (const bad of ['scott/tiger@appsrv03:1521/APPDB9', 'user@appsrv03:1521/X', 'jdbc:oracle:thin:@h:1521/X', '(DESCRIPTION=(ADDRESS=(HOST=h)))', 'h:1521/X y', '', null, 'h/1521'])
    assert.equal(connectAddress(bad), '', String(bad));
  const db = { id: 10, name: 'APPDB9', env: 'PROD', host: 'appsrv03', sid: 'APPDB9', connectionRef: 'scott/tiger@appsrv03:1521/APPDB9' };
  assert.ok(!ids(dbItems(db, act, ALL)).includes('copy-addr') || dbItems(db, act, ALL).items.find((x) => x.id === 'copy-addr').show === false);
});

test('a database: Start / stop is risky and last; greyed with a reason without run.actions or a SID; none on a PDB or ATP', () => {
  const db = { id: 10, name: 'APPDB9', env: 'PROD', host: 'appsrv03', sid: 'APPDB9', connectionRef: 'appsrv03:1521/APPDB9' };
  const full = normalize(dbItems(db, act, ALL));
  assert.equal(full.items[full.items.length - 1].id, 'instance');
  assert.equal(full.items[full.items.length - 2], '-');
  assert.ok(ids(full).includes('copy-addr') && ids(full).includes('plan'));
  const noRun = normalize(dbItems(db, act, { ...ALL, run: false, maint: false }));
  const inst = noRun.items.find((x) => x.id === 'instance');
  assert.equal(inst.disabled, true); assert.match(inst.why, /run\.actions/);
  assert.ok(!ids(noRun).includes('plan'));
  assert.match(normalize(dbItems({ ...db, sid: '' }, act, ALL)).items.find((x) => x.id === 'instance').why, /SID/);
  assert.equal(normalize(dbItems({ ...db, down: true }, act, ALL)).items.find((x) => x.id === 'instance').label, 'Start…');
  const pdb = normalize(dbItems({ ...db, isPdb: true, parentName: 'HRPROD' }, act, ALL));
  assert.ok(!ids(pdb).includes('instance') && !ids(pdb).includes('plan') && !ids(pdb).includes('copy-addr'));
  assert.ok(!ids(normalize(dbItems({ ...db, atp: true }, act, ALL))).includes('instance'));
});

test('an alert: act items need ack.alerts; resolved or live-only alerts can only be opened / copied; snooze offers the panel choices', () => {
  const a = { id: 1240, sev: 'crit', source: 'APPDB9', host: 'appsrv03', env: 'PROD', msg: 'Tablespace USERS is 96.4% full', db_id: 10 };
  const m = normalize(alertItems(a, act, { open() {}, post() {} }, ALL));
  assert.deepEqual(m.items.find((x) => x.id === 'snooze').items.map((x) => x.label), SNOOZES.map((x) => x[1]));
  assert.ok(ids(m).includes('ack') && ids(m).includes('assign') && ids(m).includes('target'));
  const ro = normalize(alertItems(a, act, { open() {}, post() {} }, { username: 'axar' }));
  assert.equal(ro.items.find((x) => x.id === 'ack').disabled, true);
  const gone = normalize(alertItems({ ...a, resolved_at: '2026-12-01' }, act, { open() {}, post() {} }, ALL));
  assert.ok(!ids(gone).includes('ack') && !ids(gone).includes('snooze'));
  const live = normalize(alertItems({ ...a, id: null }, act, { open() {}, post() {} }, ALL));
  assert.ok(!ids(live).includes('runbook') && ids(live).includes('copy'));
  assert.equal(normalize(alertItems({ ...a, ack_by: 'axar' }, act, { open() {}, post() {} }, ALL)).items.find((x) => x.id === 'ack').label, 'No longer on it');
});

test('the other places: page, server, table row, chart, broadcast, bell', () => {
  assert.deepEqual(ids(normalize(pageItems(act))), ['refresh', 'link', 'tell', '-', 'keys']);
  assert.ok(ids(normalize(serverItems({ id: 3, host: 'appsrv03', env: 'PROD' }, act, ALL))).includes('plan'));
  const t = normalize({ items: tableItems({ cell: 'HRPROD', row: 'x', colLabel: 'Database', canFilter: true, canHide: true, filter() {}, hide() {}, copyTable() {} }, act, [{ id: 'mine' }]) });
  assert.deepEqual(ids(t), ['mine', '-', 'copy-cell', 'copy-row', 'copy-table', '-', 'filter', 'hide']);
  assert.equal(t.items.find((x) => x.id === 'filter').label, 'Only rows with "HRPROD"');
  const ch = normalize(chartItems({ title: 'Size', canCopyImage: false, copyImage() {}, downloadPng() {}, copyCsv: null }, act));
  assert.equal(ch.items.find((x) => x.id === 'img').disabled, true);
  assert.ok(normalize(broadcastItems({ id: 1, sender: 'priya', body: 'x', view: null }, act, { seen() {}, reply() {}, openView() {}, who() {} }, false)));
  assert.ok(normalize(bellItems({ id: 9, title: 'FINDEV is down', message: 'x' }, act, () => {})));
});

test('wiring: MenuHost in the shell, entities marked, page menu, table rows, alerts, bell, broadcasts, map, charts, shortcuts', () => {
  const shell = src('src/OpsDashboard.jsx');
  assert.match(shell, /<MenuHost /); assert.match(shell, /data-cm-page=""/); assert.match(shell, /\^\(db\|pdb\|srv\)-\(\\d\+\)\$/);
  assert.match(src('src/features/sidebar/InfraNav.jsx'), /data-cm=/);
  assert.match(src('src/design/components/DataTable.jsx'), /rowMenu/);
  assert.match(src('src/features/overview/Overview.jsx'), /useContextMenu\(/);
  assert.match(src('src/features/shell/navigation.jsx'), /bellItems/);
  assert.match(src('src/features/team/TeamParts.jsx'), /broadcastItems/);
  assert.match(src('src/features/alerts/AlertsPage.jsx'), /useHandoff\('dbops\.alert'/);
  assert.match(src('src/features/maintenance/MaintenancePage.jsx'), /useHandoff\('dbops\.plan'/);
  assert.match(src('src/lib/shortcuts.js'), /Right-click menu/);
  const cm = src('src/design/components/contextMenu.jsx');
  assert.match(cm, /role="menu"/); assert.match(cm, /data-cm-menu/);
  assert.doesNotMatch(cm, /localStorage|console\.log/);
});
