// design/globalStyle.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// The app-wide CSS (focus rings, motion, scrollbars, fold, fade-up ...).

export const GLOBAL_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');
  :root { --ease-out: cubic-bezier(.2,.8,.2,1); --dur-1: 120ms; --dur-2: 180ms; --dur-3: 240ms; }
  .app-root { font-family: 'Geist', 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; font-feature-settings: 'ss01', 'cv11'; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
    transition: background-color 200ms var(--ease-out), color 200ms var(--ease-out); }
  .mono { font-family: 'Geist Mono', 'JetBrains Mono', ui-monospace, 'SF Mono', monospace; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .text-\[10px\] { font-size: 11px !important; }   /* design doc §4: minimum 11px */
  .text-\[11px\] { font-size: 12px !important; }
  .eyebrow { font-size: 11px; font-weight: 500; letter-spacing: 0.06em; text-transform: uppercase; }
  ::selection { background: var(--c-signal-a); }
  * { scrollbar-width: thin; scrollbar-color: var(--c-hairline) transparent; }
  *::-webkit-scrollbar { width: 10px; height: 10px; }
  *::-webkit-scrollbar-track { background: transparent; }
  *::-webkit-scrollbar-thumb { background-color: var(--c-hairline); border-radius: 10px; border: 3px solid transparent; background-clip: padding-box; }
  *::-webkit-scrollbar-thumb:hover { background-color: var(--c-text-tertiary); }
  button { transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out), opacity var(--dur-1) var(--ease-out); }
  button:disabled { cursor: not-allowed; }
  .focusable:focus-visible, button:focus-visible, a:focus-visible, [role=button]:focus-visible { outline: 2px solid var(--c-signal); outline-offset: 2px; }
  select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not(.bare) { transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out); }
  select:focus, textarea:focus, input:not([type=checkbox]):not([type=radio]):not([type=range]):not(.bare):focus { outline: none; border-color: var(--c-signal) !important; box-shadow: 0 0 0 3px var(--c-signal-a); }
  input.bare:focus { outline: none; }
  input[type=checkbox], input[type=radio] { accent-color: var(--c-signal); }
  input::placeholder, textarea::placeholder { color: var(--c-text-tertiary); }
  @keyframes pulse-ring { 0% { transform: scale(1); opacity: 0.55; } 100% { transform: scale(2.6); opacity: 0; } }
  @keyframes skel-shimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
  .skel { background: linear-gradient(90deg, var(--c-raised) 25%, var(--c-hairline) 50%, var(--c-raised) 75%); background-size: 800px 100%; animation: skel-shimmer 1.4s ease-in-out infinite; border-radius: 6px; }
  /* Brand 3: no spinners any more (the rotating keyframes are gone): every wait is the Heartbeat (design/components/motion.jsx) */
  .row-hover:hover { background-color: var(--c-raised); }
  /* Batch 73 (E6): compact density for every DataTable */
  table.dt-compact > tbody > tr > td { padding-top: 4px !important; padding-bottom: 4px !important; }
  table.dt-compact > thead > tr > th { padding-top: 4px !important; padding-bottom: 4px !important; }
  @keyframes sidebar-in { from { transform: translateX(-14px); opacity: 0.3; } to { transform: translateX(0); opacity: 1; } }
  @keyframes toast-in { from { transform: translateX(24px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
  @keyframes toast-bar { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  @keyframes fade-up { from { transform: translateY(6px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .fade-up { animation: fade-up 220ms var(--ease-out) backwards; }   /* fill 'backwards': no persistent transform, so cards don't trap popovers */
  @keyframes page-in { from { transform: translateY(4px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .page-in { animation: page-in var(--dur-3) var(--ease-out) backwards; }
  @keyframes overlay-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes pop-in { from { transform: translateY(6px) scale(0.98); opacity: 0; } to { transform: translateY(0) scale(1); opacity: 1; } }
  .overlay { animation: overlay-in var(--dur-2) var(--ease-out); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
  .pop-in { animation: pop-in var(--dur-3) var(--ease-out); }
  @keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  .breathe { animation: breathe 2s ease-in-out infinite; }
  @keyframes crit-glow { 0%,100% { box-shadow: 0 0 0 0 rgba(255,92,108,0.0); } 50% { box-shadow: 0 0 0 4px rgba(255,92,108,0.18); } }
  .fold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-2) var(--ease-out); }
  .fold.open { grid-template-rows: 1fr; }
  .fold > .fold-inner { overflow: hidden; min-height: 0; }
  .chev { transition: transform var(--dur-2) var(--ease-out); }
  .chev.open { transform: rotate(90deg); }
  .lift { transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), border-color var(--dur-1) var(--ease-out); }
  .lift:not(:disabled):hover { transform: translateY(-2px); box-shadow: var(--shadow-hover); }
  .fleet-strip { height: 4px; transition: height var(--dur-2) var(--ease-out); }
  .fleet-strip:hover { height: 10px; }
  .fleet-strip > button { transition: filter var(--dur-1) var(--ease-out), opacity var(--dur-1); }
  .fleet-strip > button:hover { filter: brightness(1.25); }
  kbd.k { font-family: 'Geist Mono', 'JetBrains Mono', monospace; font-size: 11px; line-height: 1; padding: 3px 5px; border-radius: 5px; border: 1px solid var(--c-hairline); background: var(--c-raised); color: var(--c-text-tertiary); }
  .tab:hover { color: var(--c-text-primary) !important; }
  .noscrollbar { scrollbar-width: none; } .noscrollbar::-webkit-scrollbar { display: none; }
  .jump > span { transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out); }
  .jump:not(:disabled):hover > span { transform: rotate(45deg) scale(1.35); }
  @keyframes env-flash { 0% { box-shadow: 0 0 0 0 transparent; } 25% { box-shadow: 0 0 0 2px var(--flash); background-color: var(--flash-bg); } 100% { box-shadow: 0 0 0 0 transparent; } }
  .env-flash { animation: env-flash 1100ms var(--ease-out); }
  @keyframes diamond-glow { 0%, 100% { box-shadow: 0 0 0 2px var(--glow-soft), 0 0 8px 1px var(--glow); } 50% { box-shadow: 0 0 0 3px var(--glow-soft), 0 0 14px 3px var(--glow); } }
  .diamond-glow { animation: diamond-glow 2.4s ease-in-out infinite; }
  @keyframes breathe-ring { 0%, 100% { box-shadow: 0 0 0 0 var(--c-signal-a); } 50% { box-shadow: 0 0 0 5px var(--c-signal-a); } }
  .breathe-ring { animation: breathe-ring 2.6s ease-in-out infinite; }
  @keyframes log-in { from { opacity: 0; transform: translateX(-6px); background-color: rgba(184,242,74,0.10); } to { opacity: 1; transform: none; } }
  .log-in { animation: log-in 700ms var(--ease-out); }
  @keyframes dg-flow { to { stroke-dashoffset: -28; } }
  .dg-flow { animation: dg-flow 0.9s linear infinite; } .dg-flow.slow { animation-duration: 2.2s; }
  .reduce-motion *, .reduce-motion *::before, .reduce-motion *::after { animation: none !important; transition: none !important; }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; } }
  /* Brand 3 (reduced-motion audit): a stopped toast bar stays full instead of emptying at once; html.reduce-motion = Profile › Reduce motion
     (set on <html> so pop-ups and menus outside the app frame follow it). The loaders keep breathing on purpose: design/motionStyle.js. */
  @media (prefers-reduced-motion: reduce) { .toast-bar { animation: none !important; } }
  .reduce-motion .toast-bar { animation: none !important; }
  .tbl-scroll { max-height: 460px; overflow: auto; }
  .tbl-scroll thead th { position: sticky; top: 0; background: var(--c-surface); z-index: 1; }
  .card-export { opacity: 0; transition: opacity var(--dur-1) var(--ease-out); }
  .has-export:hover .card-export, .card-export:focus-within, .card-export.open { opacity: 1; }
`;
