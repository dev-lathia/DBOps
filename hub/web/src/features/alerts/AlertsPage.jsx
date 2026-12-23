// features/alerts/AlertsPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Chip, LiveErr, LiveSpinner } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { CheckCircle2 } from 'lucide-react';
import { fmtSince } from '../../lib/format';
import { AlertRow } from '../overview/Overview';

export function AlertsPage({ c, onNavigate }) {
  const [st, setSt] = useState({ loading: true, error: null, alerts: [], history: [] }); const [f, setF] = useState('all');
  const load = useCallback(() => { api('/api/alerts').then((d) => setSt({ loading: false, error: null, alerts: d.alerts || [], history: d.history || [] })).catch((e) => setSt((p) => ({ ...p, loading: false, error: e.message }))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  if (st.loading) return <LiveSpinner c={c} />;
  if (st.error && !st.alerts.length) return <LiveErr c={c} msg={st.error} />;
  const list = st.alerts.filter((a) => f === 'all' || a.sev === f);
  const n = (s) => st.alerts.filter((a) => a.sev === s).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2">{[['all', `All (${st.alerts.length})`], ['crit', `Critical (${n('crit')})`], ['warn', `Warning (${n('warn')})`]].map(([k, l]) => <Chip key={k} c={c} active={f === k} onClick={() => setF(k)}>{l}</Chip>)}</div>
      <SectionCard c={c} title="Active alerts">
        {list.length === 0 ? (<div className="p-10 text-center"><span style={{ color: c.ok }}><CheckCircle2 size={34} /></span><p className="text-sm font-medium mt-3">Nothing to report</p><p className="text-xs mt-1" style={{ color: c.textTertiary }}>Alerts are evaluated live from the latest telemetry: database down/unreachable, tablespace ≥ 85 %, disk ≥ 85 %, lost heartbeat, stale collectors.</p></div>)
          : list.map((a, i) => <AlertRow key={i} c={c} a={a} onNavigate={onNavigate} last={i} />)}
      </SectionCard>
      <SectionCard c={c} title="Status history">
        {st.history.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No changes recorded yet (needs migration 020; a row is written only when a state actually changes).</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'What', 'From', 'To', 'Detail'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{st.history.map((t, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{fmtSince(t.at)}</td><td className="px-5 py-2.5 mono">{t.name}</td><td className="px-5 py-2.5 mono" style={{ color: c.textTertiary }}>{t.from || '—'}</td><td className="px-5 py-2.5 mono" style={{ color: ['DOWN', 'UNREACHABLE', 'LISTENER_DOWN', 'CRIT'].includes(t.to) ? c.crit : t.to === 'OK' ? c.ok : c.warn }}>{t.to}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{t.detail || ''}</td></tr>))}</tbody></table>)}
      </SectionCard>
    </div>
  );
}
