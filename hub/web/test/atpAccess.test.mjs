// Batch 85 web tests: the DBOps account on an ATP database and its wallet — the password made in the browser, the script shown
// masked but copied real, the LOW service first, the wallet track, the card chips, the right-click item and the wiring.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PASSWORD_TOKEN, makePassword, passwordProblems, fillScript, tierOf, serviceOptions, walletTrack, accountChip, walletChip } from '../src/lib/atpAccess.js';
import { dbItems, normalize } from '../src/lib/menuModel.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');
const rand = (n) => new Uint8Array(randomBytes(n));

test('makePassword: 24 characters, starts with a letter, upper + lower + digit, nothing ambiguous or quote-like, passes the rule', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const p = makePassword(rand);
    assert.equal(p.length, 24);
    assert.match(p, /^[A-Za-z]/);
    assert.match(p, /[A-Z]/); assert.match(p, /[a-z]/); assert.match(p, /[0-9]/);
    assert.doesNotMatch(p, /[0O1lI"'\]\s]/);
    assert.deepEqual(passwordProblems(p, 'DBOPS_ATP_MON'), []);
    seen.add(p);
  }
  assert.equal(seen.size, 300);
  assert.equal(makePassword(rand, 16).length, 16);
  assert.throws(() => makePassword((n) => new Uint8Array(n)), /could not/, 'all-zero randomness never yields a valid password');
});

test('passwordProblems matches the hub rule', () => {
  assert.deepEqual(passwordProblems('Abcdefgh2345xyz'), []);
  assert.ok(passwordProblems('short').length >= 2);
  assert.ok(passwordProblems('Has]Bracket12345').some((x) => /quote/.test(x)));
  assert.ok(passwordProblems('MyDBOPS_ATP_MONx9', 'dbops_atp_mon').some((x) => /user name/.test(x)));
  const hub = readFileSync(path.join(WEB, '..', 'server', 'lib', 'atpAccess.js'), 'utf8');
  assert.match(hub, /p\.length < 12 \|\| p\.length > 30/);
});

test('fillScript: the screen shows dots, the copy carries the password, no password leaves the placeholder', () => {
  const script = `CREATE USER X IDENTIFIED BY "${PASSWORD_TOKEN}";\nALTER USER X IDENTIFIED BY "${PASSWORD_TOKEN}";`;
  const pw = 'Abcdefgh2345xyzABCDEFGH9';
  const shown = fillScript(script, pw, true); const copied = fillScript(script, pw, false);
  assert.ok(!shown.includes(pw)); assert.ok(!shown.includes(PASSWORD_TOKEN)); assert.match(shown, /"•{16}"/);
  assert.equal(copied.split(pw).length - 1, 2); assert.ok(!copied.includes(PASSWORD_TOKEN));
  assert.equal(fillScript(script, '', false), script);
  assert.equal(fillScript(null, pw), '');
});

test('services: the tier from the alias, LOW first and marked', () => {
  assert.equal(tierOf('finatp_low'), 'LOW'); assert.equal(tierOf('finatp_tpurgent'), 'TPURGENT'); assert.equal(tierOf('finatp_tp'), 'TP'); assert.equal(tierOf('x'), null);
  const o = serviceOptions(['finatp_high', 'finatp_tp', 'finatp_low', 'finatp_medium']);
  assert.deepEqual(o.map((x) => x.alias), ['finatp_low', 'finatp_high', 'finatp_tp', 'finatp_medium']);
  assert.equal(o[0].recommended, true); assert.equal(o.filter((x) => x.recommended).length, 1);
  assert.deepEqual(serviceOptions(null), []);
});

test('walletTrack: position and the 60 / 30 / 7-day marks', () => {
  assert.equal(walletTrack(null), null);
  const t = walletTrack(73);
  assert.equal(t.left, 20); assert.deepEqual(t.marks.map((m) => m.d), [60, 30, 7]); assert.equal(t.over, false);
  assert.equal(walletTrack(-5).left, 0);
  const far = walletTrack(800); assert.equal(far.left, 100); assert.equal(far.over, true);
});

test('card chips: account and wallet', () => {
  assert.deepEqual(accountChip(null), { tone: 'none', label: 'Not checked yet' });
  assert.deepEqual(accountChip({ user: 'ADMIN', is_admin: true }), { tone: 'warn', label: 'ADMIN' });
  assert.deepEqual(accountChip({ user: 'DBOPS_ATP_MON', reads_ok: 49, reads_total: 49, verdict: { tone: 'ok' } }), { tone: 'ok', label: 'DBOPS_ATP_MON · 49 / 49' });
  assert.equal(walletChip(null).tone, 'none');
  assert.deepEqual(walletChip({ days: -1, tone: 'crit' }), { tone: 'crit', label: 'Wallet expired' });
  assert.deepEqual(walletChip({ days: 21, tone: 'warn' }), { tone: 'warn', label: 'Wallet 21 d' });
  assert.equal(walletChip({ days: 400, tone: 'ok' }).label, 'Wallet 13 months');
});

test('right-click: "DBOps access…" on an ATP database only', () => {
  const calls = []; const act = new Proxy({}, { get: (_t, k) => (...a) => calls.push([k, ...a]) });
  const ALL = { maint: true, run: true, admin: true, ack: true, username: 'axar' };
  const atp = normalize(dbItems({ id: 21, name: 'FINATP', env: 'PROD', host: 'Oracle ATP (cloud)', atp: true }, act, ALL));
  const it = atp.items.find((x) => x && x.id === 'access');
  assert.ok(it); assert.equal(it.label, 'DBOps access…'); assert.equal(it.icon, 'key');
  it.run(); assert.deepEqual(calls.pop(), ['atpAccess', 21]);
  const plain = normalize(dbItems({ id: 10, name: 'APPDB9', env: 'PROD', host: 'appsrv03', sid: 'APPDB9' }, act, ALL));
  assert.ok(!plain.items.some((x) => x && x.id === 'access'));
  assert.match(src('src/design/components/contextMenu.jsx'), /key: KeyRound/);
});

test('wiring: the dialog on the node page and the database page, the hand-off, the registry default, no password stored', () => {
  const d = src('src/features/atp/AtpAccess.jsx');
  assert.match(d, /export function AccessDialog/); assert.match(d, /export function AccessStrip/);
  assert.match(d, /fillScript\(res\.script, pw, true\)|fillScript\([^)]*, true\)/, 'the script on screen is masked');
  assert.match(d, /'\/api\/atp\/check-grants'/); assert.match(d, /'\/api\/atp\/account'/); assert.match(d, /'\/api\/atp\/wallet\/replace'/);
  assert.doesNotMatch(d, /localStorage|sessionStorage|console\.log/, 'the password never lands in storage or the console');
  const n = src('src/features/atp/AtpNodePage.jsx');
  assert.match(n, /useHandoff\('dbops\.atpAccess'/); assert.match(n, /\/api\/atp\/access\/all/); assert.match(n, /<AccessStrip /); assert.match(n, /Wallets ≤ 30 d/);
  const p = src('src/features/database/DatabaseDetail.jsx');
  assert.match(p, /useHandoff\('dbops\.atpAccess'/); assert.match(p, />DBOps access</);
  const o = src('src/OpsDashboard.jsx');
  assert.match(o, /atpAccess: \(dbId\) => \{ handoff\('dbops\.atpAccess', dbId\)/);
  assert.match(o, /<AtpNodePage [^>]*canManage=/);
  assert.match(src('src/features/registry/RegistryPage.jsx'), /\/_low\$\/i\.test\(s\.alias\)/);
});
