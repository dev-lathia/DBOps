// DBOps brand — Brand 1: the FINAL logo (the user's masters in references/brand; the drawing lives in design/brandArt.js).
//   LogoMark  the symbol alone (collapsed sidebar, small places)
//   Lockup    symbol, line and wordmark (open sidebar, login, About)
//   Wordmark  the name alone (kept for callers that only want the word)
// tone: 'brand' (default) | 'warn' (an open warning) | 'crit' (an open critical: red, and the play triangle becomes a stop square,
// so the state never relies on colour alone). A tone change cross-fades (colours and the triangle / square); it never pulses.
// The dot in the top bar is a CUT-OUT: nothing is ever drawn in it.
import { useId } from 'react';
import { LOCKUP, SYMBOL, toneStops } from './design/brandArt';

const FADE = 'stop-color 600ms ease, stop-opacity 600ms ease';
const uid = (raw) => raw.replace(/[^a-zA-Z0-9_-]/g, '');

function Grads({ id, grads, tone }) {
  return (<defs>{Object.entries(grads).map(([k, [kind, [x1, y1, x2, y2]]]) => (
    <linearGradient key={k} id={`${id}${k}`} x1={x1} y1={y1} x2={x2} y2={y2} gradientUnits="userSpaceOnUse">
      {toneStops(tone, kind).map(([o, col, op], i) => <stop key={i} offset={o} style={{ stopColor: col, stopOpacity: op, transition: FADE }} />)}
    </linearGradient>))}</defs>);
}
// the play triangle and the stop square, cross-faded
function Middle({ id, d, stop, tone }) {
  const [x, y, w, h, r] = stop; const crit = tone === 'crit';
  return (<>
    <path d={d} fill={`url(#${id}tri)`} style={{ opacity: crit ? 0 : 1, transition: 'opacity 600ms ease' }} />
    <rect x={x} y={y} width={w} height={h} rx={r} fill={`url(#${id}tri)`} style={{ opacity: crit ? 1 : 0, transition: 'opacity 600ms ease' }} />
  </>);
}
const toneWord = (tone) => (tone === 'crit' ? ' — a critical alert is open' : tone === 'warn' ? ' — a warning is open' : '');

// size = the symbol's HEIGHT in px (it is about 1.29 × as wide)
export function LogoMark({ size = 28, tone = 'brand', title = 'DBOps' }) {
  const id = 's' + uid(useId());
  return (
    <svg width={Math.round(size * SYMBOL.aspect)} height={size} viewBox={SYMBOL.viewBox} role="img" aria-label={title + toneWord(tone)} style={{ display: 'block', flexShrink: 0 }}>
      <Grads id={id} grads={SYMBOL.grads} tone={tone} />
      <path d={SYMBOL.chevron} fill={`url(#${id}chev)`} />
      <Middle id={id} d={SYMBOL.triangle} stop={SYMBOL.stop} tone={tone} />
      <path d={SYMBOL.bars} fill={`url(#${id}bars)`} />
    </svg>
  );
}

// height = the lockup's height in px; textColor = the wordmark (the app's text colour: white-ish on dark, ink on light)
// showName=false draws the symbol only, at the SAME scale and position (the collapsed rail): the name clips away, the symbol stays put.
export function Lockup({ height = 26, tone = 'brand', textColor = 'currentColor', showName = true, title = 'DBOps' }) {
  const id = 'l' + uid(useId());
  const [vx, vy, vw, vh] = LOCKUP.viewBox.split(' ').map(Number);
  const symW = 454 - vx;          // the symbol ends at x≈447 in the master; the line starts at 505
  const width = Math.round(height * (showName ? vw : symW) / vh);
  return (
    <svg width={width} height={height} viewBox={`${vx} ${vy} ${showName ? vw : symW} ${vh}`} role="img" aria-label={title + toneWord(tone)} style={{ display: 'block', flexShrink: 0, overflow: 'hidden' }}>
      <Grads id={id} grads={LOCKUP.grads} tone={tone} />
      <path d={LOCKUP.chevron} fill={`url(#${id}chev)`} />
      <Middle id={id} d={LOCKUP.triangle} stop={LOCKUP.stop} tone={tone} />
      <path d={LOCKUP.bars} fill={`url(#${id}bars)`} />
      {showName && (<>
        <rect x={LOCKUP.sep[0]} y={LOCKUP.sep[1]} width={LOCKUP.sep[2]} height={LOCKUP.sep[3]} fill={`url(#${id}sep)`} />
        {LOCKUP.text.map((d, i) => <path key={i} d={d} fill={textColor} />)}
        <rect x={LOCKUP.power[0]} y={LOCKUP.power[1]} width={LOCKUP.power[2]} height={LOCKUP.power[3]} rx={LOCKUP.power[4]} fill={`url(#${id}power)`} />
      </>)}
    </svg>
  );
}

// The name alone, from the same master (the O is the power symbol; its bar carries the gradient).
export function Wordmark({ color = 'currentColor', size = 15, tone = 'brand' }) {
  const id = 'w' + uid(useId());
  const [, vy, , vh] = LOCKUP.viewBox.split(' ').map(Number);
  const x0 = 590, w = 2000 - x0 - 10;
  return (
    <svg width={Math.round(size * 1.25 * w / vh)} height={Math.round(size * 1.25)} viewBox={`${x0} ${vy} ${w} ${vh}`} role="img" aria-label="DBOps" style={{ display: 'block', flexShrink: 0 }}>
      <Grads id={id} grads={{ power: LOCKUP.grads.power }} tone={tone} />
      {LOCKUP.text.map((d, i) => <path key={i} d={d} fill={color} />)}
      <rect x={LOCKUP.power[0]} y={LOCKUP.power[1]} width={LOCKUP.power[2]} height={LOCKUP.power[3]} rx={LOCKUP.power[4]} fill={`url(#${id}power)`} />
    </svg>
  );
}
