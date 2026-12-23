// features/entry/useReducedMotion.js — Brand 2: true when reduced motion is asked for (live: follows a change).
// The entry moments then only fade: nothing moves, nothing blinks.
// Brand 3 (reduced-motion audit): also true when Profile › Reduce motion is on in this browser (saved in dbops_prefs, and set as
// html.reduce-motion by the dashboard), so the Boot meter, the miniature build and the 404 follow it too, not only the OS setting.
import { useEffect, useState } from 'react';

const query = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (_e) { return null; } };
export function profileAsks() {
  try {
    if (document.documentElement.classList.contains('reduce-motion')) return true;
    return !!JSON.parse(localStorage.getItem('dbops_prefs') || '{}').reduceMotion;
  } catch (_e) { return false; }
}
const now = () => { const q = query(); return !!(q && q.matches) || profileAsks(); };

export function useReducedMotion() {
  const [r, setR] = useState(now);
  useEffect(() => {
    const q = query();
    const on = () => setR(now());
    if (q) { if (q.addEventListener) q.addEventListener('change', on); else if (q.addListener) q.addListener(on); }
    window.addEventListener('dbops-motion', on);
    return () => {
      if (q) { if (q.removeEventListener) q.removeEventListener('change', on); else if (q.removeListener) q.removeListener(on); }
      window.removeEventListener('dbops-motion', on);
    };
  }, []);
  return r;
}
