// features/overview/Overview.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { AllClear } from '../../design/components/motion';
import { Bar1, CountUp, EmptyState, EnvChip, KpiCard, LiveErr, LiveSpinner, SegBar, SevChip, SplitBar, StatusDot, ToneChip, DataAgeBadge } from '../../design/components/core';
import { dbLabel, fmtNum, fmtSince } from '../../lib/format';
import { dbHealth, isDownState, serverHealth } from '../../lib/health';
import { useState } from 'react';
import { hexToRgba, prefersReducedMotion } from '../../design/tokens';
import { ENV_ORDER, envLabel } from '../../lib/constants';
import { AlertTriangle, Bell, CheckCircle2, Database, HardDrive, Search, Server } from 'lucide-react';
import { SectionCard } from '../../design/components/card';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DataTable, selStyle } from '../../design/components/DataTable';
import { ForecastBar } from '../alerts/Knowledge';   // Batch 79
import { Select } from '../../design/components/forms';
import { useContextMenu } from '../../design/components/contextMenu';   // Batch 83
import { alertMenu } from '../alerts/alertMenu';                         // Batch 83
import { chartData } from '../../design/components/contextMenu';   // Batch 83: right-click a chart -> Copy the data as CSV

export function AlertRow({ c, a, onNavigate, last, onOpen }) {   // onOpen (Batch 74): the Alerts inbox opens the alert's panel instead of the target
  const col = a.sev === 'crit' ? c.crit : a.sev === 'warn' ? c.warn : c.textTertiary;
  const go = () => onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts');
  const cm = useContextMenu((_e, x) => alertMenu(a, x, onOpen || go));   // Batch 83: right-click = this alert's actions
  return (
    <button {...cm} onClick={onOpen ? () => onOpen(a) : go} className="focusable w-full flex items-start gap-3 px-5 py-3 text-left row-hover" style={{ borderTop: last === 0 ? 'none' : `1px solid ${c.hairline}` }}>
      <span className="mt-1.5"><StatusDot status={a.sev === 'info' ? 'unknown' : a.sev} c={c} size={8} /></span>
      <div className="flex-1 min-w-0"><p className="text-sm"><span className="mono" style={{ color: c.textPrimary }}>{dbLabel({ name: a.source, host: a.host })}</span>{a.env && <span className="text-[10px] mono ml-2 px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{a.env}</span>}</p>
        <p className="text-xs mt-0.5" style={{ color: col === c.textTertiary ? c.textSecondary : col, wordBreak: 'break-word' }}>{a.msg}</p>
        {/* Batch 54: what the alert history knows — state, worst severity so far, how often it came back */}
        {(a.state || a.reopened > 0 || (a.peak_sev === 'crit' && a.sev !== 'crit') || a.ack_by || a.assigned_to || a.snoozed_until || a.maintenance || a.forecast || a.kind === 'dbops_health') && (
          <p className="flex flex-wrap gap-1.5 mt-1">
            {/* Batch 79: a forecast shows its runway; an alert about DBOps itself says so */}
            {a.forecast && <ForecastBar c={c} f={a.forecast} sev={a.sev} />}
            {a.kind === 'dbops_health' && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.1), color: c.signal }} data-tip="DBOps watches itself: collectors, its own space, notifications, the clean-up job">DBOps itself</span>}
            {/* Batch 74: who is on it, who it is given to, snoozed */}
            {a.ack_by && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.signal }} data-tip={a.ack_at ? 'since ' + fmtSince(a.ack_at) : undefined}>on it: {a.ack_by}</span>}
            {a.assigned_to && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>assigned: {a.assigned_to}</span>}
            {a.maintenance && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.warn }} data-tip={a.maintenance.reason}>in maintenance until {fmtSince(a.maintenance.until)}</span>}
            {a.snoozed_until && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>snoozed until {fmtSince(a.snoozed_until)}</span>}
            {a.state === 'unconfirmed' && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }} data-tip="The hub cannot check this right now (target offline or a check could not run). It stays open until it can be confirmed.">unconfirmed · last seen {fmtSince(a.last_seen)}</span>}
            {a.state === 'clearing' && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.ok }} data-tip="No longer seen. It is marked resolved if it stays away for the resolve-after time.">clearing</span>}
            {a.reopened > 0 && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.warn }} data-tip="Resolved and came back shortly after (flapping)">came back {a.reopened}×</span>}
            {a.peak_sev === 'crit' && a.sev !== 'crit' && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.crit }}>was critical</span>}
          </p>)}</div>
      {a.since && <span className="text-[11px] mono shrink-0" style={{ color: c.textTertiary }}>since {fmtSince(a.since)}</span>}
    </button>
  );
}
export const invType = (d) => (d.db_type === 'ATP' ? 'ATP' : d.cdb == null ? '' : d.cdb ? 'CDB' : 'Non-CDB');
export const invState = (d) => (isDownState(d.instance_status) ? d.instance_status : (d.open_mode || d.instance_status || 'no data'));
export function Overview({ c, fleet, onNavigate }) {
  const [envF, setEnvF] = useState(''); const [invQ, setInvQ] = useState('');
  if (fleet.loading && !fleet.data) return <LiveSpinner c={c} label="Reading the fleet…" />;
  if (!fleet.data) return <LiveErr c={c} msg={fleet.error} />;
  const o = fleet.data; const cn = o.counts || {};
  const dbs = o.databases || [], srvs = o.servers || [];
  const down = (cn.databases || {}).down || 0, dbOk = dbs.length - down;
  const online = srvs.filter((x) => serverHealth(x) !== 'crit' && x.agent === 'VERIFIED').length, offline = srvs.length - online;
  const crit = (cn.alerts || {}).crit || 0, warn = (cn.alerts || {}).warn || 0;
  const needs = (o.alerts || []).filter((a) => a.sev !== 'info').slice(0, 8);
  if (!srvs.length) return <EmptyState c={c} title="No servers registered yet" subtitle="Start by registering your servers and databases from Admin → Registry." action={<button onClick={() => onNavigate('admin-registry')} className="focusable text-xs px-3 py-1.5 rounded-md mt-3" style={{ backgroundColor: c.signal, color: c.onSignal }}>Add your first server</button>} />;
  const pdbTotal = dbs.reduce((a, d) => a + (Number(d.pdbs) || 0), 0);
  const gb = Number(cn.total_db_gb) || dbs.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
  const big = gb >= 1024; const dataVal = big ? gb / 1024 : gb;
  const bySize = dbs.filter((d) => Number(d.size_gb) > 0).sort((a, b) => Number(b.size_gb) - Number(a.size_gb));
  const top = bySize.slice(0, 4); const rest = bySize.slice(4).reduce((a, d) => a + Number(d.size_gb), 0);
  const shades = [c.signal, hexToRgba(c.signal, 0.65), hexToRgba(c.signal, 0.42), hexToRgba(c.signal, 0.26)];
  const sizeChart = dbs.filter((d) => d.size_gb != null).map((d) => ({ name: d.name, gb: Number(d.size_gb) }));
  const envKeys = [...new Set(dbs.map((d) => String(d.env || '').toUpperCase()).filter(Boolean))].sort((a, b) => { const ia = ENV_ORDER.indexOf(a), ib = ENV_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
  const q = invQ.trim().toLowerCase();
  const inv = dbs.filter((d) => (!envF || String(d.env || '').toUpperCase() === envF) && (!q || [d.name, d.host, d.version, d.role].some((x) => String(x || '').toLowerCase().includes(q))));
  const heroTone = crit ? 'crit' : warn ? 'warn' : 'ok';
  const heroCol = heroTone === 'crit' ? c.crit : heroTone === 'warn' ? c.warn : c.ok;
  const HeroIcon = heroTone === 'ok' ? CheckCircle2 : AlertTriangle;
  const heroText = crit ? `${crit} critical${warn ? ` · ${warn} warning${warn === 1 ? '' : 's'}` : ''} need attention` : warn ? `${warn} warning${warn === 1 ? '' : 's'} to look at` : 'All systems normal';
  return (
    <div className="flex flex-col gap-5">
      {o.generated_at && <div className="-mb-3 flex justify-end"><DataAgeBadge c={c} live={false} at={o.generated_at} /></div>}
      <div className="flex items-center gap-4 rounded-xl px-5 py-4 fade-up" style={{ backgroundColor: heroTone === 'ok' ? c.surface : hexToRgba(heroCol, 0.06), border: `1px solid ${heroTone === 'ok' ? c.hairline : hexToRgba(heroCol, 0.35)}`, boxShadow: c.shadow }}>
        <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(heroCol, 0.14), color: heroCol }}><HeroIcon size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[20px] font-semibold tracking-tight" style={{ color: heroTone === 'ok' ? c.textPrimary : heroCol }}>{heroText}</p>
          <p className="text-[13px] mt-0.5" style={{ color: c.textSecondary }}><span className="mono">{dbs.length}</span> databases · <span className="mono">{pdbTotal}</span> PDBs · <span className="mono">{srvs.length}</span> servers · <span className="mono">{gb ? fmtNum(dataVal, 1) + (big ? ' TB' : ' GB') : '—'}</span> under management</p>
        </div>
        {heroTone !== 'ok' && <button onClick={() => onNavigate('alerts')} className="focusable shrink-0 text-xs font-medium px-3 h-8 rounded-lg" style={{ backgroundColor: heroCol, color: heroTone === 'crit' ? '#fff' : '#1A1200' }}>Review alerts →</button>}
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard c={c} label="Databases online" icon={Database} tone={down ? 'crit' : null} onClick={() => onNavigate('servers-list')}
          value={<><CountUp value={dbOk} /><span style={{ color: c.textTertiary }}>/{dbs.length}</span></>}
          viz={<SegBar c={c} items={dbs.map((d) => dbHealth(d))} />} foot={down ? <span style={{ color: c.crit }}>{down} down — needs action</span> : 'all reachable'} />
        <KpiCard c={c} label="Servers online" icon={Server} tone={offline ? 'crit' : null} onClick={() => onNavigate('servers-list')}
          value={<><CountUp value={online} /><span style={{ color: c.textTertiary }}>/{srvs.length}</span></>}
          viz={<SegBar c={c} items={srvs.map((x) => serverHealth(x))} />} foot={offline ? <span style={{ color: c.crit }}>{offline} without a heartbeat</span> : 'all agents reporting'} />
        <KpiCard c={c} label="Active alerts" icon={Bell} tone={crit ? 'crit' : warn ? 'warn' : null} onClick={() => onNavigate('alerts')}
          value={<CountUp value={crit + warn} />}
          viz={<SplitBar c={c} parts={[{ v: crit, color: c.crit, label: `${crit} critical` }, { v: warn, color: c.warn, label: `${warn} warning` }]} />}
          foot={<span className="inline-flex items-center gap-3"><span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.crit }} /><span className="mono">{crit}</span> critical</span><span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.warn }} /><span className="mono">{warn}</span> warning</span></span>} />
        <KpiCard c={c} label="Data under management" icon={HardDrive}
          value={gb ? <CountUp value={dataVal} decimals={1} /> : '—'} unit={gb ? (big ? 'TB' : 'GB') : null}
          viz={<SplitBar c={c} parts={[...top.map((d, i) => ({ v: Number(d.size_gb), color: shades[i], label: `${d.name} · ${fmtNum(d.size_gb, 1)} GB` })), { v: rest, color: c.hairline, label: `others · ${fmtNum(rest, 1)} GB` }]} />}
          foot={top.length ? <>largest <span className="mono" style={{ color: c.textSecondary }}>{top[0].name}</span> · <span className="mono">{fmtNum(top[0].size_gb, 1)} GB</span></> : 'sizes appear after the first poll'} />
      </div>

      <SectionCard c={c} title="Needs attention" action={<button onClick={() => onNavigate('alerts')} className="focusable text-xs font-medium px-2.5 h-7 rounded-md row-hover" style={{ color: c.signal }}>All alerts →</button>}>
        {needs.length === 0 ? (<AllClear c={c} row title="All clear · nothing needs you right now" sub="Every database is reachable and no tablespace, disk or heartbeat threshold is crossed." />) : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Resource', 'Host', 'Environment', 'Severity', 'Problem', 'Since'].map((h) => <th key={h} className="text-left font-medium px-5 py-2.5 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>{needs.map((a, i) => (
              <tr key={i} data-cm={a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : undefined} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts')}>
                <td className="px-5 py-2.5"><span className="inline-flex items-center gap-2.5"><StatusDot status={a.sev} c={c} size={7} /><span className="mono" style={{ color: c.textPrimary }}>{a.db_id ? dbLabel({ name: a.source, host: a.host }) : a.source}</span></span></td>
                <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{a.host || '—'}</td>
                <td className="px-5 py-2.5">{a.env ? <EnvChip c={c} env={a.env} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
                <td className="px-5 py-2.5"><SevChip c={c} sev={a.sev} /></td>
                <td className="px-5 py-2.5 text-[13px]" style={{ color: c.textPrimary, wordBreak: 'break-word' }}>{a.msg}</td>
                <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{a.since ? fmtSince(a.since) : '—'}</td>
              </tr>))}</tbody>
          </table></div>)}
      </SectionCard>

      <SectionCard c={c} title={`Database inventory (${inv.length === dbs.length ? dbs.length : `${inv.length} of ${dbs.length}`})`}
        action={<div className="flex items-center gap-2">
          <span className="relative"><Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: c.textTertiary }} /><input value={invQ} onChange={(e) => setInvQ(e.target.value)} placeholder="Search…" aria-label="Search databases" className="text-xs pl-7 pr-2.5 h-8 rounded-lg" style={{ ...selStyle(c), width: 170 }} /></span>
          <Select value={envF} onChange={(e) => setEnvF(e.target.value)} aria-label="Environment" className="text-xs px-2.5 h-8 rounded-lg" style={selStyle(c)}><option value="">All environments</option>{envKeys.map((k) => <option key={k} value={k}>{envLabel(k)}</option>)}</Select>
        </div>}>
        <DataTable c={c} rows={inv} rowKey={(d) => d.id} empty="No databases match." thClass="px-4 py-2.5" cols={[
          { key: '_h', label: '', plain: true }, { key: 'name', label: 'Database' }, { key: 'type', label: 'Type', get: invType }, { key: 'role', label: 'Role' }, { key: 'version', label: 'Version' },
          { key: 'state', label: 'State', get: invState }, { key: 'size_gb', label: 'Size', type: 'num' }, { key: 'uptime', label: 'Uptime' }, { key: 'host', label: 'Host' }, { key: 'env', label: 'Environment', get: (d) => envLabel(d.env) }]}
          renderRow={(d) => { const h = dbHealth(d); return (
            <tr data-cm={`db-${d.id}`} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`db-${d.id}`)}>
              <td className="px-4 py-2.5"><StatusDot status={h} c={c} size={7} /></td>
              <td className="px-4 py-2.5 mono">{dbLabel({ name: d.name, host: d.host })}</td>
              <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }}>{d.db_type === 'ATP' ? 'ATP' : d.cdb == null ? '—' : d.cdb ? `CDB · ${d.pdbs == null ? '?' : d.pdbs} PDB` : 'Non-CDB'}</td>
              <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{d.role || '—'}</td>
              <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{d.version || '—'}</td>
              <td className="px-4 py-2.5"><ToneChip c={c} tone={h}>{invState(d)}</ToneChip></td>
              <td className="px-4 py-2.5 mono text-right whitespace-nowrap">{d.size_gb != null ? fmtNum(d.size_gb, 1) + ' GB' : '—'}</td>
              <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }}>{d.uptime || '—'}</td>
              <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{d.host}</td>
              <td className="px-4 py-2.5">{d.env ? <EnvChip c={c} env={d.env} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
            </tr>); }} />
      </SectionCard>

      <div className="grid grid-cols-1 2xl:grid-cols-2 gap-5">
        <SectionCard c={c} title={`Servers (${srvs.length})`}>
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['', 'Host', 'OS', 'CPU', 'Memory', 'Disk'].map((h) => <th key={h} className="text-left font-medium px-5 py-2.5">{h}</th>)}</tr></thead>
            <tbody>{srvs.map((x) => { const dk = Math.max(Number(x.disk_root) || 0, Number(x.disk_u01) || 0); const live = x.agent === 'VERIFIED' && x.cpu != null; return (
              <tr key={x.id} data-cm={`srv-${x.id}`} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`srv-${x.id}`)}>
                <td className="px-5 py-2.5"><StatusDot status={serverHealth(x)} c={c} size={7} /></td><td className="px-5 py-2.5 mono">{x.hostname}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}>{x.os || '—'}</td>
                {[x.cpu, x.mem, dk || null].map((v, i) => <td key={i} className="px-5 py-2.5" style={{ width: 110 }}>{live && v != null ? (<div className="flex items-center gap-2"><span className="mono text-xs w-9">{Math.round(v)}%</span><Bar1 pct={Number(v)} c={c} /></div>) : <span style={{ color: c.textTertiary }}>—</span>}</td>)}
              </tr>); })}</tbody></table>
        </SectionCard>
        <SectionCard c={c} title="Database size (GB)">
          {sizeChart.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Sizes appear after the first database poll.</p> : (
            <div className="p-4" style={{ height: Math.max(150, sizeChart.length * 34 + 40) }} {...chartData(null, sizeChart)}><ResponsiveContainer width="100%" height="100%"><BarChart data={sizeChart} layout="vertical" margin={{ left: 10, right: 20 }}>
              <XAxis type="number" stroke={c.textTertiary} fontSize={11} tickLine={false} axisLine={{ stroke: c.hairline }} /><YAxis type="category" dataKey="name" stroke={c.textTertiary} fontSize={11} width={96} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: hexToRgba(c.signal, 0.08) }} contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, borderRadius: 10, fontSize: 12, boxShadow: c.shadowPop }} formatter={(v) => [v + ' GB', 'size']} />
              <Bar dataKey="gb" radius={[0, 5, 5, 0]} maxBarSize={18} isAnimationActive={!prefersReducedMotion()}>{sizeChart.map((e, i) => <Cell key={i} fill={hexToRgba(c.signal, 0.8)} />)}</Bar></BarChart></ResponsiveContainer></div>)}
        </SectionCard>
      </div>
    </div>
  );
}
