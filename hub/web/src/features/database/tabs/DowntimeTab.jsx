// features/database/tabs/DowntimeTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { hexToRgba } from '../../../design/tokens';
import { fmtDur, fmtMin } from '../../../lib/format';
import { SectionCard } from '../../../design/components/card';
import { EmptyState, KpiTile, StatusDot, WarnNote } from '../../../design/components/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { unplannedMinutes } from '../../../lib/downtime';
import { DataTable } from '../../../design/components/DataTable';

// ---- Downtime: availability as the headline number ----
export function AvailabilityTiles({ c, sm }) {
  const a30 = sm.downtime_min_30d != null ? Math.max(0, 1 - Number(sm.downtime_min_30d) / (30 * 1440)) * 100 : null;
  const a365 = sm.downtime_min_365d != null ? Math.max(0, 1 - Number(sm.downtime_min_365d) / (365 * 1440)) * 100 : null;
  const tile = (label, v, down) => { const tone = v == null ? null : v < 99 ? c.crit : v < 99.9 ? c.warn : null; return (
    <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <span className="eyebrow" style={{ color: c.textTertiary }}>{label}</span>
      <p className="text-[32px] leading-tight mono font-medium mt-1" style={{ color: tone || c.textPrimary }}>{v == null ? '—' : (v >= 99.995 ? '100' : v.toFixed(v >= 99 ? 3 : 2)) + '%'}</p>
      <p className="text-xs" style={{ color: c.textTertiary }} data-tip="Computed only from the downtime events DBOps has logged (restarts, outages it saw). Downtime before monitoring started, or while the agent was down, is not counted.">{fmtMin(down)} of logged downtime · from logged events</p>
    </div>); };
  return <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{tile('Availability · 30 days', a30, sm.downtime_min_30d)}{tile('Availability · 12 months', a365, sm.downtime_min_365d)}</div>;
}
// ===========================================================================
// Batch 26a — Downtime: the DBA's downtime log (DOWNTIME_DETAILS) + the live heartbeat (DB_HEARTBEAT). Read-only.
// Owners are resolved per database by the hub; every state (not found / unusable / not open) is shown as a real state, never a blank.
// ===========================================================================
export const dtEventTone = (c, ev, open) => (open ? c.crit : /abnormal|crash|failover|resetlog/i.test(ev || '') ? c.crit : /switchover/i.test(ev || '') ? c.warn : c.signal);
export function HeartbeatCard({ c, hb, facts }) {
  const st = hb && hb.state;
  const tone = st === 'alive' ? c.ok : st === 'stale' ? c.warn : st === 'silent' ? c.crit : c.textTertiary;
  const label = st === 'alive' ? 'Alive' : st === 'stale' ? 'Late' : st === 'silent' ? 'Silent' : 'No heartbeat';
  return (
    <SectionCard c={c} title="Heartbeat & uptime">
      <div className="p-5 grid grid-cols-3 gap-6">
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Heartbeat</p>
          <div className="flex items-center gap-2 mt-1.5"><StatusDot status={st === 'alive' ? 'ok' : st === 'stale' ? 'warn' : st === 'silent' ? 'crit' : 'unknown'} c={c} /><span className="text-xl mono" style={{ color: tone }}>{label}</span></div>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{hb && hb.found ? (hb.last_beat ? 'last beat ' + hb.last_beat + ' · ' + fmtDur(hb.age_s) + ' ago' : 'table is empty') : hb && hb.message ? hb.message : 'DB_HEARTBEAT is not set up on this database'}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Uptime</p>
          <p className="text-xl mono mt-1.5">{facts && facts.uptime_s != null ? fmtDur(facts.uptime_s) : '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{facts && facts.startup_at ? 'since ' + facts.startup_at : 'startup time unknown'}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Role · open mode</p>
          <p className="text-xl mono mt-1.5">{(facts && facts.role) || '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{(facts && facts.open_mode) || '—'}{facts && facts.host ? ' · ' + facts.host : ''}</p>
        </div>
      </div>
    </SectionCard>
  );
}
export function DowntimeTimeline({ c, hist }) {
  const W = 760, H = 64, pad = 12;
  const pts = (hist || []).filter((h) => h.age_h != null && h.age_h <= 365 * 24);
  const x = (ageH) => pad + (W - 2 * pad) * (1 - ageH / (365 * 24));
  const months = [0, 3, 6, 9, 12];
  return (
    <SectionCard c={c} title="Last 12 months">
      <div className="px-5 py-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 90 }} role="img" aria-label="Downtime events over the last 12 months">
          <line x1={pad} x2={W - pad} y1={34} y2={34} stroke={c.hairline} strokeWidth="1.5" />
          {months.map((m) => <g key={m}><line x1={x(m * 30.4 * 24)} x2={x(m * 30.4 * 24)} y1={30} y2={38} stroke={c.hairline} /><text x={x(m * 30.4 * 24)} y={H - 4} fontSize="9" textAnchor="middle" fill={c.textTertiary}>{m === 0 ? 'now' : m + 'mo ago'}</text></g>)}
          {pts.map((h, i) => { const r = h.open ? 6 : Math.max(3.5, Math.min(9, 3 + Math.log10(1 + (h.downtime_min || 0)) * 2.2)); const col = dtEventTone(c, h.events, h.open);
            return <circle key={(h.sr_no || i) + '-' + i} cx={x(h.age_h)} cy={34} r={r} fill={hexToRgba(col, 0.35)} stroke={col} strokeWidth="1.5"><title>{(h.events || 'event') + ' · ' + (h.startup_time || h.shutdown_time || '') + ' · ' + fmtMin(h.downtime_min)}</title></circle>; })}
        </svg>
        <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>Each dot is one event; size follows the downtime. Red = abnormal restart / failover / still down, amber = switchover.{pts.length === 0 ? ' No events in the last 12 months.' : ''}</p>
      </div>
    </SectionCard>
  );
}
function UnplannedNote({ c, dbId, hist, sm }) {
  const [w, setW] = useState(null);
  useEffect(() => { let on = true; api('/api/maintenance?days_back=365&days_ahead=0&database_id=' + dbId).then((d) => { if (on) setW(d.windows || []); }).catch(() => { if (on) setW([]); }); return () => { on = false; }; }, [dbId]);
  if (w == null) return null;
  const pct = (down, days) => Math.max(0, 1 - down / (days * 1440)) * 100;
  const f30 = unplannedMinutes(hist, w, 30), f365 = unplannedMinutes(hist, w, 365);
  const show = (v) => (v >= 99.995 ? '100' : v.toFixed(v >= 99 ? 3 : 2)) + '%';
  return (
    <p className="text-xs -mt-2" style={{ color: c.textSecondary }} data-tip="Downtime inside confirmed planned windows (or marked 'this was planned' on an outage review) is left out. Computed from the events listed below.">
      <b>Unplanned only (SLA):</b> 30 days {show(pct(f30.unplanned, 30))} ({f30.planned} of {f30.total} min were planned) · 12 months {show(pct(f365.unplanned, 365))} ({f365.planned} of {f365.total} min planned){sm && sm.total_rows > (hist || []).length ? ' · from the newest ' + (hist || []).length + ' events' : ''}
    </p>);
}
export function DowntimeTab({ c, dbId, pdbId }) {
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const alive = useRef(true);
  const load = useCallback(async (fresh) => {
    setSt((s) => ({ ...s, loading: true, error: null }));
    try { const d = (await api('/api/cur/live/downtime?database_id=' + dbId + (pdbId ? '&pdb_id=' + pdbId : '') + (fresh ? '&fresh=1' : '')))['downtime']; if (alive.current) setSt({ loading: false, data: d, error: null }); }
    catch (e) { if (alive.current) setSt((s) => ({ loading: false, data: s.data, error: e.message })); }
  }, [dbId, pdbId]);
  useEffect(() => { alive.current = true; setSt({ loading: true, data: null, error: null }); load(false); const t = setInterval(() => load(false), 60000); return () => { alive.current = false; clearInterval(t); }; }, [load]);
  const d = st.data;
  const refresh = (<button onClick={() => load(true)} disabled={st.loading} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: st.loading ? 0.6 : 1 }}><RefreshMark size={12} busy={st.loading} />Refresh</button>);
  if (!d) return (<div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div>{st.error ? <SectionCard c={c}><EmptyState c={c} title="Could not read the downtime log" subtitle={st.error} /></SectionCard> : <SectionCard c={c}><div className="p-8 text-center text-sm" style={{ color: c.textTertiary }}>Reading the downtime log…</div></SectionCard>}</div>);
  if (d.resolved === false) return (<div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div><SectionCard c={c}><EmptyState c={c} title="No downtime log found on this database" subtitle="DOWNTIME_DETAILS was not found under any non-Oracle schema. If the startup/shutdown triggers are installed, open Admin → Registry and re-detect the log tables." /></SectionCard></div>);
  const facts = d.facts || {};
  if (d.available === false) return (
    <div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div>
      <HeartbeatCard c={c} hb={null} facts={facts} />
      <SectionCard c={c}><EmptyState c={c} title={d.state === 'not_open' ? 'Database is not open for reads' : d.state === 'not_found' ? 'Downtime table not found' : 'Downtime table is not usable'} subtitle={d.message} /></SectionCard>
    </div>);
  const sm = d.summary || {}; const hist = d.history || [];
  const lastTone = sm.events_30d > 0 ? 'warn' : 'ok';
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between"><p className="text-[11px]" style={{ color: c.textTertiary }}>{d.logtable ? d.logtable.owner + '.' + d.logtable.table : ''}{sm.total_rows != null ? ' · ' + sm.total_rows + ' events logged' : ''}{st.error ? ' · refresh failed: ' + st.error : ''}</p>{refresh}</div>
      <WarnNote c={c} list={d.warnings} />
      <HeartbeatCard c={c} hb={d.heartbeat} facts={facts} />
      <AvailabilityTiles c={c} sm={sm} />
      <UnplannedNote c={c} dbId={dbId} hist={hist} sm={sm} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Events (30 days)" value={sm.events_30d ?? 0} sub={fmtMin(sm.downtime_min_30d) + ' down'} tone={lastTone} />
        <KpiTile c={c} label="Events (12 months)" value={sm.events_365d ?? 0} sub={fmtMin(sm.downtime_min_365d) + ' down'} />
        <KpiTile c={c} label="Last event" value={sm.last_event_at ? sm.last_event_at.slice(0, 10) : '—'} sub={hist[0] ? (hist[0].events || 'event') : 'none logged'} />
        <KpiTile c={c} label="Abnormal restarts (12 mo)" value={(sm.by_event || []).filter((k) => /abnormal|crash|failover/i.test(k.event)).reduce((a, k) => a + (k.count || 0), 0)} sub="crash / failover" tone={(sm.by_event || []).some((k) => /abnormal|crash|failover/i.test(k.event)) ? 'crit' : 'ok'} />
      </div>
      <DowntimeTimeline c={c} hist={hist} />
      <SectionCard c={c} title={`Downtime history (${hist.length}${sm.total_rows > hist.length ? ' of ' + sm.total_rows : ''})`}>
        <DataTable c={c} rows={hist} rowKey={(h, i) => (h.sr_no != null ? h.sr_no : 'r') + '-' + i} empty="No downtime events logged." cols={[
          { key: 'shutdown_time', label: 'Shutdown' }, { key: 'startup_time', label: 'Startup' }, { key: 'downtime_min', label: 'Downtime', type: 'num' }, { key: 'events', label: 'Event' },
          { key: 'description', label: 'Description' }, { key: 'comments', label: 'Comments' }, { key: 'db_unique_name', label: 'Database' }, { key: 'host', label: 'Host' }]}
          renderRow={(h) => (
            <tr className="transition-colors duration-150 row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono text-xs">{h.shutdown_time || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs">{h.startup_time || (h.open ? <span style={{ color: c.crit }}>not started</span> : '—')}</td>
              <td className="px-5 py-2.5 text-right mono">{fmtMin(h.downtime_min)}</td>
              <td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(dtEventTone(c, h.events, h.open), 0.14), color: dtEventTone(c, h.events, h.open) }}>{h.events || (h.open ? 'down' : '—')}</span></td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, maxWidth: 340 }}>{h.description || '—'}</td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, maxWidth: 240 }}>{h.comments || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{h.db_unique_name || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{h.host || '—'}</td>
            </tr>)} />
      </SectionCard>
    </div>
  );
}
