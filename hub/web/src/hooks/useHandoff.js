// hooks/useHandoff.js — Batch 83: a menu item asks a page to open one of ITS OWN forms or panels (the same function as the page's
// button, never a copy): handoff('dbops.plan', { scope_type, scope_id }) then go to the page. The page takes it with
// useHandoff(key, fn) when it mounts, or at once when it is already open (an event). One-shot: taken once, then gone.
import { useEffect, useRef } from 'react';

const EVT = 'dbops-handoff';
export function handoff(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value == null ? true : value)); } catch (_e) { /* private window: the event still works */ }
  try { window.dispatchEvent(new CustomEvent(EVT, { detail: { key, value } })); } catch (_e) { /* old browser */ }
}
export function takeHandoff(key) {
  try { const v = sessionStorage.getItem(key); if (v == null) return undefined; sessionStorage.removeItem(key); return JSON.parse(v); } catch (_e) { return undefined; }
}
export function useHandoff(key, fn) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    const v = takeHandoff(key); if (v !== undefined) ref.current(v);
    const on = (e) => { if (e.detail && e.detail.key === key) { takeHandoff(key); ref.current(e.detail.value == null ? true : e.detail.value); } };
    window.addEventListener(EVT, on); return () => window.removeEventListener(EVT, on);
  }, [key]);
}
