// hooks/useSystemDark.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useEffect, useState } from 'react';

export function useSystemDark() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const [dark, setDark] = useState(q ? q.matches : true);
  useEffect(() => { if (!q) return undefined; const on = (e) => setDark(e.matches); q.addEventListener ? q.addEventListener('change', on) : q.addListener(on); return () => { q.removeEventListener ? q.removeEventListener('change', on) : q.removeListener(on); }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return dark;
}
