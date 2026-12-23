// design/components/core.jsx — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// The small Quiet Signal kit: dots, bars, chips, tiles, fields, modal, empty / loading / error states, confirmations.
import { Loading } from './motion';
import { AlertTriangle, Database, Info, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { envLabel } from '../../lib/constants';
import { fmtDur, friendlyDbError } from '../../lib/format';
import { envHue, healthTint, hexToRgba, prefersReducedMotion, statusColor } from '../tokens';

export function StatusDot({ status, c, size = 8 }) {
  const color = statusColor(c, status);
  const k = (status || '').toString().toLowerCase();
  const healthy = k === 'ok' || k === 'open' || k === 'online' || k === 'active';
  const abnormal = color === c.crit || color === c.warn;
  if (!healthy && !abnormal)      // unknown / no data: a hollow ring, so it can never be mistaken for "all good"
    return <span className="inline-flex rounded-full" style={{ height: size, width: size, border: `1.5px solid ${c.textTertiary}`, opacity: 0.8 }} title="no data" />;
  return (<span className="relative inline-flex" style={{ height: size, width: size }}>{abnormal && <span className="absolute inset-0 rounded-full" style={{ backgroundColor: hexToRgba(color, 0.4), animation: 'pulse-ring 1.6s ease-out infinite' }} />}<span className="relative rounded-full" style={{ backgroundColor: color, height: size, width: size, opacity: healthy ? 0.85 : 1 }} /></span>);
}
export function Bar1({ pct, c, color }) {
  const col = color || (pct > 85 ? c.crit : pct > 70 ? c.warn : c.ok);
  return (<div className="h-1.5 rounded-full overflow-hidden transition-colors duration-150" style={{ backgroundColor: c.hairline }}><div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, backgroundColor: col, transition: 'width 500ms ease, background-color 150ms ease' }} /></div>);
}
export function Toggle({ on, onClick, c }) {
  return (<button onClick={onClick} className="focusable relative inline-flex h-5 w-9 rounded-full transition-colors duration-150" style={{ backgroundColor: on ? c.signal : c.hairline }}><span className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all duration-150" style={{ left: on ? 18 : 2 }} /></button>);
}
// `source`: where the card's numbers come from (view / collector, and the formula). Shown as an (i) next to the title,
// so every figure can be traced. Plain text; hover or keyboard focus shows it.
export function SourceInfo({ c, text }) {
  if (!text) return null;
  return (<span tabIndex={0} role="note" aria-label={'Source: ' + text} title={text} className="focusable inline-flex items-center align-middle ml-1.5 rounded cursor-help" style={{ color: c.textTertiary }}><Info size={12} /></span>);
}
export function Field({ c, label, hint, children }) {
  return (<div><label className="text-xs font-medium block mb-1" style={{ color: c.textSecondary }}>{label}</label>{children}{hint && <p className="text-[10px] mt-1 leading-snug" style={{ color: c.textTertiary }}>{hint}</p>}</div>);
}
export function Modal({ open, onClose, title, children, width = 560, c }) {
  useEffect(() => { function onKey(e) { if (e.key === 'Escape') onClose(); } if (open) window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay fixed inset-0 z-50 flex items-center justify-center px-4" style={{ backgroundColor: 'rgba(5,7,9,0.55)' }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onClick={(e) => e.stopPropagation()} className="pop-in w-full rounded-2xl overflow-hidden max-h-[85vh] overflow-y-auto" style={{ maxWidth: width, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
        <div className="flex items-center justify-between px-5 py-4 sticky top-0 z-[1]" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: c.surface }}><h2 className="text-[15px] font-semibold tracking-tight">{title}</h2><button onClick={onClose} aria-label="Close" title="Close" className="focusable p-1 rounded-md transition-colors duration-150" style={{ color: c.textTertiary }}><X size={16} /></button></div>
        {children}
      </div>
    </div>
  );
}
export function Collapse({ open, children }) { return <div className={'fold' + (open ? ' open' : '')} aria-hidden={!open}><div className="fold-inner">{children}</div></div>; }
export function EmptyState({ c, title, subtitle, action, icon: Icon = Database }) {
  return (<div className="flex flex-col items-center justify-center py-14 px-6 text-center fade-up"><span className="h-12 w-12 rounded-2xl flex items-center justify-center mb-3.5" style={{ backgroundColor: c.raised, color: c.textTertiary, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}><Icon size={22} strokeWidth={1.75} /></span><h3 className="text-[15px] font-semibold tracking-tight" style={{ color: c.textPrimary }}>{title}</h3>{subtitle && <p className="text-[13px] mt-1 max-w-sm leading-relaxed" style={{ color: c.textTertiary }}>{subtitle}</p>}{action}</div>);
}
export function KpiTile({ c, label, value, sub, tone, onClick }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textPrimary;
  return (
    <button onClick={onClick} disabled={!onClick} className={'focusable text-left rounded-xl p-4 fade-up' + (onClick ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'crit' ? hexToRgba(c.crit, 0.45) : c.hairline}`, boxShadow: c.shadow, cursor: onClick ? 'pointer' : 'default' }}>
      <p className="eyebrow" style={{ color: c.textTertiary }}>{label}</p>
      <p className="text-[28px] leading-tight mono font-medium mt-1.5" style={{ color: col }}>{value}</p>
      <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{sub}</p>
    </button>
  );
}
export function EnvChip({ c, env }) {
  const hue = envHue(c, env);
  return <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md whitespace-nowrap" title={String(env || '').toUpperCase()} style={{ color: c.textSecondary, backgroundColor: c.raised }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: hue }} />{envLabel(env)}</span>;
}
export function ToneChip({ c, tone, children }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : tone === 'info' ? c.info : c.textTertiary;
  return <span className="inline-flex items-center text-[11px] font-semibold tracking-wide px-2 py-0.5 rounded-md whitespace-nowrap mono" style={{ color: col, backgroundColor: hexToRgba(col, 0.1), border: `1px solid ${hexToRgba(col, 0.32)}` }}>{children}</span>;
}
export function SevChip({ c, sev }) { return <ToneChip c={c} tone={sev === 'crit' ? 'crit' : sev === 'warn' ? 'warn' : 'info'}>{sev === 'crit' ? 'CRITICAL' : sev === 'warn' ? 'WARNING' : 'INFO'}</ToneChip>; }
// segmented bar: one segment per item, coloured by health — the same language as the fleet strip
export function SegBar({ c, items }) {
  if (!items.length) return <div className="h-1.5 rounded-full" style={{ backgroundColor: c.hairline }} />;
  return <div className="flex gap-[2px] h-1.5">{items.map((h, i) => <span key={i} className="flex-1 rounded-full" style={{ backgroundColor: healthTint(c, h) }} />)}</div>;
}
export function SplitBar({ c, parts }) {   // [{ v, color, label }]
  const tot = parts.reduce((a, p) => a + p.v, 0);
  if (!tot) return <div className="h-1.5 rounded-full" style={{ backgroundColor: hexToRgba(c.ok, 0.35) }} />;
  return <div className="flex gap-[2px] h-1.5">{parts.filter((p) => p.v > 0).map((p, i) => <span key={i} title={p.label} className="rounded-full" style={{ flexGrow: p.v, flexBasis: 0, minWidth: 4, backgroundColor: p.color }} />)}</div>;
}
export function KpiCard({ c, label, icon: Icon, value, unit, foot, viz, onClick, tone }) {
  const edge = tone === 'crit' ? hexToRgba(c.crit, 0.45) : tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline;
  return (
    <button onClick={onClick} disabled={!onClick} className={'focusable text-left rounded-xl p-4 flex flex-col gap-3 fade-up' + (onClick ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${edge}`, boxShadow: c.shadow, cursor: onClick ? 'pointer' : 'default', minHeight: 136 }}>
      <div className="flex items-center justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>{label}</span>{Icon && <Icon size={15} style={{ color: tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.textTertiary }} />}</div>
      <div className="flex items-baseline gap-1.5"><span className="text-[30px] leading-none mono font-medium tracking-tight" style={{ color: c.textPrimary }}>{value}</span>{unit && <span className="text-sm mono" style={{ color: c.textTertiary }}>{unit}</span>}</div>
      <div className="mt-auto flex flex-col gap-2">{viz}<div className="text-xs" style={{ color: c.textTertiary }}>{foot}</div></div>
    </button>
  );
}
// small shared state helpers
// 28C — instant view: a tab that is still reading shows the SHAPE of the page (tiles, table header, rows) as shimmering placeholders instead of a blank
// canvas or a lone "Loading…". Presentational only; announced once to assistive tech.
export function SkelBar({ w = '100%', h = 12, style }) { return <div className="skel" style={{ width: w, height: h, ...style }} aria-hidden="true" />; }
export function SkelTiles({ c, n = 4 }) {
  return (<div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>{Array.from({ length: n }).map((_, i) => (
    <div key={i} className="rounded-lg p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><SkelBar w="45%" h={10} /><SkelBar w="60%" h={24} style={{ marginTop: 12 }} /></div>))}</div>);
}
export function SkelTable({ c, rows = 6, cols = 5, title = true }) {
  const widths = ['18%', '30%', '12%', '22%', '14%', '16%'];
  return (
    <div className="rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      {title && <div className="px-5 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}><SkelBar w={150} h={12} /></div>}
      <div className="px-5 py-3 flex gap-6" style={{ borderBottom: `1px solid ${c.hairline}` }}>{Array.from({ length: cols }).map((_, j) => <SkelBar key={j} w={widths[j % widths.length]} h={9} />)}</div>
      {Array.from({ length: rows }).map((_, i) => (<div key={i} className="px-5 py-3 flex gap-6" style={{ borderTop: i ? `1px solid ${c.hairline}` : 'none' }}>{Array.from({ length: cols }).map((_, j) => <SkelBar key={j} w={widths[(j + i) % widths.length]} h={11} />)}</div>))}
    </div>
  );
}
// Brand 3: the Heartbeat (and past 2 s Full speed) says that it is working and what it is reading; the faint skeleton under it keeps
// the page's shape so nothing jumps when the data arrives. label = what is being read ("Reading tablespaces…"); compact = one line.
export function LiveSpinner({ c, variant = 'mixed', compact, label = 'Loading…' }) {
  if (compact) return (<div aria-busy="true" className="flex flex-col gap-2 py-1"><Loading c={c} inline label={label} /><SkelBar w="70%" h={10} style={{ opacity: 0.5 }} /></div>);
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <Loading c={c} label={label} />
      <div className="flex flex-col gap-5" style={{ opacity: 0.45 }}>
        {(variant === 'mixed' || variant === 'tiles') && <SkelTiles c={c} />}
        {variant !== 'tiles' && <SkelTable c={c} rows={variant === 'table' ? 8 : 5} />}
      </div>
    </div>
  );
}
// the small status line shown next to the tab bar: cached data is on screen while the fresh read runs / failed
export function RefreshBadge({ c, meta }) {
  if (!meta || (!meta.refreshing && !meta.error)) return null;
  const ago = meta.at ? fmtDur(Math.max(0, Math.round((Date.now() - meta.at) / 1000))) + ' ago' : null;
  const txt = meta.error ? `Couldn't refresh — showing data from ${ago || 'earlier'}` : meta.stale ? `Showing data from ${ago || 'earlier'} · refreshing…` : 'Refreshing…';
  return (<div role="status" className="flex items-center gap-2 text-[11px]" style={{ color: meta.error ? c.warn : c.textTertiary }}><StatusDot status={meta.error ? 'warn' : 'unknown'} c={c} size={6} />{txt}</div>);
}
// Batch 70 (E1 rule): every view says whether its numbers are LIVE (read from the server on request) or STORED (collected,
// read from the DBOps database) and from when. live=true -> "Live · 10:42:05"; live=false -> "as of 10:41".
export function DataAgeBadge({ c, live, at, title }) {
  if (!at) return null;
  const d = new Date(at); if (isNaN(d)) return null;
  const p = (n) => String(n).padStart(2, '0');
  const t = live ? p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) : p(d.getHours()) + ':' + p(d.getMinutes());
  const tip = title || (live ? 'Live: read from the server just now, on request' : 'Stored: collected data, read from the DBOps database');
  return (
    <span title={tip} className="inline-flex items-center gap-1.5 text-[11px] mono whitespace-nowrap" style={{ color: live ? c.signal : c.textTertiary }}>
      {live && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c.signal, boxShadow: `0 0 6px ${hexToRgba(c.signal, 0.8)}` }} />}
      {live ? 'Live · ' + t : 'as of ' + t}
    </span>
  );
}
export function LiveErr({ c, msg }) {
  const f = friendlyDbError(msg);
  if (f) return (<div className="p-12 text-center"><p className="text-sm font-medium" style={{ color: c.crit }}>{f.title}</p><p className="text-xs mt-1.5 max-w-xl mx-auto" style={{ color: c.textSecondary }}>{f.hint}</p><details className="mt-3 text-[11px]" style={{ color: c.textTertiary }}><summary className="cursor-pointer">technical detail</summary><p className="mono mt-1" style={{ wordBreak: 'break-word' }}>{msg}</p></details></div>);
  return <EmptyState c={c} icon={AlertTriangle} title="Couldn't load this view" subtitle={<span style={{ color: c.crit, wordBreak: 'break-word' }}>{msg || 'Failed to load.'}</span>} />;
}
export function LiveEmpty({ c, title, subtitle }) { return <EmptyState c={c} title={title} subtitle={subtitle} />; }
export function Chip({ c, active, onClick, children }) {
  return <button onClick={onClick} className="focusable text-[11px] px-2 py-1 rounded transition-colors duration-150" style={{ backgroundColor: active ? c.surface : 'transparent', color: active ? c.textPrimary : c.textTertiary }}>{children}</button>;
}
// ===========================================================================
// Shared small bits for the live tabs
// ===========================================================================
export function TabSearch({ c, value, onChange, placeholder, right }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <Search size={12} style={{ color: c.textTertiary }} />
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="bg-transparent text-xs outline-none w-44" style={{ color: c.textPrimary }} />
        {value && <button onClick={() => onChange('')} className="focusable" style={{ color: c.textTertiary }}><X size={12} /></button>}
      </div>
      {right}
    </div>
  );
}
export function WarnNote({ c, list }) {
  if (!list || !list.length) return null;
  return <div className="text-[11px] px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.1), color: c.warn }}>{list.join(' · ')}</div>;
}
// Extra confirmation for PRODUCTION targets (decision 2026-10-25: same functionality everywhere, a deliberate human step on PROD).
export function ProdAck({ c, checked, onChange, what }) {
  return (
    <label className="flex items-start gap-2 text-xs px-3 py-2 rounded-md cursor-pointer" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.35)}`, color: c.textPrimary }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: c.crit, marginTop: 2 }} />
      <span><span className="font-semibold" style={{ color: c.crit }}>PRODUCTION.</span> I understand {what || 'this change'} takes effect immediately on a live system and I have checked it.</span>
    </label>);
}
export function ConfirmDialog({ c, open, title, message, confirmLabel = 'Confirm', danger = true, busy, onConfirm, onCancel, prod = null }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState('');
  useEffect(() => { if (open) { setAck(false); setTyped(''); } }, [open]);
  const okProd = !prod || (ack && typed.trim().toUpperCase() === String(prod).toUpperCase());
  return (
    <Modal open={open} onClose={busy ? () => {} : onCancel} title={title} c={c} width={460}>
      <div className="p-5 flex flex-col gap-4">
        <p className="text-xs" style={{ color: c.textSecondary, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{message}</p>
        {prod && (<>
          <ProdAck c={c} checked={ack} onChange={setAck} />
          <Field c={c} label={`Type ${prod} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} /></Field>
        </>)}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Cancel</button>
          <button onClick={onConfirm} disabled={busy || !okProd} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: danger ? c.crit : c.signal, color: c.onSignal, opacity: busy || !okProd ? 0.5 : 1 }}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}
// Counts from the previous value to the new one (400ms) — only when the value changes; instant under reduced motion.
export function CountUp({ value, decimals = 0, format }) {
  const [shown, setShown] = useState(Number(value) || 0); const prev = useRef(Number(value) || 0);
  useEffect(() => {
    const to = Number(value) || 0, from = prev.current; prev.current = to;
    if (from === to || prefersReducedMotion()) { setShown(to); return undefined; }
    let raf; const t0 = performance.now(); const dur = 400;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3); setShown(from + (to - from) * e); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format ? format(shown) : Number(shown).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>;
}
