// features/atp/AtpHistory.jsx — Batch 86 (feature plan §14.5 AT-3, AT-4, AT-5): what DBOps STORES about an ATP, on its tabs.
//   ScaleTimeline   Compute tab: the auto-scaling timeline — CPUs in use against the band between base and ceiling, sessions waiting,
//                   a day / week / month, one sentence ("Scaled up 14 h this week, hit the ceiling 3 times"), how base and ceiling were
//                   read, and the auto-scaling setting of this ATP (manage.settings).
//   ScaleStrip      Overview tab: the state now + the 24-hour sentence, one click to the timeline.
//   StorageOutlook  Storage tab: used against the limit, growth a day, full in N days.
//   KeptChecks      Checks tab: what the checks found (kept between reads, from any tab and the nightly check), when it was last
//                   checked, and "Run all checks now".
//   CardSpark       ATP node page: 24 hours of CPUs in use on each database card, with its ceiling.
// Stored data only (nothing here asks the ATP, except "Run all checks now", which runs the same audited reads as the tabs).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Gauge, Moon, Play } from 'lucide-react';
import { Area, Bar, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../lib/api';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { Segmented } from '../../design/components/forms';
import { Loading, RefreshMark } from '../../design/components/motion';
import { useToast } from '../../design/components/toast';
import { chartData } from '../../design/components/contextMenu';
import { RANGES, AUTOSCALE_OPTIONS, autoscaleBody, autoscaleValue, chartRows, coverageNote, headline, modelNote, nightlyLine, sampleLine, sinceLine, sparkPaths,
  stateLine, storageView, yTop, SOURCE_TAB } from '../../lib/atpHistory';

const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : t === 'info' ? c.info : c.textTertiary);
export const ATP_HISTORY_SEEN = new Map();      // `${dbId}:${range}` -> last answer (this browser session)

export function useAtpHistory(dbId, range) {
  const key = dbId + ':' + range;
  const [view, setView] = useState(() => ATP_HISTORY_SEEN.get(key) || null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const seq = useRef(0);
  const load = useCallback(async () => {
    const my = ++seq.current; setBusy(true); setErr('');
    try { const r = await api('/api/atp/history?database_id=' + encodeURIComponent(dbId) + '&range=' + range); if (my === seq.current) { ATP_HISTORY_SEEN.set(key, r); setView(r); } }
    catch (e) { if (my === seq.current) setErr(e.message); }
    if (my === seq.current) setBusy(false);
  }, [dbId, range, key]);
  useEffect(() => { setView(ATP_HISTORY_SEEN.get(key) || null); load(); return () => { seq.current++; }; }, [load, key]);
  return { view, busy, err, load, setView };
}

function Pill({ c, tone, children, big }) {
  const col = toneCol(c, tone);
  return (
    <span className={'inline-flex items-center gap-2 rounded-full font-medium whitespace-nowrap ' + (big ? 'px-3 py-1 text-[13px]' : 'px-2 py-0.5 text-[11px]')}
      style={{ backgroundColor: hexToRgba(col, tone === 'none' ? 0.08 : 0.13), color: tone === 'none' ? c.textSecondary : col, border: `1px solid ${hexToRgba(col, 0.3)}` }}>
      <span className={'rounded-full shrink-0 ' + (big ? 'h-2 w-2' : 'h-1.5 w-1.5')} style={{ backgroundColor: col }} />{children}
    </span>
  );
}

function TimelineTip({ c, active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const r = payload[0].payload;
  const line = (label, v, col) => (v == null ? null : <p className="flex items-center justify-between gap-4"><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: col }} />{label}</span><span className="mono" style={{ color: c.textPrimary }}>{Math.round(v * 10) / 10}</span></p>);
  return (
    <div className="rounded-lg px-3 py-2 text-[11px] flex flex-col gap-1" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow, color: c.textSecondary, minWidth: 180 }}>
      <p className="font-medium mb-0.5" style={{ color: c.textPrimary }}>{r.tip}</p>
      {line('On CPU (average)', r.running, c.signal)}
      {r.peak != null && r.peak !== r.running && line('Peak', r.peak, c.signal)}
      {line('Waiting for CPU', r.queued || null, c.warn)}
      {line('Ceiling', r.ceiling, c.textSecondary)}
      {r.base != null && r.base !== r.ceiling && line('Base', r.base, c.info)}
    </div>
  );
}

function Chart({ c, view, range }) {
  const rows = chartRows(view.points, range);
  if (rows.length < 2) return <div className="px-5 py-10 text-center text-xs" style={{ color: c.textTertiary }}>Not enough samples yet for this range: the hub samples every {view.sample_every_min || 5} minutes.</div>;
  const top = yTop(rows); const qTop = Math.max(1, ...rows.map((r) => r.queued || 0)) * 3;
  const noScale = view.model && view.model.how === 'no_autoscale';
  return (
    <div className="px-2 pt-3" style={{ height: 250 }} {...chartData('Auto-scaling timeline', rows.map((r) => ({ time: r.tip, on_cpu: r.running, peak: r.peak, waiting: r.queued, base: r.base, ceiling: r.ceiling })))}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
          <defs>
            <linearGradient id="atpRun" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c.signal} stopOpacity={0.42} /><stop offset="100%" stopColor={c.signal} stopOpacity={0.04} /></linearGradient>
            <pattern id="atpBand" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill={hexToRgba(c.info, 0.09)} /><line x1="0" y1="0" x2="0" y2="6" stroke={hexToRgba(c.info, 0.3)} strokeWidth="1.5" /></pattern>
          </defs>
          <XAxis dataKey="x" tick={{ fontSize: 10, fill: c.textTertiary }} tickLine={false} axisLine={{ stroke: c.hairline }} minTickGap={36} />
          <YAxis yAxisId="cpu" domain={[0, top]} allowDecimals={false} tick={{ fontSize: 10, fill: c.textTertiary }} tickLine={false} axisLine={false} width={40} />
          <YAxis yAxisId="q" orientation="right" domain={[0, qTop]} hide />
          <Tooltip content={<TimelineTip c={c} />} cursor={{ stroke: c.hairline }} />
          {!noScale && <Area yAxisId="cpu" dataKey="band" type="stepAfter" stroke="none" fill="url(#atpBand)" isAnimationActive={false} name="Auto-scaling band" />}
          <Bar yAxisId="q" dataKey="queued" fill={hexToRgba(c.warn, 0.75)} radius={[2, 2, 0, 0]} isAnimationActive={false} name="Waiting for CPU" maxBarSize={6} />
          {range !== 'day' && <Line yAxisId="cpu" dataKey="peak" type="monotone" stroke={hexToRgba(c.signal, 0.55)} strokeWidth={1} dot={false} isAnimationActive={false} name="Peak" />}
          <Area yAxisId="cpu" dataKey="running" type="monotone" stroke={c.signal} strokeWidth={1.8} fill="url(#atpRun)" isAnimationActive={false} name="On CPU" />
          {!noScale && <Line yAxisId="cpu" dataKey="base" type="stepAfter" stroke={c.info} strokeWidth={1.4} dot={false} isAnimationActive={false} name="Base" />}
          <Line yAxisId="cpu" dataKey="ceiling" type="stepAfter" stroke={c.textSecondary} strokeWidth={1.4} strokeDasharray="5 4" dot={false} isAnimationActive={false} name="Ceiling" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function Legend({ c, noScale }) {
  const item = (sw, label) => <span className="inline-flex items-center gap-1.5 whitespace-nowrap">{sw}{label}</span>;
  return (
    <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11px]" style={{ color: c.textTertiary }}>
      {item(<span className="h-2.5 w-3.5 rounded-sm" style={{ background: `linear-gradient(${hexToRgba(c.signal, 0.5)}, ${hexToRgba(c.signal, 0.1)})`, borderTop: `2px solid ${c.signal}` }} />, 'CPUs in use')}
      {!noScale && item(<span className="h-0.5 w-3.5" style={{ backgroundColor: c.info }} />, 'Base')}
      {item(<span className="w-3.5" style={{ borderTop: `2px dashed ${c.textSecondary}` }} />, noScale ? 'CPU limit' : 'Ceiling (3 × base)')}
      {!noScale && item(<span className="h-2.5 w-3.5 rounded-sm" style={{ backgroundColor: hexToRgba(c.info, 0.12), border: `1px solid ${hexToRgba(c.info, 0.3)}` }} />, 'Where auto-scaling works')}
      {item(<span className="h-2.5 w-1.5 rounded-sm" style={{ backgroundColor: c.warn }} />, 'Sessions waiting for CPU')}
    </div>
  );
}

export function ScaleTimeline({ c, dbId, canManage = false }) {
  const [range, setRange] = useState('day');
  const { view, busy, err, load, setView } = useAtpHistory(dbId, range);
  const toast = useToast(); const [saving, setSaving] = useState(false);
  const setAuto = async (v) => {
    setSaving(true);
    try { await api('/api/atp/history/autoscale', { method: 'PUT', body: JSON.stringify({ database_id: dbId, ...autoscaleBody(v) }) }); toast.ok(v === 'on' ? 'Auto-scaling noted as on for this ATP.' : v === 'off' ? 'Auto-scaling noted as off: the timeline now reads CPU_COUNT as its limit.' : 'Auto-scaling set back to not set (taken as on).');
      [...ATP_HISTORY_SEEN.keys()].filter((k) => k.startsWith(dbId + ':')).forEach((k) => ATP_HISTORY_SEEN.delete(k)); await load(); }
    catch (e) { toast.err(e.message); }
    setSaving(false);
  };
  const st = stateLine(view); const heads = view ? headline(view) : []; const sl = view ? sampleLine(view) : null; const cov = view ? coverageNote(view) : null;
  const noScale = view && view.model && view.model.how === 'no_autoscale';
  return (
    <SectionCard c={c} title={<span className="inline-flex items-center gap-2"><Gauge size={14} style={{ color: c.signal }} />Auto-scaling timeline</span>}
      source="Stored by DBOps: V$RSRCPDBMETRIC_HISTORY (sessions on CPU and waiting, per minute) and CPU_COUNT, sampled by the hub every 5 minutes. Kept 7 days per minute, 90 days per hour, 2 years per day."
      action={<div className="flex items-center gap-2"><Segmented c={c} size="sm" value={range} onChange={(v) => { setView(null); setRange(v); }} options={RANGES} ariaLabel="Range" />
        <button type="button" onClick={load} disabled={busy} aria-label="Load again" data-tip="Load again" className="focusable p-1.5 rounded-md" style={{ color: c.textTertiary }}><RefreshMark busy={busy} /></button></div>}>
      {!view && busy && <div className="p-6"><Loading c={c} label="Reading the stored samples…" /></div>}
      {err && <p className="mx-5 my-4 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit }}>{err}</p>}
      {view && (<>
        <div className="px-5 pt-4 pb-2 flex items-start gap-x-6 gap-y-4 flex-wrap">
          <div className="flex flex-col gap-2 min-w-0" style={{ flex: '1 1 260px' }}>
            <div className="flex items-center gap-2 flex-wrap"><Pill c={c} tone={st.tone} big>{st.label}</Pill>{st.now && <span className="text-xs mono" style={{ color: c.textTertiary }}>{st.now}</span>}</div>
            <p className="text-[15px] font-medium leading-snug" style={{ color: c.textPrimary }}>{view.summary.sentence}</p>
          </div>
          <div className="grid gap-x-5 gap-y-2" style={{ gridTemplateColumns: 'repeat(4, minmax(64px, auto))' }}>
            {heads.map((h) => (
              <div key={h.k} className="min-w-0">
                <p className="eyebrow truncate" style={{ color: c.textTertiary }}>{h.label}</p>
                <p className="text-[20px] leading-tight mono font-medium" style={{ color: h.tone === 'warn' ? c.warn : c.textPrimary }}>{h.value}</p>
                <p className="text-[10px] truncate" style={{ color: c.textTertiary }} data-tip={h.foot} data-tip-cut="">{h.foot}</p>
              </div>))}
          </div>
        </div>
        <Chart c={c} view={view} range={range} />
        <div className="px-5 pt-2 pb-3"><Legend c={c} noScale={noScale} /></div>
        <div className="px-5 py-3 flex flex-col gap-2" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <p className="text-[11px] leading-relaxed" style={{ color: c.textSecondary }}>{modelNote(view.model)}</p>
          <div className="flex items-center gap-x-3 gap-y-2 flex-wrap">
            <span className="text-[11px]" style={{ color: c.textTertiary }}>Auto-scaling on this ATP</span>
            {canManage ? <Segmented c={c} size="sm" value={autoscaleValue(view.autoscale)} onChange={(v) => { if (!saving) setAuto(v); }} options={AUTOSCALE_OPTIONS} ariaLabel="Auto-scaling on this ATP" />
              : <span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>{AUTOSCALE_OPTIONS.find(([k]) => k === autoscaleValue(view.autoscale))[1]}</span>}
            <span className="text-[11px]" style={{ color: c.textTertiary }}>Copy it from the OCI console (Edit compute); SQL cannot read it.</span>
          </div>
          <p className="text-[11px] inline-flex items-center gap-1.5" style={{ color: sl.tone === 'warn' ? c.warn : c.textTertiary }}><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: toneCol(c, sl.tone) }} />{sl.text}</p>
          {cov && <p className="text-[11px]" style={{ color: c.textTertiary }}>{cov}</p>}
        </div>
      </>)}
    </SectionCard>
  );
}

export function ScaleStrip({ c, dbId, onTab }) {
  const { view } = useAtpHistory(dbId, 'day');
  if (!view) return null;
  const st = stateLine(view);
  return (
    <button type="button" onClick={onTab ? () => onTab('compute') : undefined} className="focusable lift text-left rounded-xl px-4 py-3 flex items-center gap-x-4 gap-y-2 flex-wrap"
      style={{ backgroundColor: c.surface, border: `1px solid ${st.tone === 'crit' ? hexToRgba(c.crit, 0.45) : st.tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline}`, boxShadow: c.shadow }} data-tip="Open the auto-scaling timeline">
      <span className="eyebrow" style={{ color: c.textTertiary }}>Auto-scaling</span>
      <Pill c={c} tone={st.tone}>{st.label}</Pill>
      <span className="text-xs flex-1 min-w-0" style={{ color: c.textSecondary, minWidth: 220 }}>{view.summary.sentence}</span>
      <span className="inline-flex items-center gap-1 text-xs" style={{ color: c.signal }}>Timeline <ArrowUpRight size={12} /></span>
    </button>
  );
}

export function StorageOutlook({ c, dbId }) {
  const { view } = useAtpHistory(dbId, 'day');
  if (!view || !view.storage) return null;
  const s = storageView(view.storage); const col = toneCol(c, s.tone);
  return (
    <SectionCard c={c} title="Storage outlook" source="Stored by DBOps: V$PDBS (used and the limit), sampled every 5 minutes; the forecast is a straight line through the daily values (at least four days).">
      <div className="px-5 py-4 flex items-center gap-x-6 gap-y-3 flex-wrap">
        <div className="min-w-0" style={{ flex: '1 1 240px' }}>
          <p className="text-[15px] font-medium" style={{ color: s.tone === 'ok' ? c.textPrimary : col }}>{s.headline}</p>
          <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>{s.why}</p>
        </div>
        {s.pct != null && (
          <div style={{ flex: '1 1 220px', minWidth: 180 }}>
            <div className="relative h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}>
              <div className="h-full rounded-full" style={{ width: Math.min(100, s.pct) + '%', backgroundColor: s.tone === 'ok' ? c.signal : col }} />
              {[85, 95].map((m) => <span key={m} className="absolute top-0 bottom-0 w-px" style={{ left: m + '%', backgroundColor: hexToRgba(c.textPrimary, 0.35) }} />)}
            </div>
            <div className="flex justify-between text-[10px] mono mt-1" style={{ color: c.textTertiary }}><span>{Math.round(s.pct)}%</span><span>alerts at 85 / 95%</span></div>
          </div>)}
      </div>
    </SectionCard>
  );
}

export function KeptChecks({ c, dbId, reloadKey, onTab }) {
  const [view, setView] = useState(null); const [err, setErr] = useState(''); const [running, setRunning] = useState(false);
  const toast = useToast();
  const load = useCallback(() => api('/api/atp/findings?database_id=' + encodeURIComponent(dbId)).then((r) => { setView(r); setErr(''); }).catch((e) => setErr(e.message)), [dbId]);
  useEffect(() => { const t = setTimeout(load, reloadKey ? 700 : 0); return () => clearTimeout(t); }, [load, reloadKey]);
  const run = async () => {
    setRunning(true);
    try { const r = await api('/api/atp/findings/run', { method: 'POST', body: JSON.stringify({ database_id: dbId }) }); setView(r);
      const x = r.result || {}; if (x.ok) toast.ok('Checked: ' + (x.findings ?? 0) + ' finding' + (x.findings === 1 ? '' : 's') + (x.failed && x.failed.length ? ' · not read: ' + x.failed.length : '') + '.'); else toast.err('The checks could not read this ATP.'); }
    catch (e) { toast.err(e.message); }
    setRunning(false);
  };
  if (err) return <p className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit }}>{err}</p>;
  if (!view) return null;
  const nl = nightlyLine(view); const fs = view.findings || [];
  const counts = { crit: fs.filter((f) => f.tone === 'crit').length, warn: fs.filter((f) => f.tone === 'warn').length };
  const busy = running || view.running;
  return (
    <SectionCard c={c} title={fs.length ? fs.length + (fs.length === 1 ? ' finding' : ' findings') + ' kept' : 'Nothing found'}
      source="Kept by DBOps from the last read of each check (any tab, the nightly check, Run all checks now). Warnings and critical findings raise alerts (category: Design & hygiene checks)."
      action={<button type="button" onClick={run} disabled={busy} data-tip="Reads Overview, Autonomous, Storage and Checks (with the dictionary scans), as the nightly check does. Each read is in the audit log."
        className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}`, opacity: busy ? 0.6 : 1 }}>
        <Play size={12} />{busy ? 'Checking all tabs…' : 'Check all tabs now'}</button>}>
      <div className="px-5 py-3 flex items-start gap-2.5" style={{ backgroundColor: hexToRgba(toneCol(c, nl.tone), 0.05) }}>
        <Moon size={14} style={{ color: toneCol(c, nl.tone), marginTop: 1, flexShrink: 0 }} />
        <p className="text-[11px] leading-relaxed" style={{ color: c.textSecondary }}>{nl.text}{counts.crit + counts.warn > 0 && <span style={{ color: counts.crit ? c.crit : c.warn }}>{' '}{counts.crit ? counts.crit + ' critical' : ''}{counts.crit && counts.warn ? ', ' : ''}{counts.warn ? counts.warn + ' to watch' : ''} raise alerts.</span>}</p>
      </div>
      {fs.length === 0 ? <p className="px-5 py-4 text-sm" style={{ color: c.textSecondary }}>The checks found nothing on this ATP{view.sweep ? '' : ' yet'}.</p> : (
        <div className="flex flex-col">{fs.map((f) => { const col = toneCol(c, f.tone); const tab = SOURCE_TAB[f.source];
          return (
            <div key={f.id} className="px-5 py-3 flex items-start gap-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: col, boxShadow: f.tone !== 'info' ? `0 0 0 3px ${hexToRgba(col, 0.18)}` : 'none' }} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium" style={{ color: c.textPrimary }}>{f.title}</p>
                {f.detail && <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>{f.detail}</p>}
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className="text-[10px] mono whitespace-nowrap" style={{ color: c.textTertiary }}>{sinceLine(f)}</span>
                {tab && onTab && tab !== 'checks' && <button type="button" onClick={() => onTab(tab)} className="focusable text-[10px] inline-flex items-center gap-0.5" style={{ color: c.signal }}>{tab} <ArrowUpRight size={10} /></button>}
              </div>
            </div>); })}</div>)}
    </SectionCard>
  );
}

export function CardSpark({ c, h }) {
  if (!h) return null;
  const p = sparkPaths(h.spark, h.model, 100, 26); const st = h.state || {};
  const line = st.tone === 'crit' || st.tone === 'warn' ? toneCol(c, st.tone) : c.signal;
  return (
    <div className="px-5 pb-3 flex items-center gap-3 min-w-0">
      <div className="flex-1 min-w-0" data-tip={h.summary ? h.summary.sentence : ''}>
        {p ? (
          <svg viewBox="0 0 100 26" preserveAspectRatio="none" width="100%" height="26" aria-label="CPUs in use, last 24 hours">
            <path d={p.area} fill={hexToRgba(line, 0.13)} />
            {p.baseY != null && <line x1="0" x2="100" y1={p.baseY} y2={p.baseY} stroke={hexToRgba(c.info, 0.6)} strokeWidth="1" vectorEffect="non-scaling-stroke" />}
            {p.ceilY != null && <line x1="0" x2="100" y1={p.ceilY} y2={p.ceilY} stroke={c.textTertiary} strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
            <path d={p.line} fill="none" stroke={line} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>) : <p className="text-[11px]" style={{ color: c.textTertiary }}>CPU history starts with the first samples.</p>}
      </div>
      <span className="shrink-0"><Pill c={c} tone={st.tone || 'none'}>{st.label || 'No sample yet'}</Pill></span>
    </div>
  );
}
