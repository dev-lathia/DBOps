// design/components/toast.jsx — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Toasts: useToast() and the host that renders them.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, X } from 'lucide-react';
import { hexToRgba } from '../tokens';

// ===========================================================================
// Toasts — one tiny notification system for the whole app (replaces alert()/inline flashes)
// ===========================================================================
export const ToastCtx = createContext(null);
export const NOOP_TOAST = { ok: () => {}, err: () => {}, info: () => {} };
export function useToast() { return useContext(ToastCtx) || NOOP_TOAST; }
export function ToastItem({ c, t, dismiss }) {
  const col = t.kind === 'err' ? c.crit : t.kind === 'ok' ? c.ok : c.signal;
  const Icon = t.kind === 'err' ? AlertTriangle : t.kind === 'ok' ? CheckCircle2 : Circle;
  const left = useRef(t.dur); const started = useRef(Date.now()); const timer = useRef(null); const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) { left.current -= Date.now() - started.current; clearTimeout(timer.current); return undefined; }
    started.current = Date.now(); timer.current = setTimeout(() => dismiss(t.id), Math.max(200, left.current));
    return () => clearTimeout(timer.current);
  }, [paused]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} className="relative overflow-hidden rounded-xl"
      style={{ width: 360, backgroundColor: c.surface, border: `1px solid ${hexToRgba(col, 0.35)}`, boxShadow: c.shadowPop, animation: 'toast-in 240ms cubic-bezier(.2,.8,.2,1)', wordBreak: 'break-word' }}>
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className="mt-0.5 shrink-0" style={{ color: col }}><Icon size={16} /></span>
        <div className="flex-1 min-w-0"><p className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: col }}>{t.kind === 'err' ? 'Error' : t.kind === 'ok' ? 'Done' : 'Notice'}</p><p className="text-xs mt-0.5" style={{ color: c.textPrimary, lineHeight: 1.45 }}>{t.msg}</p></div>
        <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="focusable shrink-0 p-1 rounded-md" style={{ color: c.textTertiary }}><X size={14} /></button>
      </div>
      <div style={{ height: 3, backgroundColor: hexToRgba(col, 0.15) }}><div className="toast-bar" style={{ height: 3, backgroundColor: col, transformOrigin: 'left', animation: `toast-bar ${t.dur}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }} /></div>
    </div>
  );
}
export function ToastHost({ c, toasts, dismiss }) {
  return (
    <div className="fixed z-[60] flex flex-col gap-2.5" style={{ right: 20, top: 20 }}>
      {toasts.map((t) => <ToastItem key={t.id} c={c} t={t} dismiss={dismiss} />)}
    </div>
  );
}
