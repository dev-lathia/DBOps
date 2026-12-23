// lib/hubLink.js — Brand 3: what the app knows about its link to the hub, and what it is reading live right now. No React, no DOM.
//   link   'ok' | 'lost' (a request could not reach the hub: network error, or the proxy answered 502 / 503 / 504)
//               | 'back' (the hub answered again; shown for a moment, then 'ok'). While lost, the hub's public /api/health is
//               asked again after 2, 4, 8, 15, then every 30 s; any request that gets through also ends it.
//   busy   which database / PDB a live (agent-routed) read is running for: its small status icon in the sidebar shows bars moving.
// lib/api.js reports every request here; hooks in design/components/motion.jsx subscribe.
const RETRY_S = [2, 4, 8, 15, 30];
export const BACK_MS = 3500;
export const retryDelayMs = (attempt) => RETRY_S[Math.min(Math.max(0, attempt), RETRY_S.length - 1)] * 1000;

// true when the request never reached the hub (as opposed to the hub answering "no": 401, 403, 404, 500 ... are answers)
export function isLinkFailure({ error = null, status = 0 } = {}) {
  if (status === 502 || status === 503 || status === 504) return true;
  if (!error || status) return false;
  return error.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|network/i.test(String(error.message || ''));
}

// the sidebar id of the database / PDB a request reads live, or null (only /api/cur/live/<kind>?database_id=..[&pdb_id=..])
export function liveTarget(path) {
  const m = /^\/api\/cur\/live\/[a-z_]+\?(.*)$/.exec(String(path || ''));
  if (!m) return null;
  const q = new URLSearchParams(m[1]); const p = q.get('pdb_id'); const d = q.get('database_id');
  return p ? 'pdb-' + p : d ? 'db-' + d : null;
}

// ---- the store ----
const subs = new Set();
const busy = new Map();
const reconnectSubs = new Set();
let link = { state: 'ok', attempt: 0, retryAt: 0, since: 0 };
let retryTimer = null; let backTimer = null; let pinger = null; let clock = () => Date.now();
const stop = (t) => { if (t) clearTimeout(t); };
const emit = () => subs.forEach((f) => { try { f(); } catch (_e) { /* a listener must not break the others */ } });
const set = (patch) => { link = { ...link, ...patch }; emit(); };

export const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export const onReconnect = (f) => { reconnectSubs.add(f); return () => reconnectSubs.delete(f); };
export const getLink = () => link;
export const isBusy = (key) => (busy.get(key) || 0) > 0;
export const busyKeys = () => [...busy.keys()];

// how the hub is asked again while lost (lib/api.js sets a plain fetch of /api/health); tests pass their own
export function configure({ ping, now } = {}) { if (ping) pinger = ping; if (now) clock = now; }

export function beginLive(key) {
  if (!key) return () => {};
  busy.set(key, (busy.get(key) || 0) + 1); emit();
  let done = false;
  return () => { if (done) return; done = true; const n = (busy.get(key) || 1) - 1; if (n <= 0) busy.delete(key); else busy.set(key, n); emit(); };
}

function schedule() {
  stop(retryTimer);
  const ms = retryDelayMs(link.attempt);
  set({ retryAt: clock() + ms });
  retryTimer = setTimeout(retryNow, ms);
}
export async function retryNow() {
  if (link.state !== 'lost') return;
  stop(retryTimer);
  let ok = false;
  try { ok = !!(pinger && (await pinger())); } catch (_e) { ok = false; }
  if (link.state !== 'lost') return;               // something else already brought it back
  if (ok) noteOk(); else { link = { ...link, attempt: link.attempt + 1 }; schedule(); }
}
export function noteLost() {
  if (link.state === 'lost') return;
  stop(backTimer);
  link = { state: 'lost', attempt: 0, retryAt: 0, since: clock() };
  schedule();
}
export function noteOk() {
  if (link.state !== 'lost') return;
  stop(retryTimer);
  set({ state: 'back', since: clock(), retryAt: 0 });
  reconnectSubs.forEach((f) => { try { f(); } catch (_e) { /* ignore */ } });
  backTimer = setTimeout(() => { if (link.state === 'back') set({ state: 'ok' }); }, BACK_MS);
}
// tests only
export function _reset() { stop(retryTimer); stop(backTimer); busy.clear(); link = { state: 'ok', attempt: 0, retryAt: 0, since: 0 }; }
