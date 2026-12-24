import { useState, useEffect, useCallback, Component } from 'react';
import OpsDashboard from './OpsDashboard.jsx';
import { TipLayer } from './design/components/tip';   // Batch 82: the one designed tooltip, for every data-tip element
import LoginPage from './LoginPage.jsx';
import { ENTRY_CSS } from './features/entry/entryStyle';
import { Backdrop, bgChoice, setBgChoice } from './features/entry/Backdrop';
import { PowerOn } from './features/entry/PowerOn';
import { BootMeter } from './features/entry/BootMeter';
import { NotFoundPage } from './features/entry/NotFoundPage';
import { isKnownPath } from './lib/routes';
import { isDemoEnabled } from './demo/mockFetch.js';
import { DemoBar } from './demo/DemoBar.jsx';
import { openCount } from './lib/brandStatus';
import './index.css';

// ErrorBoundary: catches render errors and shows the message instead of a blank page
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ minHeight: '100vh', background: '#0B0E13', color: '#F1515F',
                     display: 'flex', flexDirection: 'column', alignItems: 'center',
                     justifyContent: 'center', fontFamily: 'monospace', padding: 20 }}>
          <h2 style={{ color: '#F1515F' }}>Render Error</h2>
          <pre style={{ color: '#8992A3', fontSize: 12, maxWidth: '90%', overflow: 'auto',
                        textAlign: 'left', marginTop: 12 }}>{String(this.state.error && this.state.error.stack || this.state.error)}</pre>
          <button onClick={() => window.location.reload()}
            style={{ marginTop: 20, padding: '8px 20px', background: '#5B8CFF', color: '#fff',
                    border: 'none', borderRadius: 6, cursor: 'pointer' }}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

async function fetchMe() {
  try {
    const r = await fetch('/api/auth/me');
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// Brand 2 — the entry moments (features/entry):
//  * Opening DBOps while signed in: if the first load is done within BOOT_AFTER_MS, no splash at all (a plain cover hides the
//    half-built page for that moment) and the sidebar logo builds itself once in miniature. Slower: the Boot meter, whose bars
//    fill as the real steps finish (signed in, registry, fleet, alerts), then the logo flies to the sidebar.
//  * Right after signing in: Power on, once, on the login page's own background (it replaces the Boot meter).
//  * An address that is not a page of the app: the 404 page (no sidebar).
const BOOT_AFTER_MS = 400;
const APP_START = typeof performance !== 'undefined' ? performance.now() : 0;      // counted from when the app's code starts, not the page request
const lightTheme = () => {
  let pref = 'dark';
  try { pref = localStorage.getItem('dbops_theme_override') || (isDemoEnabled() ? 'light' : 'dark'); } catch (_e) { /* ignore */ }
  if (pref === 'system') { try { return !window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (_e) { return false; } }
  return pref === 'light';
};
const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL ? import.meta.env.BASE_URL : '/').replace(/\/+$/, '');
const stripBase = (p) => (BASE && p.startsWith(BASE) ? p.slice(BASE.length) || '/' : p);
const withBase = (p) => (BASE ? BASE + (p.startsWith('/') ? p : '/' + p) : p);
const here = () => (typeof window !== 'undefined' ? stripBase(window.location.pathname) : '/');
const NO_PROGRESS = { registry: false, fleet: false, alerts: false, crit: 0, warn: 0 };

export default function App() {
  const [user, setUser] = useState(undefined);
  const [notFound, setNotFound] = useState(() => !isKnownPath(here()));
  const [entry, setEntry] = useState(null);                 // 'power' while Power on plays
  const [stageOut, setStageOut] = useState(false);          // the login / Power on stage is fading away
  const [choice, setChoice] = useState(() => (isDemoEnabled() ? 'cine' : bgChoice()));           // the entry background: 'cine' | 'plain'
  const [progress, setProgress] = useState(NO_PROGRESS);
  const [boot, setBoot] = useState('wait');                 // 'wait' (first 0.4 s) | 'meter' | 'fast' | 'off'
  const [light] = useState(lightTheme);

  useEffect(() => { fetchMe().then(setUser); }, []);
  useEffect(() => { const onPop = () => setNotFound(!isKnownPath(here())); window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);
  const loaded = progress.registry && progress.fleet && progress.alerts;
  const ready = user === null || notFound || (!!user && loaded);
  // the 0.4 s rule, measured from the moment the app starts (the script download is not the hub being slow)
  useEffect(() => {
    if (boot !== 'wait') return undefined;
    if (ready) { setBoot(user && !notFound && !entry ? 'fast' : 'off'); return undefined; }
    const t = setTimeout(() => setBoot('meter'), Math.max(0, BOOT_AFTER_MS - (performance.now() - APP_START)));
    return () => clearTimeout(t);
  }, [boot, ready, user, notFound, entry]);
  useEffect(() => { if (boot === 'meter' && (user === null || notFound)) setBoot('off'); }, [boot, user, notFound]);
  useEffect(() => { if (boot !== 'fast') return undefined; const t = setTimeout(() => setBoot('off'), 2500); return () => clearTimeout(t); }, [boot]);   // the build plays once

  const onProgress = useCallback((p) => setProgress(p), []);
  const go = useCallback((path) => { window.history.pushState(null, '', withBase(path)); setNotFound(!isKnownPath(path)); }, []);
  const showNotFound = useCallback(() => setNotFound(true), []);
  const toPalette = useCallback(() => { try { sessionStorage.setItem('dbops_open_palette', '1'); } catch (_e) { /* ignore */ } go('/'); }, [go]);
  const pickBg = (v) => { setBgChoice(v); setChoice(v); };

  const handleLogin = async (creds) => {
    setProgress(NO_PROGRESS); setBoot('off'); setStageOut(false);
    if (!notFound) setEntry('power');
    // After login, fetch /api/auth/me to get the full user object (incl. perms)
    try {
      const r = await fetch('/api/auth/me');
      if (r.ok) { const me = await r.json(); setUser(me); return; }
    } catch {}
    setUser(creds); // fallback
  };
  const handleLogout = async () => {
    // Actually end the session on the server (deletes it + clears the cookie). Without this the
    // cookie stays valid, so a page refresh re-runs /api/auth/me and silently re-opens the dashboard.
    setUser(null); setEntry(null); setStageOut(false);
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch {}
  };

  const n = openCount(progress.crit, progress.warn);
  const summary = loaded ? (n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} action` : 'all clear') : null;
  const stage = user === null || entry === 'power';
  const steps = [user !== undefined, progress.registry, progress.fleet, progress.alerts];

  return (
    <>
      <style>{ENTRY_CSS}</style>
      <TipLayer />
      {user && (<ErrorBoundary key={user.username}>{notFound
        ? <NotFoundPage pathname={here()} onGo={go} onPalette={toPalette} />
        : <OpsDashboard user={user} onLogout={handleLogout} onProgress={onProgress} onNotFound={showNotFound} brandBuild={boot === 'fast'} />}</ErrorBoundary>)}
      {stage && (<ErrorBoundary>
        <div className={'dx-root dx-stage' + (stageOut ? ' dx-out' : '')}>
          <Backdrop choice={choice} />
          {user === null && <LoginPage onLogin={handleLogin} choice={choice} onChoice={pickBg} />}
          {user && entry === 'power' && <PowerOn username={user.username} ready={ready} summary={summary} plain={choice === 'plain'}
            onLeave={() => setStageOut(true)} onDone={() => { setEntry(null); setStageOut(false); }} />}
        </div></ErrorBoundary>)}
      {!stage && boot === 'wait' && <div aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 90, background: light ? '#F4F5F2' : '#0B0D10' }} />}
      {!stage && boot === 'meter' && <BootMeter steps={steps} light={light} onDone={() => setBoot('off')} />}
      {!stage && isDemoEnabled() && user && <DemoBar />}
    </>
  );
}
