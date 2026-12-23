// design/components/motion.jsx — Brand 3: motion inside the app, all drawn from the logo's symbol (the user's masters via brandArt.js
// and the four split bars of features/entry/entryArt.js). CSS: design/motionStyle.js (injected once, on first use).
//   Heartbeat     the loader that replaces every spinner (bars run like a data stream; the dot's light blinks from 20 px up)
//   Loading       a Heartbeat with what is being read ("Reading tablespaces from APPDB3…"); after 2 s it becomes Full speed
//   FullSpeed     for the waits over 2 s: the whole logo races; when the data arrives (done) it brakes and settles
//   useLongWait   true once something has been busy for 2 s without a break
//   RefreshMark   the Refresh icon: the bars run twice on a click, and keep running while busy
//   DbMark        the small per-database status icon in the sidebar: still = fine, bars moving = a live read is running for it,
//                 amber / red (+ the stop square) = an open warning / critical, grey = no data
//   AllClear      nothing needs action: the symbol at rest, the triangle glows now and then
//   HubLinkCard   lost the hub · reconnecting in n s… / connected · live again (lib/hubLink.js)
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SYMBOL, toneStops } from '../brandArt';
import { ENTRY_ART } from '../../features/entry/entryArt';
import { MOTION_CSS, ON_LIGHT } from '../motionStyle';
import { getLink, isBusy, retryNow, subscribe } from '../../lib/hubLink';
import { hexToRgba } from '../tokens';

export const LONG_WAIT_MS = 2000;

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById('dbops-motion-css')) return;
  const el = document.createElement('style'); el.id = 'dbops-motion-css'; el.textContent = MOTION_CSS; document.head.appendChild(el);
}
const uid = (raw) => raw.replace(/[^a-zA-Z0-9_-]/g, '');

// The symbol, split into its moving parts. tone 'brand' | 'warn' | 'crit' (red, and the triangle becomes the stop square, so the
// state never relies on colour alone) | 'off' (drawn in brand, greyed by CSS). mono: every part in currentColor (on a coloured button).
export function SymbolParts({ size = 20, tone = 'brand', mono = false, led = size >= 20, className = '', title, style }) {
  ensureCss();
  const id = 'm' + uid(useId());
  const t = tone === 'off' ? 'brand' : tone;
  const crit = tone === 'crit';
  const [sx, sy, sw, sh, sr] = SYMBOL.stop; const [cx, cy, r] = ENTRY_ART.led;
  const grad = (k) => (mono ? undefined : `url(#${id}${k})`);
  return (
    <svg className={'mo-sym ' + (mono ? 'mo-mono ' : '') + className} width={Math.round(size * SYMBOL.aspect)} height={size} viewBox={SYMBOL.viewBox}
      role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : 'true'} style={style}>
      {!mono && <defs>
        {Object.entries(SYMBOL.grads).map(([k, [kind, [x1, y1, x2, y2]]]) => (
          <linearGradient key={k} id={`${id}${k}`} x1={x1} y1={y1} x2={x2} y2={y2} gradientUnits="userSpaceOnUse">
            {toneStops(t, kind).map(([o, col, op], i) => <stop key={i} offset={o} className={ON_LIGHT[col] ? 'mo-pale' : undefined} style={{ stopColor: col, stopOpacity: op, transition: 'stop-color 600ms ease', '--mo-l': ON_LIGHT[col] }} />)}
          </linearGradient>))}
        <radialGradient id={`${id}led`}><stop offset="0" stopColor="#FFFFFF" /><stop offset=".55" stopColor="#F4FFD2" /><stop offset="1" stopColor="#B8F24A" /></radialGradient>
      </defs>}
      <path className="mo-chev" d={SYMBOL.chevron} fill={grad('chev')} />
      <path className="mo-tri" d={SYMBOL.triangle} fill={grad('tri')} style={{ opacity: crit ? 0 : undefined }} />
      <rect className="mo-stop" x={sx} y={sy} width={sw} height={sh} rx={sr} fill={grad('tri')} style={{ opacity: crit ? undefined : 0 }} />
      {ENTRY_ART.barD.map((d, i) => <path key={i} className={`mo-bar mo-b${i + 1}`} d={d} fill={grad('bars')} />)}
      {led && !mono && <circle className="mo-led" cx={cx} cy={cy} r={r} fill={`url(#${id}led)`} />}
    </svg>
  );
}

// size = the symbol's height in px. label = what is being waited for (read out by screen readers).
export function Heartbeat({ size = 20, label = 'Loading', mono = false, className = '', style }) {
  return <span role="status" aria-live="polite" aria-label={label} className={'inline-flex ' + className} style={style}><SymbolParts size={size} mono={mono} className="mo-beat" /></span>;
}

// true once `active` has lasted `ms` without a break (resets as soon as it stops)
export function useLongWait(active, ms = LONG_WAIT_MS) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!active) { setLong(false); return undefined; }
    const t = setTimeout(() => setLong(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return active && long;
}
// seconds since `active` began (for "· 6 s" on a long wait)
function useElapsed(active) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!active) { setS(0); return undefined; }
    const t0 = Date.now(); const iv = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [active]);
  return s;
}

// A small deterministic spread of speed lines (no Math.random: the same picture every time, and testable).
export function laneSpec(n, seed = 7) {
  let x = seed; const rnd = () => { x = (x * 16807) % 2147483647; return (x - 1) / 2147483646; };
  return Array.from({ length: n }, () => ({ y: 0.5 + (rnd() - 0.5) * 0.8, len: 30 + rnd() * 70, h: rnd() < 0.5 ? 1.5 : 2, o: (0.4 + rnd() * 0.5).toFixed(2), d: (0.3 + rnd() * 0.35).toFixed(2), dl: (rnd() * 1.5).toFixed(2) }));
}
const GHOSTS = [[-0.16, 0.5, 2], [-0.32, 0.28, 5], [-0.5, 0.14, 9]];   // the smeared copies of the whole D: offset, opacity, blur

// The racing logo. done = the data arrived: it brakes, rocks back and settles (≈0.7 s) and then shows `doneTitle`.
export function FullSpeed({ c, title, detail, done = false, size = 40, lanesWidth = 170, elapsed = null }) {
  ensureCss();
  const box = useRef(null); const [w, setW] = useState(lanesWidth);
  useLayoutEffect(() => { if (box.current) setW(box.current.clientWidth || lanesWidth); }, [lanesWidth]);
  const lanes = useMemo(() => laneSpec(12), []);
  const H = size * 2.2;
  return (
    <div className={'mo-run ' + (done ? 'mo-landed' : 'mo-moving')} role="status" aria-live="polite" aria-busy={!done} style={{ minHeight: H, paddingLeft: Math.round(lanesWidth * 0.32), '--mo-lanes': lanesWidth + 'px' }}>
      <div ref={box} className="mo-lanes" aria-hidden="true">
        {lanes.map((l, i) => <i key={i} style={{ top: (l.y * H).toFixed(1) + 'px', width: l.len.toFixed(0) + 'px', height: l.h + 'px', '--o': l.o, '--from': w + 'px', '--to': -l.len.toFixed(0) + 'px', '--d': l.d + 's', '--dl': '-' + l.dl + 's' }} />)}
      </div>
      <div className="mo-wwrap" aria-hidden="true">
        {GHOSTS.map(([gx, go, gb], i) => <div key={i} className="mo-ghost" style={{ '--gx': gx * 100 + '%', '--go': go, '--gb': gb + 'px' }}><SymbolParts size={size} led={false} /></div>)}
        <div className="mo-main"><div className="mo-rig"><SymbolParts size={size} led /></div></div>
        <div className="mo-ground" /><div className="mo-shock" />
      </div>
      <div className="mo-txt">
        <b style={{ color: c ? c.textPrimary : undefined }}>{title}</b>
        {(detail || elapsed != null) && <span style={{ color: c ? c.textSecondary : undefined }}>{detail}{!done && elapsed != null && elapsed > 0 ? <span className="mo-el">{detail ? ' · ' : ''}{elapsed} s</span> : null}</span>}
      </div>
    </div>
  );
}

// A wait: Heartbeat + what is being read; past 2 s the racing logo with the seconds counting. inline = one line (cards, buttons).
export function Loading({ c, label = 'Loading…', detail, inline = false, size, long = true }) {
  const isLong = useLongWait(long && !inline);
  const sec = useElapsed(isLong);
  if (isLong) return <div className="py-2"><FullSpeed c={c} title={label} detail={detail || 'Taking a little longer than usual'} elapsed={sec} /></div>;
  return (
    <div className={'mo-loading' + (inline ? ' mo-inline' : '')} style={{ minHeight: inline ? undefined : 84 }}>
      <Heartbeat size={size || (inline ? 16 : 32)} label={label} />
      <span className="mo-what" style={{ color: c ? c.textTertiary : undefined }}>{label}</span>
    </div>
  );
}

// A long job you can see end: nothing (or the Heartbeat, showShort) for the first 2 s; then the racing logo; when it finishes after a
// long wait, it brakes and says `doneTitle` for a moment, then goes away. For reports, fleet-wide reads, health checks.
export function WaitBand({ c, busy, title, detail, doneTitle = 'Ready', showShort = false }) {
  const long = useLongWait(busy);
  const sec = useElapsed(busy);
  const [landing, setLanding] = useState(false);
  const wasLong = useRef(false);
  useEffect(() => { if (long) wasLong.current = true; }, [long]);
  useEffect(() => {
    if (busy || !wasLong.current) return undefined;
    wasLong.current = false; setLanding(true);
    const t = setTimeout(() => setLanding(false), 1400);
    return () => clearTimeout(t);
  }, [busy]);
  if (long) return <FullSpeed c={c} title={title} detail={detail} elapsed={sec} />;
  if (landing) return <FullSpeed c={c} title={doneTitle} done />;
  if (busy && showShort) return <Loading c={c} label={title} long={false} />;
  return null;
}

// The Refresh icon (replaces the circular arrows). Its parent button's click plays the bars twice; busy keeps them running.
// mono: drawn in the button's text colour (for a filled, coloured button)
export function RefreshMark({ size = 12, busy = false, mono = false, title }) {
  const ref = useRef(null);
  useEffect(() => {
    const svg = ref.current && ref.current.firstChild; const btn = ref.current && ref.current.closest('button');
    if (!svg || !btn) return undefined;
    const go = () => { svg.classList.remove('mo-go'); svg.getBoundingClientRect(); svg.classList.add('mo-go'); };
    const end = (e) => { if (e.target && e.target.classList && e.target.classList.contains('mo-b4')) svg.classList.remove('mo-go'); };
    btn.addEventListener('click', go); svg.addEventListener('animationend', end);
    return () => { btn.removeEventListener('click', go); svg.removeEventListener('animationend', end); };
  }, []);
  return <span ref={ref} className="inline-flex" style={{ lineHeight: 0 }} aria-hidden={title ? undefined : 'true'} data-tip={title}><SymbolParts size={Math.max(10, size - 1)} mono={mono} className={'mo-ref' + (busy ? ' mo-busy' : '')} /></span>;
}

const toneOf = (status) => { const k = String(status || '').toLowerCase(); return k === 'crit' ? 'crit' : k === 'warn' ? 'warn' : k === 'ok' || k === 'open' || k === 'online' || k === 'active' ? 'brand' : 'off'; };
const WORD = { brand: 'fine', warn: 'warning', crit: 'critical', off: 'no data' };
export function useBusy(key) { return useSyncExternalStore(subscribe, () => isBusy(key), () => false); }
// id = the sidebar id ('db-10', 'pdb-101'): a live read running for it moves the bars
export function DbMark({ status, id, size = 11 }) {
  const busy = useBusy(id); const tone = toneOf(status);
  return <SymbolParts size={size} tone={tone} title={(busy ? 'reading live · ' : '') + WORD[tone]} className={'mo-db' + (tone === 'off' ? ' mo-off' : '') + (busy ? ' mo-work' : '')} />;
}

// row: symbol left, words right (a card's body); otherwise centred
export function AllClear({ c, title = 'All clear', sub = 'Nothing needs action', size = 54, row = false, children }) {
  return (
    <div className="mo-clear" role="status" style={row ? { flexDirection: 'row', textAlign: 'left', gap: 16, padding: '20px 24px' } : { padding: '28px 16px' }}>
      <SymbolParts size={row ? 34 : size} led={false} />
      <div className="min-w-0"><b style={{ display: 'block', fontSize: 14, fontWeight: 600, color: c ? c.textPrimary : undefined }}>{title}</b><span style={{ fontSize: 12.5, color: c ? c.textSecondary : undefined }}>{sub}</span>{children}</div>
    </div>
  );
}

export function useHubLink() { return useSyncExternalStore(subscribe, getLink, getLink); }
const hhmm = (t) => { try { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (_e) { return ''; } };
// Floats over the top of the page (never moves the layout). Hidden while the link is fine.
export function HubLinkCard({ c }) {
  const link = useHubLink();
  const [, tick] = useState(0);
  useEffect(() => { if (link.state !== 'lost') return undefined; const iv = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(iv); }, [link.state]);
  if (link.state === 'ok') return null;
  const lost = link.state === 'lost';
  const secs = Math.max(0, Math.ceil((link.retryAt - Date.now()) / 1000));
  return (
    <div className={'mo-hubcard mo-hub' + (lost ? ' mo-lost' : '')} role="status" aria-live="polite"
      style={{ backgroundColor: c.surface, border: `1px solid ${lost ? hexToRgba(c.warn, 0.45) : hexToRgba(c.ok, 0.4)}`, boxShadow: c.shadowPop }}>
      <SymbolParts size={26} led={false} />
      <div className="min-w-0">
        <div className="mo-state" style={{ color: lost ? c.warn : c.textPrimary }}>{lost ? 'Lost the hub' : 'Connected'}</div>
        <div className="mo-sub" style={{ color: c.textSecondary }}>{lost
          ? <>{secs > 0 ? `Reconnecting in ${secs} s…` : 'Reconnecting…'} · the data on screen is from {hhmm(link.since)}</>
          : 'Live again · the data is current'}</div>
      </div>
      {lost && <button type="button" onClick={() => retryNow()} className="focusable text-[12px] font-medium px-2.5 py-1 rounded-lg shrink-0" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.raised, color: c.textPrimary }}>Try now</button>}
    </div>
  );
}
