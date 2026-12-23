// design/components/DataTable.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Sortable, filterable table with its column filter popover.
import { hexToRgba } from '../tokens';
import { Fragment, cloneElement, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from './forms';
import { ArrowDown, ArrowUp, Filter } from 'lucide-react';
import { useContextMenu } from './contextMenu';                                   // Batch 83
import { tableItems } from '../../lib/menuModel';                                  // Batch 83
import { cellText, tableRows, toCsv, toMarkdown } from '../../lib/exportTables';  // Batch 83

// ---- Objects tab (live DBA_OBJECTS) ----
export const STATUS_STYLE = (c, v) => { const bad = v && v !== 'VALID' && v !== 'OPEN'; return { backgroundColor: hexToRgba(bad ? c.crit : c.ok, 0.12), color: bad ? c.crit : c.ok }; };
export const selStyle = (c) => ({ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary });
// ===========================================================================
// DataTable — Oracle SQL Developer-style column headers on ANY table: click the header to sort
// (asc → desc → off), click the funnel to filter by text and/or pick values. Hooks live here (not in the
// callers), so tabs with early returns can use it safely. Rows are rendered by the caller (renderRow).
// ===========================================================================
export const sfVal = (col, row) => (col.get ? col.get(row) : row[col.key]);
export const sfText = (v) => (v == null || v === '' ? '—' : String(v));
export function FilterPopover({ c, col, rows, filt, sort, anchor, onSort, onChange, onClose }) {
  const ref = useRef(null);
  const [vq, setVq] = useState('');
  useEffect(() => {
    function away(e) { if (ref.current && !ref.current.contains(e.target)) onClose(); }
    function esc(e) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  const all = useMemo(() => { const m = new Map(); rows.forEach((r) => { const t = sfText(sfVal(col, r)); m.set(t, (m.get(t) || 0) + 1); }); return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true, sensitivity: 'base' })); }, [rows, col]);
  const shownVals = all.filter(([v]) => !vq || v.toLowerCase().includes(vq.toLowerCase())).slice(0, 150);
  const set = filt && filt.set ? new Set(filt.set) : null;
  const isOn = (v) => !set || set.has(v);
  function toggle(v) { const cur = set ? new Set(set) : new Set(all.map((x) => x[0])); cur.has(v) ? cur.delete(v) : cur.add(v); onChange({ text: (filt && filt.text) || '', set: cur.size === all.length ? null : [...cur] }); }
  const left = Math.min(anchor.x, window.innerWidth - 270); const top = Math.min(anchor.y + 6, window.innerHeight - 380);
  const btn = { backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` };
  return createPortal(
    <div ref={ref} className="fixed z-[70] rounded-lg shadow-xl p-3 flex flex-col gap-2 text-xs" style={{ left, top, width: 256, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
      <div className="flex gap-1.5">
        <button onClick={() => onSort('asc')} className="focusable flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md" style={{ ...btn, backgroundColor: sort && sort.dir === 'asc' ? hexToRgba(c.signal, 0.2) : c.raised }}><ArrowUp size={12} />Sort A→Z</button>
        <button onClick={() => onSort('desc')} className="focusable flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md" style={{ ...btn, backgroundColor: sort && sort.dir === 'desc' ? hexToRgba(c.signal, 0.2) : c.raised }}><ArrowDown size={12} />Z→A</button>
      </div>
      <input autoFocus value={(filt && filt.text) || ''} onChange={(e) => onChange({ text: e.target.value, set: filt ? filt.set : null })} placeholder={'Contains… (' + col.label + ')'} className="focusable px-2.5 py-1.5 rounded-md" style={{ ...btn }} />
      <div className="flex items-center justify-between" style={{ color: c.textTertiary }}>
        <span>Values ({all.length})</span>
        <span className="flex gap-2"><button className="focusable underline" onClick={() => onChange({ text: (filt && filt.text) || '', set: null })}>all</button><button className="focusable underline" onClick={() => onChange({ text: (filt && filt.text) || '', set: [] })}>none</button></span>
      </div>
      {all.length > 8 && <input value={vq} onChange={(e) => setVq(e.target.value)} placeholder="Find a value…" className="focusable px-2.5 py-1 rounded-md" style={{ ...btn }} />}
      <div style={{ maxHeight: 190, overflowY: 'auto' }} className="flex flex-col">
        {shownVals.map(([v, n]) => (<div key={v} className="px-1 py-0.5 rounded row-hover"><Check c={c} size={14} grow className="w-full" checked={isOn(v)} onChange={() => toggle(v)}
          label={<span className="flex items-center gap-2 text-xs"><span className="truncate flex-1 mono">{v}</span><span style={{ color: c.textTertiary }}>{n}</span></span>} /></div>))}
        {all.length > shownVals.length && !vq && <span className="px-1 py-1" style={{ color: c.textTertiary }}>…and {all.length - shownVals.length} more — type above to narrow</span>}
      </div>
      <div className="flex justify-between pt-1" style={{ borderTop: `1px solid ${c.hairline}` }}>
        <button onClick={() => { onChange(null); }} className="focusable px-2 py-1 rounded-md" style={{ color: c.textSecondary }}>Clear filter</button>
        <button onClick={onClose} className="focusable px-3 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button>
      </div>
    </div>, document.body);
}
// Batch 73 (E6): every DataTable also has a small toolbar: the row count, a column chooser and the density (comfortable / compact).
// The choices are remembered per table in this browser (key = the table's column keys). A column can only be hidden when the
// caller's row has exactly one cell per column (checked on the first row); otherwise the chooser is not offered for that table.
const DT_PREF = (cols) => 'dbops_dt:' + cols.map((x) => x.key).join(',').slice(0, 300);
function loadDtPref(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (_e) { return {}; } }
function saveDtPref(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_e) { /* private window: not remembered */ } }
function ColumnMenu({ c, cols, hidden, onToggle, onReset, onClose, anchor }) {
  const ref = useRef(null);
  useEffect(() => {
    function away(e) { if (ref.current && !ref.current.contains(e.target)) onClose(); }
    function esc(e) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  const left = Math.min(anchor.x - 200, window.innerWidth - 230); const top = Math.min(anchor.y + 6, window.innerHeight - 320);
  const visible = cols.filter((x) => !hidden.includes(x.key)).length;
  return createPortal(
    <div ref={ref} className="fixed z-[70] rounded-lg shadow-xl p-3 flex flex-col gap-1 text-xs" style={{ left, top, width: 220, maxHeight: 300, overflowY: 'auto', backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
      <p className="eyebrow mb-1" style={{ color: c.textTertiary }}>Columns</p>
      {cols.map((col) => { const on = !hidden.includes(col.key); const last = on && visible <= 1; return (
        <div key={col.key} className="px-1 py-0.5 rounded row-hover">
          <Check c={c} size={14} grow className="w-full" checked={on} disabled={last} onChange={() => onToggle(col.key)} label={<span className="block truncate text-xs">{col.label || col.key}</span>} /></div>); })}
      <button onClick={onReset} className="focusable underline self-start mt-1" style={{ color: c.textTertiary }}>Show all</button>
    </div>, document.body);
}
// Batch 83: right-click a row = Copy cell / Copy row / Copy the table / Only rows with this value / Hide this column, under the
// row's own items: rowMenu(row) -> [item] (Sessions: details, Kill…; Audit: only this user / action), and above them the menu of a
// database / server the row stands for (a row with data-cm="db-12").
export function DataTable({ c, rows, cols, renderRow, rowKey, empty = 'No rows match.', thClass = 'px-5 py-2', compact = false, sr = true, toolbar = true, rowMenu }) {
  const prefKey = DT_PREF(cols);
  const [pref, setPref] = useState(() => loadDtPref(prefKey));     // { hidden: [keys], dense: bool }
  const [colMenu, setColMenu] = useState(null);
  const hidden = (pref.hidden || []).filter((k) => cols.some((x) => x.key === k));
  const dense = pref.dense != null ? !!pref.dense : !!compact;
  const updPref = (p) => setPref((cur) => { const n = { ...cur, ...p }; saveDtPref(prefKey, n); return n; });
  const [sort, setSort] = useState(null);          // { key, dir }
  const [filters, setFilters] = useState({});      // key -> { text, set }
  const [pop, setPop] = useState(null);            // { key, x, y }
  const colOf = (k) => cols.find((x) => x.key === k);
  const activeKeys = Object.keys(filters).filter((k) => filters[k] && (filters[k].text || filters[k].set));
  const shown = useMemo(() => {
    let r = rows || [];
    for (const k of activeKeys) {
      const col = colOf(k); if (!col) continue;
      const f = filters[k]; const t = f.text ? f.text.toLowerCase() : ''; const set = f.set ? new Set(f.set) : null;
      r = r.filter((row) => { const s = sfText(sfVal(col, row)); return (!t || s.toLowerCase().includes(t)) && (!set || set.has(s)); });
    }
    if (sort) {
      const col = colOf(sort.key);
      if (col) {
        const dir = sort.dir === 'desc' ? -1 : 1;
        r = [...r].sort((a, b) => {
          const va = sfVal(col, a), vb = sfVal(col, b); const na = va == null || va === '', nb = vb == null || vb === '';
          if (na && nb) return 0; if (na) return 1; if (nb) return -1;          // empty values always last
          if (col.type === 'num') { const d = Number(va) - Number(vb); if (!Number.isNaN(d)) return dir * d; }
          return dir * String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        });
      }
    }
    return r;
  }, [rows, sort, filters]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cycle = (k) => setSort((s) => (!s || s.key !== k ? { key: k, dir: 'asc' } : s.dir === 'asc' ? { key: k, dir: 'desc' } : null));
  const setFilter = (k, v) => setFilters((f) => { const n = { ...f }; if (!v || (!v.text && !v.set)) delete n[k]; else n[k] = v; return n; });
  const clearAll = () => { setFilters({}); setSort(null); };
  const pc = pop ? colOf(pop.key) : null;
  // can columns be hidden? only when the first rendered row has exactly one cell per column
  const firstRow = shown.length ? renderRow(shown[0], 0) : null;
  const firstKids = firstRow && firstRow.props ? (Array.isArray(firstRow.props.children) ? firstRow.props.children : [firstRow.props.children]) : [];
  const canHide = cols.length > 2 && firstRow != null && firstKids.length === cols.length;
  const hid = canHide ? hidden : [];
  const hideIdx = new Set(cols.map((x, i) => (hid.includes(x.key) ? i : -1)).filter((i) => i >= 0));
  const vcols = cols.filter((_x, i) => !hideIdx.has(i));
  const total = (rows || []).length;
  const cm = useContextMenu((e, { entity, act }) => {
    const tr = e.target.closest ? e.target.closest('tr[data-dt-i]') : null;
    if (!tr || tr.closest('tbody') !== e.currentTarget) return null;
    const row = shown[Number(tr.getAttribute('data-dt-i'))]; if (row == null) return null;
    const cells = [...tr.children].filter((x) => x.tagName === 'TD').slice(sr ? 1 : 0);
    const td = e.target.closest('td'); const ci = td ? cells.indexOf(td) : -1; const col = ci >= 0 && cells.length === vcols.length ? vcols[ci] : null;
    const label = col && typeof col.label === 'string' ? col.label : '';
    const rowText = cells.map(cellText).filter((x) => x !== '').join('\t');
    const table = tr.closest('table');
    const items = tableItems({
      cell: td && ci >= 0 ? cellText(td) : null, row: rowText, colLabel: label,
      canFilter: !!(col && !col.plain && col.key && label), canHide: !!(canHide && col && vcols.length > 1),
      filter: () => setFilter(col.key, { text: '', set: [sfText(sfVal(col, row))] }),
      hide: () => updPref({ hidden: [...hid, col.key] }),
      copyTable: (k) => { const t = table ? tableRows(table) : []; return act.copy(k === 'md' ? toMarkdown('', [t]) : toCsv([t]), k === 'md' ? 'Table (Markdown)' : 'Table (CSV)'); },
    }, act, rowMenu ? rowMenu(row) || [] : []);
    if (entity) return { ...entity, items: [...entity.items, '-', ...items] };
    return { title: rowText.split('\t').slice(0, 2).join(' · ').slice(0, 80) || 'Row ' + (Number(tr.getAttribute('data-dt-i')) + 1), items };
  });
  return (
    <div>
      {toolbar && total > 0 && (
        <div className="flex items-center justify-end gap-3 px-5 pt-1.5 pb-1 text-[11px]" style={{ color: c.textTertiary }}>
          <span className="mono">{shown.length === total ? total + (total === 1 ? ' row' : ' rows') : shown.length + ' of ' + total + ' rows'}</span>
          {canHide && <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setColMenu(colMenu ? null : { x: r.right, y: r.bottom }); }} className="focusable inline-flex items-center gap-1" data-tip="Choose columns" style={{ color: hid.length ? c.signal : c.textTertiary }}>Columns{hid.length ? ' (' + (cols.length - hid.length) + '/' + cols.length + ')' : ''}</button>}
          <button onClick={() => updPref({ dense: !dense })} className="focusable inline-flex items-center gap-1" data-tip={dense ? 'Comfortable rows' : 'Compact rows'} style={{ color: dense ? c.signal : c.textTertiary }}>{dense ? 'Compact rows' : 'Comfortable rows'}</button>
        </div>)}
      <div className="overflow-x-auto"><table className={'w-full text-sm' + (dense ? ' dt-compact' : '')}>
        <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{sr && <th className="font-normal text-xs text-right" style={{ width: 22, minWidth: 22, paddingLeft: 2, paddingRight: 4 }} data-tip="Row number">#</th>}{vcols.map((col) => {
          const sorted = sort && sort.key === col.key ? sort.dir : null; const filtered = !!(filters[col.key] && (filters[col.key].text || filters[col.key].set));
          if (col.plain) return <th key={col.key} className={'text-left font-normal text-xs ' + thClass}>{col.label}</th>;
          return (<th key={col.key} className={'font-normal text-xs ' + thClass + (col.type === 'num' ? ' text-right' : ' text-left')} style={{ whiteSpace: 'nowrap' }}>
            <span className="inline-flex items-center gap-1">
              <button onClick={() => cycle(col.key)} className="focusable inline-flex items-center gap-1" data-tip="Click to sort" style={{ color: sorted ? c.textPrimary : c.textTertiary }}>{col.label}{sorted === 'asc' && <ArrowUp size={11} />}{sorted === 'desc' && <ArrowDown size={11} />}</button>
              <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop && pop.key === col.key ? null : { key: col.key, x: r.left, y: r.bottom }); }} className="focusable rounded p-0.5" data-tip="Filter" aria-label="Filter" style={{ color: filtered ? c.signal : c.textTertiary, backgroundColor: filtered ? hexToRgba(c.signal, 0.15) : 'transparent' }}><Filter size={11} /></button>
            </span></th>);
        })}</tr></thead>
        <tbody {...cm}>
          {shown.map((r, i) => {
            const inner = renderRow(r, i);
            const kids0 = inner && inner.props && Array.isArray(inner.props.children) ? inner.props.children : (inner ? [inner.props.children] : []);
            const kids = hideIdx.size && kids0.length === cols.length ? kids0.filter((_k, j) => !hideIdx.has(j)) : kids0;   // Batch 73: hidden columns
            const mark = inner && inner.type === 'tr' ? { 'data-dt-i': i } : {};   // Batch 83: which row was right-clicked
            if (sr && inner) {
              const cell = <td key="sr" className="mono text-[11px] text-right" style={{ color: c.textTertiary, width: 22, minWidth: 22, paddingLeft: 2, paddingRight: 4 }}>{i + 1}</td>;
              return <Fragment key={rowKey ? rowKey(r, i) : i}>{cloneElement(inner, mark, [cell, ...kids])}</Fragment>;
            }
            if (hideIdx.size && inner) return <Fragment key={rowKey ? rowKey(r, i) : i}>{cloneElement(inner, mark, kids)}</Fragment>;
            return <Fragment key={rowKey ? rowKey(r, i) : i}>{inner && inner.type === 'tr' ? cloneElement(inner, mark) : inner}</Fragment>;
          })}
          {shown.length === 0 && <tr><td colSpan={vcols.length + (sr ? 1 : 0)} className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>{empty}</td></tr>}
        </tbody>
      </table></div>
      {(activeKeys.length > 0 || sort) && (
        <div className="flex items-center justify-between px-5 py-2 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span>{shown.length} of {(rows || []).length} rows{activeKeys.length ? ' · filtered by ' + activeKeys.map((k) => (colOf(k) || {}).label).join(', ') : ''}{sort ? ' · sorted by ' + ((colOf(sort.key) || {}).label) + ' ' + (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
          <button onClick={clearAll} className="focusable underline" style={{ color: c.signal }}>Reset</button>
        </div>
      )}
      {colMenu && <ColumnMenu c={c} cols={cols} hidden={hid} anchor={colMenu} onClose={() => setColMenu(null)}
        onToggle={(k) => updPref({ hidden: hid.includes(k) ? hid.filter((x) => x !== k) : [...hid, k] })} onReset={() => updPref({ hidden: [] })} />}
      {pop && pc && <FilterPopover c={c} col={pc} rows={rows || []} filt={filters[pop.key]} sort={sort && sort.key === pop.key ? sort : null} anchor={pop}
        onSort={(dir) => setSort({ key: pop.key, dir })} onChange={(v) => setFilter(pop.key, v)} onClose={() => setPop(null)} />}
    </div>
  );
}
