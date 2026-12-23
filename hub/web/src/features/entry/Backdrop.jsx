// features/entry/Backdrop.jsx — Brand 2: the background of the entry moments (login, Power on, 404).
// Cinematic (the approved piece, loaded lazily as its own chunk) or Plain (graphite). The speed guard (cinePerf.js) picks the level
// before the first paint from what this browser remembered, then watches the frames for a moment: if they stutter, the motion stops
// (calm) at once and the browser remembers it. A machine that is far too slow keeps calm now and gets Plain from the next visit.
import { useEffect, useRef, useState } from 'react';
import { BG_KEY, PERF_KEY, LIMITS, decide, judge, lower } from './cinePerf';
import { useReducedMotion } from './useReducedMotion';

let cineN = 0;
const read = (k) => { try { return localStorage.getItem(k); } catch (_e) { return null; } };
const readSaved = () => { try { return JSON.parse(read(PERF_KEY) || 'null'); } catch (_e) { return null; } };
const remember = (level, why) => { try { localStorage.setItem(PERF_KEY, JSON.stringify({ level, at: Date.now(), why })); } catch (_e) { /* private mode */ } };
export const bgChoice = () => (read(BG_KEY) === 'plain' ? 'plain' : 'cine');
// Choosing Cinematic on purpose also forgets an old "too slow" verdict: the guard measures this browser again.
export const setBgChoice = (v) => {
  try { localStorage.setItem(BG_KEY, v === 'plain' ? 'plain' : 'cine'); if (v !== 'plain') { localStorage.removeItem(PERF_KEY); visitLevel = null; } } catch (_e) { /* ignore */ }
};

// The level for this visit (decided once per page load, shared by login -> Power on so the background never changes under you).
let visitLevel = null;
export function entryLevel(choice, reduced) {
  if (choice === 'plain') return 'plain';
  if (!visitLevel) visitLevel = decide({ choice, saved: readSaved(), reduced, cores: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0 });
  return visitLevel;
}

function Cinematic({ level, onLevel }) {
  const box = useRef(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true; let raf = 0;
    const t0 = performance.now();
    import('./cineArt.js').then(({ cineSvg }) => {
      if (!alive || !box.current) return;
      box.current.innerHTML = cineSvg('dxc' + (++cineN));
      setOn(true);
      if (level !== 'full') return;                    // standing still already: nothing to watch
      // first paint = until the second frame after the picture went in; then watch the moving frames for a moment
      const ints = []; let last = 0; let first = 0;
      if (document.hidden) return;                     // a tab opened in the background: nothing fair to measure
      const away = () => { alive = false; };           // the tab went to the background: throw the measurement away
      document.addEventListener('visibilitychange', away, { once: true });
      const tick = (t) => {
        if (!alive) return;
        if (!first) { first = t; raf = requestAnimationFrame(tick); return; }
        if (!last) { last = t; raf = requestAnimationFrame(tick); return; }
        ints.push(t - last); last = t;
        if (t - first < LIMITS.sampleMs) { raf = requestAnimationFrame(tick); return; }
        document.removeEventListener('visibilitychange', away);
        const r = judge({ intervals: ints, firstPaintMs: first - t0 });
        if (r.level !== 'full') { remember(r.level, r.why); visitLevel = 'calm'; onLevel && onLevel('calm'); }
      };
      raf = requestAnimationFrame(tick);
    }).catch(() => { /* the chunk failed to load: the dark base colour stays, which is fine */ });
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} aria-hidden="true" className={'dx-cine' + (on ? ' dx-on' : '') + (level !== 'full' ? ' dx-calm' : '')} />;
}

// choice: 'cine' | 'plain' (the user's). light: Plain follows a light theme (Cinematic is always dark: it is a night scene).
export function Backdrop({ choice = 'cine', light = false }) {
  const reduced = useReducedMotion();
  const [calmed, setCalmed] = useState(false);
  const level = choice === 'plain' ? 'plain' : lower(lower(entryLevel(choice, reduced), reduced ? 'calm' : 'full'), calmed ? 'calm' : 'full');
  if (level === 'plain') return <div aria-hidden="true" className={'dx-plain' + (light ? ' dx-light' : '')} />;
  return <Cinematic key="cine" level={level} onLevel={() => setCalmed(true)} />;
}
