// features/database/tabs/InstanceTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { CAT_HUES, hexToRgba } from '../../../design/tokens';
import { fmtB, fmtNum } from '../../../lib/format';
import { useState } from 'react';
import { KpiTile, LiveEmpty, LiveErr, LiveSpinner, WarnNote } from '../../../design/components/core';
import { SectionCard } from '../../../design/components/card';
import { DataTable } from '../../../design/components/DataTable';
import { MapHeaderButton, StaticMapModal, instanceMemoryTree } from '../../maps/relations';
import { FindingList } from '../shared';

// ---- Instance: what the planned memory takes out of the server's RAM, against the resize procedure's limits ----
export function MemPlanBar({ c, sga, pga, rc }) {
  const ram = Number(rc.ram_bytes) || 0; if (!ram) return null;
  const s = Number(sga.max || sga.target) || 0, g = Number(pga.target) || 0; const hues = CAT_HUES(c);
  const pct = (b) => Math.min(100, (b / ram) * 100); const tone = rc.level === 'crit' ? c.crit : rc.level === 'warn' ? c.warn : null;
  return (
    <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>Server RAM plan</span><span className="text-[11px] mono" style={{ color: tone || c.textSecondary }}>{rc.pct != null ? rc.pct + '% planned' : ''} · {fmtB(ram)} RAM</span></div>
      <div className="relative flex h-3 rounded-full overflow-hidden mt-3" style={{ backgroundColor: c.raised }}>
        <span data-tip={`SGA ${fmtB(s)}`} style={{ width: pct(s) + '%', backgroundColor: hues[1] }} /><span data-tip={`PGA target ${fmtB(g)}`} style={{ width: pct(g) + '%', backgroundColor: hues[0] }} />
        {[rc.warn_pct, rc.crit_pct].filter((x) => x != null).map((x, i) => <span key={i} className="absolute inset-y-0" style={{ left: x + '%', width: 1.5, backgroundColor: i ? c.crit : c.warn }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5 text-[11px]" style={{ color: c.textSecondary }}>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[1] }} />SGA <span className="mono">{fmtB(s)}</span></span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[0] }} />PGA target <span className="mono">{fmtB(g)}</span></span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: c.raised, boxShadow: `inset 0 0 0 1px ${c.hairline}` }} />left for the OS</span>
        {rc.warn_pct != null && <span className="ml-auto" style={{ color: c.textTertiary }}>ticks: warn {rc.warn_pct}% · crit {rc.crit_pct}%</span>}
      </div>
    </div>
  );
}
export function SgaComposition({ c, breakdown }) {
  const list = (breakdown || []).filter((b) => Number(b.bytes) > 0).sort((a, b) => b.bytes - a.bytes); const tot = list.reduce((a, b) => a + Number(b.bytes), 0); const hues = CAT_HUES(c);
  if (!list.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No breakdown returned.</p>;
  return (
    <div className="p-5 flex flex-col gap-4">
      <div className="flex h-4 rounded-lg overflow-hidden gap-[2px]">{list.map((b, i) => <span key={b.label} data-tip={`${b.label} · ${fmtB(b.bytes)}`} style={{ flexGrow: Number(b.bytes), flexBasis: 0, minWidth: 3, backgroundColor: i < hues.length ? hues[i] : c.hairline }} />)}</div>
      <div className="flex flex-col gap-1.5">{list.map((b, i) => (
        <div key={b.label} className="flex items-center gap-2 text-xs"><span className="inline-block rounded-sm shrink-0" style={{ width: 9, height: 9, backgroundColor: i < hues.length ? hues[i] : c.hairline }} /><span style={{ color: c.textSecondary }}>{b.label}</span><span className="ml-auto mono">{fmtB(b.bytes)}</span><span className="mono w-12 text-right" style={{ color: c.textTertiary }}>{fmtNum((b.bytes / tot) * 100, 1)}%</span></div>))}</div>
    </div>
  );
}
export function InstanceTab({ c, data, loading, error, onRefresh }) {
  const [mem, setMem] = useState(false);       // 28: memory map
  if (loading && !data) return <LiveSpinner c={c} label="Reading the instance…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No instance data" subtitle="Nothing returned by the agent yet." />;
  const { sga = {}, pga = {}, os: osr = {}, ram_check: rc = {} } = data;
  const modeName = { AMM: 'Automatic Memory Management (MEMORY_TARGET)', ASMM: 'Automatic Shared Memory Management (SGA_TARGET)', MANUAL: 'Manual memory sizing' }[data.mode] || data.mode;
  const tone = rc.level === 'crit' ? 'crit' : rc.level === 'warn' ? 'warn' : rc.level === 'ok' ? 'ok' : undefined;
  const findings = [];
  if (rc.level === 'crit' || rc.level === 'warn') findings.push({ level: rc.level, msg: `Planned database memory is ${fmtB(rc.planned_bytes)} — ${rc.pct}% of the server's ${fmtB(rc.ram_bytes)} RAM (resize procedure limits: warn above ${rc.warn_pct}%, critical above ${rc.crit_pct}%).` });
  if (pga.limit_ratio != null && pga.limit_ratio < 2) findings.push({ level: 'warn', msg: `PGA_AGGREGATE_LIMIT is only ${pga.limit_ratio}× the PGA target; the resize procedure keeps it at 2× so sessions are not killed under normal peaks.` });
  if (pga.over_allocations > 0) findings.push({ level: 'warn', msg: `PGA over-allocation count is ${pga.over_allocations}: the instance has needed more PGA than its target.` });
  const axis = { fill: c.textTertiary, fontSize: 10 }; const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 12, color: c.textPrimary };
  const chart = (sga.breakdown || []).map((b) => ({ name: b.label, gb: Math.round((b.bytes / 1073741824) * 100) / 100, bytes: b.bytes }));
  const th = 'text-left font-normal px-4 py-2 text-xs'; const kv = (l, v, hint) => (<div key={l} className="flex items-baseline justify-between py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs" style={{ color: c.textTertiary }}>{l}</span><span className="text-xs mono" data-tip={hint}>{v}</span></div>);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2"><span className="text-xs" style={{ color: c.textTertiary }}>Instance <span className="mono">{data.instance && data.instance.name}</span> · {modeName} · read-only view (resizing is a separate action)</span>
        <span className="ml-auto"><MapHeaderButton c={c} onClick={() => setMem(true)} label="Memory map" /></span>
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button></div>
      <WarnNote c={c} list={data.warnings} /><FindingList c={c} list={findings} />
      {mem && <StaticMapModal c={c} title="Instance memory" root={instanceMemoryTree(data)} note="Read-only. SGA components, PGA and the planned share of server RAM, from this tab's own data." onClose={() => setMem(false)} />}
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="SGA in use / ceiling" value={fmtB(sga.in_use)} sub={`of ${fmtB(sga.max)} · target ${fmtB(sga.target)}`} />
        <KpiTile c={c} label="PGA in use / target" value={fmtB(pga.in_use)} sub={`of ${fmtB(pga.target)} · allocated ${fmtB(pga.allocated)}`} />
        <KpiTile c={c} label="Planned vs server RAM" value={rc.pct != null ? rc.pct + '%' : '—'} sub={`${fmtB(rc.planned_bytes)} of ${fmtB(rc.ram_bytes)}`} tone={tone} />
        <KpiTile c={c} label="PGA cache hit" value={pga.cache_hit_pct != null ? pga.cache_hit_pct + '%' : '—'} sub={`${fmtNum(pga.processes, 0)} processes`} tone={pga.cache_hit_pct != null && pga.cache_hit_pct < 90 ? 'warn' : undefined} />
      </div>
      <MemPlanBar c={c} sga={sga} pga={pga} rc={rc} />
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="SGA breakdown">
          <SgaComposition c={c} breakdown={sga.breakdown} />
        </SectionCard>
        <SectionCard c={c} title="PGA and host">
          <div className="p-4">
            {kv('PGA target', fmtB(pga.target))}{kv('PGA limit', pga.limit != null ? fmtB(pga.limit) + (pga.limit_ratio ? ` (${pga.limit_ratio}× target)` : '') : '—')}{kv('In use', fmtB(pga.in_use))}{kv('Allocated', fmtB(pga.allocated))}
            {kv('Highest allocated', fmtB(pga.max_allocated), 'since instance start')}{kv('Freeable', fmtB(pga.freeable))}{kv('Over-allocations', fmtNum(pga.over_allocations, 0))}
            {kv('Server RAM', fmtB(osr.ram_bytes))}{kv('Server free RAM', fmtB(osr.free_bytes))}{kv('CPUs', fmtNum(osr.cpus, 0))}
          </div>
        </SectionCard>
      </div>
      <SectionCard c={c} title="SGA components (automatic resizing)">
        <div className="tbl-scroll"><DataTable c={c} rows={sga.components || []} rowKey={(r) => r.component} empty="No components." thClass="px-4 py-2" cols={[{ key: 'component', label: 'Component' }, { key: 'current', label: 'Current', type: 'num' }, { key: 'min', label: 'Min', type: 'num' }, { key: 'max', label: 'Max', type: 'num' }, { key: 'ops', label: 'Resizes', type: 'num' }, { key: 'last_op', label: 'Last operation' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2">{r.component}</td><td className="px-4 py-2 mono text-right text-xs">{fmtB(r.current)}</td><td className="px-4 py-2 mono text-right text-xs" style={{ color: c.textSecondary }}>{fmtB(r.min)}</td><td className="px-4 py-2 mono text-right text-xs" style={{ color: c.textSecondary }}>{fmtB(r.max)}</td><td className="px-4 py-2 mono text-right text-xs">{fmtNum(r.ops, 0)}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.last_op ? r.last_op + (r.last_mode ? ' (' + r.last_mode.toLowerCase() + ')' : '') : '—'}</td></tr>)} /></div>
      </SectionCard>
      <SectionCard c={c} title="Memory parameters">
        <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Parameter', 'Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{['sga_target', 'sga_max_size', 'pga_aggregate_target', 'pga_aggregate_limit', 'memory_target', 'memory_max_target', 'db_cache_size', 'shared_pool_size', 'large_pool_size', 'java_pool_size', 'log_buffer', 'use_large_pages'].filter((k) => data.params && data.params[k] !== undefined).map((k) => {
            const v = data.params[k]; return (<tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{k}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{typeof v === 'number' && v > 1048576 ? `${fmtB(v)}  (${v.toLocaleString()})` : String(v)}</td></tr>); })}</tbody></table>
      </SectionCard>
    </div>
  );
}
