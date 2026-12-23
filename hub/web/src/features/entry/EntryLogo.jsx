// features/entry/EntryLogo.jsx — Brand 2: the logo as the entry moments animate it. Same drawing as brand.jsx (the user's masters),
// but the symbol is split into its moving parts (entryArt.js): the D's outline, four bars, the play triangle, its trail, the dot light.
//   EntryLockup  symbol + line + name in one SVG (Boot meter, Power on). The symbol starts in the middle of the lockup (--dx) and
//                settles into its place as the name wipes in.
//   SeekSymbol   the 404 hero: the triangle runs out of the bars looking for the page and comes back; the dot stays dark.
//   NotFoundGlyphs  "404" in the wordmark's letter style; the O is the real power O, whose bar flickers like a failing neon tube.
import { useId } from 'react';
import { LOCKUP, SYMBOL, toneStops } from '../../design/brandArt';
import { ENTRY_ART as A } from './entryArt';

const uid = (raw) => raw.replace(/[^a-zA-Z0-9_-]/g, '');
const [LX, LY, LW, LH] = LOCKUP.viewBox.split(' ').map(Number);
const [TX, TY, S] = A.inLockup;
// how far the symbol starts from its place: from the lockup's centre, in the symbol's own units
export const SYMBOL_DX = Math.round((LX + LW / 2 - (TX + S * 1000)) / S);

function LinGrads({ id, grads }) {
  return Object.entries(grads).map(([k, [kind, [x1, y1, x2, y2]]]) => (
    <linearGradient key={k} id={`${id}${k}`} x1={x1} y1={y1} x2={x2} y2={y2} gradientUnits="userSpaceOnUse">
      {toneStops('brand', kind).map(([o, col, op], i) => <stop key={i} offset={o} stopColor={col} stopOpacity={op} />)}
    </linearGradient>));
}
function SymDefs({ id }) {
  return (<>
    <LinGrads id={id} grads={SYMBOL.grads} />
    <radialGradient id={`${id}led`}><stop offset="0" stopColor="#FFFFFF" /><stop offset=".55" stopColor="#F4FFD2" /><stop offset="1" stopColor="#B8F24A" /></radialGradient>
  </>);
}
// the symbol's parts, in the symbol's own coordinates
function Parts({ id, ghost = false, led = true, outline = false, barsOn = null }) {
  const [cx, cy, r] = A.led;
  return (<>
    {ghost && <g className="dx-ghost">{A.barD.map((d, i) => <path key={i} d={d} fill={`url(#${id}bars)`} />)}</g>}
    <g className="dx-trail">{A.trail.map(([x, y, w, h, rx], i) => <rect key={i} className={`dx-tr dx-t${i}`} x={x} y={y} width={w} height={h} rx={rx} fill="#C9F86A" />)}</g>
    <path className="dx-chev" d={SYMBOL.chevron} fill={`url(#${id}chev)`} stroke={outline ? `url(#${id}chev)` : undefined} pathLength="1" />
    <path className="dx-tri" d={SYMBOL.triangle} fill={`url(#${id}tri)`} />
    {A.barD.map((d, i) => <path key={i} className={`dx-bar dx-b${i + 1}${barsOn && barsOn[i] ? ' dx-on' : ''}`} d={d} fill={`url(#${id}bars)`} />)}
    {led && <circle className="dx-led" cx={cx} cy={cy} r={r} fill={`url(#${id}led)`} />}
  </>);
}

// variant: 'boot' | 'power'; className adds the state classes (dx-draw, dx-done, dx-complete, dx-named, dx-rail); barsOn = [bool x4] (Boot meter)
export function EntryLockup({ variant, className = '', textColor = '#ECEFF2', svgRef, style, barsOn = null }) {
  const id = 'e' + uid(useId());
  return (
    <svg ref={svgRef} className={`dx-sym dx-${variant} ${className}`} viewBox={LOCKUP.viewBox} width={LW} height={LH} role="img" aria-label="DBOps"
      style={{ '--dx': SYMBOL_DX + 'px', width: '100%', height: 'auto', ...style }}>
      <defs><SymDefs id={id} /><LinGrads id={id + 'L'} grads={{ power: LOCKUP.grads.power, sep: LOCKUP.grads.sep }} /></defs>
      <g transform={`translate(${TX} ${TY}) scale(${S})`}><g className="dx-symg"><Parts id={id} ghost={variant === 'boot'} outline={variant === 'boot'} barsOn={barsOn} /></g></g>
      <g className="dx-word">
        <rect x={LOCKUP.sep[0]} y={LOCKUP.sep[1]} width={LOCKUP.sep[2]} height={LOCKUP.sep[3]} fill={`url(#${id}Lsep)`} />
        {LOCKUP.text.map((d, i) => <path key={i} d={d} fill={textColor} />)}
        <rect x={LOCKUP.power[0]} y={LOCKUP.power[1]} width={LOCKUP.power[2]} height={LOCKUP.power[3]} rx={LOCKUP.power[4]} fill={`url(#${id}Lpower)`} />
      </g>
    </svg>
  );
}

export function SeekSymbol() {
  const id = 'k' + uid(useId());
  return (
    <svg className="dx-sym dx-seek" viewBox={SYMBOL.viewBox} width="1920" height="1490" aria-hidden="true">
      <defs><SymDefs id={id} /></defs><Parts id={id} led={false} />
    </svg>
  );
}

export function NotFoundGlyphs() {
  const id = 'n' + uid(useId());
  const [bx, by, bw, bh, br] = A.power;
  return (
    <svg className="dx-nfglyph" viewBox={A.nfViewBox} width="640" height="225" role="img" aria-label="404">
      <defs><linearGradient id={`${id}bar`} x1="0" y1="0" x2="0" y2="1">{toneStops('brand', 'p').map(([o, col], i) => <stop key={i} offset={o} stopColor={col} />)}</linearGradient></defs>
      <path d={A.four} fill="#FFFFFF" fillRule="evenodd" stroke="#FFFFFF" strokeWidth="6" strokeLinejoin="round" />
      <g transform="translate(460 0)"><path d={A.four} fill="#FFFFFF" fillRule="evenodd" stroke="#FFFFFF" strokeWidth="6" strokeLinejoin="round" /></g>
      <path d={A.ring} fill="#FFFFFF" />
      <rect x={bx} y={by} width={bw} height={bh} rx={br} fill="#3A424C" />
      <rect className="dx-olit" x={bx} y={by} width={bw} height={bh} rx={br} fill={`url(#${id}bar)`} />
    </svg>
  );
}
