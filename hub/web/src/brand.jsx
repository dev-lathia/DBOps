// DBOps brand — TEMPORARY artwork (Batch 34), drawn from the logo ideation file: a lime→green "D" whose right side is an
// arrow / play chevron, with server-rack slots on the left; the wordmark's "O" is a power symbol.
// When the final logo files arrive, replace the SVG inside LogoMark (and web/public/favicon.svg). Nothing else draws the logo.
import { useId } from 'react';

export function LogoMark({ size = 28, title = 'DBOps' }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} style={{ display: 'block', flexShrink: 0 }}>
      <defs>
        <linearGradient id={`g${id}`} x1="8" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#E6FF86" />
          <stop offset="0.45" stopColor="#A9EC3F" />
          <stop offset="1" stopColor="#25B04A" />
        </linearGradient>
        <mask id={`m${id}`}>
          <rect width="64" height="64" fill="#fff" />
          <path d="M22 20 H31 L43 32 L31 44 H22 Z" fill="#000" />
          <rect x="11" y="23" width="8" height="3.2" rx="1" fill="#000" />
          <rect x="11" y="30.4" width="8" height="3.2" rx="1" fill="#000" />
          <rect x="11" y="37.8" width="8" height="3.2" rx="1" fill="#000" />
        </mask>
      </defs>
      <path d="M8 8 H34.5 L58 32 L34.5 56 H8 Z" fill={`url(#g${id})`} mask={`url(#m${id})`} />
      <path d="M25.5 25.5 L36 32 L25.5 38.5 Z" fill={`url(#g${id})`} />
    </svg>
  );
}

// "DBOPS" — Geist, tracked; the O is a power symbol in Signal Lime.
export function Wordmark({ color = 'currentColor', accent = '#B8F24A', size = 15 }) {
  const o = size * 0.86;
  return (
    <span aria-label="DBOps" role="img" style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.06, color, fontWeight: 700, fontSize: size, letterSpacing: '0.08em', lineHeight: 1 }}>
      <span aria-hidden="true">DB</span>
      <svg aria-hidden="true" width={o} height={o} viewBox="0 0 24 24" fill="none" style={{ display: 'block' }}>
        <path d="M6.2 6.6a8 8 0 1 0 11.6 0" stroke={color} strokeWidth="3" strokeLinecap="round" />
        <path d="M12 2.6v8" stroke={accent} strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span aria-hidden="true">PS</span>
    </span>
  );
}
