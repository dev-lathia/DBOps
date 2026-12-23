// features/database/tabs/PdbsTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { hexToRgba, seqFill } from '../../../design/tokens';
import { EmptyState, KpiTile, LiveSpinner, StatusDot, ToneChip } from '../../../design/components/core';
import { fmtNum, fmtSince } from '../../../lib/format';
import { SectionCard } from '../../../design/components/card';
import { MapButton } from '../../maps/relations';

// ---- PDBs: a card per pluggable database — open state, restricted flag, size and its share of the CDB ----
export function PdbCard({ c, p, totalGb, onOpenPdb, onMap }) {
  const okm = String(p.open_mode || '').startsWith('READ'); const tone = !okm ? 'warn' : p.restricted === 'YES' ? 'warn' : 'ok';
  const share = totalGb > 0 && p.size_gb != null ? Number(p.size_gb) / totalGb : null;
  return (
    <div role="button" tabIndex={0} data-cm={p.registered_id ? 'pdb-' + p.registered_id : undefined} onClick={() => p.registered_id && onOpenPdb(p.registered_id)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && p.registered_id) { e.preventDefault(); onOpenPdb(p.registered_id); } }}
      className={'focusable rounded-xl p-4 text-left fade-up' + (p.registered_id ? ' lift cursor-pointer' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-center gap-2 min-w-0"><StatusDot status={tone} c={c} size={7} /><span className="mono text-[15px] font-semibold truncate">{p.name}</span>{onMap && <MapButton c={c} title="Show this PDB's relations" onClick={() => onMap(p)} disabled={!p.registered_id} />}<span className="ml-auto text-[11px] mono" style={{ color: c.textTertiary }}>con {p.con_id}</span></div>
      <div className="flex items-center gap-1.5 flex-wrap mt-2.5"><ToneChip c={c} tone={okm ? 'ok' : 'warn'}>{p.open_mode || '—'}</ToneChip>{p.restricted === 'YES' && <ToneChip c={c} tone="warn">RESTRICTED</ToneChip>}{!p.registered_id && <span className="text-[11px]" style={{ color: c.textTertiary }}>adding to tree…</span>}</div>
      <div className="flex items-baseline justify-between mt-4"><span className="text-[22px] mono font-medium">{p.size_gb != null ? fmtNum(p.size_gb, 1) : '—'}<span className="text-xs ml-1" style={{ color: c.textTertiary }}>GB</span></span><span className="text-[11px] mono" style={{ color: c.textTertiary }}>{share != null ? fmtNum(share * 100, 1) + '% of PDB data' : ''}</span></div>
      <div className="h-1.5 rounded-full mt-1.5 overflow-hidden" style={{ backgroundColor: c.raised }}><span className="block h-full rounded-full" style={{ width: (share != null ? Math.max(2, share * 100) : 0) + '%', backgroundColor: seqFill(c, 0.35 + 0.5 * (share || 0)), transition: 'width 700ms cubic-bezier(.2,.8,.2,1)' }} /></div>
      <div className="text-[11px] mt-3 flex items-center justify-between gap-2" style={{ color: c.textTertiary }}><span className="truncate">{p.open_since ? 'open since ' + fmtSince(p.open_since) : 'not open'}</span>{p.recovery_status && <span className="mono">{p.recovery_status}</span>}</div>
    </div>
  );
}
export function PdbsTab({ c, pdbs, loading, onOpenPdb, cdbSizeGb, onMap }) {
  const list = (pdbs || []).filter((p) => !p.is_seed);
  const seed = (pdbs || []).find((p) => p.is_seed);
  if (loading && !pdbs) return <LiveSpinner c={c} label="Reading the PDBs…" />;
  if (!list.length) return <SectionCard c={c}><EmptyState c={c} title="No pluggable databases" subtitle="This container database has no PDBs yet. A PDB created later appears here on the next database poll (about 20 s)." /></SectionCard>;
  const totalGb = list.reduce((a, p) => a + (Number(p.size_gb) || 0), 0);
  const open = list.filter((p) => String(p.open_mode || '').startsWith('READ')).length;
  const chart = list.filter((p) => p.size_gb != null).map((p) => ({ name: p.name, gb: Number(p.size_gb) }));
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="PDBs" value={list.length} sub={seed ? 'plus PDB$SEED (template)' : ''} />
        <KpiTile c={c} label="Open" value={`${open} / ${list.length}`} sub={open < list.length ? `${list.length - open} not open` : 'all open'} tone={open < list.length ? 'warn' : undefined} />
        <KpiTile c={c} label="PDB data" value={fmtNum(totalGb, 1) + ' GB'} sub="sum of the PDBs" />
        <KpiTile c={c} label="Whole CDB" value={cdbSizeGb != null ? fmtNum(cdbSizeGb, 1) + ' GB' : '—'} sub="root + PDBs + seed" />
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {[...list].sort((x, y) => (Number(y.size_gb) || 0) - (Number(x.size_gb) || 0)).map((p) => <PdbCard key={p.name} c={c} p={p} totalGb={totalGb} onOpenPdb={onOpenPdb} onMap={onMap} />)}
      </div>
      {seed && <p className="text-[11px]" style={{ color: c.textTertiary }}>PDB$SEED ({seed.size_gb != null ? fmtNum(seed.size_gb, 2) + ' GB' : '—'}) is Oracle's template and is not listed. Cards are sorted by size; click one to open that PDB.</p>}
    </div>
  );
}
