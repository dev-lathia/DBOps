// design/tokens.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Quiet Signal tokens: palettes (dark/light), environment hues, status colours, magnitude scale. See DBOps-UI-UX-DESIGN.md.

// Quiet Signal design tokens (references/DBOps-UI-UX-DESIGN.md §3). Every colour in the app comes from here.
// signal = Signal Lime (you / selection / primary action / brand) — never status. ok/warn/crit/info = status only.
export const palettes = {
  dark: { void: '#0B0D10', surface: '#121519', raised: '#1A1E24', hairline: '#252A31', textPrimary: '#ECEFF2', textSecondary: '#9BA3AE', textTertiary: '#7C8590',
    ok: '#2DD4BF', warn: '#F5B53D', crit: '#FF5C6C', info: '#6AA8FF', signal: '#B8F24A', onSignal: '#0B0D10', onOk: '#04211C',
    shadow: 'none', shadowPop: '0 24px 48px -12px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.03)', shadowHover: '0 10px 24px -12px rgba(0,0,0,0.6)', mode: 'dark' },
  light: { void: '#F4F5F2', surface: '#FFFFFF', raised: '#EDEFEA', hairline: '#DFE2DB', textPrimary: '#15181B', textSecondary: '#535C66', textTertiary: '#6B737D',
    ok: '#0E9384', warn: '#B7700A', crit: '#D93445', info: '#2F6FDB', signal: '#437A0C', onSignal: '#FFFFFF', onOk: '#FFFFFF',
    shadow: '0 1px 2px rgba(20,24,20,0.06), 0 1px 1px rgba(20,24,20,0.04)', shadowPop: '0 24px 48px -12px rgba(20,24,20,0.22), 0 0 0 1px rgba(20,24,20,0.04)', shadowHover: '0 10px 24px -12px rgba(20,24,20,0.25)', mode: 'light' },
};
// identity hues (environments) — never status, never a filled container (design doc §3.2)
export const ENV_HUE = {
  dark: { PROD: '#B794F6', TEST: '#7CC4FA', DEV: '#F28FC6', RND: '#CDB892', OTHER: '#94A3B8' },
  light: { PROD: '#7C3AED', TEST: '#0369A1', DEV: '#BE185D', RND: '#7C6A48', OTHER: '#64748B' },
};
export const envHue = (c, e) => { const t = ENV_HUE[c.mode === 'light' ? 'light' : 'dark']; return t[String(e || '').toUpperCase()] || t.OTHER; };
export function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.substring(0, 2), 16)},${parseInt(h.substring(2, 4), 16)},${parseInt(h.substring(4, 6), 16)},${alpha})`;
}
export const statusColor = (c, s) => {
  const k = (s || '').toString().toLowerCase();
  if (k === 'ok' || k === 'open' || k === 'online' || k === 'active') return c.ok;
  if (k === 'warn' || k === 'warning') return c.warn;
  if (k === 'crit' || k === 'critical' || k === 'error' || k === 'offline' || k === 'down' || k === 'unreachable' || k === 'listener_down') return c.crit;
  return c.textTertiary;
};
// ===========================================================================
// TABLESPACES — merged with Capacity. Expandable rows -> datafile detail.
// Columns follow the DBA's master tablespace query (allocated / free allocated / used /
// max extendable / free extendable / pct used / pct free) plus growth + predicted full date
// from the capacity rollups when history exists.
// ===========================================================================
// ===========================================================================
// Batch 36 — per-tab design primitives (design doc §13). One sequential scale for magnitude, one categorical set for
// categories (never status hues), status colours keep their meaning. Motion only on live data.
// ===========================================================================
export const seqFill = (c, t) => hexToRgba(c.signal, 0.14 + 0.71 * Math.max(0, Math.min(1, Number(t) || 0)));
export const seqInk = (c, t) => ((Number(t) || 0) > 0.5 ? c.onSignal : c.textSecondary);
export const CAT_HUES = (c) => (c.mode === 'light' ? ['#7C3AED', '#0369A1', '#BE185D', '#7C6A48', '#475569', '#437A0C'] : ['#B794F6', '#7CC4FA', '#F28FC6', '#CDB892', '#94A3B8', '#B8F24A']);
export const riskTone = (c, pct) => (pct >= 95 ? c.crit : pct >= 85 ? c.warn : null);   // = the alert engine's TS_WARN / TS_CRIT (85 / 95)
// ===========================================================================
// SHELL (Batch 34 / Quiet Signal): command palette, fleet strip, live chip, theme toggle, count-up.
// Design doc: references/DBOps-UI-UX-DESIGN.md §7–§8.
// ===========================================================================
export const prefersReducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!document.querySelector('.reduce-motion'); } catch (_e) { return false; } };
export const healthTint = (c, h) => (h === 'crit' ? c.crit : h === 'warn' ? c.warn : h === 'ok' ? hexToRgba(c.ok, 0.55) : c.hairline);
