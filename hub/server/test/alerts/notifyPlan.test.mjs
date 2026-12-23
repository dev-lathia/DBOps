// Batch 76 — lib/notifyPlan.js: when an outside message is sent and to whom. Run: node --test test/alerts/notifyPlan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDispatch, ruleMatches, groupRaises, deliveriesFor, eventForRule, validateRule, validateGroup, validateDest, validateSettings, maskUrl, FLAP_MAX } from '../../lib/notifyPlan.js';

const now = new Date('2026-12-02T10:00:00Z');
const ago = (m) => new Date(now.getTime() - m * 60000).toISOString();
const R = (o = {}) => ({ id: 1, name: 'PROD critical', active: true, environments: 'PROD', min_sev: 'crit', categories: 'ANY', group_ids: [7], via: 'EMAIL,GCHAT',
  on_raise: true, on_worse: true, on_resolve: true, remind_min: 30, remind_max: 4, ...o });
const A = (o = {}) => ({ id: 100, key: 'db_down:db:7', kind: 'db_down', sev: 'crit', env: 'PROD', source: 'APPDB3', host: 'srv3', msg: 'Database is DOWN', first_seen: ago(5), reopen_count: 0, alert_class: 'A', ...o });
const S = (o = {}) => ({ sent_sev: 'crit', raised_sent: 1, resolved_sent: 0, reopen_seen: 0, reminders: 0, last_sent_at: ago(5), ...o });

test('rule matching: environment, lowest severity, category', () => {
  assert.equal(ruleMatches(R(), A()), true);
  assert.equal(ruleMatches(R(), A({ env: 'TEST' })), false);
  assert.equal(ruleMatches(R(), A({ sev: 'warn' })), false);
  assert.equal(ruleMatches(R({ min_sev: 'warn', categories: 'space,backup' }), A({ kind: 'tablespace', sev: 'warn' })), true);
  assert.equal(ruleMatches(R({ categories: 'space' }), A()), false);
  assert.equal(ruleMatches(R({ active: false }), A()), false);
  assert.equal(ruleMatches(R({ environments: 'ANY', min_sev: 'info' }), A({ env: 'DEV', sev: 'info' })), true);
});
test('first run after the migration only records (no flood)', () => {
  const p = planDispatch({ open: [A()], rules: [R()], now, baseline: true });
  assert.equal(p.events.length, 0); assert.equal(p.patches[0].raised_sent, 1);
});
test('new alert -> raised once; same alert next run -> nothing', () => {
  const p = planDispatch({ open: [A()], rules: [R()], now });
  assert.equal(p.events.length, 1); assert.equal(p.events[0].type, 'raise'); assert.equal(p.patches[0].sent_sev, 'crit');
  const p2 = planDispatch({ open: [A()], state: new Map([[100, S()]]), rules: [R()], now });
  assert.equal(p2.events.length, 0);
});
test('got worse -> sent; got better -> remembered quietly', () => {
  const r = R({ min_sev: 'warn' });
  const w = planDispatch({ open: [A({ sev: 'crit' })], state: new Map([[100, S({ sent_sev: 'warn' })]]), rules: [r], now });
  assert.equal(w.events[0].type, 'worse');
  const b = planDispatch({ open: [A({ sev: 'warn' })], state: new Map([[100, S()]]), rules: [r], now });
  assert.equal(b.events.length, 0); assert.equal(b.patches[0].sent_sev, 'warn');
});
test('reminders: every 30 min, at most 4, only while nobody is on it', () => {
  const st = new Map([[100, S({ last_sent_at: ago(31) })]]);
  const p = planDispatch({ open: [A({ first_seen: ago(31) })], state: st, rules: [R()], now });
  assert.equal(p.events[0].type, 'remind'); assert.equal(p.events[0].n, 1); assert.equal(p.events[0].max, 4); assert.equal(p.patches[0].reminders, 1);
  assert.equal(planDispatch({ open: [A({ ack_by: 'axar' })], state: st, rules: [R()], now }).events.length, 0, 'acknowledged');
  assert.equal(planDispatch({ open: [A({ snoozed: true })], state: st, rules: [R()], now }).events.length, 0, 'snoozed');
  assert.equal(planDispatch({ open: [A()], state: new Map([[100, S({ last_sent_at: ago(10) })]]), rules: [R()], now }).events.length, 0, 'not yet due');
  assert.equal(planDispatch({ open: [A()], state: new Map([[100, S({ last_sent_at: ago(40), reminders: 4 })]]), rules: [R()], now }).events.length, 0, 'max reached');
  assert.equal(planDispatch({ open: [A()], state: st, rules: [R({ remind_min: 0 })], now }).events.length, 0, 'rule without reminders');
});
test('resolved -> sent once (not for review records, not for removed targets, not if never sent)', () => {
  const res = A({ resolved_at: ago(0) });
  const p = planDispatch({ resolved: [res], state: new Map([[100, S()]]), rules: [R()], now });
  assert.equal(p.events[0].type, 'resolve'); assert.equal(p.patches[0].resolved_sent, 1);
  assert.equal(planDispatch({ resolved: [res], state: new Map([[100, S({ resolved_sent: 1 })]]), rules: [R()], now }).events.length, 0);
  assert.equal(planDispatch({ resolved: [res], rules: [R()], now }).events.length, 0, 'never sent');
  assert.equal(planDispatch({ resolved: [{ ...res, resolve_note: 'target_removed' }], state: new Map([[100, S()]]), rules: [R()], now }).events.length, 0);
  assert.equal(planDispatch({ resolved: [{ ...res, alert_class: 'B' }], state: new Map([[100, S()]]), rules: [R()], now }).events.length, 0);
});
test('maintenance: nothing is sent and nothing remembered (an overrun is sent later)', () => {
  const p = planDispatch({ open: [A({ maintenance: { window_id: 1 } })], rules: [R()], now });
  assert.equal(p.events.length, 0); assert.equal(p.patches.length, 0);
});
test('came back after it cleared -> "again"; flapping goes quiet after FLAP_MAX', () => {
  const p = planDispatch({ open: [A({ reopen_count: 1 })], state: new Map([[100, S({ resolved_sent: 1 })]]), rules: [R()], now });
  assert.equal(p.events[0].type, 'raise'); assert.equal(p.events[0].again, true);
  const q = planDispatch({ open: [A({ reopen_count: FLAP_MAX + 1 })], state: new Map([[100, S({ reopen_seen: FLAP_MAX, resolved_sent: 1 })]]), rules: [R()], now });
  assert.equal(q.events.length, 0); assert.equal(q.patches[0].reopen_seen, FLAP_MAX + 1);
});
test('review records (class B) are sent once, never reminded', () => {
  const rv = A({ id: 200, kind: 'outage_review', sev: 'warn', alert_class: 'B' });
  const r = R({ min_sev: 'warn' });
  assert.equal(planDispatch({ open: [rv], rules: [r], now }).events[0].type, 'raise');
  assert.equal(planDispatch({ open: [rv], state: new Map([[200, S({ sent_sev: 'warn', last_sent_at: ago(90) })]]), rules: [r], now }).events.length, 0);
});
test('spam guard: 4 new alerts on one server -> one grouped message; a rule gets only what it matched', () => {
  const open = [A({ id: 1 }), A({ id: 2, source: 'DB2' }), A({ id: 3, source: 'DB3' }), A({ id: 4, source: 'DB4', sev: 'warn', kind: 'stale' }), A({ id: 5, host: 'other' })];
  const crit = R(); const all = R({ id: 2, name: 'all', min_sev: 'warn' });
  const p = planDispatch({ open, rules: [crit, all], now, groupMin: 4 });
  const g = p.events.find((e) => e.type === 'group'); assert.ok(g); assert.equal(g.items.length, 4); assert.equal(g.host, 'srv3');
  assert.equal(p.events.filter((e) => e.type === 'raise').length, 1, 'the other server stays a single message');
  assert.equal(eventForRule(g, crit).items.length, 3); assert.equal(eventForRule(g, all).items.length, 4);
  const one = groupRaises([{ type: 'raise', alert: A(), rules: [crit] }], 4); assert.equal(one[0].type, 'raise');
  assert.equal(planDispatch({ open, rules: [crit], now, groupMin: 0 }).events.length, 4, 'grouping off');
});
test('deliveries: the rule picks the channels from the group', () => {
  const dests = new Map([[5, { id: 5, dtype: 'GCHAT', active: true, name: 'ops', masked: 'x' }], [6, { id: 6, dtype: 'WEBHOOK', active: true }], [8, { id: 8, dtype: 'GCHAT', active: false }]]);
  const group = { members: [{ member_type: 'EMAIL', email: 'a@x.com' }, { member_type: 'EMAIL', email: 'b@x.com' }, { member_type: 'DEST', dest_id: 5 }, { member_type: 'DEST', dest_id: 6 }, { member_type: 'DEST', dest_id: 8 }] };
  const d = deliveriesFor({}, R(), group, dests);
  assert.deepEqual(d.map((x) => x.channel), ['EMAIL', 'GCHAT']); assert.deepEqual(d[0].to, ['a@x.com', 'b@x.com']);
  assert.deepEqual(deliveriesFor({}, R({ via: 'WEBHOOK' }), group, dests).map((x) => x.channel), ['WEBHOOK']);  // several groups: one email to everybody (merged, no duplicates), each space once
  const g2 = { members: [{ member_type: 'EMAIL', email: 'B@x.com' }, { member_type: 'EMAIL', email: 'c@x.com' }, { member_type: 'DEST', dest_id: 5 }] };
  const m = deliveriesFor({}, R(), [group, g2], dests);
  assert.deepEqual(m.map((x) => x.channel), ['EMAIL', 'GCHAT']); assert.deepEqual(m[0].to, ['a@x.com', 'b@x.com', 'c@x.com']);
});
test('input checks', () => {
  assert.equal(validateRule({ name: 'x', min_sev: 'crit', group_ids: [7, 8], via: ['EMAIL'] }, { groupIds: new Set([7, 8]), environments: ['PROD'] }).ok, true);
  assert.match(validateRule({ name: 'x', min_sev: 'crit', group_ids: [], via: ['EMAIL'] }, { groupIds: new Set([7]) }).errors.join(), /at least one recipient group/);
  const bad = validateRule({ name: '', min_sev: 'big', group_id: 9, via: [], environments: ['MARS'], remind_min: 5 }, { groupIds: new Set([7]), environments: ['PROD'] });
  assert.equal(bad.ok, false); assert.ok(bad.errors.length >= 5);
  assert.equal(validateGroup({ name: 'g', emails: 'a@x.com, b@x.com' }).value.emails.length, 2);
  assert.equal(validateGroup({ name: 'g', emails: 'nope' }).ok, false);
  assert.equal(validateGroup({ name: 'g' }).ok, false, 'empty group');
  assert.equal(validateDest({ dtype: 'GCHAT', name: 'ops', url: 'https://chat.googleapis.com/v1/spaces/AAAAbc123/messages?key=k&token=t' }).ok, true);
  assert.equal(validateDest({ dtype: 'GCHAT', name: 'ops', url: 'https://evil.example/x' }).ok, false);
  assert.equal(validateDest({ dtype: 'WEBHOOK', name: 'w', url: 'ftp://x' }).ok, false);
  assert.equal(validateDest({ dtype: 'WEBHOOK', name: 'w', url: 'https://x/y', header_value: 'a\nb' }).ok, false);
  assert.equal(validateSettings({ email_from: 'dbops-alerts@example.com', reply_to: '', group_min: 4, link_base: 'https://dbops.example:8443/' }).value.link_base, 'https://dbops.example:8443');
  assert.equal(validateSettings({ email_from: 'x\r\nBcc: y@z.com' }).ok, false, 'header injection');
});
test('masked address never shows the key or token', () => {
  const m = maskUrl('https://chat.googleapis.com/v1/spaces/AAAAbc123xyz/messages?key=SECRETKEY&token=SECRETTOKEN');
  assert.equal(m, 'chat.googleapis.com/…/spaces/AAA…xyz'); assert.ok(!/SECRET/.test(m));
  assert.ok(!/secret/.test(maskUrl('https://hooks.example.com/path/secret-token-abcd')));
});
