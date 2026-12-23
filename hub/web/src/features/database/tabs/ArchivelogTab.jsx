// features/database/tabs/ArchivelogTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { fmtAxis, fmtDateTime, fmtNum } from '../../../lib/format';
import { SectionCard } from '../../../design/components/card';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Bar1, KpiTile, LiveEmpty, LiveErr, LiveSpinner, WarnNote } from '../../../design/components/core';
import { CAT_HUES, hexToRgba, riskTone, seqFill } from '../../../design/tokens';
import { Donut, HeatStrip } from '../../../design/components/charts';
import { DataTable } from '../../../design/components/DataTable';
import { MapHeaderButton, StaticMapModal, archivelogFlowTree } from '../../maps/relations';
import { FindingList, hourCells } from '../shared';
import { PillBtn, REDO_ACTION_SPECS, RedoActionModal, SwitchChart } from './RedoTab';
import { Select } from '../../../design/components/forms';
import { chartData } from '../../../design/components/contextMenu';   // Batch 83: right-click a chart -> Copy the data as CSV

// FRA / archive trend from the history the ONE collector writes (MET_ARCH_RAW). Alerts and the status dot read the same
// CUR_ARCH_STATUS row, so this chart's latest point, the alert and the dot always agree.
export function ArchTrend({ c, dbId, refreshKey }) {
  const [days, setDays] = useState(30); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setErr('');
    api('/api/cur/arch-history?database_id=' + dbId + '&days=' + days).then((r) => { if (live) setRes(r); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [dbId, days, refreshKey]);
  const pts = ((res && res.points) || []).map((p) => ({ t: p.t, label: p.t ? fmtDateTime(p.t) : '', pct: p.fra_pct, gb: p.arch_gb, logs: p.arch_logs }));
  const cur = res && res.current;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  return (
    <SectionCard c={c} title="Trend (collected every cycle)" action={<Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="Trend range"><option value={1}>Last 24 h</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days (6 months)</option></Select>}>
      {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p>
        : !res ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p>
        : res.missing ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>History is not available yet — it needs migration 029 on the hub database and agent 1.9.0 on this server.</p>
        : pts.length < 2 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Collecting… the first points appear within a couple of collection cycles (the collector also feeds the alerts and the status dot).</p>
        : (<div className="grid grid-cols-2 gap-4 p-4">
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>FRA used %{cur && cur.fra_pct != null ? ` — now ${cur.fra_pct}%` : ''} · dashed lines = warn 85 / critical 95</p>
              <div style={{ height: 160 }} {...chartData(null, pts)}><ResponsiveContainer width="100%" height="100%"><LineChart data={pts} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 1)} /><YAxis domain={[0, 100]} tick={axis} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tip} formatter={(v) => [v + '%', 'FRA used']} /><ReferenceLine y={85} stroke={c.warn} strokeDasharray="4 4" /><ReferenceLine y={95} stroke={c.crit} strokeDasharray="4 4" />
                <Line type="monotone" dataKey="pct" stroke={c.signal} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls /></LineChart></ResponsiveContainer></div></div>
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Archived logs on disk, GB{cur && cur.arch_logs != null ? ` — now ${cur.arch_logs} logs` : ''}</p>
              <div style={{ height: 160 }} {...chartData(null, pts)}><ResponsiveContainer width="100%" height="100%"><LineChart data={pts} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 1)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tip} formatter={(v) => [v + ' GB', 'archived']} />
                <Line type="monotone" dataKey="gb" stroke={c.ok} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls /></LineChart></ResponsiveContainer></div></div>
          </div>)}
      {cur && cur.collected_at && <p className="px-4 pb-3 text-[11px]" style={{ color: c.textTertiary }}>Last collected {fmtDateTime(cur.collected_at)}{cur.avg_interval_min != null ? ` · logs switch every ${cur.avg_interval_min} min on average` : ''}.</p>}
    </SectionCard>
  );
}
export function ArchivelogTab({ c, data, loading, error, onRefresh, onChanged, canRun, dbId, dbName, env }) {
  const [modal, setModal] = useState(null);
  const [flow, setFlow] = useState(false);        // 28: archivelog flow map
  if (loading && !data) return <LiveSpinner c={c} label="Reading the archive logs…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No archivelog data" subtitle="Nothing returned by the agent yet." />;
  const db = data.db || {}; const fra = data.fra; const inv = data.inventory; const primary = db.role === 'PRIMARY'; const act = canRun && primary;
  const spec = modal === 'fra' ? REDO_ACTION_SPECS.fra(fra ? fra.limit_gb : null) : REDO_ACTION_SPECS[modal];
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const modeChip = (label, on, good) => (<span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(on === good ? c.ok : c.warn, 0.12), color: on === good ? c.ok : c.warn }}>{label}</span>);
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex flex-wrap items-center gap-2">
        {modeChip(db.log_mode || '—', db.log_mode, 'ARCHIVELOG')}{modeChip('force logging ' + (db.force_logging || '—'), db.force_logging, 'YES')}{modeChip('flashback ' + (db.flashback_on || '—'), db.flashback_on, 'YES')}
        <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{db.role || '—'} · {db.open_mode || '—'}</span>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {act && <PillBtn c={c} onClick={() => setModal('switch')}>Switch log file</PillBtn>}
        <MapHeaderButton c={c} onClick={() => setFlow(true)} label="Flow map" />
        {act && data.archiving && <PillBtn c={c} onClick={() => setModal('archive')}>Archive current log</PillBtn>}
          {act && fra && <PillBtn c={c} onClick={() => setModal('fra')}>FRA size…</PillBtn>}
          {act && data.archiving && <PillBtn c={c} tone="danger" onClick={() => setModal('purge')}>Purge…</PillBtn>}
          <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
        </div>
      </div>
      {!canRun && <p className="text-[11px]" style={{ color: c.textTertiary }}>Your role can view this tab but not run actions.</p>}
      {canRun && !primary && <p className="text-[11px]" style={{ color: c.textTertiary }}>Actions run on the primary only — this database is {db.role || 'not a primary'}.</p>}
      <FindingList c={c} list={data.findings} />

      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Total on disk" value={inv ? fmtNum(inv.total_gb, 2) + ' GB' : '—'} sub={inv ? fmtNum(inv.count, 0) + ' logs · ' + (inv.oldest ? 'oldest ' + String(inv.oldest).slice(5, 16).replace('T', ' ') : '') : ''} />
        <KpiTile c={c} label="Oldest / newest" value={inv && inv.oldest ? String(inv.oldest).slice(5, 16).replace('T', ' ') : '—'} sub={inv && inv.newest ? 'newest ' + String(inv.newest).slice(5, 16).replace('T', ' ') : ''} />
        <KpiTile c={c} label="Never backed up" value={inv ? fmtNum(inv.not_backed_up, 0) : '—'} sub={inv ? fmtNum(inv.not_backed_up_gb, 2) + ' GB' : ''} tone={inv && inv.not_backed_up > 0 ? 'warn' : undefined} />
        <KpiTile c={c} label="Last 24 h" value={fmtNum(data.rate && data.rate.logs_24h, 0) + ' logs'} sub={fmtNum(data.rate && data.rate.mb_24h, 0) + ' MB · peak ' + fmtNum(data.rate && data.rate.peak_per_hour, 0) + '/h'} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Fast Recovery Area">
          {!fra ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No FRA configured (db_recovery_file_dest is empty) — archived logs go to the destinations below.</p> : (
            <div className="p-5 flex flex-col gap-3">
              <p className="text-xs mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{fra.location}</p>
              {(() => { const used = Number(fra.used_gb) || 0, rec = Math.min(used, Number(fra.reclaimable_gb) || 0), lim = Number(fra.limit_gb) || 0; const pct = Number(fra.pct_used) || 0; const tone = riskTone(c, pct); const sand = CAT_HUES(c)[3];
                const leg = [[tone || seqFill(c, 0.85), 'Used, not reclaimable', used - rec], [sand, 'Reclaimable', rec], [c.raised, 'Free', Math.max(0, lim - used)]];
                return (<div className="flex items-center gap-6">
                  <Donut c={c} size={132} thick={13} label={`Fast Recovery Area ${fmtNum(pct, 0)} percent used`} parts={[{ v: used - rec, color: tone || seqFill(c, 0.85), label: 'used, not reclaimable' }, { v: rec, color: sand, label: 'reclaimable' }, { v: Math.max(0, lim - used), color: 'transparent', label: 'free' }]}>
                    <span className="text-[24px] leading-none mono font-medium" style={{ color: tone || c.textPrimary }}>{fra.pct_used == null ? '—' : fmtNum(pct, 0) + '%'}</span><span className="eyebrow mt-1" style={{ color: c.textTertiary }}>used</span>
                  </Donut>
                  <div className="flex flex-col gap-2 min-w-0 flex-1">{leg.map(([col, l, v]) => (<div key={l} className="flex items-center gap-2 text-xs"><span className="inline-block rounded-sm shrink-0" style={{ width: 9, height: 9, backgroundColor: col, boxShadow: col === c.raised ? `inset 0 0 0 1px ${c.hairline}` : 'none' }} /><span style={{ color: c.textSecondary }}>{l}</span><span className="ml-auto mono">{fmtNum(v, 1)} GB</span></div>))}
                    <div className="flex items-center gap-2 text-xs pt-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>Limit</span><span className="ml-auto mono">{fmtNum(lim, 1)} GB</span></div></div>
                </div>); })()}
              {(fra.usage || []).length > 0 && <div className="flex flex-col gap-1.5 pt-1">{fra.usage.map((u) => (<div key={u.type} className="flex items-center gap-2 text-xs"><span className="w-36 truncate" style={{ color: c.textSecondary }}>{u.type}</span><div className="flex-1"><Bar1 pct={u.pct_used || 0} c={c} color={c.signal} /></div><span className="mono w-12 text-right">{u.pct_used}%</span></div>))}</div>}
            </div>)}
        </SectionCard>
        <SectionCard c={c} title="Archive destinations">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['#', 'Status', 'Target', 'Destination'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{(data.destinations || []).map((d) => (<tr key={d.dest_id} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono">{d.dest_id}</td>
              <td className="px-4 py-2"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(d.status === 'VALID' && !d.error ? c.ok : c.crit, 0.12), color: d.status === 'VALID' && !d.error ? c.ok : c.crit }}>{d.status}</span></td>
              <td className="px-4 py-2" style={{ color: c.textSecondary }}>{d.target}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{d.destination || '—'}{d.error ? <span style={{ color: c.crit }}> · {d.error}</span> : null}</td></tr>))}
              {(data.destinations || []).length === 0 && <tr><td colSpan={4} className="px-4 py-5 text-center text-xs" style={{ color: c.textTertiary }}>No active destination.</td></tr>}</tbody></table></div>
          {data.deletion_policy != null && <p className="px-4 py-2 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>RMAN archivelog deletion policy: <span className="mono" style={{ color: c.textSecondary }}>{data.deletion_policy}</span></p>}
        </SectionCard>
      </div>

      {(data.standby_apply || []).length > 0 && (
        <SectionCard c={c} title="Standby apply position">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Dest', 'Status', 'Mode', 'Archived seq', 'Applied seq', 'Gap'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.standby_apply.map((s) => (<tr key={s.dest_id} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono">{s.dest_id}</td><td className="px-4 py-2">{s.status}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{s.recovery_mode || '—'}</td><td className="px-4 py-2 mono">{s.archived_seq == null ? '—' : s.archived_seq}</td><td className="px-4 py-2 mono">{s.applied_seq == null ? '—' : s.applied_seq}</td><td className="px-4 py-2" style={{ color: s.gap_status && s.gap_status !== 'NO GAP' ? c.warn : c.textSecondary }}>{s.gap_status || '—'}</td></tr>))}</tbody></table></div>
        </SectionCard>)}

      <ArchTrend c={c} dbId={dbId} refreshKey={data} />

      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Logs archived per hour (24 h)"><HeatStrip c={c} cells={hourCells(data.per_hour, 'switches')} unit="logs" emptyText="Nothing archived in the last 24 hours." /></SectionCard>
        <SectionCard c={c} title="Redo volume per hour, MB (24 h)"><SwitchChart c={c} rows={data.per_hour} unit="mb" /></SectionCard>
      </div>

      <SectionCard c={c} title="Last archived logs">
        <div className="tbl-scroll"><DataTable c={c} rows={data.recent || []} rowKey={(r) => r.thread + '-' + r.sequence} empty="No archived logs on disk." thClass="px-4 py-2" cols={[
          { key: 'sequence', label: 'Seq', type: 'num' }, { key: 'thread', label: 'Thread', type: 'num' }, { key: 'completed', label: 'Completed' }, { key: 'size_mb', label: 'MB', type: 'num' }, { key: 'backups', label: 'Backed up', type: 'num' }, { key: 'name', label: 'File' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-right">{r.sequence}</td><td className="px-4 py-2 mono text-right">{r.thread}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.completed}</td><td className="px-4 py-2 mono text-right">{fmtNum(r.size_mb, 1)}</td>
            <td className="px-4 py-2 mono text-right" style={{ color: r.backups ? c.ok : c.textTertiary }}>{r.backups ? r.backups + '×' : 'never'}</td><td className="px-4 py-2 mono text-[11px]" style={{ color: c.textTertiary, wordBreak: 'break-all' }}>{r.name || '—'}</td></tr>)} /></div>
      </SectionCard>
      {flow && <StaticMapModal c={c} title="Archivelog flow" root={archivelogFlowTree(data)} note="Read-only. Archiving mode → destinations (and standby apply) → Fast Recovery Area usage, from this tab's own data." onClose={() => setFlow(false)} />}
      {spec && <RedoActionModal c={c} open={!!modal} onClose={() => setModal(null)} spec={spec} dbId={dbId} dbName={dbName} env={env} onDone={onChanged} />}
    </div>
  );
}
