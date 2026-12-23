// hooks/useDrRefresh.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useEffect, useState } from 'react';

// Shared live-DR refresh interval: the Data Guard tab and the PiP watch keep ONE interval that stays in
// sync — change it in either and the other follows (persisted per-browser, via a window event).
export const DR_REFRESH_KEY = 'dbops_dr_refresh';
export function useDrRefresh(defaultSec) {
  const [sec, setSecState] = useState(() => { try { const s = localStorage.getItem(DR_REFRESH_KEY); if (s) { const n = Number(s); if (n >= 1 && n <= 60) return n; } } catch (_) {} return defaultSec; });
  const setSec = (n) => { const v = Math.max(1, Math.min(60, Number(n) || 1)); setSecState(v); try { localStorage.setItem(DR_REFRESH_KEY, String(v)); } catch (_) {} window.dispatchEvent(new CustomEvent('dbops:dr-interval', { detail: v })); };
  useEffect(() => { const h = (e) => setSecState(e.detail); window.addEventListener('dbops:dr-interval', h); return () => window.removeEventListener('dbops:dr-interval', h); }, []);
  return [sec, setSec];
}
