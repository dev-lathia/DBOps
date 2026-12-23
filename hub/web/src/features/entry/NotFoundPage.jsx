// features/entry/NotFoundPage.jsx — Brand 2: an address that leads nowhere. Its own full screen on the cinematic background (no
// sidebar). The symbol's triangle keeps running out of the bars looking for the page; "404" is drawn in the logo's letter style
// with the real power O, whose bar flickers like a failing neon tube and goes grey: this page is not live. Below, the address is
// traced one part at a time (lib/routes.js traceAddress): the parts that exist light up, the first that leads nowhere fails in
// amber, then the closest real page is offered when the mistake looks like a typo. Ways out: the dashboard, Back, Ctrl K.
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, LayoutDashboard, X } from 'lucide-react';
import { Lockup } from '../../brand.jsx';
import { traceAddress } from '../../lib/routes';
import { api } from '../../lib/api';
import { Backdrop, bgChoice } from './Backdrop';
import { NotFoundGlyphs, SeekSymbol } from './EntryLogo';
import { useReducedMotion } from './useReducedMotion';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// onGo(path) = leave for a real page of the app (path '/' = the dashboard); onPalette = to the dashboard with the search open
export function NotFoundPage({ pathname, onGo, onPalette }) {
  const reduced = useReducedMotion();
  const [servers, setServers] = useState(undefined);          // undefined = still reading, null = could not read
  const [shown, setShown] = useState(-1);                       // how many parts have been traced so far
  const [offer, setOffer] = useState(false);
  const first = useRef(null);
  useEffect(() => { try { document.title = 'Page not found · DBOps'; } catch (_e) { /* ignore */ } }, []);
  useEffect(() => { let on = true; api('/api/registry/servers').then((d) => on && setServers(d.servers || [])).catch(() => on && setServers(null)); return () => { on = false; }; }, []);
  const trace = servers === undefined ? null : traceAddress(pathname, servers);
  useEffect(() => {
    if (!trace) return undefined;
    let alive = true;
    (async () => {
      const upto = trace.parts.findIndex((p) => p.state !== 'ok');
      const last = upto < 0 ? trace.parts.length - 1 : upto;
      for (let i = 0; i <= last; i++) { setShown(i - 0.5); await wait(reduced ? 120 : 520); if (!alive) return; setShown(i); }
      await wait(reduced ? 100 : 450); if (alive) setOffer(true);
    })();
    return () => { alive = false; };
  }, [servers]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (first.current) first.current.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); onPalette(); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [onPalette]);
  const canBack = typeof window !== 'undefined' && window.history.length > 1;
  const chipState = (p, i) => (shown === i - 0.5 ? 'dx-now' : i <= shown ? (p.state === 'ok' ? 'dx-ok' : p.state === 'bad' ? 'dx-bad' : '') : '');
  const parts = trace ? trace.parts : String(pathname || '').split('/').filter(Boolean).map((text) => ({ text, note: '', state: 'skip' }));
  return (
    <div className={'dx-root dx-nf' + (reduced ? ' dx-reduced' : '')}>
      <Backdrop choice={bgChoice()} />
      <button type="button" className="dx-nflogo dx-link" onClick={() => onGo('/')} data-tip="Overview" aria-label="Overview" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', borderRadius: 8 }}><Lockup height={24} textColor="#ECEFF2" /></button>
      <main className="dx-nfmain">
        <div className="dx-nfhero"><SeekSymbol /><NotFoundGlyphs /></div>
        <h1>This page isn't live.</h1>
        <p className="dx-nfsub">{trace && trace.gone ? `Nothing is down. This ${trace.gone} is not in the registry (any more).` : "Nothing is down. This address just doesn't lead anywhere."}</p>
        <div className="dx-trace" aria-label={'Address ' + (pathname || '/')}>
          {parts.map((p, i) => (
            <span key={i} style={{ display: 'contents' }}>
              <span className="dx-sep">/</span>
              <span className={'dx-chip ' + chipState(p, i)} data-tip={p.note || undefined}>
                <i aria-hidden="true">{i <= shown && p.state === 'ok' ? <Check size={14} strokeWidth={3} /> : i <= shown && p.state === 'bad' ? <X size={14} strokeWidth={3} /> : null}</i>
                <span>{p.text}</span>{p.note && i <= shown ? <small>{p.note}</small> : null}
              </span>
            </span>))}
        </div>
        <p className={'dx-didyou' + (offer && trace && trace.closest ? ' dx-on' : '')} aria-live="polite">
          {trace && trace.closest ? <>Closest match <a href={trace.closest.path} onClick={(e) => { e.preventDefault(); onGo(trace.closest.path); }}>{trace.closest.path}</a> · {trace.closest.label}</> : null}
        </p>
        <div className="dx-nfbtns">
          <button ref={first} type="button" className="dx-btn1" onClick={() => onGo('/')}><LayoutDashboard size={15} />Back to the dashboard</button>
          {canBack && <button type="button" className="dx-btn2" onClick={() => window.history.back()}><ArrowLeft size={15} />Go back</button>}
        </div>
        <p className="dx-nfk">or press <kbd className="dx-kbd">Ctrl</kbd> <kbd className="dx-kbd">K</kbd> to search</p>
      </main>
    </div>
  );
}
