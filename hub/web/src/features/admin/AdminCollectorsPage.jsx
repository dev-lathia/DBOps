// features/admin/AdminCollectorsPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { useCallback, useEffect, useState } from 'react';
import { Toggle } from '../../design/components/core';
import { fmtDateTime } from '../../lib/format';
import { useToast } from '../../design/components/toast';
import { api } from '../../lib/api';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { Select } from '../../design/components/forms';

export const INTERVAL_PRESETS = [10, 15, 20, 30, 45, 60, 120, 300, 600, 900, 1800, 3600];
export const fmtInterval = (sec) => (sec < 60 ? sec + ' s' : sec % 3600 === 0 ? sec / 3600 + ' h' : sec % 60 === 0 ? sec / 60 + ' min' : sec + ' s');
export const PLANNED_COLLECTORS = [{ label: 'Data Guard lag', note: 'Not collected yet — arrives with Data Guard integration' }, { label: 'Backup status (RMAN)', note: 'Not collected yet — planned' }, { label: 'Alert log', note: 'Not collected yet — planned' }];
export function CollectorRow({ c, col, onSave }) {
  const preset = INTERVAL_PRESETS.includes(col.interval_seconds);
  const [mode, setMode] = useState(preset ? 'preset' : 'custom'); const [custom, setCustom] = useState(String(col.interval_seconds)); const [busy, setBusy] = useState(false);
  useEffect(() => { setCustom(String(col.interval_seconds)); setMode(INTERVAL_PRESETS.includes(col.interval_seconds) ? 'preset' : 'custom'); }, [col.interval_seconds]);
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const presets = INTERVAL_PRESETS.filter((v) => v >= col.min_seconds && v <= col.max_seconds);
  const customN = Number(custom); const customOk = Number.isInteger(customN) && customN >= col.min_seconds && customN <= col.max_seconds;
  async function save(patch) { setBusy(true); try { await onSave(col.key, { interval_seconds: col.interval_seconds, enabled: col.enabled, ...patch }); } finally { setBusy(false); } }
  const stale = col.total > 0 && col.reporting < col.total;
  return (
    <tr style={{ borderTop: `1px solid ${c.hairline}` }}>
      <td className="px-5 py-3"><p className="text-sm">{col.label}</p><p className="text-[11px] mt-0.5" style={{ color: c.textTertiary, maxWidth: 360 }}>{col.description}</p></td>
      <td className="px-5 py-3">
        <div className="flex items-center gap-2">
          <Select disabled={busy} value={mode === 'custom' ? 'custom' : String(col.interval_seconds)} onChange={(e) => { if (e.target.value === 'custom') setMode('custom'); else { setMode('preset'); save({ interval_seconds: Number(e.target.value) }); } }} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}>
            {presets.map((v) => <option key={v} value={v}>{fmtInterval(v)}</option>)}<option value="custom">Custom…</option>
          </Select>
          {mode === 'custom' && (<>
            <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9]/g, ''))} className="text-xs px-2 py-1.5 rounded-md mono" style={{ ...sel, width: 72, borderColor: customOk ? c.hairline : c.crit }} />
            <span className="text-[11px]" style={{ color: c.textTertiary }}>seconds</span>
            <button disabled={!customOk || busy || customN === col.interval_seconds} onClick={() => save({ interval_seconds: customN })} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !customOk || customN === col.interval_seconds ? 0.5 : 1 }}>Apply</button>
          </>)}
        </div>
        {mode === 'custom' && !customOk && <p className="text-[10px] mt-1" style={{ color: c.crit }}>Whole seconds, {col.min_seconds}–{col.max_seconds}.</p>}
      </td>
      <td className="px-5 py-3">{col.locked_on ? <span className="text-[11px]" style={{ color: c.textTertiary }} data-tip="OS telemetry is the agent heartbeat">always on</span> : <Toggle on={col.enabled} onClick={() => save({ enabled: !col.enabled })} c={c} />}</td>
      <td className="px-5 py-3 mono text-xs" style={{ color: c.textSecondary }}>{col.last_run ? fmtDateTime(col.last_run) : '—'}</td>
      <td className="px-5 py-3 mono text-xs" style={{ color: !col.enabled ? c.textTertiary : stale ? c.warn : c.ok }}>{col.total ? col.reporting + ' / ' + col.total : '—'}</td>
    </tr>
  );
}
export function AdminCollectorsPage({ c }) {
  const toast = useToast(); const [cols, setCols] = useState(null); const [err, setErr] = useState('');
  const load = useCallback(() => { api('/api/admin/collectors').then((d) => { setCols(d.collectors || []); setErr(''); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  async function save(key, body) {
    try { const d = await api('/api/admin/collectors/' + key, { method: 'PUT', body: JSON.stringify(body) }); setCols((cs) => cs.map((x) => (x.key === key ? d.collector : x))); toast.ok(d.collector.label + ': ' + fmtInterval(d.collector.interval_seconds) + (d.collector.enabled ? '' : ' (off)') + ' — agents pick it up within ~25 s'); }
    catch (e) { toast.err(e.message); }
  }
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title="Collectors" action={<button onClick={load} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>}>
        {!cols ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Loading…</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Collector', 'Runs every', 'Enabled', 'Last data', 'Servers reporting'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{cols.map((col) => <CollectorRow key={col.key} c={c} col={col} onSave={save} />)}</tbody></table>
        )}
        <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Applies to every server. Agents fetch the schedule on their next poll (about 25 s) — nothing to restart. "Servers reporting" counts servers heard from within three intervals.</p>
      </SectionCard>
      <SectionCard c={c} title="Not collected yet">
        <div>{PLANNED_COLLECTORS.map((p, i) => (<div key={p.label} className="flex items-center justify-between px-5 py-3" style={{ borderTop: i === 0 ? 'none' : `1px solid ${c.hairline}`, opacity: 0.6 }}><span className="text-sm">{p.label}</span><span className="text-xs" style={{ color: c.textTertiary }}>{p.note}</span></div>))}</div>
      </SectionCard>
    </div>
  );
}
