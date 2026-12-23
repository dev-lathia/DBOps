// hooks/useUrlSync.js — Batch 46 (code reform D2): keep the address bar and the shell's navigation state in step.
//  * state -> URL: every page / tab change writes a readable path (lib/routes.js) with history.pushState, so Back and
//    Forward walk through pages and tabs. A tab change that follows a page change within 1.5 s (a page correcting its
//    own tab, e.g. a mounted standby hiding the Data Guard tab) REPLACES the entry instead, so Back never bounces.
//  * URL -> state: the first render starts from the address (a bookmark or a shared link), and popstate (Back /
//    Forward) sets the state again. Writing state that already matches the address pushes nothing.
//  * A link to a database / server that is no longer registered goes to the overview (replacing the entry) — or, Brand 2, when the
//    shell passes onMissing, to the 404 page (the address stays, so the page can show which part is gone).
// No router library and no hub change: the hub already answers every non-file path with index.html.
import { useEffect, useRef } from 'react';
import { idExists, pathToState, stateToPath } from '../lib/routes';

const hasWindow = typeof window !== 'undefined' && window.history && window.location;

export function initialRoute() {
  const r = hasWindow ? pathToState(window.location.pathname) : null;
  return r ? { id: r.id, tab: r.tab || 'health' } : { id: 'overview', tab: 'health' };
}

export function useUrlSync({ selectedId, dbTab, setSelectedId, setDbTab, servers, regLoading, onMissing }) {
  const first = useRef(true);
  const lastPageChange = useRef({ id: null, at: 0 });

  // state -> URL
  useEffect(() => {
    if (!hasWindow) return;
    const isDb = /^(db|pdb)-/.test(selectedId);
    const want = stateToPath(selectedId, isDb ? dbTab : null);
    const pageChanged = lastPageChange.current.id !== selectedId;
    if (pageChanged) lastPageChange.current = { id: selectedId, at: Date.now() };
    if (window.location.pathname === want) { first.current = false; return; }
    const correction = !pageChanged && Date.now() - lastPageChange.current.at < 1500;
    if (first.current || correction) window.history.replaceState(null, '', want);
    else window.history.pushState(null, '', want);
    first.current = false;
  }, [selectedId, dbTab]);

  // URL -> state (Back / Forward)
  useEffect(() => {
    if (!hasWindow) return undefined;
    const onPop = () => {
      const r = pathToState(window.location.pathname);
      if (!r) return;                                        // Brand 2: an unknown address is App's 404 page; the shell is leaving
      lastPageChange.current = { id: r.id, at: 0 };          // a Back/Forward is never treated as a correction
      if (r.tab) setDbTab(r.tab);
      setSelectedId(r.id);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [setSelectedId, setDbTab]);

  // a bookmark to something that is not in the registry (any more): overview, without a Back loop
  useEffect(() => {
    if (!hasWindow || regLoading || !servers || !servers.length) return;
    if (!idExists(selectedId, servers)) {
      if (onMissing) { onMissing(); return; }
      window.history.replaceState(null, '', '/'); setSelectedId('overview');
    }
  }, [selectedId, servers, regLoading]);   // eslint-disable-line react-hooks/exhaustive-deps
}
