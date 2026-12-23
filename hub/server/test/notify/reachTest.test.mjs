// Batch 82: the reachability test for "acknowledge from Chat / email" (lib/reachTest.js, services/reachTest.js, routes/reach.js).
// Nothing is sent and nothing connects anywhere: oracledb is stubbed, the sender is a fake. Run: node --test test/notify/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const STUB = 'data:text/javascript,' + encodeURIComponent("export default { createPool: async () => ({ getConnection: async () => ({}), close: async () => {} }) };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {}; console.log = () => {};

const lib = await import('../../lib/reachTest.js');
const svc = await import('../../services/reachTest.js');
const { reachRoutes } = await import('../../routes/reach.js');
const { NOT_HANDLED } = await import('../../routes/notHandled.js');

const UA = { iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', safelinks: 'Microsoft Office SafeLinks', curl: 'curl/8.4' };

test('what opened the link, and from which kind of network (never the address)', () => {
  assert.equal(lib.deviceOf(UA.iphone), 'phone'); assert.equal(lib.deviceOf(UA.win), 'computer'); assert.equal(lib.deviceOf(UA.ipad), 'tablet');
  for (const u of [UA.safelinks, UA.curl, '', 'Googlebot/2.1']) assert.equal(lib.deviceOf(u), 'scanner', u);
  assert.equal(lib.deviceOf(UA.iphone, 'HEAD'), 'scanner', 'a HEAD is never a person');
  assert.equal(lib.networkOf('10.2.3.4'), 'private network'); assert.equal(lib.networkOf('::ffff:127.0.0.1'), 'private network');
  assert.equal(lib.networkOf('172.20.1.1'), 'private network'); assert.equal(lib.networkOf('172.32.1.1'), 'internet');
  assert.equal(lib.networkOf('127.0.0.1'), 'this server'); assert.equal(lib.networkOf('49.36.10.2'), 'internet'); assert.equal(lib.networkOf('100.72.0.9'), 'private network');
  assert.equal(lib.clientIp({ headers: { 'x-forwarded-for': '49.36.10.2, 10.0.0.1' }, socket: { remoteAddress: '10.0.0.1' } }), '49.36.10.2');
  assert.match(lib.newToken(), lib.TOKEN_RE);
});

test('the messages carry the link; the page runs no script and shows nothing about DBOps', () => {
  const link = 'https://dbops.corp.example/reach/' + 'a'.repeat(24);
  const card = lib.chatCard(link, 'axar');
  assert.equal(card.cardsV2[0].card.sections[0].widgets[1].buttonList.buttons[0].onClick.openLink.url, link);
  const m = lib.email(link, 'axar');
  assert.match(m.subject, /^\[TEST\] /); assert.ok(m.html.includes(link) && m.text.includes(link));
  assert.doesNotMatch(m.subject, /[\u{1F300}-\u{1FAFF}]/u, 'no emoji in subjects');
  for (const st of ['ask', 'done', 'gone']) { const h = lib.page(st); assert.doesNotMatch(h, /<script/i); assert.doesNotMatch(h, /<a\s/i); }
  assert.match(lib.page('ask'), /<form method="post">/);
  assert.equal(lib.targetLabel('EMAIL', 'priya@corp.example'), 'Email: p…@corp.example');
});

const fakeDeps = (over = {}) => ({ notifyConfig: async () => ({ ready: true }), reportLinkBase: () => 'https://dbops.corp.example/', sendReachTest: async (w) => ({ ok: true, target: w.channel === 'GCHAT' ? 'PROD DBAs' : w.to }), ...over });
const ADMIN = { username: 'axar' };
function call(pathname, method, ua, ip = '10.1.1.5', sess = null) {
  const out = {}; const res = { writeHead: (code, h) => { out.code = code; out.h = h; }, end: (b) => { out.body = b; } };
  const req = { method, headers: { 'user-agent': ua }, socket: { remoteAddress: ip } };
  return reachRoutes({ req, res, pathname, sess0: sess }).then((r) => ({ ...out, r }));
}

test('send → a scanner fetch does not count → a phone opens and confirms → "Works"', async () => {
  svc._reset();
  let sent = null;
  const t = await svc.sendReachTestFor({ channel: 'GCHAT', dest_id: 3 }, ADMIN, fakeDeps({ sendReachTest: async (w, msg) => { sent = msg; return { ok: true, target: 'PROD DBAs' }; } }));
  assert.equal(t.token, undefined, 'the token is never part of an answer');
  assert.equal(t.target, 'Google Chat: PROD DBAs'); assert.equal(t.verdict.tone, 'info');
  const url = sent.chat.cardsV2[0].card.sections[0].widgets[1].buttonList.buttons[0].onClick.openLink.url;
  assert.match(url, /^https:\/\/dbops\.corp\.example\/reach\/[A-Za-z0-9_-]{24}$/, 'one slash, the token at the end');
  const path = new URL(url).pathname;
  await call(path, 'HEAD', UA.safelinks);
  assert.match(svc.listReachTests().tests[0].verdict.text, /link scanner/);
  const a = await call(path, 'GET', UA.iphone, '49.36.10.2');
  assert.equal(a.code, 200); assert.match(a.body, /You reached DBOps/); assert.equal(a.h['Cache-Control'], 'no-store'); assert.match(a.h['Content-Security-Policy'], /default-src 'none'/);
  assert.match(svc.listReachTests().tests[0].verdict.text, /Opened from a phone on the internet, but not confirmed/);
  const c = await call(path, 'POST', UA.iphone, '49.36.10.2', { username: 'priya' });
  assert.match(c.body, /Confirmed/);
  const v = svc.listReachTests().tests[0];
  assert.deepEqual([v.verdict.tone, v.verdict.text], ['ok', 'Works: confirmed from a phone on the internet.']);
  assert.deepEqual(v.visits.map((x) => [x.kind, x.device, x.network, x.signed_in]), [['open', 'scanner', 'private network', false], ['open', 'phone', 'internet', false], ['confirm', 'phone', 'internet', true]]);
  assert.ok(!JSON.stringify(v).includes('49.36'), 'no address is kept');
});

test('refusals: no link address, bad email, unknown or malformed token, other paths, other methods', async () => {
  svc._reset();
  await assert.rejects(svc.sendReachTestFor({ channel: 'EMAIL', to: 'x@corp.example' }, ADMIN, fakeDeps({ reportLinkBase: () => '' })), /Link address/);
  await assert.rejects(svc.sendReachTestFor({ channel: 'EMAIL', to: 'not an address' }, ADMIN, fakeDeps()), /one email address/);
  await assert.rejects(svc.sendReachTestFor({ channel: 'SMS' }, ADMIN, fakeDeps()), /Google Chat or email/);
  await assert.rejects(svc.sendReachTestFor({ channel: 'EMAIL', to: 'x@corp.example' }, ADMIN, fakeDeps({ notifyConfig: async () => ({ ready: false }) })), /migration 052/);
  const g = await call('/reach/' + 'b'.repeat(24), 'GET', UA.win); assert.equal(g.code, 404); assert.match(g.body, /not valid/);
  const bad = await call('/reach/a/b', 'GET', UA.win); assert.equal(bad.r, NOT_HANDLED, 'more than one segment: not this route');
  assert.equal(svc.visit('short', { headers: {}, method: 'GET' }, 'open'), 'gone');
  const d = await call('/reach/' + 'b'.repeat(24), 'DELETE', UA.win); assert.equal(d.code, 405);
  const f = await svc.sendReachTestFor({ channel: 'EMAIL', to: 'x@corp.example' }, ADMIN, fakeDeps({ sendReachTest: async () => ({ ok: false, error: 'SMTP refused', target: 'x@corp.example' }) }));
  assert.equal(f.verdict.tone, 'crit'); assert.match(f.verdict.text, /SMTP refused/);
});
