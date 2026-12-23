// features/database/tabs/TablespacesTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { CAT_HUES, hexToRgba, riskTone, seqFill } from '../../../design/tokens';
import { fmtDate, fmtDur, fmtNum } from '../../../lib/format';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Bar1, Collapse, KpiTile, LiveEmpty, LiveErr, LiveSpinner, TabSearch, WarnNote } from '../../../design/components/core';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { SectionCard } from '../../../design/components/card';
import { MapButton, REL_IDENT } from '../../maps/relations';

// ---- Tablespaces: "fuel gauge" — used on the sequential scale, allocated-but-free lighter, autoextend headroom hatched, 85/95 ticks ----
export function TsGauge({ c, t }) {
  const max = Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0) || 1;
  const usedP = Math.min(100, ((Number(t.used_gb) || 0) / max) * 100), allocP = Math.min(100, ((Number(t.allocated_gb) || 0) / max) * 100);
  const risk = t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used; const tone = riskTone(c, Number(risk) || 0);
  return (
    <div className="relative h-2.5 rounded-full overflow-hidden" data-tip={`${fmtNum(t.used_gb, 2)} GB used · ${fmtNum(t.allocated_gb, 2)} GB allocated · can grow to ${fmtNum(max, 2)} GB`}
      style={{ backgroundColor: c.raised, backgroundImage: `repeating-linear-gradient(135deg, ${hexToRgba(c.textTertiary, 0.14)} 0 3px, transparent 3px 7px)` }}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: allocP + '%', backgroundColor: c.hairline }} />
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: usedP + '%', backgroundColor: tone || seqFill(c, 0.35 + 0.5 * Math.min(1, (Number(risk) || 0) / 85)), transition: 'width 700ms cubic-bezier(.2,.8,.2,1)' }} />
      {[85, 95].map((p) => <span key={p} className="absolute inset-y-0" style={{ left: p + '%', width: 1.5, backgroundColor: hexToRgba(p === 95 ? c.crit : c.warn, 0.75) }} />)}
    </div>
  );
}
// UNDO split (agent >= 1.20.0): ACTIVE (in-flight transactions) + UNEXPIRED (kept for UNDO_RETENTION) = used; EXPIRED = reusable.
export function UndoSplit({ c, u }) {
  if (!u) return null;
  const a = Number(u.active_gb) || 0, un = Number(u.unexpired_gb) || 0, ex = Number(u.expired_gb) || 0, tot = a + un + ex;
  const hues = CAT_HUES(c);
  const parts = [['Active', a, hues[1], 'in-flight transactions'], ['Unexpired', un, hues[3], 'kept for read consistency / flashback (UNDO_RETENTION)'], ['Expired', ex, c.hairline, 'reusable at once']];
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>Undo extents (DBA_UNDO_EXTENTS)</span>
        <span className="mono" style={{ color: c.textTertiary }}>{u.retention_s != null && <>retention {fmtDur(u.retention_s)}</>}{u.tuned_retention_s != null && <> · tuned {fmtDur(u.tuned_retention_s)}</>}</span></div>
      {tot > 0 && <div className="flex gap-[2px] h-2 rounded-full overflow-hidden">{parts.map(([l, v, col]) => v > 0 && <span key={l} data-tip={`${l}: ${fmtNum(v, 2)} GB`} style={{ flexGrow: v, flexBasis: 0, backgroundColor: col }} />)}</div>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5">{parts.map(([l, v, col, d]) => <span key={l} className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: c.textSecondary }} data-tip={d}><span className="inline-block rounded-sm" style={{ width: 7, height: 7, backgroundColor: col }} />{l}<span className="mono" style={{ color: c.textTertiary }}>{fmtNum(v, 2)} GB</span></span>)}</div>
    </div>);
}
export function TsFiles({ c, t }) {
  return (<><UndoSplit c={c} u={t.undo} />{(t.datafiles || []).length ? (
    <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
      {['File #', 'Path', 'Size GB', 'Max GB', 'Free GB', 'Autoextend', 'Next (MB)', 'Status'].map((h, i) => <th key={h} className={'font-normal py-1 ' + (i >= 2 && i <= 4 || i === 6 ? 'text-right' : 'text-left')}>{h}</th>)}
    </tr></thead><tbody>{t.datafiles.map((f) => (
      <tr key={f.file_id} style={{ borderTop: `1px solid ${c.hairline}` }}>
        <td className="py-1.5 mono" style={{ color: c.textTertiary }}>{f.file_id}</td>
        <td className="py-1.5 mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</td>
        <td className="py-1.5 text-right mono">{fmtNum(f.size_gb, 2)}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.max_gb, 2)}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.free_gb, 2)}</td>
        <td className="py-1.5" style={{ color: f.autoextensible ? c.textSecondary : c.warn }}>{f.autoextensible ? 'Yes' : 'No'}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.next_mb, 0)}</td>
        <td className="py-1.5"><span className="mono">{f.status}</span></td>
      </tr>))}</tbody></table>
  ) : <p className="text-xs" style={{ color: c.textTertiary }}>No datafile detail returned.</p>}</>);
}
export function TsGaugeList({ c, rows, cap, open, toggle, onMap }) {
  const riskOf = (t) => (t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used) || 0;
  const sorted = [...rows].sort((a, b) => riskOf(b) - riskOf(a));
  if (!sorted.length) return <p className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No tablespace matches.</p>;
  return (
    <div className="flex flex-col">
      {sorted.map((t) => { const risk = riskOf(t); const tone = riskTone(c, risk); const cp = cap[t.ts_name.toUpperCase()] || null; const isOpen = open.has(t.ts_name); const full = cp && cp.predicted_full_date;
        const soon = full ? (new Date(String(full).slice(0, 10)) - Date.now()) / 86400000 : null;
        return (<div key={t.ts_name} style={{ borderTop: `1px solid ${c.hairline}` }}>
          <div role="button" tabIndex={0} onClick={() => toggle(t.ts_name)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(t.ts_name); } }} aria-expanded={isOpen}
            className="focusable row-hover cursor-pointer grid items-center gap-4 px-5 py-3" style={{ gridTemplateColumns: '16px minmax(190px, 1.3fr) minmax(160px, 2fr) 72px minmax(120px, 0.9fr) minmax(110px, auto)' }}>
            <ChevronRight size={13} className={'chev' + (isOpen ? ' open' : '')} style={{ color: c.textTertiary }} />
            <div className="min-w-0"><div className="flex items-center gap-1.5 min-w-0"><span className="mono text-[13px] truncate">{t.ts_name}</span>{onMap && <MapButton c={c} onClick={() => onMap(t)} disabled={!REL_IDENT.test(t.ts_name || '')} />}</div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] whitespace-nowrap overflow-hidden" style={{ color: c.textTertiary }}><span>{t.kind || t.contents}</span>{t.autoextensible_status && <span>· autoextend {String(t.autoextensible_status).toLowerCase()}</span>}{t.non_extensible_files > 0 && <span style={{ color: c.warn }}>· {t.non_extensible_files} fixed file{t.non_extensible_files === 1 ? '' : 's'}</span>}{t.undo && Number(t.undo.expired_gb) > 0 && <span data-tip="Expired undo is reused by Oracle at once, so it is not counted as used.">· {fmtNum(t.undo.expired_gb, 1)} GB expired (reusable)</span>}{Number(t.recyclebin_gb) > 0 && <span data-tip={`${t.recyclebin_objects || 0} dropped object(s) in the recycle bin. Counted as used; freed by PURGE or when space runs short.`}>· {fmtNum(t.recyclebin_gb, 2)} GB in recycle bin</span>}</div></div>
            <TsGauge c={c} t={t} />
            <span className="mono text-[17px] font-medium text-right" style={{ color: tone || c.textPrimary }}>{risk >= 80 && risk < 100 ? Number(risk).toFixed(1) : fmtNum(risk, 0)}%</span>
            <span className="mono text-xs text-right" style={{ color: c.textSecondary }}>{fmtNum(t.used_gb, 1)} <span style={{ color: c.textTertiary }}>/ {fmtNum(Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0), 1)} GB</span></span>
            <span className="text-right">{full ? <span className="inline-flex text-[11px] mono px-2 py-0.5 rounded-md whitespace-nowrap" data-tip={cp.growth_pct_per_day != null ? `growing ${fmtNum(cp.growth_pct_per_day, 2)}% per day` : ''} style={{ backgroundColor: hexToRgba(soon != null && soon < 30 ? c.crit : soon != null && soon < 90 ? c.warn : c.textTertiary, 0.12), color: soon != null && soon < 30 ? c.crit : soon != null && soon < 90 ? c.warn : c.textSecondary }}>full {fmtDate(String(full).slice(0, 10))}</span> : <span className="text-[11px]" style={{ color: c.textTertiary }}>{cp && cp.growth_pct_per_day != null ? `+${fmtNum(cp.growth_pct_per_day, 2)}%/day` : 'no trend yet'}</span>}</span>
          </div>
          <Collapse open={isOpen}><div className="px-6 pb-4 pt-1" style={{ backgroundColor: c.raised }}><TsFiles c={c} t={t} /></div></Collapse>
        </div>); })}
    </div>
  );
}
export function TablespacesTab({ c, dbId, noCapacity, data, loading, error, onRefresh, tick, onMap }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(() => new Set()); const [cap, setCap] = useState({});
  const [view, setViewRaw] = useState(() => { try { return localStorage.getItem('dbops_ts_view') || 'gauge'; } catch (_e) { return 'gauge'; } });
  const setView = (v) => { try { localStorage.setItem('dbops_ts_view', v); } catch (_e) {} setViewRaw(v); };
  useEffect(() => {
    if (noCapacity) { setCap({}); return undefined; }     // growth history is collected at CDB level only
    let live = true;
    api('/api/capacity/tablespaces?database_id=' + dbId).then((d) => {
      if (!live) return; const m = {};
      (d.tablespaces || []).forEach((r) => { m[(r.tablespace_name || '').toUpperCase()] = r; });
      setCap(m);
    }).catch(() => { if (live) setCap({}); });
    return () => { live = false; };
  }, [dbId, tick, noCapacity]);
  if (loading && !data) return <LiveSpinner c={c} label="Reading the tablespaces…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  const all = (data && data.tablespaces) || [];
  if (!all.length) return <LiveEmpty c={c} title="No tablespaces" subtitle="The agent returned no tablespaces for this database." />;
  const rows = all.filter((t) => !q || t.ts_name.toLowerCase().includes(q.toLowerCase()));
  const toggle = (n) => setOpen((o) => { const x = new Set(o); x.has(n) ? x.delete(n) : x.add(n); return x; });
  const totals = all.reduce((a, t) => ({ alloc: a.alloc + (t.allocated_gb || 0), used: a.used + (t.used_gb || 0) }), { alloc: 0, used: 0 });
  const riskOf = (t) => (t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used) || 0;
  const maxTot = all.reduce((a, t) => a + Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0), 0);
  const atRisk = all.filter((t) => riskOf(t) >= 85); const critN = all.filter((t) => riskOf(t) >= 95).length;
  const fullest = [...all].sort((a, b) => riskOf(b) - riskOf(a))[0];
  const soonest = Object.values(cap).filter((x) => x && x.predicted_full_date).sort((a, b) => String(a.predicted_full_date).localeCompare(String(b.predicted_full_date)))[0];
  const viewToggle = (<div className="flex gap-0.5 rounded-lg p-0.5" role="group" aria-label="View" style={{ backgroundColor: c.raised }}>{[['gauge', 'Gauges'], ['table', 'Table']].map(([k, l]) => <button key={k} onClick={() => setView(k)} aria-pressed={view === k} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: view === k ? c.surface : 'transparent', color: view === k ? c.textPrimary : c.textTertiary, boxShadow: view === k ? c.shadow : 'none' }}>{l}</button>)}</div>);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data && data.warnings} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Used of what it can grow to" value={maxTot ? fmtNum((totals.used / maxTot) * 100, 0) + '%' : '—'} sub={`${fmtNum(totals.used, 1)} of ${fmtNum(maxTot, 1)} GB · ${fmtNum(totals.alloc, 1)} GB allocated`} />
        <KpiTile c={c} label="At risk (≥ 85 %)" value={atRisk.length} sub={atRisk.length ? atRisk.slice(0, 3).map((t) => t.ts_name).join(', ') + (atRisk.length > 3 ? '…' : '') : 'none near their limit'} tone={critN ? 'crit' : atRisk.length ? 'warn' : undefined} />
        <KpiTile c={c} label="Fullest" value={fullest ? fmtNum(riskOf(fullest), 0) + '%' : '—'} sub={fullest ? fullest.ts_name : ''} tone={fullest && riskOf(fullest) >= 95 ? 'crit' : fullest && riskOf(fullest) >= 85 ? 'warn' : undefined} />
        <KpiTile c={c} label="Soonest full" value={soonest ? fmtDate(String(soonest.predicted_full_date).slice(0, 10)) : '—'} sub={soonest ? soonest.tablespace_name : noCapacity ? 'trend is tracked at CDB level' : 'needs a few days of history'} />
      </div>
      <SectionCard c={c} source="Read live by the agent (read_tablespaces): DBA_DATA_FILES + DBA_FREE_SPACE. Used = allocated − free; % = used ÷ what it can grow to (autoextend files: GREATEST(MAXBYTES, BYTES)). UNDO: used = ACTIVE + UNEXPIRED extents (DBA_UNDO_EXTENTS); expired undo is reusable. Temp: DBA_TEMP_FREE_SPACE. Growth and 'full' dates: the collector's daily history."
        title={`Tablespaces (${rows.length}${rows.length !== all.length ? ' of ' + all.length : ''}) · ${fmtNum(totals.used)} / ${fmtNum(totals.alloc)} GB used`}
        action={<TabSearch c={c} value={q} onChange={setQ} placeholder="Filter tablespaces…" right={<div className="flex items-center gap-2">{viewToggle}<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button></div>} />}>
        {view === 'gauge' ? <TsGaugeList c={c} rows={rows} cap={cap} open={open} toggle={toggle} onMap={onMap} /> : (<div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
              <th className={th} style={{ width: 28 }}></th><th className={th}>Name</th><th className={th}>Type</th>
              <th className={th} style={{ minWidth: 170 }}>Used (of max)</th>
              <th className={th + ' text-right'}>Allocated GB</th><th className={th + ' text-right'}>Used GB</th><th className={th + ' text-right'}>Free (alloc.) GB</th>
              <th className={th + ' text-right'}>Max ext. GB</th><th className={th + ' text-right'}>Free ext. GB</th>
              <th className={th + ' text-right'}>% used</th><th className={th + ' text-right'}>% free</th>
              <th className={th}>Autoext.</th><th className={th + ' text-right'}>Non-ext.</th>
              <th className={th + ' text-right'} data-tip="Trend over the last 7+ days of history">Growth %/day</th><th className={th}>Full in</th>
            </tr></thead>
            <tbody>{rows.flatMap((t) => {
              const isOpen = open.has(t.ts_name); const cp = cap[t.ts_name.toUpperCase()] || null;
              const risk = t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used;
              const growth = cp ? cp.growth_pct_per_day : null;
              const full = cp ? cp.predicted_full_date : null;
              const out = [(
                <tr key={t.ts_name} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => toggle(t.ts_name)}>
                  <td className="px-4 py-2.5">{isOpen ? <ChevronDown size={13} style={{ color: c.textTertiary }} /> : <ChevronRight size={13} style={{ color: c.textTertiary }} />}</td>
                  <td className="px-4 py-2.5 mono">{t.ts_name}{onMap && <MapButton c={c} onClick={() => onMap(t)} disabled={!REL_IDENT.test(t.ts_name || '')} />}</td>
                  <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{t.kind || t.contents}</td>
                  <td className="px-4 py-2.5"><div className="flex items-center gap-2"><span className="mono text-xs w-12">{risk == null ? '—' : fmtNum(risk) + '%'}</span><div className="flex-1"><Bar1 pct={risk || 0} c={c} /></div></div></td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.allocated_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono">{fmtNum(t.used_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.free_allocated_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.max_extendable_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.free_extendable_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.pct_used, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.pct_free, 2)}</td>
                  <td className="px-4 py-2.5" style={{ color: c.textSecondary }}>{t.autoextensible_status}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: t.non_extensible_files > 0 ? c.warn : c.textSecondary }}>{t.non_extensible_files}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{growth == null ? '—' : fmtNum(growth, 2) + '%'}</td>
                  <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{full ? String(full).slice(0, 10) : '—'}</td>
                </tr>)];
              if (isOpen) out.push((
                <tr key={t.ts_name + '-d'} style={{ backgroundColor: c.raised }}><td colSpan={15} className="px-6 py-3">
                  <UndoSplit c={c} u={t.undo} />
                  {(t.datafiles || []).length ? (
                    <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
                      {['File #', 'Path', 'Size GB', 'Max GB', 'Free GB', 'Autoextend', 'Next (MB)', 'Status'].map((h, i) => <th key={h} className={'font-normal py-1 ' + (i >= 2 && i <= 4 || i === 6 ? 'text-right' : 'text-left')}>{h}</th>)}
                    </tr></thead><tbody>{t.datafiles.map((f) => (
                      <tr key={f.file_id} style={{ borderTop: `1px solid ${c.hairline}` }}>
                        <td className="py-1.5 mono" style={{ color: c.textTertiary }}>{f.file_id}</td>
                        <td className="py-1.5 mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</td>
                        <td className="py-1.5 text-right mono">{fmtNum(f.size_gb, 2)}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.max_gb, 2)}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.free_gb, 2)}</td>
                        <td className="py-1.5" style={{ color: f.autoextensible ? c.textSecondary : c.warn }}>{f.autoextensible ? 'Yes' : 'No'}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.next_mb, 0)}</td>
                        <td className="py-1.5"><span className="mono">{f.status}</span></td>
                      </tr>))}</tbody></table>
                  ) : <p className="text-xs" style={{ color: c.textTertiary }}>No datafile detail returned.</p>}
                </td></tr>));
              return out;
            })}
              {rows.length === 0 && <tr><td colSpan={15} className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No tablespace matches "{q}".</td></tr>}
            </tbody>
          </table>
        </div>)}
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Gauges: solid = used, lighter = allocated but free, hatched = what autoextend can still add; ticks at 85 % and 95 % are the alert thresholds. "Used (of max)" is measured against what the tablespace can grow to, which is the real exhaustion risk for autoextend files; "% used" is against what is allocated now. Growth and "Full in" appear once enough history has been collected.</p>
    </div>
  );
}
