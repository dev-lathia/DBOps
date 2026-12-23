// features/database/tabs/ParametersTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useState } from 'react';
import { KpiTile, LiveEmpty, LiveErr, LiveSpinner } from '../../../design/components/core';
import { hexToRgba } from '../../../design/tokens';
import { fmtNum } from '../../../lib/format';
import { SectionCard } from '../../../design/components/card';
import { Search } from 'lucide-react';
import { DataTable } from '../../../design/components/DataTable';
import { Select } from '../../../design/components/forms';

export function ParametersTab({ c, data, loading, error, onRefresh }) {
  const [q, setQ] = useState(''); const [f, setF] = useState({ modified: false, restart: false, spfile: false, basic: false }); const [type, setType] = useState(''); const [scope, setScope] = useState('');
  if (loading && !data) return <LiveSpinner c={c} label="Reading the parameters…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No parameter data" subtitle="Nothing returned by the agent yet." />;
  const all = data.params || []; const s = q.trim().toLowerCase();
  const rows = all.filter((p) => (!s || p.name.toLowerCase().includes(s) || (p.value || '').toLowerCase().includes(s) || (p.description || '').toLowerCase().includes(s))
    && (!f.modified || !p.default) && (!f.restart || p.restart_required) && (!f.spfile || p.in_spfile) && (!f.basic || p.basic) && (!type || p.type === type)
    && (!scope || (scope === 'session' ? p.session_modifiable : scope === 'immediate' ? p.sys_modifiable === 'IMMEDIATE' : scope === 'deferred' ? p.sys_modifiable === 'DEFERRED' : p.sys_modifiable === 'FALSE')));
  const types = [...new Set(all.map((p) => p.type))].sort();
  const sorted = [...rows].sort((x, y) => (x.default === y.default ? 0 : x.default ? 1 : -1));   // changed-from-default first
  const nChanged = all.filter((p) => !p.default).length, nSp = all.filter((p) => p.in_spfile).length, nStatic = all.filter((p) => p.restart_required && !p.default).length;
  const tog = (k, l) => (<button key={k} onClick={() => setF({ ...f, [k]: !f[k] })} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: f[k] ? hexToRgba(c.signal, 0.18) : c.raised, color: f[k] ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` }}>{l}</button>);
  const selSt = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Parameters" value={fmtNum(all.length, 0)} sub={data.truncated ? 'list capped' : 'from V$PARAMETER'} />
        <KpiTile c={c} label="Changed from default" value={fmtNum(nChanged, 0)} sub="listed first, marked in lime" onClick={() => setF({ ...f, modified: !f.modified })} />
        <KpiTile c={c} label="Set in spfile" value={fmtNum(nSp, 0)} sub={data.using_spfile ? 'persist across restarts' : 'no spfile in use'} />
        <KpiTile c={c} label="Changed & static" value={fmtNum(nStatic, 0)} sub="a change needs a restart" />
      </div>
      <SectionCard c={c}>
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, value or description…" aria-label="Search parameters" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            <Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selSt}><option value="">Any type</option>{types.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
            <Select aria-label="Change scope" value={scope} onChange={(e) => setScope(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selSt}><option value="">Any change scope</option><option value="immediate">Changeable now (ALTER SYSTEM)</option><option value="deferred">Deferred (new sessions)</option><option value="static">Needs restart</option><option value="session">Changeable per session</option></Select>
            <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">{tog('modified', 'Changed from default')}{tog('restart', 'Restart required')}{tog('spfile', 'Set in spfile')}{tog('basic', 'Basic only')}
            <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {all.length} parameters{data.truncated ? ' (list capped)' : ''} · {data.using_spfile ? <>spfile <span className="mono">{data.spfile}</span></> : 'started from a text pfile (no spfile)'}</span></div>
        </div>
      </SectionCard>
      <SectionCard c={c}>
        <div className="tbl-scroll"><DataTable c={c} rows={sorted} rowKey={(r) => r.name} empty="No parameters match." thClass="px-4 py-2" cols={[
          { key: 'name', label: 'Name' }, { key: 'value', label: 'Value' }, { key: 'type', label: 'Type' }, { key: '_st', label: 'State', get: (r) => (r.default ? 'default' : 'changed') }, { key: '_ch', label: 'Change', get: (r) => (r.restart_required ? 'restart' : r.sys_modifiable === 'DEFERRED' ? 'deferred' : 'now') },
          { key: '_sp', label: 'spfile', get: (r) => (r.in_spfile ? 'yes' : 'no') }, { key: 'description', label: 'Description' }]}
          renderRow={(r) => (
            <tr style={{ borderTop: `1px solid ${c.hairline}`, boxShadow: r.default ? 'none' : `inset 2px 0 0 ${c.signal}` }}>
              <td className="px-4 py-2 mono text-xs" style={{ whiteSpace: 'nowrap', color: r.default ? c.textSecondary : c.textPrimary }}>{r.name}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, maxWidth: 320, wordBreak: 'break-all' }} data-tip={r.value}>{r.value === '' ? <span style={{ color: c.textTertiary }}>(empty)</span> : r.value.length > 90 ? r.value.slice(0, 89) + '…' : r.value}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.type}</td>
              <td className="px-4 py-2"><span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: r.default ? c.raised : hexToRgba(c.signal, 0.16), color: r.default ? c.textTertiary : (c.mode === 'light' ? c.signal : c.signal) }}>{r.default ? 'default' : 'changed'}</span></td>
              <td className="px-4 py-2 text-xs" style={{ color: r.restart_required ? c.warn : c.textSecondary }}>{r.restart_required ? 'restart' : r.sys_modifiable === 'DEFERRED' ? 'deferred' : 'now'}{r.session_modifiable ? ' · session' : ''}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.in_spfile ? 'yes' : '—'}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary, maxWidth: 360 }} data-tip={r.description}>{r.description && r.description.length > 80 ? r.description.slice(0, 79) + '…' : r.description}</td>
            </tr>)} /></div>
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Running values from V$PARAMETER; "set in spfile" from V$SPPARAMETER. Underscore (hidden) parameters are not exposed by Oracle here. Values that look like credentials are hidden. This view only reads — changing parameters is a separate, later action.</p>
    </div>
  );
}
