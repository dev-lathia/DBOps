// lib/exportTables.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Copy / Markdown / CSV / print of the tables inside a card (the card's export menu).
import { fmtDateTime } from './format';

// ===========================================================================
// Table export — works on ANY card that contains a <table>, read straight from the DOM,
// so no table needed rewiring: Copy as Markdown / CSV, or Print (Save as PDF from the dialog).
// ===========================================================================
// Read a cell's export text. Header cells (TH) carry their label inside a <button>
// (DataTable wraps every sortable header in a button + a filter button), so for TH we
// keep button text but drop icons; data cells (TD) strip action buttons entirely.
// Batch 83: exported — the right-click menu's "Copy cell" / "Copy row" read a cell the same way.
export function cellText(td) {
  const isHead = td.tagName === 'TH';
  const cl = td.cloneNode(true);
  // always drop nested tables + form controls + icon svgs
  cl.querySelectorAll('table,svg,input,select').forEach((n) => n.remove());
  if (isHead) {
    // keep the button text (the column label); the filter button contributes no text
    return cl.textContent.replace(/\s+/g, ' ').trim();
  }
  cl.querySelectorAll('button').forEach((n) => n.remove());
  return cl.textContent.replace(/\s+/g, ' ').trim();
}
export function tableRows(tbl) {
  const rows = [];
  for (const tr of tbl.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr')) {
    const cells = [...tr.children].filter((x) => x.tagName === 'TD' || x.tagName === 'TH');
    if (!cells.length) continue;
    if (cells.length === 1 && (cells[0].querySelector('table') || cells[0].colSpan > 1)) continue;   // expander / "no rows" filler
    rows.push(cells.map(cellText));
  }
  if (!rows.length) return rows;
  const keep = rows[0].map((_, i) => rows.some((r) => (r[i] || '') !== ''));      // drop empty icon/action columns
  return rows.map((r) => r.filter((_, i) => keep[i]));
}
export function cardTables(card) { return [...card.querySelectorAll('table')].map(tableRows).filter((r) => r.length > 0); }
export async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (_e) { /* fall through */ }
  // plain-http fallback (navigator.clipboard only exists on https/localhost): hidden textarea + execCommand
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(ta); ta.focus(); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
  document.body.removeChild(ta); return ok;
}
export const mdEsc = (v) => String(v).replace(/\|/g, '\\|');
export const toMarkdown = (title, tables, lines) => tables.map((rows, i) => (i === 0 ? (title ? `**${title}**\n\n` : '') + (lines && lines.length ? lines.map(([k, v]) => `${k}: ${v}`).join(' · ') + '\n\n' : '') : '') + '| ' + rows[0].map(mdEsc).join(' | ') + ' |\n| ' + rows[0].map(() => '---').join(' | ') + ' |\n' + rows.slice(1).map((r) => '| ' + r.map(mdEsc).join(' | ') + ' |').join('\n')).join('\n\n');
export const toCsv = (tables) => tables.map((rows) => rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n')).join('\n\n');
export const escHtml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function printTables(title, tables, lines) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const meta = (lines || []).map(([k, v]) => `<tr><td class="mk">${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join('');
  const body = tables.map((rows) => '<table><thead><tr>' + rows[0].map((h) => `<th>${escHtml(h)}</th>`).join('') + '</tr></thead><tbody>' + rows.slice(1).map((r) => '<tr>' + r.map((v) => `<td>${escHtml(v)}</td>`).join('') + '</tr>').join('') + '</tbody></table>').join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title || 'DBOps')}</title><style>body{font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;margin:24px;color:#111}h1{font-size:15px;margin:0 0 2px}p{margin:0 0 14px;color:#666}table{border-collapse:collapse;width:100%;margin-bottom:18px}th,td{border:1px solid #bbb;padding:4px 7px;text-align:left;vertical-align:top;word-break:break-word}th{background:#eee}table.meta{width:auto;margin-bottom:14px}table.meta td{border:none;padding:1px 14px 1px 0}td.mk{color:#666}.brand{font-size:10px;letter-spacing:.08em;color:#888;text-transform:uppercase;margin-bottom:6px}@media print{body{margin:8mm}}</style></head><body><div class="brand">DBOps · Database Operations Platform</div><h1>${escHtml(title || 'DBOps')}</h1><table class="meta">${meta}<tr><td class="mk">Exported</td><td>${escHtml(fmtDateTime(new Date()))}</td></tr></table>${body}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => { try { w.print(); } catch (_e) {} }, 250);
  return true;
}
