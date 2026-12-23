// features/atp/AtpPackView.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { SectionCard } from '../../design/components/card';
import { hexToRgba, seqFill } from '../../design/tokens';
import { fmtDateTime, fmtNum } from '../../lib/format';
import { Donut } from '../../design/components/charts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { LiveSpinner } from '../../design/components/core';
import { DataTable } from '../../design/components/DataTable';

// ===========================================================================
// ATP RESOURCES / ANALYSIS (Batch 31 / F-2b). Fixed, named SELECT-only checks run on the ATP by the hub; nothing here can run SQL.
// SAFETY: manual only. A tab opening runs NOTHING (the tab bar steps on mouse-wheel, so an automatic query would fire by accident) —
// "Run checks" / "Refresh" is the only trigger, and the last result is remembered for this browser session so coming back to the tab is free.
// Empty is a valid answer: a view the ATP user cannot read yet shows "pending grants" and fills in by itself once the grant arrives.
// ===========================================================================
export const PACK_CACHE = new Map();     // `${dbId}:${pack}` -> last response (browser session only)
export const PACK_COPY = {
  resources: { title: 'Resources & limits', blurb: 'ECPU auto-scaling, throttling, consumer groups, memory, storage quota, client errors and automatic indexing — read from the ATP database, SELECT-only.',
    planned: ['Change ECPU / auto-scale limit (OCI)', 'Kill a runaway session'] },
  analysis: { title: 'Optimization candidates', blurb: 'Sequences close to their maximum, tables without a primary key and space that could be reclaimed. Empty is good news here.',
    planned: ['Rebuild an index', 'Shrink space on a table', 'Extend a sequence'] },
};
export const PACK_KIND_NOTE = { privilege: 'No data yet — pending grants', unsupported: 'Not available on this database version', timeout: 'Stopped — took too long', skipped: 'Skipped this round' };
export function packPretty(k) { return String(k).replace(/_/g, ' ').replace(/\bpct\b/i, '%').replace(/\bgb\b/i, 'GB').replace(/\bmb\b/i, 'MB').replace(/\bcpus?\b/i, (m) => m.toUpperCase()).replace(/\bsec\b/i, 's').replace(/^./, (ch) => ch.toUpperCase()); }
export const PACK_DT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;
export function PackSection({ c, sec }) {
  const hasRows = sec.ok && sec.rows && sec.rows.length > 0;
  const cols = hasRows ? sec.columns.map((k, i) => ({ key: k, label: packPretty(k), type: sec.rows.some((r) => typeof r[i] === 'number') ? 'num' : undefined })) : [];
  const objs = hasRows ? sec.rows.map((r) => Object.fromEntries(sec.columns.map((k, i) => [k, r[i]]))) : [];
  const calm = !sec.ok && (sec.kind === 'privilege' || sec.kind === 'unsupported' || sec.kind === 'skipped');
  return (
    <SectionCard c={c} title={sec.title} action={sec.ok ? <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{hasRows ? `${sec.rows.length} row${sec.rows.length === 1 ? '' : 's'}${sec.truncated ? '+' : ''}` : 'empty'}</span> : null}>
      {sec.desc && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{sec.desc}</p>}
      {!sec.ok && (
        <div className="m-5 rounded-lg p-3 text-sm" style={{ backgroundColor: hexToRgba(calm ? c.info : c.warn, 0.08), border: `1px solid ${hexToRgba(calm ? c.info : c.warn, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: calm ? c.info : c.warn }}>{PACK_KIND_NOTE[sec.kind] || 'Could not run this check'}</p>
          {sec.message && <p className="mt-1 text-xs mono" style={{ color: c.textTertiary, wordBreak: 'break-word' }}>{sec.message}</p>}
        </div>
      )}
      {sec.ok && !hasRows && <p className="p-5 text-sm" style={{ color: c.textSecondary }}>{sec.empty || 'No rows.'}</p>}
      {hasRows && (
        <DataTable c={c} rows={objs} rowKey={(o, i) => i} empty="No rows." cols={cols}
          renderRow={(o, i) => (<tr key={i} className="transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
            {sec.columns.map((k) => { const v = o[k]; const isNum = typeof v === 'number';
              return (<td key={k} className={'px-5 py-2.5 text-xs ' + (isNum ? 'text-right mono' : 'mono')} style={{ color: isNum ? c.textPrimary : c.textSecondary, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} data-tip={v == null ? '' : String(v)}>
                {v == null || v === '' ? '—' : isNum ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : PACK_DT.test(String(v)) ? fmtDateTime(v) : String(v)}</td>); })}
          </tr>)} />
      )}
    </SectionCard>
  );
}
// ATP compute at a glance: CPU utilisation as a ring (lime scale, amber ≥ 80 %, rose ≥ 95 %), the auto-scale ceiling and throttling beside it
export function AtpCompute({ c, pdb, sessions }) {
  const u = pdb && pdb.cpu_util_pct != null ? Number(pdb.cpu_util_pct) : null; const tone = u == null ? null : u >= 95 ? c.crit : u >= 80 ? c.warn : null;
  const thr = pdb && pdb.cpu_throttle_wait_sec != null ? Number(pdb.cpu_throttle_wait_sec) : null;
  const fact = (l, v, sub, col) => (<div className="min-w-0"><p className="eyebrow" style={{ color: c.textTertiary }}>{l}</p><p className="text-[20px] mono font-medium mt-0.5" style={{ color: col || c.textPrimary }}>{v}</p>{sub && <p className="text-[11px]" style={{ color: c.textTertiary }}>{sub}</p>}</div>);
  return (
    <div className="rounded-xl px-5 py-4 flex items-center gap-8 flex-wrap fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <Donut c={c} size={124} thick={12} label={`CPU utilisation ${u == null ? 'unknown' : fmtNum(u, 0) + ' percent'}`} parts={u == null ? [] : [{ v: u, color: tone || seqFill(c, 0.85), label: 'used' }, { v: Math.max(0, 100 - u), color: 'transparent', label: 'idle' }]}>
        <span className="text-[22px] leading-none mono font-medium" style={{ color: tone || c.textPrimary }}>{u == null ? '—' : fmtNum(u, 0) + '%'}</span><span className="eyebrow mt-1" style={{ color: c.textTertiary }}>CPU</span>
      </Donut>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 flex-1 min-w-[280px]">
        {fact('Allocated CPUs', pdb && pdb.allocated_cpus != null ? fmtNum(pdb.allocated_cpus, 0) : '—', pdb && pdb.auto_scale_ceiling_pct != null ? `auto-scale ceiling ${fmtNum(pdb.auto_scale_ceiling_pct, 0)}%` : 'latest sample')}
        {fact('Throttle wait', thr == null ? '—' : fmtNum(thr, 2) + 's', 'CPU throttling by Resource Manager', thr > 0 ? c.warn : null)}
        {fact('Queued sessions', pdb && pdb.avg_queued_sessions != null ? fmtNum(pdb.avg_queued_sessions, 2) : '—', pdb && pdb.queued_px_stmts != null ? `${fmtNum(pdb.queued_px_stmts, 2)} queued PX stmts` : '', pdb && pdb.avg_queued_sessions > 0 ? c.warn : null)}
        {fact('User sessions', sessions ? fmtNum(sessions.total, 0) : '—', sessions ? `${fmtNum(sessions.active, 0)} active` : 'V$SESSION')}
      </div>
    </div>
  );
}
export function AtpPackView({ c, dbId, pack }) {
  const key = `${dbId}:${pack}`; const copy = PACK_COPY[pack] || PACK_COPY.resources;
  const [res, setRes] = useState(() => PACK_CACHE.get(key) || null); const [loading, setLoading] = useState(false); const [err, setErr] = useState('');
  const seq = useRef(0);
  const run = useCallback(async () => {
    const my = ++seq.current; setLoading(true); setErr('');
    try { const r = await api(`/api/atp/pack?database_id=${encodeURIComponent(dbId)}&pack=${encodeURIComponent(pack)}`); PACK_CACHE.set(key, r); if (my === seq.current) setRes(r); }
    catch (e) { if (my === seq.current) setErr(e.message); }
    if (my === seq.current) setLoading(false);
  }, [dbId, pack, key]);
  useEffect(() => () => { seq.current++; }, []);
  const d = res && res.data; const secs = (d && d.ok && d.sections) || [];
  const by = (id) => secs.find((x) => x.id === id);
  const first = (id) => { const sc = by(id); return sc && sc.ok && sc.rows && sc.rows[0] ? Object.fromEntries(sc.columns.map((k, i) => [k, sc.rows[0][i]])) : null; };
  const pdb = first('rsrc_pdb');
  const sessions = (() => { const sc = by('sess_by_cg'); if (!sc || !sc.ok) return null; const ti = sc.columns.indexOf('total_sessions'), ai = sc.columns.indexOf('active_sessions'); return { total: sc.rows.reduce((a, r) => a + (Number(r[ti]) || 0), 0), active: sc.rows.reduce((a, r) => a + (Number(r[ai]) || 0), 0) }; })();
  const pending = secs.filter((x) => x.pending_grants).length;
  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title={copy.title} action={<button onClick={run} disabled={loading} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: res ? c.raised : c.signal, color: res ? c.textPrimary : c.onSignal, opacity: loading ? 0.5 : 1 }}><RefreshMark size={13} busy={loading} />{res ? 'Refresh' : 'Run checks'}</button>}>
        <div className="p-5 flex flex-wrap items-center gap-3">
          <p className="text-xs flex-1" style={{ color: c.textTertiary, minWidth: 260 }}>{copy.blurb} Runs only when you press the button.</p>
          {d && d.queried_at && <span className="text-xs" style={{ color: c.textTertiary }}>Checked {fmtDateTime(d.queried_at)}{d.duration_ms != null ? ` · ${(d.duration_ms / 1000).toFixed(1)}s` : ''}</span>}
        </div>
      </SectionCard>
      {loading && <LiveSpinner c={c} label="Asking the ATP…" variant="table" />}
      {!loading && err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      {!loading && d && !d.ok && (
        <div className="rounded-lg p-4 text-sm" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: c.warn }}>Could not reach the ATP database</p>
          <p className="mt-1 text-xs mono" style={{ color: c.textTertiary, wordBreak: 'break-word' }}>{d.message}</p>
        </div>
      )}
      {!loading && d && d.ok && (<>
        {pack === 'resources' && (pdb || sessions) && (
          <AtpCompute c={c} pdb={pdb} sessions={sessions} />
        )}
        {pending > 0 && <p className="text-xs" style={{ color: c.info }}>{pending} of {secs.length} sections are waiting for grants — they fill in by themselves once the ATP user can read those views.</p>}
        {secs.map((sec) => <PackSection key={sec.id} c={c} sec={sec} />)}
      </>)}
      {!loading && !res && !err && <p className="text-sm text-center py-8" style={{ color: c.textTertiary }}>Press “Run checks” to read the current state from the ATP database.</p>}
      <SectionCard c={c} title="Actions (not available yet)">
        <div className="p-5 flex flex-wrap gap-2">
          {copy.planned.map((a) => <button key={a} disabled data-tip="Not executed in the proof of concept — read-only for now" aria-label="Not executed in the proof of concept — read-only for now" className="text-xs px-3 py-1.5 rounded-md cursor-not-allowed" style={{ backgroundColor: c.raised, color: c.textTertiary, border: `1px dashed ${c.hairline}`, opacity: 0.7 }}>{a}</button>)}
        </div>
        <p className="px-5 pb-4 text-[11px]" style={{ color: c.textTertiary }}>Change-type operations are shown, never executed, until they are built as named, audited actions.</p>
      </SectionCard>
    </div>
  );
}
