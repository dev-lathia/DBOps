// features/database/tabs/ObjectsTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useState } from 'react';
import { Chip, LiveEmpty, LiveErr, LiveSpinner, TabSearch, WarnNote } from '../../../design/components/core';
import { CAT_HUES, hexToRgba, seqFill } from '../../../design/tokens';
import { SectionCard } from '../../../design/components/card';
import { fmtNum } from '../../../lib/format';
import { DataTable, STATUS_STYLE, selStyle } from '../../../design/components/DataTable';
import { MapButton, REL_IDENT } from '../../maps/relations';
import { Select } from '../../../design/components/forms';

export function ObjectsTabLive({ c, data, loading, error, onRefresh, onMap }) {
  const [owner, setOwner] = useState('ALL'); const [type, setType] = useState('ALL'); const [top, setTop] = useState('50'); const [shown, setShown] = useState(50); const [bad, setBad] = useState(false); const [q, setQ] = useState('');
  if (loading && !data) return <LiveSpinner c={c} label="Reading the objects…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No object data" subtitle="Nothing returned by the agent yet." />;
  const base = bad ? (data.invalid || []) : (data.objects || []);
  const owners = ['ALL', ...new Set([...(data.byOwner || []).map((o) => o.owner), ...base.map((o) => o.owner)])];
  const types = ['ALL', ...new Set([...base.map((o) => o.object_type), ...(bad ? [] : (data.byType || []).map((o) => o.object_type))])].sort((a, b) => (a === 'ALL' ? -1 : b === 'ALL' ? 1 : a.localeCompare(b)));
  const ql = q.toLowerCase();
  let rows = base.filter((o) => (owner === 'ALL' || o.owner === owner) && (type === 'ALL' || o.object_type === type) && (!ql || [o.owner, o.object_name, o.object_type, o.tablespace_name].some((v) => String(v || '').toLowerCase().includes(ql))));
  const matched = rows.length;
  // "Top N" means largest-by-size, so it only makes sense for types that own storage (tables, indexes, LOBs…).
  // Views, packages, triggers, sequences… have no size — Top N must never hide them.
  // Incremental "Load more": the default Top-50 view starts at 50 and reveals more in batches from the
  // already-loaded set (no re-fetch). An explicit chip (Top 10/20) is a hard cap; "All" shows every loaded row.
  let cap = Infinity;
  if (!bad) {
    if (top !== 'ALL') {
      const sized = rows.some((o) => o.size_gb != null);
      if (sized) cap = top === '50' ? Number(shown) : Number(top);
    }
  }
  const beforeCap = rows.length;
  if (cap !== Infinity) rows = rows.slice(0, cap);
  const moreLeft = beforeCap - rows.length;
  const totalInvalid = (data.byOwner || []).reduce((a, o) => a + (o.invalid || 0), 0);
  const th = 'text-left font-normal px-5 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      {(() => { const owners_ = data.byOwner || []; const maxO = Math.max(0.0001, ...owners_.map((o) => Number(o.size_gb) || 0)); const types_ = data.byType || []; const hues = CAT_HUES(c); return (<>
      <SectionCard c={c} title="Object types" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>click a type to filter</span>}>
        <div className="p-4 flex flex-wrap gap-2">{types_.map((o, k) => { const on = type === o.object_type; return (
          <button key={o.object_type} onClick={() => { setType(on ? 'ALL' : o.object_type); setBad(false); setShown(50); }} aria-pressed={on} className="focusable inline-flex items-center gap-2 h-8 pl-2.5 pr-2 rounded-lg text-xs row-hover" style={{ backgroundColor: on ? c.raised : 'transparent', border: `1px solid ${on ? c.signal : c.hairline}`, color: c.textPrimary }}>
            <span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[k % hues.length] }} /><span className="mono">{o.object_type}</span><span className="mono" style={{ color: c.textTertiary }}>{fmtNum(o.count, 0)}</span>
            {o.invalid > 0 && <span className="mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}>{o.invalid} invalid</span>}
          </button>); })}{types_.length === 0 && <span className="text-xs" style={{ color: c.textTertiary }}>No type summary returned.</span>}</div>
      </SectionCard>
      <SectionCard c={c} title="By owner" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>bar = share of the largest owner's size · click to filter</span>}>
        <div style={{ maxHeight: 220, overflowY: 'auto' }}><table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Objects', 'Invalid', 'Size'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
          <tbody>{owners_.map((o) => (<tr key={o.owner} className="row-hover cursor-pointer" onClick={() => { setOwner(owner === o.owner ? 'ALL' : o.owner); setBad(false); setShown(50); }} style={{ borderTop: `1px solid ${c.hairline}`, boxShadow: owner === o.owner ? `inset 2px 0 0 ${c.signal}` : 'none' }}>
            <td className="px-4 py-1.5 mono">{o.owner}</td><td className="px-4 py-1.5 mono">{fmtNum(o.objects, 0)}</td><td className="px-4 py-1.5 mono" style={{ color: o.invalid > 0 ? c.crit : c.textTertiary }}>{o.invalid}</td>
            <td className="px-4 py-1.5" style={{ width: '38%' }}><div className="flex items-center gap-2"><div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><span className="block h-full rounded-full" style={{ width: Math.max(1, ((Number(o.size_gb) || 0) / maxO) * 100) + '%', backgroundColor: seqFill(c, 0.3 + 0.55 * ((Number(o.size_gb) || 0) / maxO)) }} /></div><span className="mono w-16 text-right" style={{ color: c.textSecondary }}>{fmtNum(o.size_gb, 2)} GB</span></div></td></tr>))}</tbody></table></div>
      </SectionCard></>); })()}
      <div className="flex flex-wrap gap-2 items-center">
        <Select value={owner} onChange={(e) => setOwner(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selStyle(c)}>{owners.map((o) => <option key={o} value={o}>{o === 'ALL' ? 'All owners' : o}</option>)}</Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selStyle(c)}>{types.map((t) => <option key={t} value={t}>{t === 'ALL' ? 'All types' : t}</option>)}</Select>
        <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['10', 'Top 10'], ['20', 'Top 20'], ['50', 'Top 50'], ['ALL', 'All']].map(([v, l]) => <Chip key={v} c={c} active={!bad && top === v} onClick={() => { setBad(false); setTop(v); setShown(v === '50' ? 50 : Number(v)); }}>{l}</Chip>)}</div>
        <button onClick={() => setBad(!bad)} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: bad ? hexToRgba(c.crit, 0.16) : c.raised, color: bad ? c.crit : c.textSecondary, border: `1px solid ${c.hairline}` }}>Invalid only ({totalInvalid})</button>
        <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter objects…" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>} />
        <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {matched} shown{bad ? ' (invalid)' : ''}{!bad && data.truncated ? ' · segment list = 500 largest' : ''}{!bad && data.truncatedOther ? ' · other objects capped at 1500' : ''}</span>
      </div>
      <SectionCard c={c}>
        <DataTable c={c} rows={rows} empty="No objects match." cols={[
          { key: 'owner', label: 'Owner' }, { key: 'object_type', label: 'Type' }, { key: 'object_name', label: 'Name' }, { key: 'tablespace_name', label: 'Tablespace' },
          { key: 'size_gb', label: 'Size GB', type: 'num' }, { key: 'created', label: 'Created' }, { key: 'last_ddl', label: 'Last DDL' }, { key: 'status', label: 'Status' }]}
          renderRow={(o, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-5 py-2.5">{o.owner}</td><td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{o.object_type}</td><td className="px-5 py-2.5 mono">{o.object_name}{onMap && <MapButton c={c} onClick={() => onMap(o)} disabled={!(REL_IDENT.test(o.owner || '') && REL_IDENT.test(o.object_name || ''))} />}</td>
            <td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{o.tablespace_name || '—'}</td><td className="px-5 py-2.5 text-right mono">{o.size_gb == null ? '—' : <span className="inline-flex items-center gap-2 justify-end"><span className="inline-block h-1.5 rounded-full" style={{ width: 44, backgroundColor: c.raised, overflow: 'hidden' }}><span className="block h-full" style={{ width: Math.max(2, Math.min(100, ((Number(o.size_gb) || 0) / Math.max(0.0001, ...base.map((x) => Number(x.size_gb) || 0))) * 100)) + '%', backgroundColor: seqFill(c, 0.75) }} /></span>{fmtNum(o.size_gb, 3)}</span>}</td>
            <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{o.created || '—'}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{o.last_ddl || '—'}</td>
            <td className="px-5 py-2.5">{o.status ? <span className="text-xs mono px-2 py-0.5 rounded" style={STATUS_STYLE(c, o.status)}>{o.status}</span> : <span style={{ color: c.textTertiary }}>—</span>}</td></tr>)} />
      </SectionCard>
      {moreLeft > 0 && (
        <div className="flex justify-center items-center gap-2 pt-1">
          <button onClick={() => setShown((s) => s + 50)} className="focusable text-xs px-4 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textPrimary }}>
            Load more ({Math.min(50, moreLeft)} more of {matched})
          </button>
          <button onClick={() => setShown(matched)} className="focusable text-xs px-4 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textSecondary }}>
            Load all ({matched - rows.length} remaining)
          </button>
        </div>
      )}
      {!bad && (data.truncated || data.truncatedOther) && shown >= matched && (
        <p className="text-center text-[11px]" style={{ color: c.textTertiary }}>Showing the largest {matched} objects the agent returned — the full list is larger (the agent caps the scan at 500 segments + 1500 other objects). Narrow by owner/type/search to see a specific set.</p>
      )}
    </div>
  );
}
