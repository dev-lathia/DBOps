// Batch 76 — lib/notifyMessage.js + lib/emailLayout.js: what a message says and looks like. Run: node --test test/alerts/notifyMessage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleOf, emailFor, chatFor, webhookFor, sampleEvent, categoryOf, duration, alertLink } from '../../lib/notifyMessage.js';
import { renderEmail } from '../../lib/emailLayout.js';

const now = new Date(2026, 11, 3, 3, 14);   // local time 03-12-2026 03:14
const base = 'https://dbops.example:8443';
test('D14 titles (rev 2): [TAG] + plain words, no emoji', () => {
  const r = sampleEvent('raise', now);
  assert.equal(titleOf(r, now), '[CRITICAL] PROD · APPDB3: Database is DOWN — instance not running (since 03:02)');
  assert.match(titleOf(sampleEvent('resolve', now), now), /^\[RESOLVED\] PROD · APPDB3: .* — lasted 17 min$/);
  assert.match(titleOf(sampleEvent('remind', now), now), /^\[CRITICAL · REMINDER 2 of 4\] PROD · APPDB3: .*open 1 h 4 min, nobody on it yet$/);
  assert.equal(titleOf(sampleEvent('group', now), now), '[CRITICAL] PROD · db-srv-04: 4 new alerts');
  assert.match(titleOf(sampleEvent('worse', now), now), /^\[CRITICAL · WORSE\] PROD · APPDB3: Tablespace USERS/);
  assert.match(titleOf({ type: 'raise', again: true, alert: { ...r.alert, reopen_count: 2 } }, now), /back again \(2×\)$/);
});
test('every alert kind has a category; durations read naturally', () => {
  assert.equal(categoryOf('tablespace'), 'space'); assert.equal(categoryOf('db_down'), 'availability'); assert.equal(categoryOf('something_new'), 'dbops');
  assert.equal(duration(5), '5 min'); assert.equal(duration(64), '1 h 4 min'); assert.equal(duration(1500), '1 d 1 h');
});
test('email: subject, plain text and HTML with the link; user text is escaped', () => {
  const ev = sampleEvent('raise', now); ev.alert.msg = 'Tablespace <script>alert(1)</script> is 99% full';
  const m = emailFor(ev, { base, now, rule: { name: 'PROD critical' }, group: { name: 'PROD DBAs' } });
  assert.ok(m.html.includes('https://dbops.example:8443/alerts?alert=1234'));
  assert.ok(!m.html.includes('<script>')); assert.ok(m.html.includes('&lt;script&gt;'));
  assert.ok(m.text.includes('Open in DBOps: https://dbops.example:8443/alerts?alert=1234'));
  assert.ok(m.html.includes('rule &quot;PROD critical&quot; sends to group &quot;PROD DBAs&quot;'));
  assert.ok(!/position:\s*absolute|box-shadow/.test(m.html), 'no positioned elements or shadows (mail clients drop them)');
  const g = emailFor(sampleEvent('group', now), { base, now });
  for (const id of [1301, 1302, 1303, 1304]) assert.ok(g.html.includes('alerts?alert=' + id));
});
test('only http(s) links are used', () => {
  assert.equal(alertLink('javascript:alert(1)', { id: 1 }), '');
  const m = emailFor(sampleEvent('raise', now), { base: 'javascript:alert(1)', now });
  assert.ok(!m.html.includes('javascript:'));
});
test('Google Chat card and webhook body', () => {
  const c = chatFor(sampleEvent('raise', now), { base, now });
  assert.match(c.text, /^\[CRITICAL\] PROD/); const w = c.cardsV2[0].card.sections[0].widgets;
  assert.equal(w[w.length - 1].buttonList.buttons[0].onClick.openLink.url, base + '/alerts?alert=1234');
  const j = webhookFor(sampleEvent('resolve', now), { base, now, rule: { name: 'r' } });
  assert.equal(j.event, 'resolve'); assert.equal(j.alert.category, 'availability'); assert.equal(j.link, base + '/alerts?alert=1234'); assert.equal(j.rule, 'r');
  assert.equal(webhookFor(sampleEvent('group', now), { base, now }).items.length, 4);
});
test('the shared layout: preheader, status pill, button, footer, no positioning, no emoji', () => {
  const h = renderEmail({ headline: 'Hello', preheader: 'inbox line', status: { text: 'TEST' }, cta: { text: 'Go', href: 'https://x.example/a' }, footer: ['f1'] });
  assert.ok(h.includes('inbox line') && h.includes('TEST') && h.includes('href="https://x.example/a"') && h.includes('f1'));
  assert.ok(!/position:\s*absolute/.test(h), 'mail clients drop positioning');
  for (const t of ['raise', 'group', 'remind', 'resolve', 'worse', 'review', 'test']) { const m = emailFor(sampleEvent(t, now), { base, now }); assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(m.subject + m.html + m.text), 'no emoji: ' + t); }
  assert.ok(!renderEmail({ headline: 'x', cta: { text: 'Go', href: 'data:text/html,x' } }).includes('data:text'));
});
