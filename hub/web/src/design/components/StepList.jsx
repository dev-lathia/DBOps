// design/components/StepList.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Step-by-step progress lists for multi-step actions.
import { AlertTriangle, CheckCircle2, Circle, MinusCircle, XCircle } from 'lucide-react';
import { Heartbeat } from './motion';
import { STEP_LABELS } from '../../lib/constants';

// ---- forms ----
export function StepIcon({ c, status }) {
  const sz = 16;
  if (status === 'running') return <Heartbeat size={sz - 3} label="Running" style={{ width: sz, justifyContent: 'center' }} />;   // Brand 3: the Heartbeat replaces the spinner
  if (status === 'ok') return <CheckCircle2 size={sz} style={{ color: c.ok }} />;
  if (status === 'warn') return <AlertTriangle size={sz} style={{ color: c.warn }} />;
  if (status === 'error') return <XCircle size={sz} style={{ color: c.crit }} />;
  if (status === 'skipped') return <MinusCircle size={sz} style={{ color: c.textTertiary }} />;
  return <Circle size={sz} style={{ color: c.hairline }} />;
}
export function StepList({ c, steps }) {
  return (
    <div className="flex flex-col">
      {steps.map((st, i) => (
        <div key={st.key + i} className="flex gap-3 py-2.5" style={{ borderTop: i === 0 ? 'none' : `1px solid ${c.hairline}`, opacity: st.status === 'pending' ? 0.5 : 1 }}>
          <div className="pt-0.5"><StepIcon c={c} status={st.status} /></div>
          <div className="min-w-0 flex-1">
            <p className="text-sm">{st.label || STEP_LABELS[st.key] || st.key}</p>
            {st.detail && <p className="text-[11px] mt-0.5" style={{ color: st.status === 'error' ? c.crit : st.status === 'warn' ? c.warn : c.textTertiary, wordBreak: 'break-word' }}>{st.detail}</p>}
          </div>
        </div>))}
    </div>
  );
}
export const fromBackend = (arr) => (arr || []).map((x) => ({ key: x.name, status: x.status, detail: x.detail }));
// ===========================================================================
// BATCH 20 — Archivelog + Redo tabs (auto-discovered from the database; actions are named, dry-run first)
// ===========================================================================
export function parseJobOut(j) {
  const raw = String((j && j.output) || ''); const cut = raw.indexOf('\n[error] ');
  const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
  try { const o = JSON.parse(body.split('\n').filter(Boolean).pop() || 'null'); if (o && Array.isArray(o.steps)) return o; } catch (_) { /* not our JSON */ }
  return null;
}
export function RedoStepList({ c, steps }) {
  const icon = (s) => (s === 'ok' ? <CheckCircle2 size={14} style={{ color: c.ok }} /> : s === 'warn' ? <AlertTriangle size={14} style={{ color: c.warn }} /> : <XCircle size={14} style={{ color: c.crit }} />);
  return (<div className="flex flex-col gap-1.5">{(steps || []).map((s, k) => (
    <div key={k} className="flex items-start gap-2 text-xs"><span className="mt-0.5 shrink-0">{icon(s.status)}</span>
      <span style={{ wordBreak: 'break-word' }}><span className="font-medium">{s.name}</span><span style={{ color: c.textSecondary }}> — {s.detail}</span></span></div>))}</div>);
}
