// features/database/tabs/DataGuardTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Data Guard: topology, standby cards, broker console, DR watch window, history.
import { useEffect, useRef, useState } from 'react';
import { hexToRgba } from '../../../design/tokens';
import { EmptyState, LiveErr, LiveSpinner, Modal, StatusDot } from '../../../design/components/core';
import { actionSummary, api, runAction } from '../../../lib/api';
import { SectionCard } from '../../../design/components/card';
import { fmtAxis, fmtDate, fmtDur, fmtTime } from '../../../lib/format';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useToast } from '../../../design/components/toast';
import { DataTable } from '../../../design/components/DataTable';
import { useDrRefresh } from '../../../hooks/useDrRefresh';
import { usePip } from '../../../hooks/usePip';
import { fmtLagS, lagToneS, toneCol, worstTone } from '../shared';
import { REDO_ACTION_SPECS, RedoActionModal } from './RedoTab';
import { Check, Select } from '../../../design/components/forms';
import { chartData } from '../../../design/components/contextMenu';   // Batch 83: right-click a chart -> Copy the data as CSV

// ---- Data Guard: primary → standby redo flow (live). The link animates only while transport is ACTIVE; its speed and colour follow the lag. ----
export function DgTopology({ c, p, stbys }) {
  const wrap = useRef(null); const [w, setW] = useState(300);
  useEffect(() => { const el = wrap.current; if (!el) return undefined; const ro = new ResizeObserver(() => setW(el.clientWidth || 300)); ro.observe(el); setW(el.clientWidth || 300); return () => ro.disconnect(); }, []);
  const rowH = 92; const n = Math.max(1, stbys.length); const h = n * rowH; const mid = h / 2;
  const links = stbys.map((sb, i) => {
    const y = rowH * i + rowH / 2; const tt = lagToneS(sb.transport_lag_s), at = lagToneS(sb.apply_lag_s);
    const flowing = sb.transport_state === 'ACTIVE'; const tone = flowing ? worstTone(tt, at, sb.tone === 'crit' ? 'crit' : 'ok') : (/MOUNTED/i.test(String(sb.open_mode || '')) ? 'warn' : 'crit');
    return { sb, y, tone, flowing, tt, at };
  });
  const node = (title, sub, lines, tone, primary) => (
    <div className="rounded-xl px-4 py-3 min-w-0" style={{ backgroundColor: primary ? hexToRgba(c.signal, c.mode === 'light' ? 0.1 : 0.07) : c.raised, border: `1px solid ${primary ? hexToRgba(c.signal, 0.45) : tone === 'crit' ? hexToRgba(c.crit, 0.5) : tone === 'warn' ? hexToRgba(c.warn, 0.45) : c.hairline}` }}>
      <div className="flex items-center gap-2 min-w-0"><StatusDot status={primary ? 'ok' : tone} c={c} size={7} /><span className="mono text-[13px] font-semibold truncate">{title}</span></div>
      <div className="text-[10px] font-semibold tracking-wider mt-1" style={{ color: primary ? c.signal : c.textTertiary }}>{sub}</div>
      <div className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>{lines}</div>
    </div>);
  return (
    <div className="rounded-xl px-5 py-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-center justify-between mb-3"><span className="eyebrow" style={{ color: c.textTertiary }}>Redo flow</span><span className="text-[11px]" style={{ color: c.textTertiary }}>primary → standby · moving line = redo shipping now · warn 5 m · crit 15 m</span></div>
      <div className="grid items-center gap-0" style={{ gridTemplateColumns: 'minmax(170px, 220px) minmax(120px, 1fr) minmax(190px, 260px)', minHeight: h }}>
        <div style={{ alignSelf: 'center' }}>{node(p.name || 'primary', 'PRIMARY', <>seq <span style={{ color: c.textPrimary }}>#{p.seq ?? '—'}</span>{p.protection ? ' · ' + String(p.protection).replace('MAXIMUM ', 'MAX ') : ''}</>, 'ok', true)}</div>
        <div ref={wrap} className="relative" style={{ height: h }}>
          <svg width={w} height={h} className="absolute inset-0" aria-hidden="true">
            {links.map((l, i) => { const d = `M 0 ${mid} C ${w * 0.5} ${mid}, ${w * 0.5} ${l.y}, ${w} ${l.y}`; const col = toneCol(c, l.tone); return (
              <g key={i}>
                <path d={d} fill="none" stroke={c.hairline} strokeWidth="2" />
                {l.flowing ? <path d={d} fill="none" stroke={col} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="3 11" className={'dg-flow' + (l.tone === 'warn' ? ' slow' : '')} />
                  : <path d={d} fill="none" stroke={col} strokeWidth="2" strokeDasharray="2 6" opacity="0.8" />}
              </g>); })}
          </svg>
          {links.map((l, i) => (
            <span key={i} className="absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 text-[10px] mono px-2 py-0.5 rounded-full whitespace-nowrap" style={{ left: '50%', top: (mid + l.y) / 2, backgroundColor: c.surface, border: `1px solid ${hexToRgba(toneCol(c, l.tone), 0.5)}`, color: toneCol(c, l.tone) }}
              data-tip={`transport ${l.sb.transport_state || '—'} · transport lag ${fmtLagS(l.sb.transport_lag_s)} · apply lag ${fmtLagS(l.sb.apply_lag_s)}`}>
              {l.flowing ? <>⇢ {fmtLagS(l.sb.transport_lag_s)} · apply {fmtLagS(l.sb.apply_lag_s)}</> : <>{l.sb.transport_state || 'NO TRANSPORT'}</>}
            </span>))}
        </div>
        <div className="flex flex-col" style={{ height: h }}>{links.map((l, i) => (
          <div key={i} className="flex items-center" style={{ height: rowH }}>{node(l.sb.db_unique_name || l.sb.name || 'standby', [String(l.sb.role || 'STANDBY').replace('PHYSICAL ', ''), l.sb.open_mode].filter(Boolean).join(' · '),
            <>recv <span style={{ color: c.textPrimary }}>#{l.sb.received_seq ?? '—'}</span> · applied <span style={{ color: l.sb.applied_seq != null && p.seq != null && p.seq - l.sb.applied_seq > 3 ? c.warn : c.textPrimary }}>#{l.sb.applied_seq ?? '—'}</span></>, l.tone, false)}</div>))}
        </div>
      </div>
    </div>
  );
}
// ---- Sessions tab (live V$SESSION + V$SESSION_LONGOPS) ----
// ===========================================================================
// Batch 26b — Data Guard (rebuilt). Live facts = the same V$ queries as the DR monitor TUI (v5) with its thresholds; they work in every
// instance state, a MOUNTED standby included. History = DR_ALERT_HISTORY lag EPISODES (the dgmgrl script writes a row only when a lag > 15 s).
// No Data Guard commands here (transport / switchover / failover are a later tier).
// ===========================================================================
export const dgTone = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : c.textTertiary);
export const dgCol = (c, t) => (t === 'ok' || t === 'warn' || t === 'crit' ? dgTone(c, t) : c.textPrimary);
export const dgLagText = (s) => (s == null ? 'n/a' : s === 0 ? '0 s' : s < 60 ? s + ' s' : s < 3600 ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : Math.floor(s / 3600) + 'h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm');
export function DgStat({ c, label, value, sub, tone }) {
  return (<div><p className="text-xs" style={{ color: c.textTertiary }}>{label}</p><p className="text-2xl mono mt-1" style={{ color: dgCol(c, tone) }}>{value}</p>{sub && <p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{sub}</p>}</div>);
}
export function DgHistory({ c, dbId, h0 }) {
  const [days, setDays] = useState(h0 && h0.days ? h0.days : 30);
  const [over, setOver] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const pick = async (d) => { setDays(d); setBusy(true); setErr(''); try { const r = await api('/api/cur/live/dataguard?database_id=' + dbId + '&days=' + d); setOver(r.dataguard && r.dataguard.history); } catch (e) { setErr(e.message); } setBusy(false); };
  const h = over || h0;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  if (!h || h.available === false) return (<SectionCard c={c} title="Lag history"><div className="p-5 text-sm" style={{ color: c.textTertiary }}>{(h && h.message) || 'No history available.'}</div></SectionCard>);
  const daily = (h.daily || []).map((d) => ({ day: fmtDate(d.day), apply: d.max_apply_lag_s == null ? 0 : Math.round(d.max_apply_lag_s / 6) / 10, episodes: d.episodes }));
  const eps = h.episodes || [];
  return (
    <SectionCard c={c} title={`Lag episodes (${eps.length}${h.total_rows > eps.length ? ' shown' : ''})`} action={<Select value={days} onChange={(e) => pick(Number(e.target.value))} disabled={busy} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="History range">{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>{d === 365 ? '12 months' : d === 180 ? '180 days (6 months)' : d + ' days'}</option>)}</Select>}>
      <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{h.owner}.{h.table} · {h.note}</p>
      {err && <p className="px-5 pt-2 text-xs" style={{ color: c.crit }}>{err}</p>}
      {daily.length > 0 && (<div className="px-5 pt-3" style={{ height: 150 }} {...chartData(null, daily)}><ResponsiveContainer width="100%" height="100%"><BarChart data={daily} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
        <XAxis dataKey="day" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} tickFormatter={(v) => fmtAxis(v)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary }} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' min', 'Worst apply lag · ' + p.payload.episodes + ' episode(s)']} />
        <Bar dataKey="apply" radius={[3, 3, 0, 0]} isAnimationActive={false}>{daily.map((d, i) => <Cell key={i} fill={d.apply >= 15 ? c.crit : d.apply >= 5 ? c.warn : c.signal} />)}</Bar></BarChart></ResponsiveContainer></div>)}
      <DataTable c={c} rows={eps} rowKey={(r, i) => (r.srno != null ? r.srno : 'e') + '-' + i} empty="No lag episodes in this window." thClass="px-4 py-2" cols={[
        { key: 'at', label: 'When' }, { key: 'db_name', label: 'Database' }, { key: 'dr_status', label: 'Status' }, { key: 'gap', label: 'Gap', type: 'num' },
        { key: 'transport_lag_sec', label: 'Transport lag', type: 'num' }, { key: 'apply_lag_sec', label: 'Apply lag', type: 'num' }, { key: 'apply_rate_mb', label: 'Apply rate (MB/s)', type: 'num' }]}
        renderRow={(r) => (
          <tr className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2 mono text-xs" style={{ whiteSpace: 'nowrap' }}>{r.at || '—'}</td><td className="px-4 py-2 mono text-xs">{r.db_name || '—'}</td>
            <td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.dr_status || '—'}</td><td className="px-4 py-2 text-right mono">{r.gap == null ? '—' : r.gap}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: dgTone(c, r.transport_lag_sec == null ? 'unknown' : r.transport_lag_sec >= 900 ? 'crit' : r.transport_lag_sec >= 300 ? 'warn' : 'ok') }}>{dgLagText(r.transport_lag_sec)}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: dgTone(c, r.apply_lag_sec == null ? 'unknown' : r.apply_lag_sec >= 900 ? 'crit' : r.apply_lag_sec >= 300 ? 'warn' : 'ok') }}>{dgLagText(r.apply_lag_sec)}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: c.textSecondary }}>{r.apply_rate_mb == null ? '—' : r.apply_rate_mb}</td>
          </tr>)} />
    </SectionCard>
  );
}
export function DgGapBar({ c, gap, warn, crit }) {
  // tiny gauge: 0..crit+2 logs; colored by tone. Only used where a gap exists.
  if (gap == null) return null;
  const max = (crit || 5) + 2;
  const pct = Math.max(4, Math.min(100, (gap / max) * 100));
  const col = gap <= 1 ? c.ok : gap > (crit || 5) ? c.crit : c.warn;
  return (<div className="h-1 rounded-full overflow-hidden" style={{ background: c.hairline }}><div className="h-full rounded-full" style={{ width: pct + '%', background: col, transition: 'width .4s ease' }} /></div>);
}
export function DgPropagation({ status, c }) {
  // APPLIED / RECVD / MISSING / unknown chip for the recent-archives columns
  const map = { applied: ['Applied', c.ok], recvd: ['Recvd', c.warn], missing: ['Missing', c.crit], unknown: ['—', c.textTertiary] };
  const [label, col] = map[status] || map.unknown;
  return (<span className="inline-block px-2 py-0.5 rounded text-[10px] mono uppercase tracking-wide" style={{ color: col, background: hexToRgba(col === c.textTertiary ? c.signal : col, 0.12), border: `1px solid ${hexToRgba(col === c.textTertiary ? c.hairline : col, 0.35)}` }}>{label}</span>);
}
export function DgStandbyCard({ c, p, sb }) {
  p = p || {};
  const tone = sb.tone || 'unknown';
  const mounted = sb.open_mode && /MOUNTED/i.test(String(sb.open_mode));
  const stale = sb.age_h != null && sb.age_h > 1;
  const border = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.hairline;
  const pulse = tone === 'crit';
  const stbyName = sb.db_unique_name || sb.name || 'standby';
  // transport state color: ACTIVE=ok; on a MOUNTED standby DEFERRED/idle is expected (warn), otherwise crit
  const tStateColor = sb.transport_state === 'ACTIVE' ? c.ok : (mounted ? c.warn : c.crit);
  const aStateColor = sb.mrp_state === 'stopped' ? (mounted ? c.warn : c.crit) : (sb.mrp_state === 'waiting' ? c.warn : c.ok);
  const chipColor = (s) => s === 'OK' ? c.ok : (s === 'CONNECTING...' || s.startsWith('STALE') || (mounted && (s === 'APPLY STOPPED' || s === 'TRANSPORT DEFERRED'))) ? c.warn : c.crit;
  const seqItem = (label, val, color) => (
    <div className="flex flex-col items-center">
      <span className="text-base" style={{ color }}>{val ?? '—'}</span>
      <span className="text-[9px] uppercase tracking-wide mt-0.5" style={{ color: c.textTertiary }}>{label}</span>
    </div>
  );
  return (
    <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${border}`, background: c.surface, boxShadow: pulse ? `0 0 0 1px ${hexToRgba(c.crit, 0.25)}` : 'none' }}>
      {/* header */}
      <div className="px-4 py-2.5 flex items-center justify-between" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }}>
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot status={pulse ? 'crit' : tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'unknown'} c={c} size={8} pulse={pulse} />
          <span className="mono text-sm" style={{ color: c.textPrimary }}>{stbyName}</span>
          {sb.role && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: c.textTertiary, background: c.void }}>{sb.role.replace('PHYSICAL ', '')}</span>}
          {sb.open_mode && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: mounted ? c.warn : c.ok, background: hexToRgba(mounted ? c.warn : c.ok, 0.12) }}>{sb.open_mode}</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {(sb.status || ['OK']).map((s, i) => (
            <span key={i} className="text-[10px] mono uppercase tracking-wide px-2 py-0.5 rounded" style={{
              color: chipColor(s),
              background: hexToRgba(chipColor(s), 0.12) }}>{s}</span>))}
        </div>
      </div>
      {/* body */}
      <div className="p-4">
        {sb.resolved === false ? (
          <p className="text-xs" style={{ color: c.crit }}>{sb.error || 'Could not resolve this destination to a registered database.'}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {/* seq row: labeled */}
            <div className="flex items-end justify-around py-2 mono" style={{ background: c.void, borderRadius: 6, border: `1px solid ${c.hairline}` }}>
              {seqItem('Primary', p.seq, c.textPrimary)}
              <div style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: c.hairline }} />
              {seqItem('Received', sb.received_seq, c.textSecondary)}
              <div style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: c.hairline }} />
              {seqItem('Applied', sb.applied_seq, c.textSecondary)}
            </div>
            <div className="grid grid-cols-2 gap-4">
              {/* transport */}
              <div>
                <p className="text-[11px] uppercase tracking-wide mb-1.5" style={{ color: c.textTertiary }}>Transport</p>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>State</span><span style={{ color: tStateColor }}>{sb.transport_state || '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>Gap</span><span style={{ color: dgTone(c, cfg_gap_tone(sb.transport_gap)) }}>{sb.transport_gap ?? '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1.5"><span style={{ color: c.textTertiary }}>Lag</span><span style={{ color: dgTone(c, (sb.transport_lag_s == null ? 'unknown' : sb.transport_lag_s >= 900 ? 'crit' : sb.transport_lag_s >= 300 ? 'warn' : 'ok')) }}>{dgLagText(sb.transport_lag_s)}</span></div>
                <DgGapBar c={c} gap={sb.transport_gap} warn={3} crit={5} />
              </div>
              {/* apply */}
              <div>
                <p className="text-[11px] uppercase tracking-wide mb-1.5" style={{ color: c.textTertiary }}>Apply</p>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>State</span><span style={{ color: aStateColor }}>{sb.mrp_state === 'stopped' ? 'STOPPED' : sb.mrp_state === 'waiting' ? 'WAITING' : 'APPLYING'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>Gap</span><span style={{ color: dgTone(c, cfg_gap_tone(sb.apply_gap)) }}>{sb.apply_gap ?? '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1.5"><span style={{ color: c.textTertiary }}>Lag</span><span style={{ color: dgTone(c, (sb.apply_lag_s == null ? 'unknown' : sb.apply_lag_s >= 900 ? 'crit' : sb.apply_lag_s >= 300 ? 'warn' : 'ok')) }}>{dgLagText(sb.apply_lag_s)}</span></div>
                <DgGapBar c={c} gap={sb.apply_gap} warn={3} crit={5} />
                <DgLagAge c={c} sb={sb} />
                {(sb.mrp && sb.mrp.sequence > 0 || sb.rfs_count != null) && (
                  <div className="flex gap-3 mt-1.5 mono">
                    {sb.mrp && sb.mrp.sequence > 0 && <span className="text-[10px]" style={{ color: c.textTertiary }}>MRP seq {sb.mrp.sequence} · blk {sb.mrp.block}</span>}
                    {sb.rfs_count != null && <span className="text-[10px]" style={{ color: c.textTertiary }}>RFS · {sb.rfs_count}</span>}
                  </div>
                )}
              </div>
            </div>
            {/* footer notes */}
            <div className="flex flex-col gap-1 pt-1" style={{ borderTop: `1px solid ${c.hairline}` }}>
              {mounted && <p className="text-[11px]" style={{ color: c.warn }}>MOUNTED — recovery is paused by design, so apply/transport being idle is expected.</p>}
              {stale && <p className="text-[11px]" style={{ color: c.crit }}>Telemetry is {Math.round(sb.age_h)}h old — the standby agent may be down, so the facts above may be stale.</p>}
              {sb.read_error && <p className="text-[11px]" style={{ color: c.crit }}>{sb.read_error}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
export function cfg_gap_tone(g) { return g == null ? 'unknown' : g <= 1 ? 'ok' : g > 5 ? 'crit' : 'warn'; }
// Human "age" for a YYYY-MM-DD HH24:MI:SS timestamp (server-local, no TZ).
export function DgBrokerModal({ c, open, onClose, p, stbys, initial, onDone }) {
  // Broker console (DR monitor v5 parity): pick target standby + a view OR a write (state toggle).
  // Runs `dg_broker` on the PRIMARY (the broker owner) — one click runs it (no dry-run).
  const toast = useToast();
  const [stby, setStby] = useState('');
  const [mode, setMode] = useState('view');       // view | state
  const [view, setView] = useState('config');
  const [state, setState] = useState('transport-on');
  const [phase, setPhase] = useState('pick');    // pick | running | done
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const pName = (p && p.name) || 'primary';
  const stbyOptions = stbys || [];
  useEffect(() => { if (open) { setStby(stbyOptions.length === 1 ? (stbyOptions[0].db_unique_name || stbyOptions[0].name) : ''); setMode(initial === 'validate' ? 'view' : 'view'); setView(initial === 'validate' ? 'validate' : 'config'); setPhase('pick'); setRes(null); setErr(''); } }, [open, initial]);   // eslint-disable-line react-hooks/exhaustive-deps
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (active, color) => ({ backgroundColor: active ? c.signal : c.void, color: active ? c.onSignal : (color || c.textPrimary), border: `1px solid ${active ? c.signal : c.hairline}` });
  const needsStby = mode === 'view' ? ['standby','verbose_standby','validate'].includes(view) : ['apply-on','apply-off'].includes(state);
  async function run() {
    setErr(''); setPhase('running');
    try {
      const params = { dry_run: false };
      if (mode === 'view') params.command = view; else params.state = state;
      if (needsStby && stby) params.stby = stby;
      const j = await runAction({ database_id: p.db_id, action_name: 'dg_broker', parameters: params }, 60000);
      let out = null; try { const raw = String(j.output || ''); const cut = raw.indexOf('\n[error] '); out = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
      const r = out || { ok: j.status === 'COMPLETED', steps: [{ name: j.status, status: j.status === 'COMPLETED' ? 'ok' : 'error', detail: actionSummary(j) }], plan: [], dgmgrl: null };
      setRes(r); setPhase('done');
      if (r.ok) { toast.ok('Broker: ' + (mode === 'view' ? view : state) + ' done.'); if (onDone) onDone(); }
      else toast.err('Broker action reported an issue — see output.');
    } catch (e) { setErr(e.message); setPhase('pick'); }
  }
  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title="Data Guard Broker Console" c={c} width={680}>
      <div className="p-5 flex flex-col gap-4">
        <p className="text-[11px] leading-relaxed" style={{ color: c.textTertiary }}>Drives <span className="mono">dgmgrl</span> on the primary <span className="mono" style={{ color: c.textPrimary }}>{pName}</span> (the broker owner). Views are read-only; <b style={{color:c.warn}}>state changes are writes</b> (red button). Clicking the button runs it immediately. Only allowlisted commands run — never free text.</p>
        {/* mode */}
        <div className="flex items-center gap-2">
          {['view','state'].map((m) => (
            <button key={m} onClick={() => { setMode(m); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={btn(mode === m)}>{m === 'view' ? 'View' : 'Change state (write)'}</button>))}
        </div>
        {/* pick */}
        {mode === 'view' ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            {[['config','Configuration'],['primary','Primary'],['standby','Standby'],['verbose_primary','Verbose Primary'],['verbose_standby','Verbose Standby'],['validate','Validate standby']].map(([v, lbl]) => (
              <button key={v} onClick={() => { setView(v); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-2 rounded-md text-left" style={btn(view === v)}>{lbl}</button>))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {[['transport-on','Transport ON (primary)'],['transport-off','Transport OFF (primary)'],['apply-on','Apply ON (standby)'],['apply-off','Apply OFF (standby)']].map(([v, lbl]) => (
              <button key={v} onClick={() => { setState(v); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-2 rounded-md text-left" style={btn(state === v, v.endsWith('off') ? c.crit : c.textPrimary)}>{lbl}</button>))}
          </div>
        )}
        {needsStby && (
          <div>
            <p className="text-xs mb-1" style={{ color: c.textSecondary }}>Target standby</p>
            {stbyOptions.length <= 1 ? <p className="text-xs mono" style={{ color: c.textPrimary }}>{stbyOptions.length ? (stbyOptions[0].db_unique_name || stbyOptions[0].name) : '—'}</p> : (
              <Select value={stby} onChange={(e) => setStby(e.target.value)} className="focusable text-xs px-2 py-1.5 rounded-md" style={inp}><option value="">Select…</option>{stbyOptions.map((s, i) => <option key={i} value={s.db_unique_name || s.name}>{s.db_unique_name || s.name}</option>)}</Select>)}
          </div>
        )}
        {/* result */}
        {res && (
          <div className="rounded-md p-3" style={{ background: c.void, border: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: res.ok ? c.ok : c.crit, background: hexToRgba(res.ok ? c.ok : c.crit, 0.12) }}>{res.ok ? 'DONE' : 'ISSUE'}</span>
              {res.command && <span className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{res.command}</span>}
            </div>
            <pre className="text-[11px] mono whitespace-pre-wrap" style={{ color: c.textPrimary, maxHeight: 220, overflow: 'auto', margin: 0 }}>{(res.dgmgrl || res.plan && res.plan.join('\n') || (res.steps || []).map((s) => s.name + ': ' + s.detail).join('\n')) || '—'}</pre>
          </div>
        )}
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
        {/* actions: one click runs it (no dry-run). Hover = it runs. Writes are red to signal a state change. */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-[10px] mono" style={{ color: c.textTertiary }}>{phase === 'running' ? 'Running on the primary…' : (needsStby && stby ? '→ ' + stby : '→ ' + (pName || 'primary'))}</p>
          {phase !== 'running' && (
            <button onClick={run} className="focusable text-sm font-medium px-4 py-2 rounded-md transition-all duration-150"
              style={{ backgroundColor: (mode === 'state') ? c.crit : c.ok, color: c.onOk, border: `1px solid ${(mode === 'state') ? c.crit : c.ok}`, boxShadow: `0 0 0 0 ${hexToRgba((mode === 'state') ? c.crit : c.ok, 0)}` }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = `0 3px 10px ${hexToRgba((mode === 'state') ? c.crit : c.ok, 0.4)}`; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none'; }}>
              {mode === 'state' ? 'Apply state change' : 'Run ' + view}
            </button>)}
          {phase === 'running' && <span className="text-xs mono" style={{ color: c.textSecondary }}>● running…</span>}
        </div>
      </div>
    </Modal>
  );
}
// Picture-in-Picture live DR watch: a small always-on floating widget that keeps polling the DR group
// for one database and shows its live status at a glance (status + primary seq + standby lag), from any view.
// Clicking it jumps to that DB's Data Guard tab. Draggable; position + watched db persisted per-browser.
export function DrPipWatch({ c, dbId, dbLabel, active, onClose, onOpenTab }) {
  const [grp, setGrp] = useState(null);
  const [err, setErr] = useState('');
  const [last, setLast] = useState(null);
  const [drag, setDrag] = useState(null);
  const [pos, setPos] = useState(() => {
    try { const s = localStorage.getItem('dbops_pip_pos'); if (s) return JSON.parse(s); } catch (_) {}
    return null;
  });
  const [interval, setIntSec] = useDrRefresh(5);   // shared with the Data Guard tab (stays in sync)
  useEffect(() => {
    if (!active) return undefined;
    let stop = false, t = null;
    const load = async () => {
      try { const r = await api('/api/cur/live/dggroup?database_id=' + dbId + '&fresh=1&logs=1'); if (!stop) { setGrp(r.dggroup); setErr(''); setLast(new Date()); } }
      catch (e) { if (!stop) setErr(e.message); }
    };
    load();
    const tick = () => { t = setTimeout(tick, interval * 1000); };
    t = setTimeout(tick, interval * 1000);
    return () => { stop = true; clearTimeout(t); };
  }, [dbId, active, interval]);
  if (!active) return null;
  const g = grp;
  const overall = g && g.overall;
  const col = overall === 'crit' ? c.crit : overall === 'warn' ? c.warn : overall === 'ok' ? c.ok : c.textTertiary;
  const label = overall === 'ok' ? 'IN SYNC' : overall === 'warn' ? 'NEEDS ATTENTION' : overall === 'crit' ? 'PROBLEM' : '…';
  const p = (g && g.primary) || {};
  const stbys = (g && g.standbys) || [];
  const worstLag = stbys.reduce((w, s) => { const a = (s.apply_lag_s != null ? s.apply_lag_s : 0); return Math.max(w, a); }, 0);
  const baseStyle = {
    position: 'fixed', right: pos ? null : 16, top: pos ? null : 16,
    left: pos ? pos.left : undefined, bottom: pos ? pos.bottom : undefined,
    width: 232, zIndex: 60, borderRadius: 10, overflow: 'hidden',
    background: c.surface, border: `1px solid ${col}`, boxShadow: `0 8px 24px rgba(0,0,0,0.4), 0 0 0 1px ${hexToRgba(col, 0.25)}`,
    cursor: drag ? 'grabbing' : 'grab', userSelect: 'none',
  };
  function startDrag(e) {
    if (e.target.closest('button') || e.target.closest('select')) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const offX = e.clientX - r.left; const offY = e.clientY - r.top;
    setDrag(true);
    let x2 = r.left, y2 = r.top;
    function move2(ev) { x2 = Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - offX)); y2 = Math.max(0, Math.min(window.innerHeight - r.height, ev.clientY - offY)); setPos({ left: x2, bottom: window.innerHeight - r.height - y2, interval }); }
    function up2() { setDrag(false); window.removeEventListener('mousemove', move2); window.removeEventListener('mouseup', up2); try { localStorage.setItem('dbops_pip_pos', JSON.stringify({ left: x2, bottom: y2 })); } catch (_) {} }
    window.addEventListener('mousemove', move2); window.addEventListener('mouseup', up2);
  }
  return (
    <div style={baseStyle} onMouseDown={startDrag} data-tip="Live DR watch — drag to move, click to open the Data Guard tab">
      <div className="flex items-center justify-between px-3 py-2" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 min-w-0" onClick={onOpenTab} style={{ cursor: 'pointer' }}>
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: col, boxShadow: overall === 'crit' ? `0 0 8px ${col}` : 'none', animation: overall === 'crit' ? 'dgpulse 1.6s infinite' : 'none' }} />
          <span className="text-[10px] uppercase tracking-wider truncate" style={{ color: c.textTertiary }}>DR · {dbLabel || (p.name || dbId)}</span>
        </div>
        <div className="flex items-center gap-1">
          <input type="number" min="1" max="60" value={interval} onChange={(e) => setIntSec(Number(e.target.value) || 5)} className="focusable text-[10px] mono w-11 px-1 py-0.5 rounded text-right" style={{ background: c.void, color: c.textSecondary, border: `1px solid ${c.hairline}` }} aria-label="PiP refresh (s)" />
          <button onClick={onClose} className="focusable text-[10px] px-1.5 py-0.5 rounded" style={{ color: c.textTertiary }} data-tip="Stop PiP watch" aria-label="Stop PiP watch">✕</button>
        </div>
      </div>
      <div className="px-3 py-2 flex items-center justify-between gap-2" onClick={onOpenTab} style={{ cursor: 'pointer' }}>
        <div className="min-w-0">
          <p className="text-base mono font-semibold truncate" style={{ color: col }}>{err ? 'ERR' : label}</p>
          <p className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{p.name ? (p.name + ' · seq ' + (p.seq ?? '—')) : 'loading…'}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[11px] mono" style={{ color: worstLag > 900 ? c.crit : worstLag > 300 ? c.warn : c.textSecondary }}>{stbys.length} stby{stbys.length === 1 ? '' : 's'}</p>
          <p className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{stbys.length ? 'apply ' + fmtLag(worstLag) : ''}</p>
        </div>
      </div>
      {last && <div className="px-3 py-1 text-[9px] mono" style={{ background: c.raised, borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>{fmtTime(last)} · {err ? 'refresh failed' : 'live'}</div>}
      <p style={{ display: 'none' }}><style>{'@keyframes dgpulse{0%,100%{opacity:1}50%{opacity:.35}}'}</style></p>
    </div>
  );
}
// compact lag format for the PiP: 45s / 3m / 1.2h
export function fmtLag(s) {
  if (s == null) return '—';
  if (s < 90) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + 'm';
  return (s / 3600).toFixed(1) + 'h';
}
export function agoLabel(ts) {
  if (!ts) return '';
  const t = new Date(ts.replace(' ', 'T')).getTime();
  if (isNaN(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + 'm';
  if (s < 172800) return Math.round(s / 3600) + 'h';
  return Math.round(s / 86400) + 'd';
}
export function DataGuardTabLive({ c, data, loading, error, dbId, env, onRefresh }) {
  const toast = useToast();   // Batch 43 fix: Switch log / Diagnose called an undefined `toast` (their messages never showed)
  const pip = usePip();
  const [drSec, setDrSec] = useDrRefresh(5);   // shared with the PiP watch
  const [grp, setGrp] = useState(data && data.configured && data.primary ? data : null);
  const [pollErr, setPollErr] = useState('');
  const [lastUpd, setLastUpd] = useState(null);
  // per-user config (localStorage)
  const [cfg, setCfg] = useState(() => {
    try { const s = localStorage.getItem('dbops_dgcfg_' + dbId); if (s) return Object.assign({ interval: 5, auto: true, logs: 10, showDiagnostics: true, cols: { received: true, applied: true, gap: true, lag: true } }, JSON.parse(s)); } catch (_) {}
    return { interval: 5, auto: true, logs: 10, showDiagnostics: true, cols: { received: true, applied: true, gap: true, lag: true } };
  });
  const [showCfg, setShowCfg] = useState(false);
  const [brokerOpen, setBrokerOpen] = useState(false);
  const [switchLogOpen, setSwitchLogOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagRes, setDiagRes] = useState(null);   // {ok, output, stby} from a direct Diagnose run
  const saveCfg = (next) => { setCfg(next); try { localStorage.setItem('dbops_dgcfg_' + dbId, JSON.stringify(next)); } catch (_) {} };
  const bump = (d) => saveCfg({ ...cfg, interval: Math.max(1, Math.min(60, cfg.interval + d)) });

  // live poller for the DR group.
  // First load is NON-fresh: if the hub has a cached group for this DB it returns instantly (fast open,
  // no empty flash), and the group's last data shows immediately. The live timer then refreshes FRESH.
  useEffect(() => {
    let stop = false, t = null;
    const load = async (fresh) => {
      try {
        const r = await api('/api/cur/live/dggroup?database_id=' + dbId + '&logs=' + cfg.logs + (fresh ? '&fresh=1' : ''));
        if (!stop && r.dggroup) { setGrp(r.dggroup); setPollErr(''); setLastUpd(new Date()); }
      } catch (e) { if (!stop) setPollErr(e.message); }
    };
    load(false);   // instant if cached; recomposes in the background if not
    const tick = () => { if (cfg.auto && !stop) load(true); t = setTimeout(tick, drSec * 1000); };
    if (cfg.auto) t = setTimeout(tick, drSec * 1000);
    return () => { stop = true; if (t) clearTimeout(t); };
  }, [dbId, cfg.auto, drSec]);

  const g = grp;   // only the real dggroup doc (has .primary); the parent's `data` is the dataguard shape, not used here
  const cfgBtn = (active) => (<button onClick={() => setShowCfg(!showCfg)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: showCfg ? c.signal : c.raised, color: showCfg ? c.onSignal : c.textPrimary, border: `1px solid ${showCfg ? c.signal : c.hairline}` }}>⚙ Config</button>);
  const overall = g && g.overall;
  const ovColor = overall === 'crit' ? c.crit : overall === 'warn' ? c.warn : overall === 'ok' ? c.ok : c.textTertiary;
  const ovLabel = overall === 'ok' ? 'IN SYNC' : overall === 'warn' ? 'NEEDS ATTENTION' : overall === 'crit' ? 'PROBLEM' : 'UNKNOWN';

  // g is null until the first (non-fresh) group doc arrives — show a spinner, never a false "not configured".
  if (!g) return (error ? <LiveErr c={c} msg={error} /> : <LiveSpinner c={c} label="Reading Data Guard…" />);
  if (!g.configured) return <SectionCard c={c}><EmptyState c={c} title="Data Guard is not configured here" subtitle="No standby destinations, not a standby, and V$DATAGUARD_STATS returned no rows." /></SectionCard>;
  const p = (g && g.primary) || null;
  if (!p) return <LiveSpinner c={c} label="Reading Data Guard…" />;   // configured but primary not yet composed — first poll in flight
  const viewed = g.viewed_db || null;   // set when you opened a STANDBY; the group is re-anchored on the primary
  const primaryDbId = (p && p.db_id) || dbId;   // the real primary's id (history + actions target this)
  const stbys = g.standbys || [];
  const logs = g.recent_logs || [];
  const stbyCols = stbys.map((s) => s.db_unique_name || s.name || 'standby');

  return (
    <div className="flex flex-col gap-4">
      {/* command bar (dedicated hero — not a SectionCard, so no empty-title header row) */}
      <div className="rounded-lg overflow-hidden" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        {/* top strip: status left, controls right */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2.5">
            <div className="w-3 h-3 rounded-full shrink-0" style={{ background: ovColor, boxShadow: overall === 'crit' ? `0 0 10px ${ovColor}` : 'none', animation: overall === 'crit' ? 'dgpulse 1.6s infinite' : 'none' }} />
            <div className="leading-tight">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: c.textTertiary }}>DR group</p>
              <p className="text-base mono font-semibold" style={{ color: ovColor }}>{ovLabel}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {lastUpd && <span className="text-[10px] mono" style={{ color: c.textTertiary }}>{fmtTime(lastUpd)} · {cfg.auto ? 'live' : 'paused'}</span>}
            <button onClick={onRefresh} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Refresh</button>
            <button onClick={() => saveCfg({ ...cfg, auto: !cfg.auto })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: cfg.auto ? c.ok : c.textSecondary, border: `1px solid ${cfg.auto ? hexToRgba(c.ok, 0.4) : c.hairline}` }}>{cfg.auto ? '❚❚ Pause' : '▶ Resume'}</button>
            <div className="flex items-center" style={{ border: `1px solid ${c.hairline}`, borderRadius: 6, background: c.void }} data-tip="Live-DR refresh interval (shared with the PiP watch)">
              <button onClick={() => setDrSec(drSec - 1)} className="focusable text-xs px-2 py-1.5 rounded-l-md" style={{ color: c.textSecondary }}>−</button>
              <span className="text-xs mono" style={{ color: c.textPrimary, minWidth: 38, textAlign: 'center' }}>{drSec}s</span>
              <button onClick={() => setDrSec(drSec + 1)} className="focusable text-xs px-2 py-1.5 rounded-r-md" style={{ color: c.textSecondary }}>+</button>
            </div>
            <div className="w-px h-6" style={{ background: c.hairline }} />
            <button onClick={() => setBrokerOpen(true)} className="focusable text-xs px-2.5 py-1.5 rounded-md" data-tip="DR Broker Console (dgmgrl views + state changes)" style={{ backgroundColor: c.signal, color: c.onSignal, border: `1px solid ${c.signal}` }}>DG Broker</button>
            <button onClick={async () => {
              try {
                const j = await runAction({ database_id: p.db_id, action_name: 'switch_logfile', parameters: {} }, 30000);
                if (j.status === 'COMPLETED') { toast.ok('Logfile switched (pushed redo to standby).'); if (onRefresh) onRefresh(); }
                else toast.err('Switch log: ' + actionSummary(j));
              } catch (e) { toast.err('Switch log failed: ' + e.message); }
            }} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-all duration-150" data-tip="Switch the primary's current redo log (pushes redo to the standby) — runs immediately" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} onMouseEnter={(e) => { e.currentTarget.style.borderColor = c.signal; e.currentTarget.style.color = c.signal; }} onMouseLeave={(e) => { e.currentTarget.style.borderColor = c.hairline; e.currentTarget.style.color = c.textPrimary; }}>Switch log</button>
            <button onClick={async () => {
              const target = (stbys && stbys[0]) ? (stbys[0].db_unique_name || stbys[0].name) : null;
              if (!target) { toast.err('Diagnose needs a standby to validate — no standby in this group.'); return; }
              try {
                setDiagRes({ stby: target, running: true, output: '' });
                const j = await runAction({ database_id: p.db_id, action_name: 'dg_broker', parameters: { dry_run: false, command: 'validate', stby: target } }, 60000);
                let out = null; try { const raw = String(j.output || ''); const cut = raw.indexOf('\n[error] '); out = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
                const r = out || { ok: j.status === 'COMPLETED', dgmgrl: j.output || '', steps: [] };
                setDiagRes({ stby: target, ok: r.ok, output: (r.dgmgrl || (r.steps || []).map((s) => s.name + ': ' + s.detail).join('\n') || '—') });
                if (onRefresh) onRefresh();
              } catch (e) { setDiagRes({ stby: target, ok: false, output: 'Error: ' + e.message }); }
            }} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-all duration-150" data-tip="Broker VALIDATE: is the standby ready for switchover/failover? — runs immediately" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} onMouseEnter={(e) => { e.currentTarget.style.borderColor = c.signal; e.currentTarget.style.color = c.signal; }} onMouseLeave={(e) => { e.currentTarget.style.borderColor = c.hairline; e.currentTarget.style.color = c.textPrimary; }}>Diagnose</button>
            <button onClick={() => (pip.activeFor === dbId ? pip.stop() : pip.start(dbId))} className="focusable text-xs px-2.5 py-1.5 rounded-md" data-tip={pip.activeFor === dbId ? 'Stop the floating live-DR watch' : 'Open a floating live-DR watch (picture-in-picture) for this DB'} style={{ backgroundColor: pip.activeFor === dbId ? c.ok : c.void, color: pip.activeFor === dbId ? c.onOk : c.textPrimary, border: `1px solid ${pip.activeFor === dbId ? c.ok : c.hairline}` }}>{pip.activeFor === dbId ? '📌 PiP on' : '📌 PiP'}</button>
            {cfgBtn()}
          </div>
        </div>
        {/* facts row: compact 5-up grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {[
            ['Primary', p.name || '—', p.role, 'text'],
            ['Current seq', p.seq ?? '—', '', 'ok'],
            ['Protection', (p.protection || '—').replace('MAXIMUM ', 'MAX '), '', 'text'],
            ['Switchover', p.switchover || '—', '', 'text'],
            ['Broker', p.broker || '—', '', 'text'],
          ].map(([label, value, sub, tone], idx) => (
            <div key={label} className="px-4 py-3">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: c.textTertiary }}>{label}</p>
              <p className="text-sm mono mt-1 truncate" data-tip={String(value)} data-tip-cut="1" style={{ color: tone === 'ok' ? c.ok : c.textPrimary }}>{value}</p>
              {sub && <p className="text-[10px] mt-0.5 truncate" style={{ color: c.textTertiary }}>{sub}</p>}
            </div>))}
        </div>
        <p style={{ display: 'none' }}><style>{'@keyframes dgpulse{0%,100%{opacity:1}50%{opacity:.35}}'}</style></p>
      </div>{/* config popover */}
      {showCfg && (
        <Modal open c={c} title="View preferences" onClose={() => setShowCfg(false)}>
          <p className="text-[11px] leading-relaxed mb-4" style={{ color: c.textTertiary }}>Saved to this browser. The refresh interval is shared with the PiP watch.</p>
          <div className="grid grid-cols-2 gap-5 text-xs">
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Auto refresh</span><Select value={cfg.auto ? 'on' : 'off'} onChange={(e) => saveCfg({ ...cfg, auto: e.target.value === 'on' })} className="focusable px-2 py-1.5 rounded" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><option value="on">On</option><option value="off">Off</option></Select></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Interval (s)</span><input type="number" min="1" max="60" value={drSec} onChange={(e) => setDrSec(Number(e.target.value) || 5)} className="focusable px-2 py-1.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }} /></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Recent logs</span><input type="number" min="5" max="100" value={cfg.logs} onChange={(e) => saveCfg({ ...cfg, logs: Math.max(5, Math.min(100, Number(e.target.value) || 10)) })} className="focusable px-2 py-1.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }} /></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Show</span>
              <div className="flex flex-col gap-1 pt-1">
                <Check c={c} checked={cfg.showDiagnostics} onChange={(v) => saveCfg({ ...cfg, showDiagnostics: v })} label={"Diagnostics note"} />
              </div></label>
          </div>
          <div className="flex justify-end pt-4">
            <button onClick={() => setShowCfg(false)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Done</button>
          </div>
        </Modal>
      )}

      {/* switchover / role-drift banner */}
      {g.role_drift && g.role_drift.length > 0 && (
        <div className="rounded-lg px-4 py-3 flex items-center gap-3" style={{ background: hexToRgba(c.crit, 0.1), border: `1px solid ${hexToRgba(c.crit, 0.4)}` }}>
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: c.crit, animation: 'dgpulse 1.4s infinite' }} />
          <div className="text-sm" style={{ color: c.textPrimary }}>
            <b>Role change detected</b>{' '}
            {g.role_drift.map((d, i) => (<span key={i}>{i > 0 && ' · '}<span className="mono" style={{ color: c.crit }}>{d.name}</span> is now <span className="mono" style={{ color: c.crit }}>{d.to}</span> (was {d.from})</span>))}
            {' '}— the view has been recomposed from live roles.
          </div>
        </div>
      )}
      {pollErr && <div className="rounded-lg px-4 py-2 text-xs" style={{ background: hexToRgba(c.warn, 0.1), border: `1px solid ${hexToRgba(c.warn, 0.4)}`, color: c.warn }}>last refresh failed: {pollErr}</div>}

      {/* you opened a STANDBY — the group is shown anchored on its PRIMARY (archives/seq/history live there) */}
      {viewed && (
        <div className="rounded-lg px-4 py-3 flex items-center gap-3" style={{ background: hexToRgba(c.signal, 0.08), border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
          <span className="text-base">⇄</span>
          <div className="text-sm" style={{ color: c.textSecondary }}>
            You opened <span className="mono" style={{ color: c.textPrimary }}>{viewed.db_unique_name}</span> <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: c.textTertiary, background: c.void }}>{(viewed.role || 'STANDBY').replace('PHYSICAL ', '')} · {viewed.open_mode || ''}</span> — a standby of this group. Showing the group anchored on its primary <span className="mono" style={{ color: c.ok }}>{p.name}</span> (archives, current seq, and lag history live on the primary, not the standby).
          </div>
        </div>
      )}

      {stbys.length > 0 && <DgTopology c={c} p={p} stbys={stbys} />}

      {/* standby grid: one standby gets the full width; two or more split the row */}
      <div className={stbys.length <= 1 ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
        {stbys.map((sb, i) => <DgStandbyCard key={i} c={c} p={p} sb={sb} />)}
      </div>

      {/* recent archives propagation */}
      <SectionCard c={c} title={`Recent archives · propagation${cfg.logs !== 10 ? ' (last ' + cfg.logs + ')' : ''}`} action={<span className="text-[11px]" style={{ color: c.textTertiary }}>source: primary</span>}>
        {logs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No recent completed archives on the primary.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr style={{ borderBottom: `1px solid ${c.hairline}` }}>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Seq #</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Completed</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Age</th>
                {stbyCols.map((s) => <th key={s} className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>{s}</th>)}
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Status</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Archive</th>
              </tr></thead>
              <tbody>
                {logs.map((lg) => {
                  const st = lg.per || {};
                  const vals = stbyCols.map((s) => (st[s] || 'unknown'));
                  const worst = vals.includes('missing') ? 'crit' : vals.includes('recvd') ? 'warn' : vals.includes('unknown') ? 'unknown' : 'ok';
                  const wLabel = worst === 'ok' ? 'All applied' : worst === 'warn' ? 'Applying' : worst === 'crit' ? 'Missing' : '—';
                  const wColor = worst === 'ok' ? c.ok : worst === 'warn' ? c.warn : worst === 'crit' ? c.crit : c.textTertiary;
                  const age = lg.at ? agoLabel(lg.at) : '';
                  return (
                  <tr key={lg.seq} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                    <td className="px-5 py-2 mono" style={{ color: c.textPrimary }}>{lg.seq}</td>
                    <td className="px-5 py-2 mono" style={{ color: c.textSecondary }}>{lg.at || '—'}</td>
                    <td className="px-5 py-2 mono" style={{ color: c.textTertiary }}>{age}</td>
                    {stbyCols.map((s) => <td key={s} className="px-5 py-2"><DgPropagation status={(lg.per && lg.per[s]) || 'unknown'} c={c} /></td>)}
                    <td className="px-5 py-2"><span className="text-[10px] mono uppercase tracking-wide px-2 py-0.5 rounded" style={{ color: wColor, background: hexToRgba(wColor === c.textTertiary ? c.signal : wColor, 0.12) }}>{wLabel}</span></td>
                    <td className="px-5 py-2 mono max-w-[220px]" data-tip={lg.name || ''}><span className="block truncate" style={{ color: c.textTertiary }}>{lg.name ? lg.name.split('/').pop() : '—'}</span></td>
                  </tr>);
                })}
              </tbody>
            </table>
          </div>)}
      </SectionCard>

      {/* diagnostics note */}
      {cfg.showDiagnostics && (
        <SectionCard c={c} title="Diagnostics">
          <div className="p-5 text-xs flex flex-col gap-1.5">
            <p style={{ color: c.textSecondary }}>Primary <span className="mono" style={{ color: c.textPrimary }}>{p.name}</span> · role <span className="mono" style={{ color: c.ok }}>{p.role}</span> · open <span className="mono" style={{ color: c.textPrimary }}>{p.open_mode}</span> · seq <span className="mono" style={{ color: c.textPrimary }}>{p.seq ?? '—'}</span></p>
            {stbys.map((sb, i) => (
              <p key={i} style={{ color: c.textSecondary }}>Standby <span className="mono" style={{ color: c.textPrimary }}>{sb.db_unique_name || sb.name}</span> · role <span className="mono" style={{ color: /STANDBY/.test(sb.role || '') ? c.ok : c.warn }}>{sb.role || 'unknown'}</span> · open <span className="mono" style={{ color: c.textPrimary }}>{sb.open_mode || '—'}</span> · telemetry {sb.age_h != null ? sb.age_h + 'h ago' : 'n/a'}{sb.resolved === false ? ' · <span style={{color:c.crit}}>unresolved</span>' : ''}</p>))}
            <p style={{ color: c.textTertiary }}>Thresholds (v5): lag warn 5m · crit 15m · gap warn 3 · crit 5 logs (0–1 normal). Roles come from the live probe, not the registry.</p>
          </div>
        </SectionCard>
      )}

      <DgHistory c={c} dbId={primaryDbId} h0={(g && g.history) || (data && data.history)} />

      {/* Batch 72 (E10): switchover readiness per standby + the stored Data Guard group */}
      <DgReadinessCard c={c} list={g && g.readiness} />
      <DgStoredGroupCard c={c} sg={g && g.stored_group} />

      {/* broker console + switch log (modals) */}
      <DgBrokerModal c={c} open={brokerOpen || diagOpen} onClose={() => { setBrokerOpen(false); setDiagOpen(false); }} p={p} stbys={stbys} initial={diagOpen ? 'validate' : null} onDone={onRefresh} />
      <RedoActionModal c={c} open={switchLogOpen} onClose={() => setSwitchLogOpen(false)} spec={REDO_ACTION_SPECS.switch} dbId={p.db_id} dbName={p.name} env={env} onDone={onRefresh} />
    </div>
  );
}
// ---- Redo: groups as slots in writing order (CURRENT = lime, ACTIVE = sand, INACTIVE = quiet; unarchived INACTIVE = rose) ----
// Data Guard: V$DATAGUARD_STATS lags are only as fresh as TIME_COMPUTED / DATUM_TIME (agent >= 1.20.0 sends their age).
// Over 2 minutes old, the lag shown may be out of date, so say so (an amber note, not an alarm).
export function DgLagAge({ c, sb }) {
  const la = Number(sb.lag_age_s), da = Number(sb.datum_age_s);
  const msgs = [];
  if (sb.lag_age_s != null && la > 120) msgs.push(`Lag values were computed ${fmtDur(la)} ago, so they may be out of date.`);
  if (sb.datum_age_s != null && da > 120) msgs.push(`The standby last received data from the primary ${fmtDur(da)} ago.`);
  if (!msgs.length) return null;
  return <p className="text-[11px] mt-1.5 leading-snug" style={{ color: c.warn }} data-tip="Source: V$DATAGUARD_STATS.TIME_COMPUTED and DATUM_TIME on the standby">{msgs.join(' ')}</p>;
}

// ---- Batch 72 (E10) -----------------------------------------------------------------------------------------------------
// "Ready to switch over?": read-only facts Oracle reports for each standby (the kind of pre-flight a switchover script does).
const RD_TONE = { ready: 'ok', not_ready: 'crit', unknown: 'unknown' };
const RD_TEXT = { ready: 'Ready', not_ready: 'Not ready', unknown: 'Not enough information' };
export function DgReadinessCard({ c, list }) {
  if (!list || !list.length) return null;
  return (
    <SectionCard c={c} title="Ready to switch over?">
      <div className="grid md:grid-cols-2 gap-0">
        {list.map((r) => (
          <div key={r.standby} className="px-5 py-4" style={{ borderTop: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-2 mb-2"><StatusDot status={RD_TONE[r.verdict] || 'unknown'} c={c} /><span className="mono text-sm">{r.standby}</span>
              <span className="text-xs" style={{ color: toneCol(c, RD_TONE[r.verdict] || 'unknown') }}>{RD_TEXT[r.verdict] || r.verdict}</span></div>
            {r.items.map((i) => (
              <div key={i.check} className="flex items-center justify-between gap-3 py-1 text-xs">
                <span style={{ color: c.textSecondary }}>{i.ok === true ? '✓' : i.ok === false ? '✗' : '–'} {i.check}</span>
                <span className="mono" style={{ color: i.ok === false ? c.crit : i.ok === true ? c.textSecondary : c.textTertiary }}>{i.detail}</span>
              </div>))}
          </div>))}
      </div>
      <p className="px-5 py-2 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Read-only checks from V$DATABASE, V$DATAGUARD_STATS and the redo logs. DBOps does not start a switchover.</p>
    </SectionCard>
  );
}
// The stored group: Oracle's own member list (V$DATAGUARD_CONFIG), each member's last self-reported role, who feeds whom, checks, role changes.
export function DgStoredGroupCard({ c, sg }) {
  if (!sg) return null;
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const lv = { crit: c.crit, warn: c.warn, info: c.textSecondary };
  return (
    <SectionCard c={c} title={`Data Guard group ${sg.db_name} · DBID ${sg.dbid}`} action={sg.updated_at ? <span className="text-[11px]" style={{ color: c.textTertiary }}>as of {fmtDate(sg.updated_at)} {fmtTime(sg.updated_at)}</span> : null}>
      {(sg.checks || []).length > 0 && <div className="px-5 pt-3 flex flex-col gap-1">{sg.checks.map((x, i) => <p key={i} className="text-xs" style={{ color: lv[x.level] || c.textSecondary }}>{x.level === 'crit' ? '● ' : x.level === 'warn' ? '▲ ' : 'ℹ '}{x.msg}</p>)}</div>}
      <table className="w-full text-sm mt-2"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Member', 'Role', 'Receives redo from', 'In DBOps', 'Last seen'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{(sg.members || []).map((m) => (
          <tr key={m.db_unique_name} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2 mono">{m.db_unique_name}</td><td className="px-4 py-2 text-xs">{m.role || '—'}</td>
            <td className="px-4 py-2 mono text-xs">{m.parent || '—'}</td>
            <td className="px-4 py-2 text-xs" style={{ color: m.database_id ? c.textSecondary : c.warn }}>{m.database_id ? 'registered' : 'not registered'}</td>
            <td className="px-4 py-2 text-[11px]" style={{ color: c.textTertiary }}>{m.last_seen_at ? fmtDate(m.last_seen_at) + ' ' + fmtTime(m.last_seen_at) : '—'}</td>
          </tr>))}</tbody></table>
      {(sg.role_changes || []).length > 0 && (
        <div className="px-5 py-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <p className="eyebrow mb-1" style={{ color: c.textTertiary }}>Role changes</p>
          {sg.role_changes.map((r, i) => <p key={i} className="text-xs" style={{ color: c.textSecondary }}><span className="mono">{r.db_unique_name}</span>: {r.old_role || '?'} → <b>{r.new_role || '?'}</b> <span style={{ color: c.textTertiary }}>· {fmtDate(r.changed_at)} {fmtTime(r.changed_at)}</span></p>)}
        </div>)}
      <p className="px-5 py-2 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Built from what Oracle reports (DBID + DB_NAME, V$DATAGUARD_CONFIG), refreshed on every Data Guard read and once a day.</p>
    </SectionCard>
  );
}
