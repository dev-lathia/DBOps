// lib/notifyMessage.js — Batch 76 (feature plan 1.4, D14): what an outside message SAYS, for email, Google Chat and webhooks.
// Pure functions (no I/O); the clock and the time zone come from the caller's Date objects. Tests: test/alerts/notifyMessage.test.mjs.
//
// An event (built by lib/notifyPlan.js):
//   { type: 'raise' | 'worse' | 'resolve' | 'remind' | 'group' | 'test', alert, again, n, max, items, host }
//   alert = { id, key, kind, sev, env, source, host, msg, first_seen, resolved_at, reopen_count, alert_class, ack_by, assigned_to }
// ctx = { base (link base, e.g. https://dbops.example:8443), rule, group, now, runbook }
//   runbook (Batch 79) = { title, steps: ['1. …'], starter } from services/runbooks.js runbookFor() — its first steps go in the
//   message (raise / worse / remind only; never on a resolve, a group or a test).
// Titles (D14, rev 2): a plain [SEVERITY] tag + plain words, the same in email, Google Chat and the webhook — no emoji anywhere:
//   [CRITICAL] PROD · APPDB3: Database is DOWN (since 03:02)      [RESOLVED] PROD · APPDB3: Database is DOWN — lasted 5 min
import { BRAND, TONES, dot, esc, renderEmail, safeHref } from './emailLayout.js';

export const SEV = {
  crit: { word: 'Critical' }, warn: { word: 'Warning' }, info: { word: 'Info' },
};
// Categories for routing rules (feature plan 1.4). Every alert kind belongs to exactly one.
export const CATEGORIES = [
  ['availability', 'Availability (database / server down)'], ['space', 'Space (tablespace, FRA, disk, archiving)'], ['backup', 'Backups'],
  ['performance', 'Performance (CPU, memory, redo, database warnings)'], ['dataguard', 'Data Guard'], ['accounts', 'Accounts & passwords'],
  ['security', 'Security'], ['errors', 'Database errors (alert log ORA- errors, block corruption)'], ['checks', 'Design & hygiene checks (what the ATP checks find)'],
  ['dbops', 'DBOps itself (agents, collectors, registry)'],
];   // 'errors': Batch 78; 'checks': Batch 86
const CAT = {
  db_down: 'availability', server_offline: 'availability', no_data: 'availability', outage_review: 'availability',
  tablespace: 'space', fra: 'space', disk: 'space', archive_dest: 'space', archiver_stuck: 'space', noarchivelog: 'space',
  backup_failed: 'backup', no_backup: 'backup', backup_stale: 'backup', archbackup_stale: 'backup',
  cpu: 'performance', mem: 'performance', redo_switch: 'performance', db_crit: 'performance', db_warn: 'performance',
  two_primaries: 'dataguard', primary_unmonitored: 'dataguard', config_gap: 'dataguard',
  db_account: 'accounts', db_rotation: 'accounts',
  stale: 'dbops', unregistered: 'dbops',
  ora_error: 'errors', block_corruption: 'errors',   // Batch 78
  forecast: 'space', dbops_health: 'dbops',   // Batch 79
  atp_access: 'accounts',   // Batch 85
  atp_load: 'performance', atp_storage: 'space', atp_finding: 'checks',   // Batch 86
};
export const categoryOf = (kind) => CAT[kind] || 'dbops';
const hm = (d) => (d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '');
const dt = (d) => (d ? `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()} ${hm(d)}` : '');
const toDate = (v) => (v ? new Date(v) : null);
export function duration(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return m + ' min';
  if (m < 1440) return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  return Math.floor(m / 1440) + ' d' + (Math.floor((m % 1440) / 60) ? ' ' + Math.floor((m % 1440) / 60) + ' h' : '');
}
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const target = (a) => a.source || a.host || 'DBOps';
export const alertLink = (base, a) => (safeHref(base) && a && a.id != null ? String(base).replace(/\/+$/, '') + '/alerts?alert=' + Number(a.id) : safeHref(base) ? String(base).replace(/\/+$/, '') + '/alerts' : '');
const sevOf = (ev) => (ev.type === 'group' ? worst((ev.items || []).map((x) => x.sev)) : (ev.alert && ev.alert.sev) || 'info');
export const worst = (sevs) => (sevs.includes('crit') ? 'crit' : sevs.includes('warn') ? 'warn' : 'info');
const openMin = (a, now) => (a.first_seen ? (now - new Date(a.first_seen)) / 60000 : 0);

// The one-line title (email subject, Chat text, webhook "title").
export function titleOf(ev, now = new Date()) {
  // rev 2 (user, 02-12-2026): no emoji in subjects — a plain [TAG] in front carries the severity, professional in every inbox.
  const tag = (...w) => `[${w.filter(Boolean).join(' · ')}]`;
  if (ev.type === 'test') return '[TEST] DBOps notifications work';
  if (ev.type === 'group') {
    const items = ev.items || []; const s = worst(items.map((x) => x.sev)); const env = (items[0] && items[0].env) || '';
    return clip(`${tag(SEV[s].word.toUpperCase())} ${env ? env + ' · ' : ''}${ev.host}: ${items.length} new alerts`, 200);
  }
  const a = ev.alert; const s = SEV[a.sev] || SEV.info; const W = s.word.toUpperCase(); const env = a.env ? a.env + ' · ' : '';
  const body = `${target(a)}: ${clip(a.msg, 140)}`;
  if (ev.type === 'resolve') {
    const mins = a.resolved_at && a.first_seen ? (new Date(a.resolved_at) - new Date(a.first_seen)) / 60000 : null;
    return clip(`${tag('RESOLVED')} ${env}${body}${mins != null ? ' — lasted ' + duration(mins) : ''}`, 200);
  }
  if (ev.type === 'remind') return clip(`${tag(W, `REMINDER ${ev.n} of ${ev.max}`)} ${env}${body} — open ${duration(openMin(a, now))}, nobody on it yet`, 200);
  if (ev.type === 'worse') return clip(`${tag(W, 'WORSE')} ${env}${body}`, 200);
  const since = a.first_seen && a.alert_class !== 'B' ? ` (since ${hm(toDate(a.first_seen))})` : '';   // a review record names its own times
  return clip(`${tag(a.alert_class === 'B' ? 'REVIEW' : W)} ${env}${body}${ev.again ? ` — back again (${a.reopen_count}×)` : since}`, 200);
}
// What happened, in one sentence, under the title.
function sentenceOf(ev, now) {
  const a = ev.alert;
  switch (ev.type) {
    case 'resolve': return 'The problem is gone. DBOps closed the alert by itself after it stayed clear.';
    case 'worse': return `It got worse: now ${SEV[a.sev].word.toLowerCase()}.`;
    case 'remind': return `Still open after ${duration(openMin(a, now))} and nobody has said "I'm on it" yet.`;
    case 'group': return `${(ev.items || []).length} alerts were raised on ${ev.host} within a minute — probably one cause. They are listed together so you get one message, not ${(ev.items || []).length}.`;
    case 'test': return 'This is a test message from Admin › External notifications. If you can read it, this channel works.';
    default: return a.alert_class === 'B' ? 'This needs a person: open it in DBOps, say what happened and close it.' : (ev.again ? `It came back after it had cleared (${a.reopen_count} times so far).` : 'A new problem was found. DBOps keeps checking every minute and tells you when it clears.');
  }
}
// The details shown in the card (email) / widgets (Chat) / fields (webhook).
function factsOf(ev, now) {
  if (ev.type === 'test' || ev.type === 'group') return [];
  const a = ev.alert; const f = [];
  f.push(['What', a.msg]);
  if (a.source) f.push([a.kind === 'server_offline' || a.kind === 'disk' || a.kind === 'cpu' || a.kind === 'mem' ? 'Server' : 'Database', a.source]);
  if (a.host && a.host !== a.source) f.push(['Server', a.host]);
  if (a.env) f.push(['Environment', a.env]);
  f.push(['Severity', (SEV[a.sev] || SEV.info).word]);
  if (a.first_seen) f.push(['Since', dt(toDate(a.first_seen)) + (ev.type === 'resolve' ? '' : ' (' + duration(openMin(a, now)) + ' ago)')]);
  if (ev.type === 'resolve' && a.resolved_at) f.push(['Resolved', dt(toDate(a.resolved_at)) + ' — lasted ' + duration((new Date(a.resolved_at) - new Date(a.first_seen)) / 60000)]);
  if (a.ack_by && ev.type !== 'resolve') f.push(['On it', a.ack_by]);
  if (a.assigned_to && ev.type !== 'resolve') f.push(['Assigned to', a.assigned_to]);
  f.push(['Category', (CATEGORIES.find(([k]) => k === categoryOf(a.kind)) || [, ''])[1].replace(/ \(.*$/, '')]);
  return f;
}
const toneOf = (ev) => (ev.type === 'resolve' ? 'ok' : ev.type === 'test' ? 'brand' : sevOf(ev));
function badgeOf(ev) {
  if (ev.type === 'test') return 'TEST';
  if (ev.type === 'resolve') return [ev.alert.env, 'RESOLVED'].filter(Boolean).join(' · ');
  const env = ev.type === 'group' ? (ev.items[0] && ev.items[0].env) : ev.alert.env;
  const word = ev.type === 'remind' ? 'REMINDER' : SEV[sevOf(ev)].word.toUpperCase();
  return [env, word].filter(Boolean).join(' · ');
}
function why(ctx) {
  const r = ctx.rule ? `rule "${ctx.rule.name}"` : null; const gs = (ctx.groups || (ctx.group ? [ctx.group] : [])).map((x) => `"${x.name}"`); const g = gs.length ? (gs.length === 1 ? 'group ' : 'groups ') + gs.join(', ') : null;
  return r || g ? `You get this because ${[r, g].filter(Boolean).join(' sends to ')}. Change it in DBOps › Admin › External notifications.` : 'Sent by DBOps.';
}

// rev 2: the big number of the email (spotlight) and the small timeline — computed from the alert, never invented.
function spotlightOf(ev, now) {
  if (ev.type === 'test') return null;
  if (ev.type === 'group') return { value: String((ev.items || []).length), unit: 'alerts', caption: `on ${ev.host} within a minute`, side: [['Worst', SEV[worst(ev.items.map((x) => x.sev))].word]] };
  const a = ev.alert; const since = a.first_seen ? hm(toDate(a.first_seen)) : '';
  if (ev.type === 'resolve') {
    const mins = a.resolved_at && a.first_seen ? (new Date(a.resolved_at) - new Date(a.first_seen)) / 60000 : null;
    return mins == null ? null : { value: duration(mins), caption: 'Open in total', side: [['Raised', since], ['Resolved', a.resolved_at ? hm(toDate(a.resolved_at)) : '']] };
  }
  if (a.alert_class === 'B') return null;
  const open = a.first_seen ? duration(openMin(a, now)) : '';
  const m = String(a.msg || '').match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  if (m && Number(m[1]) <= 100) return { value: m[1], unit: '%', caption: 'Used', pct: Number(m[1]), side: [['Open for', open], ['Since', since]] };
  const down = /\b(DOWN|offline|not running|unreachable)\b/i.exec(String(a.msg || ''));
  if (down) return { value: /offline|unreachable/i.test(down[1]) ? 'OFFLINE' : 'DOWN', caption: target(a), side: [['Open for', open], ['Since', since]] };
  return open ? { value: open, caption: 'Open for', side: [['Since', since]] } : null;
}
function timelineOf(ev, ctx, now) {
  if (ev.type === 'test' || ev.type === 'group' || ev.type === 'review' || !ev.alert || !ev.alert.first_seen || ev.alert.alert_class === 'B') return null;
  const a = ev.alert; const raised = { label: 'Raised', time: hm(toDate(a.first_seen)), state: 'done', color: (TONES[a.sev] || TONES.info).bar };
  const rm = ctx.rule && Number(ctx.rule.remind_min) > 0 && Number(ctx.rule.remind_max) > 0 ? Number(ctx.rule.remind_min) : 0;
  const plus = (m) => hm(new Date(now.getTime() + m * 60000));
  if (ev.type === 'resolve') return [raised, { label: 'Resolved', time: a.resolved_at ? hm(toDate(a.resolved_at)) : hm(now), state: 'now' }];
  if (ev.type === 'remind') return [raised, { label: `Reminder ${ev.n} of ${ev.max}`, time: hm(now), state: 'now' },
    ev.n < ev.max && rm ? { label: 'Next reminder', time: plus(rm), state: 'next' } : { label: 'No more reminders', time: '', state: 'next' }];
  return [raised, { label: ev.type === 'worse' ? 'Got worse' : 'This message', time: hm(now), state: 'now' },
    rm ? { label: 'Reminder if nobody is on it', time: plus(rm), state: 'next' } : { label: 'Resolved', time: 'when it clears', state: 'next' }];
}
// Batch 79: the runbook's first steps travel with the alert (who reads the message on a phone knows what to do first).
const RB_TYPES = new Set(['raise', 'worse', 'remind']);
export const runbookOf = (ev, ctx) => (ctx && ctx.runbook && Array.isArray(ctx.runbook.steps) && ctx.runbook.steps.length && RB_TYPES.has(ev.type) && ev.alert ? ctx.runbook : null);
const rbHeading = (rb) => (rb.starter ? 'First steps (DBOps starter)' : 'First steps (your team\'s runbook)');
const stepText = (x) => String(x).replace(/^\d{1,2}[.)]\s*/, '');
function runbookBlock(rb, link) {
  const rows = rb.steps.map((x, i) => `<tr><td width="34" valign="top" style="padding:${i ? 8 : 14}px 0 0 16px;"><div style="width:22px;height:22px;line-height:22px;border-radius:11px;text-align:center;`
    + `background:${BRAND.graphite};color:${BRAND.lime};font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:11px;font-weight:700;">${i + 1}</div></td>`
    + `<td valign="top" style="padding:${i ? 9 : 15}px 16px 0 8px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:13px;line-height:19px;color:${BRAND.text};">${esc(clip(stepText(x), 220))}</td></tr>`).join('');
  const head = `<tr><td colspan="2" style="padding:14px 16px 0 16px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:11px;line-height:14px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:${BRAND.muted};">${esc(rbHeading(rb))}</td></tr>`;
  const foot = `<tr><td colspan="2" style="padding:12px 16px 14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:12px;line-height:18px;color:${BRAND.muted};">`
    + (link ? `The whole runbook, with the commands to copy, is on the alert: <a href="${esc(link)}" style="color:${BRAND.link};font-weight:600;text-decoration:none;">open it&nbsp;&#8594;</a>` : 'The whole runbook is on the alert in DBOps.') + '</td></tr>';
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid ${BRAND.line};border-radius:14px;border-collapse:separate;background:${BRAND.card};" bgcolor="${BRAND.card}">${head}${rows}${foot}</table>`;
}
export function emailFor(ev, ctx = {}) {
  const now = ctx.now || new Date();
  const subject = titleOf(ev, now); const tone = toneOf(ev); const t = TONES[tone];
  const link = ev.type === 'group' ? alertLink(ctx.base, null) : ev.type === 'test' ? (safeHref(ctx.base) || '') : alertLink(ctx.base, ev.alert);
  const facts = factsOf(ev, now);
  const blocks = [];
  if (ev.type === 'group') {
    const rows = (ev.items || []).map((x, i) => `<tr><td width="22" style="padding:14px 0 12px 16px;${i ? `border-top:1px solid ${BRAND.line};` : ''}vertical-align:top;">${dot((TONES[x.sev] || TONES.info).bar, 8)}</td>`
      + `<td style="padding:10px 16px 10px 8px;${i ? `border-top:1px solid ${BRAND.line};` : ''}font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:13px;line-height:19px;color:${BRAND.text};"><span style="font-weight:600;color:${BRAND.ink};">${esc(target(x))}</span><br>${esc(clip(x.msg, 160))}`
      + (alertLink(ctx.base, x) ? ` &nbsp;<a href="${esc(alertLink(ctx.base, x))}" style="color:${BRAND.link};text-decoration:none;font-weight:600;">Open&nbsp;&#8594;</a>` : '') + '</td></tr>').join('');
    blocks.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid ${BRAND.line};border-radius:14px;border-collapse:separate;">${rows}</table>`);
  }
  const rb = runbookOf(ev, ctx); if (rb) blocks.push(runbookBlock(rb, link));   // Batch 79
  const headline = ev.type === 'group' ? `${ev.host}: ${(ev.items || []).length} new alerts` : ev.type === 'test' ? 'Notifications are working'
    : ev.type === 'resolve' ? `${target(ev.alert)} is back to normal` : clip(ev.alert.msg, 160);
  const intro = ev.type === 'resolve' ? `Cleared: "${clip(ev.alert.msg, 140)}". DBOps closed the alert by itself after it stayed clear.` : sentenceOf(ev, now);
  const label = ev.type === 'group' ? 'Grouped alert' : ev.type === 'test' ? 'Test message' : ev.type === 'resolve' ? 'Resolved' : ev.type === 'remind' ? `Reminder ${ev.n} of ${ev.max}`
    : ev.type === 'worse' ? 'Got worse' : ev.alert.alert_class === 'B' ? 'Please review' : ev.again ? 'Back again' : 'New alert';
  // no emoji (rev 2): the status pill + colours carry the severity
  const html = renderEmail({
    title: subject, preheader: sentenceOf(ev, now), tone, status: { text: badgeOf(ev) }, label: ev.type === 'group' || ev.type === 'test' ? label : `${label} · ${target(ev.alert)}`,
    headline, intro, spotlight: spotlightOf(ev, now), timeline: timelineOf(ev, ctx, now),
    facts: facts.filter(([k]) => !['What', 'Since', 'Severity'].includes(k)), blocksHtml: blocks,   // headline / pill / spotlight already say these
    manageHref: safeHref(ctx.base) ? String(ctx.base).replace(/\/+$/, '') + '/admin/notifications' : '',
    cta: link ? { text: ev.type === 'group' ? 'Open the alerts in DBOps' : ev.type === 'test' ? 'Open DBOps' : ev.type === 'resolve' ? 'See the timeline' : 'Open in DBOps', href: link,
      sub: ev.type === 'test' ? '' : ev.type === 'group' ? 'Opens the alerts list, filtered to this server' : ev.type === 'resolve' ? 'Opens the alert with its full timeline' : 'Opens this alert directly in DBOps' } : null,
    note: ev.type === 'raise' || ev.type === 'remind' ? { tone, mark: '!', title: 'What to do', text: ev.alert.alert_class === 'B' ? 'Open it, choose the cause (or write a note) and close it. Nobody is reminded once it is closed.' : 'Open it and press "I\'m on it" so the team knows somebody is looking — reminders stop. If it is planned work, add a maintenance window next time.' } : null,
    footer: [why(ctx), 'Automated message — please do not reply.'], caption: 'DBOps alert notification',
  });
  const text = [subject, '', sentenceOf(ev, now), '',
    ...facts.map(([k, v]) => `${k}: ${v}`),
    ...(ev.type === 'group' ? (ev.items || []).map((x) => `- ${target(x)}: ${clip(x.msg, 160)}`) : []),
    ...(runbookOf(ev, ctx) ? ['', rbHeading(ctx.runbook) + ':', ...ctx.runbook.steps.map((x, i) => `${i + 1}. ${clip(stepText(x), 220)}`)] : []),   // Batch 79
    ...(link ? ['', 'Open in DBOps: ' + link] : []), '', why(ctx)].join('\n');
  return { subject, text, html, accent: t.bar };
}

// Google Chat: a card (cardsV2) with the facts and an "Open in DBOps" button; `text` is what the phone notification shows.
export function chatFor(ev, ctx = {}) {
  const now = ctx.now || new Date();
  const title = titleOf(ev, now);
  const link = ev.type === 'group' ? alertLink(ctx.base, null) : ev.type === 'test' ? (safeHref(ctx.base) || '') : alertLink(ctx.base, ev.alert);
  const widgets = [{ textParagraph: { text: esc(sentenceOf(ev, now)) } }];
  for (const [k, v] of factsOf(ev, now)) if (k !== 'What') widgets.push({ decoratedText: { topLabel: k, text: esc(v) } });
  if (ev.type === 'group') for (const x of (ev.items || []).slice(0, 20)) widgets.push({ decoratedText: { topLabel: target(x), text: `${SEV[x.sev] ? SEV[x.sev].word.toUpperCase() + ' · ' : ''}${esc(clip(x.msg, 160))}`, wrapText: true } });
  const rb = runbookOf(ev, ctx);   // Batch 79
  if (rb) widgets.push({ textParagraph: { text: `<b>${esc(rbHeading(rb))}</b><br>` + rb.steps.map((x, i) => `${i + 1}. ${esc(clip(stepText(x), 200))}`).join('<br>') } });
  if (link) widgets.push({ buttonList: { buttons: [{ text: ev.type === 'group' ? 'Open the alerts in DBOps' : 'Open in DBOps', onClick: { openLink: { url: link } } }] } });
  const sub = ev.type === 'group' || ev.type === 'test' ? 'DBOps' : [ev.alert.env, target(ev.alert), ev.alert.host && ev.alert.host !== ev.alert.source ? ev.alert.host : null].filter(Boolean).join(' · ');
  return { text: title, cardsV2: [{ cardId: 'dbops-' + (ev.type === 'group' ? 'group' : ev.alert ? ev.alert.id : 'test'), card: { header: { title: clip(title, 120), subtitle: clip(sub, 120) }, sections: [{ widgets }] } }] };
}

// Generic webhook: a plain JSON body any script / Teams / Slack relay can read.
export function webhookFor(ev, ctx = {}) {
  const now = ctx.now || new Date(); const a = ev.alert || null;
  return {
    source: 'dbops', version: 1, event: ev.type, title: titleOf(ev, now), severity: sevOf(ev), sent_at: now.toISOString(),
    link: ev.type === 'group' ? alertLink(ctx.base, null) : alertLink(ctx.base, a) || null,
    rule: ctx.rule ? ctx.rule.name : null,
    alert: a ? { id: a.id, key: a.key, kind: a.kind, category: categoryOf(a.kind), environment: a.env || null, target: a.source || null, server: a.host || null,
      message: a.msg, since: a.first_seen || null, resolved_at: a.resolved_at || null, reopened: a.reopen_count || 0, acknowledged_by: a.ack_by || null } : null,
    reminder: ev.type === 'remind' ? { n: ev.n, of: ev.max } : undefined,
    items: ev.type === 'group' ? (ev.items || []).map((x) => ({ id: x.id, kind: x.kind, severity: x.sev, target: x.source, message: x.msg, link: alertLink(ctx.base, x) })) : undefined,
    host: ev.type === 'group' ? ev.host : undefined,
    runbook: runbookOf(ev, ctx) ? { title: ctx.runbook.title, starter: !!ctx.runbook.starter, steps: ctx.runbook.steps.map(stepText) } : undefined,   // Batch 79
  };
}

// A realistic sample for "Preview" (nothing is read from the database).
export function sampleEvent(type, now = new Date()) {
  const ago = (m) => new Date(now.getTime() - m * 60000).toISOString();
  const a = { id: 1234, key: 'db_down:db:7', kind: 'db_down', sev: 'crit', env: 'PROD', source: 'APPDB3', host: 'db-srv-03', msg: 'Database is DOWN — instance not running', first_seen: ago(12), reopen_count: 0, alert_class: 'A' };
  if (type === 'resolve') return { type, alert: { ...a, first_seen: ago(17), resolved_at: ago(0) } };
  if (type === 'worse') return { type, alert: { ...a, id: 1240, key: 'tablespace:db:7:USERS', kind: 'tablespace', msg: 'Tablespace USERS is 97.2% full', first_seen: ago(95) } };
  if (type === 'remind') return { type, n: 2, max: 4, alert: { ...a, first_seen: ago(64) } };
  if (type === 'review') return { type: 'raise', alert: { ...a, id: 1250, kind: 'outage_review', sev: 'warn', alert_class: 'B', msg: 'Unplanned outage 03-12 03:02–03:07 (5 min) — please review: what caused it?', first_seen: ago(3) } };
  if (type === 'group') return { type, host: 'db-srv-04', items: [
    { ...a, id: 1301, kind: 'server_offline', source: 'db-srv-04', host: 'db-srv-04', msg: 'Server is offline (no heartbeat for 3 min)' },
    { ...a, id: 1302, source: 'ORDERSDB', host: 'db-srv-04', msg: 'Database is DOWN — instance not running' },
    { ...a, id: 1303, source: 'BILLDB', host: 'db-srv-04', msg: 'Database is DOWN — instance not running' },
    { ...a, id: 1304, sev: 'warn', kind: 'stale', source: 'HRDB', host: 'db-srv-04', msg: 'Database telemetry is 4 min old (collector stopped or agent offline)' }] };
  if (type === 'test') return { type };
  return { type: 'raise', alert: a };
}
