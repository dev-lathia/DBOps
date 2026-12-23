// features/database/tabs/FragmentationTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useState } from 'react';
import { Bar1, LiveEmpty, LiveErr, LiveSpinner } from '../../../design/components/core';
import { SectionCard } from '../../../design/components/card';
import { hexToRgba } from '../../../design/tokens';
import { fmtNum } from '../../../lib/format';
import { MapButton, REL_IDENT } from '../../maps/relations';

// ================================================================
// DUMMY DATA — field names trace back to your sql_developer_bkp queries
// (see MINDMAP-AND-QUERIES-v5.md). Objects/Users tables reuse one shared
// demo dataset across databases in this pass, to prove the UI pattern
// without ballooning file size — in production each entity gets its own.
// ================================================================
export const FRAG_QUERY_NOTES = {
  tablespaceFrag: "DBA_FREE_SPACE grouped by tablespace: chunk count, and the largest contiguous chunk vs total free space. Only a risk where the tablespace cannot autoextend; UNDO free space is managed by Oracle and is not a problem.",
  tableFrag: "DBA_TABLES optimizer statistics: blocks below the high-water mark vs the blocks the rows need, CEIL(num_rows × avg_row_len ÷ ((block_size − 100) × (1 − PCTFREE))), with each tablespace's real block size. Application schemas only (ORACLE_MAINTAINED = N), tables ≥ 128 blocks, ordered by reclaimable MB. An estimate: as good as the statistics (see Stats). Reclaim with ALTER TABLE … SHRINK SPACE or MOVE.",
  indexFrag: "DBA_INDEXES: unusable indexes first, then indexes with BLEVEL ≥ 2 (three or more levels). A deep index is a candidate to check, not proof of bloat; confirm with ANALYZE INDEX … VALIDATE STRUCTURE in a quiet window before rebuilding.",
};
export function FragTabLive({ c, data, loading, error, onMap }) {
  const [sec, setSec] = useState('ts');
  if (loading) return <LiveSpinner c={c} label="Measuring fragmentation…" />;
  if (error) return <LiveErr c={c} msg={error} />;
  const ts = (data && data.tablespaceFrag) || [];
  const tbl = (data && data.tableFrag) || [];
  const idx = (data && data.indexFrag) || [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 flex-wrap sticky top-14 z-[5] py-1">
        {[['ts', 'Tablespaces', ts.length], ['tbl', 'Tables', tbl.length], ['idx', 'Indexes', idx.length]].map(([k, l, n]) => (
          <button key={k} onClick={() => setSec(k)} className="focusable text-xs px-3 py-1.5 rounded-full transition-colors duration-150" style={{ backgroundColor: sec === k ? c.signal : c.surface, color: sec === k ? c.onSignal : c.textSecondary, border: `1px solid ${sec === k ? c.signal : c.hairline}` }}>{l} <span className="mono opacity-80">({n})</span></button>))}
        <span className="text-[11px] ml-1" style={{ color: c.textTertiary }}>Pick a section — each list scrolls on its own.</span>
      </div>
      {sec === 'ts' && (<SectionCard c={c} title="Tablespace free-space fragmentation">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.tablespaceFrag}</p>
        {ts.length === 0 ? <LiveEmpty c={c} title="No free-space data" subtitle="DBA_FREE_SPACE returned no rows." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Tablespace', 'Can grow', 'Free chunks', 'Total free (MB)', 'Largest chunk (MB)', 'Frag %'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{ts.map((t) => (<tr key={t.ts_name} style={{ borderTop: `1px solid ${c.hairline}`, opacity: t.at_risk === false ? 0.72 : 1 }}><td className="px-5 py-2.5 mono">{t.ts_name}{t.contents && t.contents !== 'PERMANENT' && <span className="ml-2 text-[10px]" style={{ color: c.textTertiary }}>{t.contents}</span>}</td><td className="px-5 py-2.5 text-xs" style={{ color: t.can_autoextend == null ? c.textTertiary : t.can_autoextend ? c.textSecondary : c.warn }} data-tip={t.can_autoextend ? 'At least one datafile can autoextend, so a large object can still get space.' : 'No datafile can autoextend: scattered free space can make a large allocation fail.'}>{t.can_autoextend == null ? '—' : t.can_autoextend ? 'autoextend' : 'fixed size'}</td><td className="px-5 py-2.5 mono text-right">{t.free_chunks}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{(t.total_free_mb||0).toLocaleString()}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{(t.largest_mb||0).toLocaleString()}</td><td className="px-5 py-2.5"><div className="flex items-center gap-2"><span className="mono text-xs w-8" style={{ color: t.at_risk && (t.frag_pct || 0) > 50 ? c.warn : undefined }}>{t.frag_pct||0}%</span><div className="flex-1" style={{ minWidth: 90 }}><Bar1 pct={t.frag_pct||0} c={c} color={t.at_risk === false ? hexToRgba(c.textTertiary, 0.6) : undefined} /></div></div></td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
      {sec === 'tbl' && (<SectionCard c={c} title="Table fragmentation candidates">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.tableFrag}</p>
        {tbl.length === 0 ? <LiveEmpty c={c} title="No table data" subtitle="No sized tables found." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Table', 'Below HWM (MB)', 'Rows need (MB)', 'Reclaimable', 'Stats'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{tbl.map((t) => (<tr key={t.owner + t.table_name} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5">{t.owner}</td><td className="px-5 py-2.5 mono">{t.table_name}{onMap && <MapButton c={c} onClick={() => onMap(t.owner, t.table_name)} disabled={!(REL_IDENT.test(t.owner || '') && REL_IDENT.test(t.table_name || ''))} />}</td><td className="px-5 py-2.5 mono text-right">{fmtNum(t.blocks_alloc_mb, 1)}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{fmtNum(t.est_used_mb, 1)}</td><td className="px-5 py-2.5 mono" style={{ color: (t.reclaim_pct||0) > 30 ? c.warn : c.textSecondary }}>{t.reclaim_mb != null ? fmtNum(t.reclaim_mb, 1) + ' MB · ' : ''}{t.reclaim_pct||0}%</td><td className="px-5 py-2.5 text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{t.stale_stats ? <span className="mono px-1.5 py-0.5 rounded" data-tip="Statistics are stale: the estimate may be wrong. Gather stats before acting." style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>stale</span> : null}{t.last_analyzed ? <span className="mono ml-1.5">{t.last_analyzed}</span> : (t.stale_stats == null ? '—' : <span className="ml-1.5">never analysed</span>)}</td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
      {sec === 'idx' && (<SectionCard c={c} title="Index fragmentation">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.indexFrag}</p>
        {idx.length === 0 ? <LiveEmpty c={c} title="No index data" subtitle="No unusable or deep (BLEVEL ≥ 2) application indexes." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Index', 'BLEVEL', 'Leaf blocks', 'Leaf MB', 'Rows', 'Analysed', 'Status'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{idx.map((ix) => (<tr key={ix.owner + ix.index_name} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5">{ix.owner}</td><td className="px-5 py-2.5 mono">{ix.index_name}{onMap && <MapButton c={c} onClick={() => onMap(ix.owner, ix.index_name)} disabled={!(REL_IDENT.test(ix.owner || '') && REL_IDENT.test(ix.index_name || ''))} />}</td><td className="px-5 py-2.5 mono text-right">{ix.blevel}</td><td className="px-5 py-2.5 mono text-right">{ix.leaf_blocks}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{ix.leaf_mb == null ? '—' : fmtNum(ix.leaf_mb, 1)}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{ix.num_rows}</td><td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{ix.last_analyzed || '—'}</td><td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" data-tip={ix.status === 'N/A' ? 'Partitioned index: status is per partition' : ''} style={{ backgroundColor: hexToRgba(ix.status === 'UNUSABLE' ? c.crit : ix.status === 'N/A' ? c.textTertiary : c.ok, 0.12), color: ix.status === 'UNUSABLE' ? c.crit : ix.status === 'N/A' ? c.textSecondary : c.ok }}>{ix.status}</span></td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
    </div>
  );
}
