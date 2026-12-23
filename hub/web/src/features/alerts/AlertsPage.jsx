// features/alerts/AlertsPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Batch 54: alerts are remembered (migration 047). Active alerts show when they started, their worst severity and whether
// they keep coming back; alerts the hub cannot confirm (target offline, a check that could not run) or that are going away
// are listed separately; resolved alerts stay visible for the configured number of days with how long they lasted.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Chip, LiveErr, LiveSpinner } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { CheckCircle2 } from 'lucide-react';
import { ago, dbLabel, fmtDur, fmtSince } from '../../lib/format';
import { AlertRow } from '../overview/Overview';

const lasted = (from, to) => (from && to ? fmtDur(Math.max(0, (new Date(to) - new Date(from)) / 1000)) : '—');
const sevLabel = { crit: 'Critical', warn: 'Warning', info: 'Info' };

export function AlertsPage({ c, onNavigate }) {
  const [st, setSt] = useState({ loading: true, error: null, alerts: [], pending: [], resolved: [], history: [], thresholds: null, lifecycle: null }); const [f, setF] = useState('all');
  const load = useCallback(() => { api('/api/alerts').then((d) => setSt({ loading: false, error: null, alerts: d.alerts || [], pending: d.pending || [], resolved: d.resolved || [], history: d.history || [], thresholds: d.thresholds || null, lifecycle: d.lifecycle || null })).catch((e) => setSt((p) => ({ ...p, loading: false, error: e.message }))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  if (st.loading) return <LiveSpinner c={c} />;
  if (st.error && !st.alerts.length) return <LiveErr c={c} msg={st.error} />;
  const keep = (a) => f === 'all' || a.sev === f;
  const list = st.alerts.filter(keep), pending = st.pending.filter(keep), resolved = st.resolved.filter((r) => f === 'all' || r.peak_sev === f);
  const n = (s) => st.alerts.filter((a) => a.sev === s).length;
  const t = st.thresholds || {}; const lc = st.lifecycle || {};
  const go = (r) => onNavigate(r.entity_type === 'DATABASE' && r.entity_id != null ? `db-${r.entity_id}` : r.entity_type === 'SERVER' && r.entity_id != null ? `srv-${r.entity_id}` : 'alerts');
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {[['all', `All (${st.alerts.length})`], ['crit', `Critical (${n('crit')})`], ['warn', `Warning (${n('warn')})`]].map(([k, l]) => <Chip key={k} c={c} active={f === k} onClick={() => setF(k)}>{l}</Chip>)}
        <span className="text-[11px] ml-auto" style={{ color: c.textTertiary }}>
          {lc.ready === false ? 'Alert history is off until migration 047 is applied — alerts are shown live only.'
            : lc.evaluated_at ? `Checked every minute · last check ${ago(lc.evaluated_at)}${lc.ok === false ? ' (failed — see the hub log)' : ''}` : 'Checked every minute'}
        </span>
      </div>
      <SectionCard c={c} title="Active alerts">
        {list.length === 0 ? (<div className="p-10 text-center"><span style={{ color: c.ok }}><CheckCircle2 size={34} /></span><p className="text-sm font-medium mt-3">Nothing to report</p>
          <p className="text-xs mt-1" style={{ color: c.textTertiary }}>Evaluated from the latest telemetry: database down or unreachable, tablespace ≥ {t.ts_warn_pct ?? 85} %, filesystem ≥ {t.disk_warn_pct ?? 85} %, Fast Recovery Area ≥ {t.fra_warn_pct ?? 85} %, lost heartbeat, stale collectors, backups, DBOps accounts. Thresholds: Admin → Settings.</p></div>)
          : list.map((a, i) => <AlertRow key={a.key || i} c={c} a={a} onNavigate={onNavigate} last={i} />)}
      </SectionCard>
      {pending.length > 0 && (
        <SectionCard c={c} title={`Unconfirmed or clearing (${pending.length})`}>
          <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>
            <b>Unconfirmed</b>: the hub cannot check right now (the server is offline, the database is down or not reporting, or a check could not run) — kept open, never marked resolved on missing information.{' '}
            <b>Clearing</b>: no longer seen; it is marked resolved after {t.resolve_after_min ?? 2} min without coming back.
          </p>
          {pending.map((a, i) => <AlertRow key={a.key || i} c={c} a={a} onNavigate={onNavigate} last={i} />)}
        </SectionCard>
      )}
      <SectionCard c={c} title={`Resolved — last ${t.resolved_show_days ?? 7} days (${resolved.length})`}>
        {resolved.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{lc.ready === false ? 'Needs migration 047.' : 'Nothing resolved in this period.'}</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Resolved', 'Where', 'What', 'Worst', 'Lasted', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{resolved.map((r) => (
              <tr key={r.id} onClick={() => go(r)} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}`, cursor: 'pointer' }}>
                <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} title={fmtSince(r.resolved_at)}>{ago(r.resolved_at)}</td>
                <td className="px-5 py-2.5 mono text-xs">{dbLabel({ name: r.source, host: r.host })}{r.env && <span className="text-[10px] ml-2 px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{r.env}</span>}</td>
                <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{r.msg}</td>
                <td className="px-5 py-2.5 text-xs" style={{ color: r.peak_sev === 'crit' ? c.crit : r.peak_sev === 'warn' ? c.warn : c.textTertiary }}>{sevLabel[r.peak_sev] || r.peak_sev}</td>
                <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} title={`from ${fmtSince(r.first_seen)} to ${fmtSince(r.resolved_at)}`}>{lasted(r.first_seen, r.resolved_at)}</td>
                <td className="px-5 py-2.5 text-[11px]" style={{ color: c.textTertiary }}>{r.resolve_note === 'target_removed' ? 'target removed' : 'cleared'}{r.reopen_count > 0 ? ` · came back ${r.reopen_count}×` : ''}</td>
              </tr>))}</tbody></table>)}
      </SectionCard>
      <SectionCard c={c} title="Status history">
        {st.history.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No changes recorded yet (needs migration 020; a row is written only when a state actually changes).</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'What', 'From', 'To', 'Detail'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{st.history.map((h, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{fmtSince(h.at)}</td><td className="px-5 py-2.5 mono">{h.name}</td><td className="px-5 py-2.5 mono" style={{ color: c.textTertiary }}>{h.from || '—'}</td><td className="px-5 py-2.5 mono" style={{ color: ['DOWN', 'UNREACHABLE', 'LISTENER_DOWN', 'CRIT'].includes(h.to) ? c.crit : h.to === 'OK' ? c.ok : c.warn }}>{h.to}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{h.detail || ''}</td></tr>))}</tbody></table>)}
      </SectionCard>
    </div>
  );
}
