// features/entry/useReducedMotion.js — Brand 2: true when the operating system asks for reduced motion (live: follows a change).
// The entry moments then only fade: nothing moves, nothing blinks.
import { useEffect, useState } from 'react';

const query = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (_e) { return null; } };

export function useReducedMotion() {
  const [r, setR] = useState(() => { const q = query(); return !!(q && q.matches); });
  useEffect(() => {
    const q = query(); if (!q) return undefined;
    const on = () => setR(q.matches);
    if (q.addEventListener) q.addEventListener('change', on); else if (q.addListener) q.addListener(on);
    return () => { if (q.removeEventListener) q.removeEventListener('change', on); else if (q.removeListener) q.removeListener(on); };
  }, []);
  return r;
}
