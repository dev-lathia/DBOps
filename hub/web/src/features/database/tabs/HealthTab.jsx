// features/database/tabs/HealthTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useState } from 'react';
import { LiveEmpty, LiveErr, LiveSpinner, WarnNote } from '../../../design/components/core';
import { hexToRgba } from '../../../design/tokens';
import { AlertTriangle, CheckCircle2, Circle } from 'lucide-react';
import { SectionCard } from '../../../design/components/card';
import { MapButton, REL_IDENT } from '../../maps/relations';

// HEALTH — the always-on checks from the precheck (invalid objects, disabled triggers,
// unusable indexes, failed scheduler jobs). Click a card to see the offending objects.
export const HEALTH_DEFS = [
  { key: 'invalid_objects', label: 'Invalid objects', cols: ['owner', 'object_type', 'object_name'] },
  { key: 'disabled_triggers', label: 'Disabled triggers', cols: ['owner', 'trigger_name', 'table_name'] },
  { key: 'unusable_indexes', label: 'Unusable indexes', cols: ['owner', 'index_name', 'table_name'] },
  { key: 'failed_jobs', label: 'Failed / broken jobs', cols: ['owner', 'job_name', 'state', 'last_start'] },
];
export function HealthTab({ c, data, loading, error, onRefresh, onMap }) {
  const [sel, setSel] = useState(null);
  if (loading && !data) return <LiveSpinner c={c} label="Checking health…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No health data" subtitle="Nothing returned by the agent yet." />;
  const chk = data.checks || {}; const cur = HEALTH_DEFS.find((d) => d.key === sel); const det = cur ? ((chk[cur.key] || {}).details || []) : [];
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      {(() => { const vals = HEALTH_DEFS.map((d) => (chk[d.key] || {}).count); const known = vals.filter((n) => n != null); const bad = known.filter((n) => n > 0).length; const tone = bad ? 'warn' : known.length ? 'ok' : 'unknown'; const col = tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textTertiary;
        return (<div className="flex items-center gap-3">
          <span className="h-8 w-8 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(col, 0.14), color: col }}>{bad ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}</span>
          <div className="flex-1 min-w-0"><p className="text-[15px] font-semibold tracking-tight">{bad ? `${bad} of ${known.length} checks need attention` : known.length ? `All ${known.length} checks clear` : 'Checks unavailable'}</p><p className="text-xs" style={{ color: c.textTertiary }}>User schemas only — Oracle-maintained schemas are excluded.</p></div>
          <button onClick={onRefresh} className="focusable flex items-center gap-1.5 text-xs px-3 h-8 rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
        </div>); })()}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">{HEALTH_DEFS.map((d) => { const n = (chk[d.key] || {}).count; const on = sel === d.key;
        return (<button key={d.key} disabled={!n} onClick={() => setSel(on ? null : d.key)} className={'focusable text-left rounded-xl p-4 fade-up' + (n ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${on ? c.signal : n > 0 ? hexToRgba(c.warn, 0.35) : c.hairline}`, boxShadow: c.shadow, cursor: n ? 'pointer' : 'default' }}>
          <div className="flex items-center justify-between gap-2"><span className="eyebrow" style={{ color: c.textTertiary }}>{d.label}</span>{n == null ? <Circle size={14} style={{ color: c.textTertiary }} /> : n > 0 ? <AlertTriangle size={14} style={{ color: c.warn }} /> : <CheckCircle2 size={14} style={{ color: c.ok }} />}</div>
          <p className="text-[28px] leading-tight mono font-medium mt-2" style={{ color: n == null ? c.textTertiary : n > 0 ? c.textPrimary : c.ok }}>{n == null ? '—' : n}</p>
          <p className="text-xs mt-1" style={{ color: on ? c.signal : c.textTertiary }}>{n == null ? 'check unavailable' : n > 0 ? (on ? 'hide details' : 'view details →') : 'all clear'}</p></button>); })}</div>
      {cur && (<SectionCard c={c} title={cur.label + (det.length < (chk[cur.key].count || 0) ? ` (first ${det.length} of ${chk[cur.key].count})` : '')}>
        <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{cur.cols.map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h.replace(/_/g, ' ')}</th>)}{onMap && <th className="px-3 py-2" aria-label="Map" />}</tr></thead>
          <tbody>{det.map((r, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>{cur.cols.map((h) => <td key={h} className="px-5 py-2 mono text-xs" style={{ color: h === 'owner' ? c.textPrimary : c.textSecondary }}>{r[h] == null ? '—' : r[h]}</td>)}{onMap && (() => { const nm = r.object_name || r.index_name || r.trigger_name || r.job_name; return (<td className="px-3 py-2"><MapButton c={c} onClick={() => onMap(r.owner, nm)} disabled={!(REL_IDENT.test(r.owner || '') && REL_IDENT.test(nm || ''))} /></td>); })()}</tr>))}</tbody></table></SectionCard>)}
    </div>
  );
}
