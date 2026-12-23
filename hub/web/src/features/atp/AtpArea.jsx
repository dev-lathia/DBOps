// features/atp/AtpArea.jsx — Batch 84 (feature plan §14.5 AT-1, AT-2, AT-3): the ATP tabs of an ATP database page.
//   Overview    one look: CPU, waiting for CPU, storage against its limit, sessions by service, client errors, undo, automatic indexing
//   Compute     CPU now and the last hour (minute by minute, kept by Oracle), consumer groups, 24 h of AWR, limits, memory
//   Workload    sessions by service and by program, with hints when an app sits on the wrong service; client errors by kind
//   Storage     storage against the limit, TEMP, undo; per-tablespace maximum on request (the Tablespaces table follows below)
//   Autonomous  automatic indexing (mode, runs, what it did), automatic maintenance tasks, statistics runs
//   Checks      sequences near their maximum, tables without a primary key, reclaimable space, Segment Advisor — on request only
// Every section is a card with a VERDICT (lib/atpVerdicts.js) and its rows one click away. Light sections load when the tab opens
// (the hub reuses a read for a minute); sections that scan the dictionary run only from their own button. All SELECT-only, audited.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Lightbulb, Play } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../lib/api';
import { fmtDateTime, fmtNum } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { DataAgeBadge } from '../../design/components/core';
import { DataTable } from '../../design/components/DataTable';
import { Loading, RefreshMark } from '../../design/components/motion';
import { chartData } from '../../design/components/contextMenu';
import { oraText, overviewTiles, rowsOf, serviceHints, verdict, worstTone } from '../../lib/atpVerdicts';
import { KeptChecks, ScaleStrip, ScaleTimeline, StorageOutlook } from './AtpHistory';   // Batch 86: what DBOps stores about the ATP

export const ATP_PACK_SEEN = new Map();          // `${dbId}:${pack}` -> last answer (this browser session): a tab shows it at once while it re-reads
const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : t === 'info' ? c.info : c.textTertiary);
const COPY = {
  overview: 'The ATP at a glance. Each tile opens the tab with the detail.',
  compute: 'CPU this database may use and how much of it is used; whether sessions wait for CPU (the sign that auto-scaling is at its ceiling).',
  workload: 'Which ATP service each application connects to. Services differ in how many statements may run at once.',
  storage: 'Space used against the storage this ATP is allowed, and the temporary and undo space.',
  autonomous: 'What Oracle does by itself on this ATP: indexes, statistics, maintenance tasks.',
  checks: 'Design and space checks. DBOps runs them every night and keeps what they find; the dictionary scans also run when you press the button.',
};

function useAtpPack(dbId, pack) {
  const key = dbId + ':' + pack;
  const [res, setRes] = useState(() => ATP_PACK_SEEN.get(key) || null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const seq = useRef(0);
  const read = useCallback(async ({ heavy = false, refresh = false } = {}) => {
    const my = ++seq.current; setBusy(heavy ? 'heavy' : 'light'); setErr('');
    try {
      const r = await api('/api/atp/pack?database_id=' + encodeURIComponent(dbId) + '&pack=' + pack + (heavy ? '&heavy=1' : '') + (refresh ? '&refresh=1' : ''));
      if (my !== seq.current) return;
      // a light re-read keeps heavy sections that already ran in this session
      const prev = ATP_PACK_SEEN.get(key);
      if (!heavy && prev && prev.data && prev.data.ok && r.data && r.data.ok) {
        r.data.sections = r.data.sections.map((s) => (s.kind === 'on_request' ? (prev.data.sections.find((p) => p.id === s.id && p.ok) || s) : s));
      }
      ATP_PACK_SEEN.set(key, r); setRes(r);
    } catch (e) { if (my === seq.current) setErr(e.message); }
    if (my === seq.current) setBusy(false);
  }, [dbId, pack, key]);
  useEffect(() => { read(); return () => { seq.current++; }; }, [read]);
  return { res, busy, err, read };
}

// ------------------------------------------------------------------------------------------------ small parts
function Verdict({ c, v, big }) {
  const col = toneCol(c, v.tone);
  return (
    <div className="flex items-start gap-2.5 min-w-0">
      <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: col, boxShadow: v.tone === 'crit' || v.tone === 'warn' ? `0 0 0 3px ${hexToRgba(col, 0.18)}` : 'none' }} />
      <div className="min-w-0">
        <p className={(big ? 'text-[15px]' : 'text-[13px]') + ' font-medium'} style={{ color: v.tone === 'none' ? c.textSecondary : c.textPrimary }}>{v.headline}</p>
        {v.why && <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>{v.why}</p>}
      </div>
    </div>
  );
}
function Spark({ c, values, tone, h = 30 }) {
  const pts = (values || []).map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 2) return <div style={{ height: h }} />;
  const max = Math.max(1, ...pts.map(([, v]) => v)); const n = values.length - 1 || 1; const w = 100;
  const d = pts.map(([i, v], k) => (k ? 'L' : 'M') + ((i / n) * w).toFixed(2) + ' ' + (h - 2 - (v / max) * (h - 4)).toFixed(2)).join(' ');
  const col = tone === 'crit' || tone === 'warn' ? toneCol(c, tone) : c.signal;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={h} aria-hidden="true">
      <path d={d + ` L ${w} ${h} L 0 ${h} Z`} fill={hexToRgba(col, 0.12)} stroke="none" />
      <path d={d} fill="none" stroke={col} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
function Tile({ c, t, onTab }) {
  const col = toneCol(c, t.tone); const edge = t.tone === 'crit' ? hexToRgba(c.crit, 0.45) : t.tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline;
  const can = !!(t.tab && onTab);
  return (
    <button type="button" onClick={can ? () => onTab(t.tab) : undefined} disabled={!can} data-tip={can ? 'Open the ' + t.tab + ' tab' : undefined}
      className={'focusable text-left rounded-xl p-4 flex flex-col gap-2.5 fade-up min-w-0' + (can ? ' lift' : '')}
      style={{ backgroundColor: c.surface, border: `1px solid ${edge}`, boxShadow: c.shadow, cursor: can ? 'pointer' : 'default', minHeight: 150 }}>
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow truncate" style={{ color: c.textTertiary }}>{t.label}</span>
        <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: col }} aria-label={t.tone} />
      </div>
      {t.text ? <p className="text-[15px] font-medium leading-snug" style={{ color: c.textPrimary }}>{t.value}</p>
        : <div className="flex items-baseline gap-1.5"><span className="text-[30px] leading-none mono font-medium tracking-tight" style={{ color: t.tone === 'crit' || t.tone === 'warn' ? col : c.textPrimary }}>{t.value}</span>{t.unit && <span className="text-sm mono" style={{ color: c.textTertiary }}>{t.unit}</span>}</div>}
      <div className="mt-auto flex flex-col gap-2 min-w-0">
        {t.spark && <Spark c={c} values={t.spark} tone={t.tone} />}
        {t.pct != null && <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><div className="h-full rounded-full" style={{ width: Math.min(100, t.pct) + '%', backgroundColor: t.tone === 'ok' ? c.signal : col }} /></div>}
        {t.bars && t.bars.length > 0 && (
          <div className="flex flex-col gap-1">{t.bars.slice(0, 3).map((b) => { const max = Math.max(1, ...t.bars.map((x) => x.n)); return (
            <div key={b.label} className="flex items-center gap-2 text-[10px] mono" style={{ color: c.textTertiary }}>
              <span className="w-16 truncate">{b.label}</span>
              <span className="flex-1 h-1 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><span className="block h-full rounded-full" style={{ width: (b.n / max) * 100 + '%', backgroundColor: b.q ? c.warn : c.signal }} /></span>
              <span className="w-6 text-right">{b.n}</span>
            </div>); })}</div>
        )}
        <p className="text-[11px] leading-snug" style={{ color: c.textTertiary, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} data-tip={t.foot} data-tip-cut="">{t.foot}</p>
      </div>
    </button>
  );
}
const pretty = (k) => String(k).replace(/_/g, ' ').replace(/\bpct\b/i, '%').replace(/\bgb\b/i, 'GB').replace(/\bmb\b/i, 'MB').replace(/\bsec\b/i, 's').replace(/^./, (ch) => ch.toUpperCase());
const DT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;
const cell = (k, v) => (v == null || v === '' ? '—' : typeof v === 'number' ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : DT.test(String(v)) ? fmtDateTime(v) : k === 'error_number' ? 'ORA-' + String(v).padStart(5, '0') + (oraText(v) ? ' · ' + oraText(v) : '') : String(v));
function Rows({ c, sec }) {
  const rows = rowsOf(sec);
  if (!rows.length) return <p className="px-5 py-4 text-sm" style={{ color: c.textSecondary }}>{sec.empty || 'No rows.'}</p>;
  if (rows.length === 1 && sec.columns.length <= 8) {
    return (
      <div className="px-5 py-4 grid gap-x-6 gap-y-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {sec.columns.map((k) => (<div key={k} className="min-w-0"><p className="text-[11px]" style={{ color: c.textTertiary }}>{pretty(k)}</p><p className="text-sm mono mt-0.5 truncate" data-tip={cell(k, rows[0][k])} data-tip-cut="">{cell(k, rows[0][k])}</p></div>))}
      </div>
    );
  }
  const cols = sec.columns.map((k) => ({ key: k, label: pretty(k), type: rows.some((r) => typeof r[k] === 'number') ? 'num' : undefined }));
  return (
    <DataTable c={c} rows={rows} rowKey={(o, i) => i} empty="No rows." cols={cols}
      renderRow={(o, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>
        {sec.columns.map((k) => { const v = o[k]; const isNum = typeof v === 'number'; const t = cell(k, v);
          return (<td key={k} className={'px-5 py-2.5 text-xs mono ' + (isNum ? 'text-right' : '')} style={{ color: isNum ? c.textPrimary : c.textSecondary, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} data-tip={t} data-tip-cut="">{t}</td>); })}
      </tr>)} />
  );
}
function HourChart({ c, sec, xKey, series }) {
  const rows = rowsOf(sec).map((r) => ({ ...r, t: String(r[xKey] || '').slice(11, 16) }));
  if (rows.length < 2) return <Rows c={c} sec={sec} />;
  return (
    <div className="px-3 pt-3 pb-1" style={{ height: 170 }} {...chartData(sec.title, rows)}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
          <XAxis dataKey="t" tick={{ fontSize: 10, fill: c.textTertiary }} tickLine={false} axisLine={{ stroke: c.hairline }} minTickGap={24} />
          <YAxis tick={{ fontSize: 10, fill: c.textTertiary }} tickLine={false} axisLine={false} width={44} />
          <Tooltip contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary }} />
          {series.map(([k, label, col]) => <Area key={k} type="monotone" dataKey={k} name={label} stroke={col} fill={hexToRgba(col, 0.14)} strokeWidth={1.6} isAnimationActive={false} />)}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
function SectionBody({ c, sec }) {
  if (!sec.ok) return null;
  if (sec.id === 'cpu_hour') return <HourChart c={c} sec={sec} xKey="minute" series={[['cpu_util_pct', 'CPU %', c.signal], ['queued', 'Waiting for CPU', c.warn]]} />;
  if (sec.id === 'cpu_day') return <HourChart c={c} sec={sec} xKey="hour_start" series={[['peak_cpu_pct', 'Peak %', c.warn], ['avg_cpu_pct', 'Average %', c.signal]]} />;
  return <Rows c={c} sec={sec} />;
}
function VerdictCard({ c, sec, all, onRun, running }) {
  const v = verdict(sec, all);
  const rows = rowsOf(sec); const listy = rows.length > 1 || sec.id === 'cpu_hour' || sec.id === 'cpu_day';
  const [open, setOpen] = useState(listy);
  const can = sec.ok;
  return (
    <SectionCard c={c} title={sec.title} action={sec.kind === 'on_request' && onRun ? (
      <button type="button" onClick={onRun} disabled={!!running} className="focusable inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal || '#0B0D10', opacity: running ? 0.6 : 1 }}>
        <Play size={12} />{running ? 'Reading…' : 'Run this check'}</button>
    ) : can && rows.length ? (
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="focusable inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md" style={{ color: c.textTertiary }}>
        {open ? 'Hide' : 'Show'} {rows.length === 1 ? 'the values' : 'the ' + rows.length + ' rows'}<ChevronDown size={12} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} /></button>
    ) : null}>
      <div className="px-5 py-3.5" style={{ borderBottom: open && can ? `1px solid ${c.hairline}` : 'none' }}>
        <Verdict c={c} v={v} />
        {sec.desc && <p className="text-[11px] mt-2" style={{ color: c.textTertiary }}>{sec.desc}</p>}
      </div>
      {open && can && <SectionBody c={c} sec={sec} />}
    </SectionCard>
  );
}
function Hints({ c, list }) {
  if (!list.length) return null;
  return (
    <div className="rounded-xl p-4 flex flex-col gap-2.5" style={{ backgroundColor: hexToRgba(c.info, 0.07), border: `1px solid ${hexToRgba(c.info, 0.3)}` }}>
      <p className="flex items-center gap-2 text-xs font-semibold" style={{ color: c.info }}><Lightbulb size={14} />{list.length === 1 ? 'A hint' : list.length + ' hints'} about services</p>
      {list.slice(0, 6).map((h, i) => <p key={i} className="text-xs" style={{ color: c.textSecondary }}>{h.text}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the tab
export function AtpTab({ c, dbId, tab, onTab, children, canManage = false }) {
  const { res, busy, err, read } = useAtpPack(dbId, tab);
  const d = res && res.data; const secs = (d && d.ok && d.sections) || [];
  const heavyLeft = secs.some((s) => s.kind === 'on_request');
  const tones = secs.map((s) => verdict(s, secs).tone);
  const worst = worstTone(tones.filter((t) => t !== 'none'));
  const pending = secs.filter((s) => s.pending_grants).length;
  const hints = tab === 'workload' ? serviceHints(rowsOf(secs.find((s) => s.id === 'services')), rowsOf(secs.find((s) => s.id === 'programs')))
    : tab === 'overview' ? serviceHints(rowsOf(secs.find((s) => s.id === 'services')), []) : [];
  const counts = { crit: tones.filter((t) => t === 'crit').length, warn: tones.filter((t) => t === 'warn').length };
  const allWaiting = secs.length > 0 && secs.every((s) => s.kind === 'on_request');   // nothing read yet: say so, never "nothing needs action"
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-xs flex-1" style={{ color: c.textTertiary, minWidth: 260 }}>{COPY[tab]}</p>
        {d && d.ok && secs.length > 0 && (
          <span className="text-[11px] inline-flex items-center gap-1.5" style={{ color: allWaiting ? c.textTertiary : toneCol(c, worst) }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: allWaiting ? c.textTertiary : toneCol(c, worst) }} />
            {counts.crit ? counts.crit + ' need action' : counts.warn ? counts.warn + ' to watch' : allWaiting ? 'Not run yet' : 'Nothing needs action'}
          </span>)}
        {d && d.queried_at && <DataAgeBadge c={c} live at={d.queried_at} title={res.cached ? 'Live read from the ATP, reused for up to a minute' : 'Live: read from the ATP just now'} />}
        {tab === 'checks' && heavyLeft && (
          <button type="button" onClick={() => read({ heavy: true })} disabled={!!busy} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal || '#0B0D10', opacity: busy ? 0.6 : 1 }}>
            <Play size={12} />{busy === 'heavy' ? 'Reading…' : 'Run the checks'}</button>)}
        <button type="button" onClick={() => read({ refresh: true, heavy: tab === 'checks' && !heavyLeft })} disabled={!!busy} data-tip="Read again from the ATP" aria-label="Read again from the ATP"
          className="focusable inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>
          <RefreshMark busy={!!busy} />Refresh</button>
      </div>
      {!res && busy && <Loading c={c} label="Reading from the ATP…" />}
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      {d && !d.ok && (
        <div className="rounded-lg p-4" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: c.warn }}>Could not reach the ATP database</p>
          <p className="mt-1 text-xs mono" style={{ color: c.textTertiary, wordBreak: 'break-word' }}>{d.message}</p>
        </div>)}
      {pending > 0 && <p className="text-xs" style={{ color: c.info }}>{pending} of {secs.length} parts wait for a grant to the DBOps account on this ATP; they fill in by themselves once it is given.</p>}

      {tab === 'compute' && <ScaleTimeline c={c} dbId={dbId} canManage={canManage} />}
      {tab === 'storage' && <StorageOutlook c={c} dbId={dbId} />}
      {tab === 'checks' && <KeptChecks c={c} dbId={dbId} onTab={onTab} reloadKey={d && d.queried_at} />}
      {tab === 'overview' && secs.length > 0 && (<>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
          {overviewTiles(secs).map((t) => <Tile key={t.id} c={c} t={t} onTab={onTab} />)}
        </div>
        <ScaleStrip c={c} dbId={dbId} onTab={onTab} />
        <Hints c={c} list={hints} />
        <p className="text-[11px]" style={{ color: c.textTertiary }}>The base ECPU count, the auto-scaling switch and Oracle's own backup list are only visible in the OCI console (DBOps reads the base from the samples; set the switch on the Compute tab).</p>
      </>)}

      {tab === 'workload' && <Hints c={c} list={hints} />}

      {tab !== 'overview' && secs.map((s) => <VerdictCard key={s.id + (s.ok ? ':ok' : ':' + s.kind)} c={c} sec={s} all={secs} running={busy === 'heavy'} onRun={tab === 'checks' ? null : () => read({ heavy: true })} />)}
      {children}
      {tab === 'overview' && secs.length > 0 && onTab && (
        <button type="button" onClick={() => onTab('checks')} className="focusable self-start inline-flex items-center gap-1.5 text-xs" style={{ color: c.signal }}>Design and space checks <ArrowUpRight size={12} /></button>)}
    </div>
  );
}
