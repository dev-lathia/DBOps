// features/database/shared.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Small pieces several database tabs share: finding lists, the 24-hour cells, the log-table note, lag tones.
import { RefreshMark } from '../../design/components/motion';
import { fmtNum } from '../../lib/format';
import { useState } from 'react';
import { api } from '../../lib/api';
import { AlertTriangle, XCircle } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';

// ===========================================================================
// Batch 37 — per-tab designs, part 2 (design doc §13): Data Guard flow, backup RPO + run timeline, PDB cards,
// instance memory composition, availability. Same rules as Batch 36: status keeps its meaning, magnitude = lime scale,
// categories = CAT_HUES, motion only on live data (here: the Data Guard redo flow).
// ===========================================================================
export const fmtLagS = (s) => (s == null ? '—' : s < 60 ? Math.round(s) + 's' : s < 3600 ? Math.round(s / 60) + 'm' : fmtNum(s / 3600, 1) + 'h');
export const lagToneS = (s) => (s == null ? 'unknown' : s >= 900 ? 'crit' : s >= 300 ? 'warn' : 'ok');   // = the Data Guard thresholds (warn 5 m · crit 15 m)
export const worstTone = (...ts) => (ts.includes('crit') ? 'crit' : ts.includes('warn') ? 'warn' : ts.includes('ok') ? 'ok' : 'unknown');
export const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : c.textTertiary);
export function LogTableNote({ c, lt, tables, dbId, pdbId, canRun, onDone }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function redetect() {
    setBusy(true); setErr('');
    try { await api('/api/registry/databases/' + dbId + '/logtables/resolve', { method: 'POST', body: JSON.stringify(pdbId ? { pdb_id: Number(pdbId) } : {}) }); await onDone(); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="flex items-center gap-2 flex-wrap text-xs" style={{ color: c.textTertiary }}>
      {lt ? <span>Reading <span className="mono" style={{ color: c.textSecondary }}>{lt.owner}.{lt.table}</span> — the owner was discovered for this database, not assumed.</span> : <span>Log table not located on this database yet.</span>}
      {tables && tables.length > 0 && <span data-tip={tables.map((t) => t.kind + ': ' + (t.resolved ? t.owner : 'not found')).join('\n')} className="underline decoration-dotted">all log tables</span>}
      {canRun && <button onClick={redetect} disabled={busy} className="focusable flex items-center gap-1 px-2 py-1 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><RefreshMark size={11} />{busy ? 'Detecting…' : 'Re-detect'}</button>}
      {err && <span style={{ color: c.crit }}>{err}</span>}
    </div>
  );
}
export const hourCells = (rows, field) => (rows || []).map((r) => ({ label: String(r.hour).slice(11, 13), v: Number(r[field]) || 0 }));
export function FindingList({ c, list }) {
  if (!list || !list.length) return null;
  const tone = { crit: c.crit, warn: c.warn, info: c.textSecondary };
  return (<div className="flex flex-col gap-1.5">{list.map((f, k) => (
    <div key={k} className="flex items-start gap-2 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(tone[f.level] || c.textSecondary, 0.09), border: `1px solid ${hexToRgba(tone[f.level] || c.textSecondary, 0.3)}` }}>
      <span className="mt-0.5 shrink-0" style={{ color: tone[f.level] || c.textSecondary }}>{f.level === 'crit' ? <XCircle size={13} /> : <AlertTriangle size={13} />}</span><span style={{ color: c.textPrimary }}>{f.msg}</span></div>))}</div>);
}
