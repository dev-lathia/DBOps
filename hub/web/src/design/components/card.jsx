// design/components/card.jsx — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// SectionCard (with its export menu and source info) and the SQL cell.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Copy, Maximize2 } from 'lucide-react';
import { cardTables, copyText, printTables, toCsv, toMarkdown } from '../../lib/exportTables';
import { useToast } from './toast';
import { Modal, SourceInfo } from './core';

// Where am I? Provided once by the app shell so every copy / print says WHICH database / server / tab it came from.
export const ExportCtx = createContext({ lines: [] });
export function ExportMenu({ c, cardRef, title }) {
  const [open, setOpen] = useState(false); const box = useRef(null); const toast = useToast(); const ctx = useContext(ExportCtx);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off);
  }, [open]);
  async function go(kind) {
    setOpen(false);
    const t = cardRef.current ? cardTables(cardRef.current) : [];
    if (!t.length) { toast.info('Nothing to export in this table.'); return; }
    const rowCount = t.reduce((n, r) => n + r.length - 1, 0);
    if (kind === 'print') { if (!printTables(title, t, ctx.lines)) toast.err('Pop-up blocked — allow pop-ups to print.'); return; }
    const ok = await copyText(kind === 'md' ? toMarkdown(title, t, ctx.lines) : toCsv(t));
    if (ok) toast.ok(`Copied ${rowCount} row${rowCount === 1 ? '' : 's'} as ${kind === 'md' ? 'Markdown' : 'CSV'}`);
    else toast.err('Copy was blocked by the browser. Use Print / Save as PDF, or open the dashboard over https.');
  }
  const item = 'focusable block w-full text-left text-xs px-3 py-2 row-hover whitespace-nowrap';
  return (
    <div ref={box} className={'card-export relative ' + (open ? 'open' : '')}>
      <button onClick={() => setOpen(!open)} data-tip="Copy / print this table" aria-label="Copy / print this table" className="focusable p-1.5 rounded-md" style={{ color: c.textTertiary }}><Copy size={13} /></button>
      {open && (<div className="absolute right-0 mt-1 rounded-md overflow-hidden z-30 shadow-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
        <button className={item} onClick={() => go('md')}>Copy as Markdown</button>
        <button className={item} onClick={() => go('csv')}>Copy as CSV</button>
        <button className={item} onClick={() => go('print')} style={{ borderTop: `1px solid ${c.hairline}` }}>Print / Save as PDF</button>
      </div>)}
    </div>
  );
}
export function SectionCard({ c, title, action, children, className = '', source }) {
  const ref = useRef(null); const [hasTable, setHasTable] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const check = () => setHasTable(!!el.querySelector('table'));
    check(); const mo = new MutationObserver(check); mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const hasHeader = !!(title || action || source);
  const exp = hasTable ? <ExportMenu c={c} cardRef={ref} title={typeof title === 'string' ? title : ''} /> : null;
  return (
    <div ref={ref} data-card-title={typeof title === 'string' ? title : undefined} className={`relative has-export rounded-xl ${className}`} style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
      {hasHeader && (<div className="flex items-center justify-between gap-3 px-5 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}><h2 className="text-[13px] font-semibold tracking-tight">{title}<SourceInfo c={c} text={source} /></h2><div className="flex items-center gap-2">{exp}{action}</div></div>)}
      {!hasHeader && exp && <div className="absolute z-10" style={{ right: 8, top: 6 }}>{exp}</div>}
      {children}
    </div>
  );
}
// ---- SQL cell: click the truncated text to pop a tiny 2-option menu (Copy / View full)
// right at the cursor — like a context menu, not a permanently-visible affordance. ----
export function SqlCell({ sql, c }) {
  const [menuAt, setMenuAt] = useState(null); // {x,y} or null
  const [showFull, setShowFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menuAt) return;
    function onDocClick(e) { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuAt(null); }
    function onEsc(e) { if (e.key === 'Escape') setMenuAt(null); }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDocClick); window.removeEventListener('keydown', onEsc); };
  }, [menuAt]);
  if (!sql) return <span style={{ color: c.textTertiary }}>—</span>;
  const short = sql.length > 44 ? sql.slice(0, 43) + '…' : sql;
  async function copy() { if (await copyText(sql)) { setCopied(true); setTimeout(() => setCopied(false), 1200); } }
  return (
    <>
      <span
        className="mono text-xs cursor-pointer hover:underline"
        style={{ color: c.textSecondary, textDecorationColor: c.hairline }}
        onClick={(e) => { e.stopPropagation(); setMenuAt({ x: e.clientX, y: e.clientY }); }}
        data-tip="Click for options"
      >{short}</span>
      {menuAt && (
        <div
          ref={menuRef}
          className="fixed z-50 flex overflow-hidden rounded-md shadow-lg transition-colors duration-150"
          style={{ left: menuAt.x + 6, top: menuAt.y + 6, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}
        >
          <button onClick={() => { copy(); setMenuAt(null); }} className="focusable flex items-center gap-1.5 text-xs px-3 py-2 row-hover transition-colors duration-150" style={{ color: c.textPrimary, borderRight: `1px solid ${c.hairline}` }}>
            <Copy size={12} />Copy
          </button>
          <button onClick={() => { setShowFull(true); setMenuAt(null); }} className="focusable flex items-center gap-1.5 text-xs px-3 py-2 row-hover transition-colors duration-150" style={{ color: c.textPrimary }}>
            <Maximize2 size={12} />View full
          </button>
        </div>
      )}
      <Modal open={showFull} onClose={() => setShowFull(false)} title="Full SQL text (SQL_FULLTEXT)" c={c} width={700}>
        <div className="p-5">
          <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 400, overflow: 'auto' }}>{sql}</pre>
          {sql.length >= 3000 && <p className="text-[11px] mt-2" style={{ color: c.warn }}>Shown text is cut at 3,000 characters.</p>}
          <div className="flex justify-end mt-3"><button onClick={copy} className="focusable flex items-center gap-1 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={12} />{copied ? 'Copied' : 'Copy'}</button></div>
        </div>
      </Modal>
    </>
  );
}
