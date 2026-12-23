// lib/reportEmail.js — Batch 77: a report model (lib/reportBuild.js) as an email, a Google Chat summary card and plain text.
// Pure; uses the one email layout (lib/emailLayout.js) and its report blocks. No emoji anywhere (D14); the subject carries a
// plain tag: "[DAILY] 3 things need action · Wed 2 Dec". Unit tests: test/alerts/reports.test.mjs.
import { BRAND, dayBars, esc, fleetStrip, hourStrip, itemList, kpiRow, meterList, quietBox, renderEmail, safeHref, section } from './emailLayout.js';
import { fmtPct, hm, slaTone } from './reportBuild.js';

const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const SOFT = `font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;line-height:16px;color:${BRAND.faint};`;

export function reportEmail(r, ctx = {}) {
  const p = r.period; const base = ctx.base || '';
  const blocks = [];
  blocks.push(kpiRow(r.kpis, r.kind === 'weekly' ? 'last week' : r.kind === 'monthly' ? 'the month before' : 'yesterday'));
  if (r.kind === 'daily') {
    if (r.fleet && r.fleet.length) blocks.push(section('The fleet right now', fleetStrip(r.fleet), { count: r.dbCount }));
    if (r.hours) {
      const raised = r.hours.reduce((s, h) => s + h.raised, 0);
      blocks.push(section('The last 24 hours', hourStrip(r.hours) + `<div style="margin-top:8px;${SOFT}">Each block is one hour, ${hm(p.from)} yesterday to ${hm(p.to)} today, coloured by the worst alert raised in it (red while a database was down without a planned window). ${raised} raised in total.</div>`));
    }
  } else {
    if (r.days && r.days.length) blocks.push(section(r.kind === 'weekly' ? 'Alerts per day' : 'Alerts per day of the month', dayBars(r.days, r.kind === 'weekly' ? 84 : 64)));
    if (r.availability) {
      const a = r.availability;
      const rows = a.rows.map((x) => ({ name: x.name, sub: `${x.env || ''}${x.outages ? ' · ' + x.outages + ' outage' + (x.outages === 1 ? '' : 's') : ''}`, pct: x.pct, value: fmtPct(x.pct) + '%' }));
      const inner = (rows.length ? meterList(rows, slaTone, 95) : '') + `<div style="margin-top:${rows.length ? 12 : 0}px;${SOFT}">${a.perfect ? `${a.perfect} of ${a.total} database${a.total === 1 ? '' : 's'} had no unplanned downtime (100%).` : ''} Bars run from 95% to 100%. Green is 99.9% and up, amber 99%, red below. Planned windows do not count as downtime.</div>`;
      blocks.push(section('Availability by database', inner, { count: rows.length ? rows.length + ' below 100%' : 'all 100%', tone: rows.length ? slaTone(Math.min(...a.rows.map((x) => x.pct))) : 'ok' }));
    }
  }
  for (const s of r.sections) blocks.push(section(s.title, itemList(s.items, s.limit || 0), { count: s.items.length, tone: s.tone, moreHref: s.limit && s.items.length > s.limit ? s.more : '' }));
  if (r.quiet.length) blocks.push(quietBox(r.quiet));
  const statusWord = r.kind === 'daily' ? (r.tone === 'ok' ? 'ALL CLEAR' : r.tone === 'crit' ? 'ACTION NEEDED' : 'WATCH') : r.tone === 'ok' ? 'ON TARGET' : r.tone === 'crit' ? 'BELOW TARGET' : 'WATCH';
  const html = renderEmail({
    title: r.subject, preheader: r.intro, tone: r.tone, status: { text: `${r.kind.toUpperCase()} · ${statusWord}` },
    label: `${r.label} · ${p.label}`, headline: r.headline, intro: r.intro, spotlight: r.spotlight, blocksHtml: blocks,
    cta: safeHref(r.cta && r.cta.href) ? r.cta : null,
    manageHref: safeHref(base) ? String(base).replace(/\/+$/, '') + '/admin/notifications' : '',
    footer: [`Covers ${r.scopeText} · ${r.dbCount} database${r.dbCount === 1 ? '' : 's'}. ${ctx.groups && ctx.groups.length ? 'Sent to ' + ctx.groups.join(', ') + '.' : ''}`.trim(),
      'Figures are what DBOps saw (checked every minute). Automated message — please do not reply.'],
    caption: `DBOps ${r.label.toLowerCase()}`,
  });
  return { subject: r.subject, html, text: reportText(r), chat: reportChat(r), webhook: reportWebhook(r) };
}

export function reportText(r) {
  const lines = [r.subject, '', r.headline + '.', r.intro, ''];
  for (const k of r.kpis || []) lines.push(`${k.label}: ${k.value}`);
  if (r.availability) {
    lines.push('', 'AVAILABILITY BY DATABASE');
    for (const x of r.availability.rows) lines.push(`- ${x.name}: ${fmtPct(x.pct)}%`);
    if (r.availability.perfect) lines.push(`- ${r.availability.perfect} other database(s): 100%`);
  }
  for (const s of r.sections) {
    lines.push('', s.title.toUpperCase());
    for (const it of s.items.slice(0, s.limit || undefined)) lines.push(`- ${it.title}${it.meta ? ' (' + it.meta + ')' : ''}${it.sub ? ' — ' + it.sub : ''}`);
    if (s.limit && s.items.length > s.limit) lines.push(`- and ${s.items.length - s.limit} more`);
  }
  if (r.quiet.length) lines.push('', 'All quiet: ' + r.quiet.join(', ') + '.');
  if (r.cta && r.cta.href) lines.push('', 'Open in DBOps: ' + r.cta.href);
  return lines.join('\n');
}

// Google Chat: a short card — the headline, the numbers, the first few things to act on, and a button to the full report.
export function reportChat(r) {
  const widgets = [{ textParagraph: { text: esc(r.intro) } }];
  for (const k of (r.kpis || []).slice(0, 4)) widgets.push({ decoratedText: { topLabel: k.label, text: esc(k.value) } });
  const first = r.sections.find((s) => s.items.length);
  if (first) for (const it of first.items.slice(0, 5)) widgets.push({ decoratedText: { topLabel: first.title, text: esc(clip(it.title, 140)) + (it.meta ? ' · ' + esc(it.meta) : ''), wrapText: true } });
  if (r.cta && safeHref(r.cta.href)) widgets.push({ buttonList: { buttons: [{ text: 'Open the full report', onClick: { openLink: { url: r.cta.href } } }] } });
  return { text: r.subject, cardsV2: [{ cardId: 'dbops-report-' + r.kind, card: { header: { title: clip(`${r.label}: ${r.headline}`, 120), subtitle: clip(`${r.period.label} · ${r.scopeText}`, 120) }, sections: [{ widgets }] } }] };
}

// Generic webhook: the report's numbers and lists as JSON (for a script, Teams / Slack relay).
export function reportWebhook(r) {
  return { source: 'dbops', version: 1, event: 'report', report: r.kind, title: r.subject, headline: r.headline, summary: r.intro, tone: r.tone,
    period: { from: r.period.from.toISOString(), to: r.period.to.toISOString(), label: r.period.label }, scope: r.scopeText, databases: r.dbCount,
    link: r.cta && r.cta.href ? r.cta.href : null, numbers: (r.kpis || []).map((k) => ({ label: k.label, value: k.value })),
    sections: r.sections.map((s) => ({ title: s.title, items: s.items.map((it) => ({ title: it.title, detail: it.sub || null, value: it.meta || null, link: it.href || null })) })) };
}
