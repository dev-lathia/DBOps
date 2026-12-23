// features/entry/BootMeter.jsx — Brand 2: opening DBOps while already signed in, ONLY when loading takes longer than 0.4 s
// (App.jsx decides; a fast load shows no splash and the sidebar logo builds itself once in miniature instead).
// The D draws itself; each bar fills when a real loading step finishes (signed in, registry, fleet, alerts) while a light blinks in
// the dot. When everything is ready: a beat, the play triangle runs out of the bars, the name comes in, and the logo flies to
// its place in the sidebar (the symbol alone when the sidebar is collapsed) as the app appears. Any click or key skips the ending.
import { useEffect, useRef, useState } from 'react';
import { EntryLockup } from './EntryLogo';
import { useReducedMotion } from './useReducedMotion';

export const BOOT_STEPS = ['Signing in', 'Reading the registry', 'Loading the fleet', 'Checking alerts'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// steps = [bool x4] which steps have finished; light = the app theme is light; onDone = gone (unmount it)
export function BootMeter({ steps, light = false, onDone }) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState({ draw: false, done: false, complete: false, named: false, rail: false, handoff: false, gone: false });
  const wrap = useRef(null); const svg = useRef(null); const skip = useRef(false);
  const doneRef = useRef(onDone); doneRef.current = onDone;
  const all = steps.every(Boolean);
  const now = steps.findIndex((x) => !x);
  useEffect(() => { const t = setTimeout(() => setPhase((p) => ({ ...p, draw: true })), 40); return () => clearTimeout(t); }, []);
  useEffect(() => {
    const onKey = () => { skip.current = true; };
    window.addEventListener('keydown', onKey); window.addEventListener('pointerdown', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onKey); };
  }, []);
  useEffect(() => {
    if (!all) return undefined;
    let alive = true;
    const beat = (ms) => (skip.current || reduced ? wait(Math.min(ms, 60)) : wait(ms));
    (async () => {
      await beat(300); if (!alive) return;
      setPhase((p) => ({ ...p, done: true }));                                   // the triangle runs out
      await beat(700); if (!alive) return;
      // where the logo lands: the sidebar's logo (App puts data-brand-anchor on it); collapsed rail = the symbol alone
      const anchor = document.querySelector('[data-brand-anchor] svg');
      const to = anchor ? anchor.getBoundingClientRect() : null;
      const rail = !!(to && to.width / Math.max(1, to.height) < 2);
      setPhase((p) => ({ ...p, complete: true, named: true, rail }));             // the light goes out, the name comes in
      await beat(650); if (!alive) return;
      const el = wrap.current; const from = svg.current && svg.current.getBoundingClientRect();
      if (el && from && to && to.width > 0 && !reduced) {
        // fly: pin the logo where it is now, then move and scale it onto the sidebar logo
        el.style.left = from.left + 'px'; el.style.top = from.top + 'px'; el.style.width = from.width + 'px'; el.style.transform = 'none';
        void el.offsetWidth;
        setPhase((p) => ({ ...p, handoff: true }));
        const k = to.height / from.height;
        el.style.transform = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${k})`;
        await wait(820); if (!alive) return;
      } else { setPhase((p) => ({ ...p, handoff: true })); await wait(300); if (!alive) return; }
      setPhase((p) => ({ ...p, gone: true }));
      await wait(320); if (alive && doneRef.current) doneRef.current();
    })();
    return () => { alive = false; };
  }, [all, reduced]);
  const symCls = [phase.draw && 'dx-draw', phase.done && 'dx-done', phase.complete && 'dx-complete', phase.named && 'dx-named', phase.rail && 'dx-rail'].filter(Boolean).join(' ');
  const layer = ['dx-root', 'dx-bootlayer', light && 'dx-light', reduced && 'dx-reduced', phase.handoff && 'dx-handoff', phase.gone && 'dx-gone'].filter(Boolean).join(' ');
  return (
    <div className={layer} role="status" aria-live="polite" aria-label="DBOps is loading">
      <div className={'dx-plain' + (light ? ' dx-light' : '')} aria-hidden="true" />
      <div ref={wrap} className="dx-bootwrap" style={{ width: 'min(530px, 86vw)' }}>
        <EntryLockup variant="boot" svgRef={svg} className={symCls} barsOn={steps} textColor={light ? '#15181B' : '#ECEFF2'} />
      </div>
      <div className="dx-steps">
        {BOOT_STEPS.map((label, i) => <span key={label} className={steps[i] ? 'dx-ok' : i === now ? 'dx-now' : ''}><i aria-hidden="true" />{label}</span>)}
      </div>
    </div>
  );
}
