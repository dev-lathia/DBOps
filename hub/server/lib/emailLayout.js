// lib/emailLayout.js — Batch 76 (rev 2): ONE look for every email DBOps sends (alerts, reports, invites, password resets).
// Pure functions (no I/O), unit-tested in test/alerts/notifyMessage.test.mjs.
//
// The look: a dark "hero" (the DBOps mark, the status pill, the label, and the headline itself in large type, lit by a glow in the
// alert's own colour over a faint grid), then a spotlight panel with the one number that matters (97.2 % full with a fill bar,
// DOWN, 17 min of downtime), a small timeline (raised → now → next reminder), the details as tiles, one big button, a boxed note
// and a dark footer. It keeps the structure people liked in the DBOps 2.0 invite and dresses it in the app's Quiet Signal colours.
//
// Built for mail clients, not browsers:
//  - tables + inline styles only; NO position:absolute (Gmail / Outlook drop it: the 2.0 header's two "glow circles" were
//    absolutely positioned divs, so in Gmail they fell into the flow and made the header ~300 px tall);
//  - glows and the grid are background-image gradients on a cell; a client that does not support them shows the plain graphite
//    (bgcolor) — they can never change a height or push content;
//  - no images, no web fonts, no shadows; 640 px wide, fluid down to a phone;
//  - no emoji anywhere — not in the subject, not in the body (decided 02-12-2026): the [CRITICAL] tag in the subject and the
//    colours here carry the severity.
//
// renderEmail({
//   title, preheader,                         <title> and the inbox preview line
//   tone,                                     crit | warn | info | ok | brand — glow, pill, spotlight, bar
//   status: { text },                         the pill top right, e.g. "PROD · CRITICAL"
//   label,                                    small caps line above the headline, e.g. "New alert · APPDB3 (db-srv-03)"
//   greeting, headline, intro,                "Hello Asha,", the main sentence, one paragraph — all inside the dark hero
//   spotlight: { value, unit, caption, pct, side: [[label, value]] }   the big number; pct (0–100) draws a fill bar
//   timeline: [{ label, time, state }],       state: done | now | next — a row of dots joined by a line
//   facts: [[label, value, { mono, html, wide }]], details as tiles, two per row
//   blocksHtml: [string],                     extra sections (already-safe HTML, e.g. the list of grouped alerts)
//   cta: { text, href, sub },                 the main button and the small line under it
//   linkNote,                                 when set: "if the button doesn't work" + the link in a box (invites / resets)
//   note: { title, text, tone, mark },        a boxed remark with a small square mark (✓ ! i)
//   footer: [string], manageHref, caption     footer lines; a "Manage notifications" link; one line under the card
// }) -> html string
export const BRAND = { ink: '#15181B', text: '#3F464E', muted: '#5F6872', faint: '#8A929B', line: '#E4E6E1', page: '#E9ECE6', card: '#F7F8F5',
  graphite: '#0B0D10', graphite2: '#15191E', lime: '#B8F24A', limeInk: '#3F6B0A', onDark: '#ECEFF2', onDarkMuted: '#A3ABB4', link: '#3F6B0A' };
// status colours = the app's status tokens; rgb for the glow; `dark` = readable on graphite
export const TONES = {
  crit:  { fg: '#C42B3B', bg: '#FDF0F1', line: '#F6C9CE', bar: '#FF5C6C', dark: '#FF7A87', rgb: '255,92,108' },
  warn:  { fg: '#9A5B06', bg: '#FDF6E8', line: '#F3DDB0', bar: '#F5B53D', dark: '#F5B53D', rgb: '245,181,61' },
  info:  { fg: '#2659B8', bg: '#EEF4FD', line: '#C9DBF7', bar: '#6AA8FF', dark: '#8DBBFF', rgb: '106,168,255' },
  ok:    { fg: '#0B7A6E', bg: '#ECF8F6', line: '#BFE6E0', bar: '#2DD4BF', dark: '#4FE0CD', rgb: '45,212,191' },
  brand: { fg: '#3F6B0A', bg: '#F3F9E8', line: '#D9EBB8', bar: '#B8F24A', dark: '#B8F24A', rgb: '184,242,74' },
};
export const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";
export const safeHref = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : '');
const TBL = (inner, style = '', attrs = '') => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"${attrs} style="border-collapse:separate;${style}">${inner}</table>`;
const PAD = 44;

// A small coloured dot, for lists in the body.
export const dot = (color, size = 8) => `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:${size}px;background:${color};vertical-align:middle;"></span>`;

// The primary action: a wide graphite button, white words, a lime arrow.
export function button(text, href) {
  const h = safeHref(href); if (!h) return '';
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="border-collapse:separate;"><tr><td bgcolor="${BRAND.graphite}" style="background:${BRAND.graphite};border-radius:12px;">`
    + `<a href="${esc(h)}" target="_blank" style="display:inline-block;padding:16px 34px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px;letter-spacing:.1px;">${esc(text)}&nbsp;&nbsp;&nbsp;<span style="color:${BRAND.lime};font-size:17px;">&#8594;</span></a>`
    + '</td></tr></table>';
}

// Details as tiles, two per row.
export function factsTable(facts) {
  const list = (facts || []).filter((f) => f && f[1] != null && f[1] !== '');
  if (!list.length) return '';
  const tile = ([k, v, o = {}], wide) => `<td${wide ? ' colspan="3"' : ''} width="${wide ? '100%' : '49%'}" valign="top" bgcolor="${BRAND.card}" style="background:${BRAND.card};border:1px solid ${BRAND.line};border-radius:12px;padding:13px 16px;">`
    + `<div style="font-family:${FONT};font-size:10px;line-height:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${BRAND.faint};">${esc(k)}</div>`
    + `<div style="margin-top:4px;font-family:${o.mono ? MONO : FONT};font-size:${o.mono ? 13 : 14}px;line-height:20px;font-weight:600;color:${BRAND.ink};word-break:break-word;">${o.html ? v : esc(v)}</div></td>`;
  const gap = '<td width="2%" style="font-size:0;line-height:0;">&nbsp;</td>';
  const rows = []; let pending = null;
  const flush = () => { if (pending) { rows.push(tile(pending) + gap + '<td width="49%"></td>'); pending = null; } };
  for (const f of list) {
    if (f[2] && f[2].wide) { flush(); rows.push(tile(f, true)); continue; }
    if (pending) { rows.push(tile(pending) + gap + tile(f)); pending = null; } else pending = f;
  }
  flush();
  return TBL(rows.map((r, i) => (i ? `<tr><td colspan="3" style="height:10px;line-height:10px;font-size:0;">&nbsp;</td></tr>` : '') + `<tr>${r}</tr>`).join(''));
}

// The one number that matters, big; a fill bar when it is a percentage.
export function spotlight(s, tone) {
  if (!s || s.value == null) return '';
  const pct = s.pct != null ? Math.max(0, Math.min(100, Number(s.pct))) : null;
  const bar = pct == null ? '' : `<tr><td colspan="2" style="padding:16px 0 0 0;">${TBL(`<tr>`
    + `<td width="${Math.max(1, Math.round(pct))}%" height="10" bgcolor="${tone.bar}" style="height:10px;line-height:10px;font-size:0;background:${tone.bar};border-radius:10px 0 0 10px;">&nbsp;</td>`
    + (pct < 100 ? `<td height="10" bgcolor="#FFFFFF" style="height:10px;line-height:10px;font-size:0;background:#FFFFFF;border:1px solid ${tone.line};border-left:0;border-radius:0 10px 10px 0;">&nbsp;</td>` : '')
    + `</tr>`)}${TBL(`<tr><td style="padding-top:6px;font-family:${MONO};font-size:10px;color:${BRAND.faint};">0%</td><td align="right" style="padding-top:6px;font-family:${MONO};font-size:10px;color:${BRAND.faint};">100%</td></tr>`)}</td></tr>`;
  const side = (s.side || []).filter((x) => x && x[1]).map(([k, v]) => `<div style="font-family:${FONT};font-size:10px;line-height:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${BRAND.faint};">${esc(k)}</div>`
    + `<div style="margin:2px 0 10px 0;font-family:${MONO};font-size:14px;line-height:20px;font-weight:600;color:${BRAND.ink};">${esc(v)}</div>`).join('');
  return TBL(`<tr><td bgcolor="${tone.bg}" style="background:${tone.bg};border:1px solid ${tone.line};border-radius:16px;padding:22px 24px;">${TBL(`<tr>`
    + `<td valign="bottom" style="font-family:${FONT};">`
    + `<div style="font-family:${FONT};font-size:10px;line-height:14px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${tone.fg};">${esc(s.caption || '')}</div>`
    + `<div style="margin-top:4px;font-family:${MONO};font-size:46px;line-height:50px;font-weight:700;letter-spacing:-1.5px;color:${tone.fg};">${esc(s.value)}${s.unit ? `<span style="font-size:20px;letter-spacing:0;font-weight:600;">&nbsp;${esc(s.unit)}</span>` : ''}</div></td>`
    + (side ? `<td valign="bottom" align="right" width="42%" style="text-align:right;">${side}</td>` : '')
    + `</tr>${bar}`)}</td></tr>`);
}

// raised → now → next: dots joined by a line; `now` is a ringed dot in the tone colour, `next` is hollow.
export function timeline(steps, tone) {
  const list = (steps || []).filter(Boolean); if (list.length < 2) return '';
  const w = Math.floor(100 / list.length);
  const cells = list.map((st, i) => {
    const col = st.state === 'next' ? '#C9CEC5' : st.state === 'now' ? tone.bar : (st.color || BRAND.ink);
    const dotHtml = st.state === 'next' ? `<span style="display:inline-block;width:10px;height:10px;border-radius:10px;border:2px solid ${col};background:#FFFFFF;"></span>`
      : st.state === 'now' ? `<span style="display:inline-block;width:10px;height:10px;border-radius:10px;background:${col};border:3px solid ${tone.line};"></span>`
      : `<span style="display:inline-block;width:12px;height:12px;border-radius:12px;background:${col};"></span>`;
    const lineL = i ? `border-top:2px ${list[i - 1].state === 'next' || st.state === 'next' ? 'dashed #D3D7CF' : 'solid ' + BRAND.ink};` : '';
    const lineR = i < list.length - 1 ? `border-top:2px ${st.state === 'next' || list[i + 1].state === 'next' ? 'dashed #D3D7CF' : 'solid ' + BRAND.ink};` : '';
    return `<td width="${w}%" align="center" valign="top">${TBL(`<tr><td width="50%" style="font-size:0;line-height:0;padding-top:7px;"><div style="${lineL}height:0;"></div></td><td style="width:16px;text-align:center;">${dotHtml}</td><td width="50%" style="font-size:0;line-height:0;padding-top:7px;"><div style="${lineR}height:0;"></div></td></tr>`)}`
      + `<div style="margin-top:8px;font-family:${FONT};font-size:11px;line-height:15px;font-weight:600;color:${st.state === 'next' ? BRAND.faint : BRAND.ink};">${esc(st.label)}</div>`
      + `<div style="font-family:${MONO};font-size:11px;line-height:15px;color:${BRAND.faint};">${esc(st.time || '')}</div></td>`;
  }).join('');
  return TBL(`<tr>${cells}</tr>`);
}

export function renderEmail(o) {
  const tone = TONES[o.tone] || TONES.brand;
  const status = o.status && o.status.text ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="right" style="border-collapse:separate;"><tr><td style="padding:7px 12px;border-radius:999px;background:rgba(${tone.rgb},0.14);border:1px solid rgba(${tone.rgb},0.45);font-family:${FONT};font-size:11px;line-height:14px;font-weight:700;letter-spacing:.8px;color:${tone.dark};white-space:nowrap;">${dot(tone.dark, 7)}&nbsp;&nbsp;${esc(o.status.text)}</td></tr></table>` : '';
  const h = o.cta ? safeHref(o.cta.href) : '';
  const row = (inner, top = 28) => `<tr><td style="padding:${top}px ${PAD}px 0 ${PAD}px;">${inner}</td></tr>`;
  const spot = spotlight(o.spotlight, tone); const tl = timeline(o.timeline, tone); const facts = factsTable(o.facts);
  const cta = h ? `<tr><td style="padding:34px ${PAD}px 0 ${PAD}px;" align="center">${button(o.cta.text, h)}</td></tr>`
    + (o.cta.sub ? `<tr><td align="center" style="padding:10px ${PAD}px 0 ${PAD}px;font-family:${FONT};font-size:11px;line-height:16px;color:${BRAND.faint};">${esc(o.cta.sub)}</td></tr>` : '') : '';
  const fallback = h && o.linkNote ? row(`<div style="height:1px;line-height:1px;font-size:0;background:${BRAND.line};">&nbsp;</div>`, 32)
    + `<tr><td style="padding:22px ${PAD}px 0 ${PAD}px;font-family:${FONT};font-size:12px;line-height:19px;color:${BRAND.muted};">${esc(o.linkNote)}</td></tr>`
    + row(TBL(`<tr><td bgcolor="${BRAND.card}" style="padding:12px 14px;background:${BRAND.card};border:1px solid ${BRAND.line};border-radius:10px;font-family:${MONO};font-size:11px;line-height:17px;word-break:break-all;"><a href="${esc(h)}" style="color:${BRAND.link};text-decoration:none;">${esc(h)}</a></td></tr>`), 10) : '';
  const note = o.note ? (() => {
    const t = TONES[o.note.tone] || tone; const mark = o.note.mark || '&#10003;';
    return row(TBL(`<tr><td width="48" valign="top" style="width:48px;padding:16px 0 16px 16px;"><div style="width:32px;height:32px;line-height:32px;text-align:center;border-radius:10px;background:${t.bar};color:${o.note.tone === 'brand' || t === TONES.brand ? BRAND.graphite : '#FFFFFF'};font-family:${FONT};font-size:14px;font-weight:800;">${mark}</div></td>`
      + `<td valign="top" style="padding:15px 18px 16px 12px;font-family:${FONT};">${o.note.title ? `<div style="font-size:13px;line-height:18px;font-weight:700;color:${t.fg};">${esc(o.note.title)}</div>` : ''}`
      + `<div style="margin-top:3px;font-size:12px;line-height:19px;color:${BRAND.muted};">${esc(o.note.text)}</div></td></tr>`, `background:${t.bg};border:1px solid ${t.line};border-radius:14px;`, ` bgcolor="${t.bg}"`), 30);
  })() : '';
  const manage = safeHref(o.manageHref);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>${esc(o.title || o.headline || 'DBOps')}</title></head>
<body style="margin:0;padding:0;background:${BRAND.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(o.preheader || '')}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${BRAND.page}" style="background:${BRAND.page};"><tr><td align="center" style="padding:40px 12px 30px 12px;">
<table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:640px;background:#FFFFFF;border:1px solid #DDE0D9;border-radius:22px;border-collapse:separate;overflow:hidden;">
<tr><td bgcolor="${BRAND.graphite}" style="background-color:${BRAND.graphite};background-image:radial-gradient(ellipse at 100% 0%,rgba(${tone.rgb},0.34) 0%,rgba(${tone.rgb},0) 58%),radial-gradient(ellipse at 0% 100%,rgba(184,242,74,0.10) 0%,rgba(184,242,74,0) 48%),linear-gradient(rgba(255,255,255,0.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.035) 1px,transparent 1px);background-size:100% 100%,100% 100%,22px 22px,22px 22px;padding:30px ${PAD}px 40px ${PAD}px;border-radius:22px 22px 0 0;">
${TBL(`<tr><td valign="middle"><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;"><tr>
<td width="38" height="38" bgcolor="${BRAND.lime}" style="width:38px;height:38px;background:${BRAND.lime};border-radius:11px;text-align:center;vertical-align:middle;font-family:${FONT};font-size:17px;line-height:38px;font-weight:800;color:${BRAND.graphite};">D</td>
<td style="padding-left:12px;vertical-align:middle;font-family:${FONT};"><div style="font-size:15px;line-height:19px;font-weight:700;letter-spacing:2px;color:#FFFFFF;">DBOPS</div><div style="font-size:11px;line-height:15px;color:${BRAND.onDarkMuted};">Database Operations</div></td></tr></table></td>
<td valign="middle" align="right">${status}</td></tr>`)}
${o.label ? `<div style="margin-top:38px;font-family:${FONT};font-size:11px;line-height:15px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:${tone.dark};">${esc(o.label)}</div>` : '<div style="height:38px;line-height:38px;font-size:0;">&nbsp;</div>'}
${o.greeting ? `<div style="margin-top:${o.label ? 14 : 0}px;font-family:${FONT};font-size:15px;line-height:21px;color:${BRAND.onDarkMuted};">${esc(o.greeting)}</div>` : ''}
<h1 style="margin:${o.label || o.greeting ? 10 : 0}px 0 0 0;font-family:${FONT};font-size:30px;line-height:37px;font-weight:700;letter-spacing:-0.8px;color:#FFFFFF;">${esc(o.headline)}</h1>
${o.intro ? `<p style="margin:14px 0 0 0;font-family:${FONT};font-size:15px;line-height:25px;color:${BRAND.onDarkMuted};">${esc(o.intro)}</p>` : ''}
</td></tr>
<tr><td height="4" bgcolor="${tone.bar}" style="height:4px;line-height:4px;font-size:0;background-color:${tone.bar};background-image:linear-gradient(90deg,${tone.bar} 0%,${tone.bar} 55%,${BRAND.lime} 100%);">&nbsp;</td></tr>
${spot ? row(spot, 34) : ''}
${tl ? row(tl, 30) : ''}
${facts ? row(facts, spot || tl ? 30 : 34) : ''}
${(o.blocksHtml || []).map((b) => row(b, 26)).join('\n')}
${cta}
${fallback}
${note}
<tr><td style="height:40px;line-height:40px;font-size:0;">&nbsp;</td></tr>
<tr><td bgcolor="${BRAND.graphite2}" style="background:${BRAND.graphite2};padding:24px ${PAD}px 26px ${PAD}px;border-radius:0 0 22px 22px;">
${TBL(`<tr><td valign="top" style="font-family:${FONT};"><div style="font-size:12px;line-height:17px;font-weight:700;letter-spacing:1.6px;color:#FFFFFF;">DBOPS <span style="color:${BRAND.lime};">&#183;</span> <span style="font-weight:500;letter-spacing:0;color:${BRAND.onDarkMuted};">Database Operations</span></div>
${(o.footer && o.footer.length ? o.footer : ['This is an automated message. Please do not reply.']).map((l) => `<div style="margin-top:6px;font-size:11px;line-height:17px;color:#7F8892;">${esc(l)}</div>`).join('')}</td>
${manage ? `<td valign="top" align="right" style="padding-left:16px;white-space:nowrap;font-family:${FONT};font-size:11px;line-height:17px;"><a href="${esc(manage)}" style="color:${BRAND.lime};text-decoration:none;font-weight:600;">Manage notifications &#8594;</a></td>` : ''}</tr>`)}
</td></tr>
</table>
${o.caption ? `<div style="margin-top:16px;font-family:${FONT};font-size:10px;line-height:14px;letter-spacing:.6px;text-transform:uppercase;color:#9BA299;">${esc(o.caption)}</div>` : ''}
</td></tr></table>
</body></html>`;
}
