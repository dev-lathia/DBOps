// design/components/charts.jsx — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Donut and heat strip (magnitude in the lime scale, status only by tone).
import { fmtNum } from '../../lib/format';
import { hexToRgba, seqFill, seqInk } from '../tokens';

export function Donut({ c, parts, size = 140, thick = 14, label, children }) {
  const r = (size - thick) / 2, C = 2 * Math.PI * r; const tot = parts.reduce((a, p) => a + (Number(p.v) || 0), 0) || 1; let off = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={c.raised} strokeWidth={thick} />
        {parts.map((p, i) => { const len = (C * (Number(p.v) || 0)) / tot; const el = (
          <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={thick} strokeDasharray={`${Math.max(0, len - (len > 3 ? 2 : 0))} ${C}`} strokeDashoffset={-off}
            style={{ transition: 'stroke-dasharray 700ms cubic-bezier(.2,.8,.2,1), stroke-dashoffset 700ms cubic-bezier(.2,.8,.2,1)' }}><title>{p.label}</title></circle>); off += len; return el; })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}
// 24 hourly cells: intensity on the sequential scale; amber when above warnAt (a real threshold, not decoration)
export function HeatStrip({ c, cells, warnAt, unit, emptyText }) {
  if (!cells || !cells.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{emptyText}</p>;
  const max = Math.max(1, ...cells.map((x) => Number(x.v) || 0));
  const hotN = warnAt == null ? 0 : cells.filter((x) => x.v > warnAt).length;
  return (
    <div className="px-4 pt-4 pb-3">
      <div className="flex gap-[3px]">{cells.map((x, i) => { const t = (Number(x.v) || 0) / max; const hot = warnAt != null && x.v > warnAt; return (
        <div key={i} className="flex-1 min-w-0 flex flex-col items-center gap-1.5" data-tip={`${x.label}:00 · ${fmtNum(x.v, 0)} ${unit}`}>
          <div className="w-full rounded-md flex items-end justify-center" style={{ height: 46, backgroundColor: x.v ? (hot ? hexToRgba(c.warn, 0.3 + 0.55 * t) : seqFill(c, t)) : c.raised, boxShadow: hot ? `inset 0 0 0 1px ${hexToRgba(c.warn, 0.7)}` : 'none' }}>
            {x.v > 0 && <span className="text-[10px] mono pb-1 leading-none" style={{ color: hot ? (c.mode === 'light' ? c.textPrimary : '#1A1200') : seqInk(c, t) }}>{fmtNum(x.v, 0)}</span>}
          </div>
          <span className="text-[10px] mono leading-none" style={{ color: c.textTertiary, visibility: i % 3 === 0 ? 'visible' : 'hidden' }}>{x.label}</span>
        </div>); })}</div>
      {warnAt != null && <p className="text-[11px] mt-2.5" style={{ color: hotN ? c.warn : c.textTertiary }}>{hotN ? `${hotN} hour${hotN === 1 ? '' : 's'} above ${warnAt} ${unit} per hour` : `Every hour at or below ${warnAt} ${unit} — amber marks an hour above that.`}</p>}
    </div>
  );
}
