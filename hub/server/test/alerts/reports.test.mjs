// Unit tests for the report emails (Batch 77): lib/reportBuild.js + lib/reportEmail.js + the report blocks in lib/emailLayout.js.
// Run: node --test test/alerts/reports.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availability, buildReport, isDue, nextRun, periodKey, periodOf, scopeFacts, validateReportSettings } from '../../lib/reportBuild.js';
import { reportEmail } from '../../lib/reportEmail.js';
import { sampleFacts } from './reportFixtures.mjs';

const BASE = 'http://hub:8090';
const NOW = new Date(2026, 11, 2, 8, 0);                     // Wed 2 Dec 2026 08:00, hub local time
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2B50}\u{2B55}\u{1F000}-\u{1F2FF}]/u;

test('periods: daily = last 24 h, weekly = 7 days, monthly = the previous calendar month', () => {
  const d = periodOf('daily', NOW); assert.equal(NOW - d.from, 86400000); assert.equal(d.from - d.prevFrom, 86400000);
  const w = periodOf('weekly', NOW); assert.equal(w.to.getHours(), 0); assert.equal(w.to.getDate(), 2); assert.equal(w.from.getDate(), 25); assert.equal(w.label, 'Wed 25 Nov – Tue 1 Dec');
  const m = periodOf('monthly', new Date(2026, 11, 1, 8, 0)); assert.equal(m.label, 'November 2026'); assert.equal(m.from.getDate(), 1); assert.equal(m.to.getMonth(), 11);
  assert.equal(periodOf('monthly', new Date(2026, 0, 1, 8)).label, 'December 2025');
});

test('due: after the time, on the right day, once per period', () => {
  const s = { on: true, at: '08:00' };
  assert.equal(isDue('daily', s, new Date(2026, 11, 2, 7, 59), null), false);
  assert.equal(isDue('daily', s, NOW, null), true);
  assert.equal(isDue('daily', s, NOW, periodKey('daily', NOW)), false);        // already sent today
  assert.equal(isDue('daily', { ...s, on: false }, NOW, null), false);
  assert.equal(isDue('weekly', { ...s, weekday: 'MON' }, NOW, null), false);   // Wednesday
  assert.equal(isDue('weekly', { ...s, weekday: 'WED' }, NOW, null), true);
  assert.equal(isDue('monthly', { ...s, monthday: 1 }, new Date(2026, 11, 1, 9), null), true);
  assert.equal(isDue('monthly', { ...s, monthday: 1 }, new Date(2026, 11, 1, 9), '2026-12'), false);
  const nx = nextRun('weekly', { ...s, weekday: 'MON' }, NOW, null); assert.equal(nx.getDay(), 1); assert.equal(nx.getHours(), 8);
  assert.equal(nextRun('daily', { on: false }, NOW, null), null);
  assert.equal(nextRun('daily', s, NOW, periodKey('daily', NOW)).getDate(), 3);   // sent today -> tomorrow
});

test('settings validation', () => {
  const ctx = { groupIds: new Set([7, 8]), environments: ['RND', 'DEV', 'TEST', 'PROD'] };
  assert.equal(validateReportSettings('daily', { on: true, groups: [] }, ctx).ok, false);   // on needs a group
  const ok = validateReportSettings('weekly', { on: true, at: '07:30', weekday: 'fri', envs: ['prod', 'test'], groups: [7, '8'] }, ctx);
  assert.deepEqual(ok.value, { on: true, at: '07:30', weekday: 'FRI', envs: ['PROD', 'TEST'], groups: [7, 8], chat: true });
  assert.equal(validateReportSettings('daily', { at: '25:00' }, ctx).ok, false);
  assert.equal(validateReportSettings('monthly', { monthday: 31 }, ctx).ok, false);
  assert.equal(validateReportSettings('daily', { groups: [99] }, ctx).ok, false);
  assert.deepEqual(validateReportSettings('daily', { envs: [] }, ctx).value.envs, ['ANY']);
});

test('availability: unplanned minutes only; a planned window does not count', () => {
  const f = sampleFacts(NOW); const p = periodOf('daily', NOW);
  const av = availability(f.databases, f.alerts, p.from, p.to);
  const rep = av.find((x) => x.name === 'REPORTS'); const hr = av.find((x) => x.name === 'HRDB');
  assert.ok(Math.abs(rep.unplanned_min - 16.8) < 0.5); assert.equal(rep.outages, 1);
  assert.equal(hr.unplanned_min, 0); assert.ok(hr.planned_min > 30); assert.equal(hr.pct, 100);
});

test('daily report: headline, sections, no duplicates in Backups, links to DBOps', () => {
  const r = buildReport('daily', sampleFacts(NOW), NOW, { base: BASE });
  assert.equal(r.headline, '5 things need action');                // 3 open problems + 1 review + 1 silent agent
  assert.equal(r.subject, '[DAILY] 5 things need action · Wed 2 Dec');
  assert.equal(r.tone, 'crit');
  const ids = r.sections.map((s) => s.id);
  assert.deepEqual(ids, ['needs', 'outages', 'backups', 'space', 'expiring', 'agents', 'planned', 'changes']);
  const needs = r.sections.find((s) => s.id === 'needs').items;
  assert.equal(needs[0].tone, 'crit'); assert.match(needs[0].href, /^http:\/\/hub:8090\/alerts\?alert=501$/);
  assert.ok(needs.some((x) => /Asha is on it/.test(x.meta)));
  assert.ok(!r.sections.find((s) => s.id === 'backups').items.some((x) => /31 h/.test(x.title)));   // open: already under Needs action
  const space = r.sections.find((s) => s.id === 'space').items; assert.equal(space[0].meta, 'full in 4 days'); assert.equal(space.length, 3);
  const out = r.sections.find((s) => s.id === 'outages').items; assert.ok(out.some((o) => o.planned)); assert.ok(out.some((o) => !o.planned));
  assert.equal(r.hours.length, 24); assert.ok(r.hours.some((h) => h.state === 'down'));
  assert.equal(r.fleet[0].env, 'PROD');
  assert.equal(r.spotlight.value, '14/17');
});

test('scope: a PROD-only report sees only PROD', () => {
  const r = buildReport('daily', sampleFacts(NOW), NOW, { base: BASE, envs: ['PROD'] });
  assert.equal(r.dbCount, 10); assert.ok(r.fleet.every((e) => e.env === 'PROD'));
  assert.ok(!r.sections.some((s) => s.items.some((it) => /ORDERS_T|QA1|test-srv/.test(it.title))));
  assert.match(r.subject, / · PROD$/);
  const f = scopeFacts(sampleFacts(NOW), ['DEV']); assert.equal(f.databases.length, 2);
});

test('all clear: calm headline and the quiet box', () => {
  const r = buildReport('daily', sampleFacts(NOW), NOW, { base: BASE, envs: ['DEV'] });
  assert.equal(r.headline, 'All clear across 2 databases'); assert.equal(r.tone, 'ok');
  assert.ok(r.quiet.includes('Needs action'));
  const m = reportEmail(r, { base: BASE });
  assert.match(m.html, /All quiet/);
});

test('weekly: availability, comparison with last week, noisiest, growth', () => {
  const now = new Date(2026, 11, 7, 8, 0);
  const r = buildReport('weekly', sampleFacts(now), now, { base: BASE });
  assert.match(r.headline, /^99\.\d\d% available, 2 unplanned outages$/);   // the 7 full days before Mon 7 Dec: DEVDB2 and APPDB3
  assert.equal(r.kpis[0].label, 'Alerts raised'); assert.equal(typeof r.kpis[0].delta, 'number');
  assert.equal(r.days.length, 7);
  assert.ok(r.availability.rows.length >= 2 && r.availability.rows[0].pct <= r.availability.rows[1].pct);
  const noisy = r.sections.find((s) => s.id === 'noisy').items; assert.equal(noisy[0].meta, '5 times');
  const growth = r.sections.find((s) => s.id === 'growth').items; assert.equal(growth[0].title, 'ORDERS'); assert.match(growth[0].meta, /GB a week$/);
  const bk = r.sections.find((s) => s.id === 'backups').items; assert.match(bk[0].title, /^Longest gap: PAYDB/);
});

test('email: layout rules hold for every report (tables, no absolute positioning, no emoji, links escaped)', () => {
  for (const [kind, now, envs] of [['daily', NOW, null], ['weekly', new Date(2026, 11, 7, 8), null], ['monthly', new Date(2026, 11, 1, 8), ['PROD']], ['daily', NOW, ['DEV']]]) {
    const m = reportEmail(buildReport(kind, sampleFacts(now), now, { base: BASE, envs }), { base: BASE, groups: ['PROD DBAs'] });
    assert.ok(!/position\s*:\s*absolute/i.test(m.html), kind);
    assert.ok(!EMOJI.test(m.subject) && !EMOJI.test(m.html) && !EMOJI.test(m.text), kind + ' emoji');
    assert.match(m.subject, /^\[(DAILY|WEEKLY|MONTHLY)\] /);
    assert.match(m.html, /Manage notifications/);
    assert.match(m.html, new RegExp('href="http://hub:8090/reports\\?kind=' + kind + '"'));
    assert.ok(m.text.includes('Open in DBOps: http://hub:8090/reports?kind=' + kind));
    assert.ok(m.chat.cardsV2[0].card.header.title.length <= 120);
    assert.equal(m.webhook.event, 'report');
  }
});

test('email: hostile names are escaped', () => {
  const f = sampleFacts(NOW); f.databases[0].name = '<script>x</script>';
  f.alerts.push({ id: 900, kind: 'tablespace', sev: 'crit', entity_type: 'DATABASE', entity_id: f.databases[0].id, source: '<b>evil</b>', host: 'h', env: 'PROD', msg: '"><img src=x onerror=1>', first_seen: new Date(NOW - 3600000).toISOString(), resolved_at: null, alert_class: 'A', reopen_count: 0 });
  const m = reportEmail(buildReport('daily', f, NOW, { base: BASE }), { base: BASE });
  assert.ok(!m.html.includes('<script>x') && !m.html.includes('<img src=x') && !m.html.includes('<b>evil'));
});

test('no base link: no button, no broken href', () => {
  const m = reportEmail(buildReport('daily', sampleFacts(NOW), NOW, { base: '' }), {});
  assert.ok(!/href=""/.test(m.html)); assert.ok(!/Open the morning check/.test(m.html));
});
