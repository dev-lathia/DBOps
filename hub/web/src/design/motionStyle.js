// design/motionStyle.js — Brand 3: the CSS of the motion kit (design/components/motion.jsx). Everything is mo- scoped.
// Cut from the approved concepts (references/brand/loader-concepts.html §3 Heartbeat, §4 Full speed, §5 Other moments).
// One meaning everywhere: bars moving = working; still = idle and fine; grey = not live. Small icons (under 20 px) use the bars,
// never the light in the dot (it would be 1–2 px).
// Reduced motion (the operating system's setting, or Profile › Reduce motion = .reduce-motion on <html>): nothing moves or
// blinks; the loaders only breathe (a slow fade) so a wait never looks frozen. The app-wide rules in globalStyle.js stop every
// other animation; the few rules below win over them on purpose (higher specificity + !important).

// On a light page the pale stops of the gradients would vanish into white (and these marks are small): deeper stops, one step
// further than the light favicon (Brand 1). motion.jsx tags those stops; the CSS below swaps them under [data-mode=light] (the app
// frame carries data-mode), so a theme switch needs no re-render.
export const ON_LIGHT = { '#FEFFC4': '#B5EC55', '#BAFC6E': '#5DD23F', '#A6FA62': '#56D13F', '#FFF4C8': '#FFC54A', '#FFD56E': '#F0A52C', '#FFF0D0': '#FF7A59' };

const REDUCED = `
.mo-beat .mo-bar, .mo-work .mo-bar, .mo-ref.mo-go .mo-bar, .mo-ref.mo-busy .mo-bar { clip-path:none !important; animation:mo-breathe 1.6s ease-in-out infinite !important; }
.mo-beat .mo-b2, .mo-work .mo-b2, .mo-ref.mo-go .mo-b2, .mo-ref.mo-busy .mo-b2 { animation-delay:.2s !important; }
.mo-beat .mo-b3, .mo-work .mo-b3, .mo-ref.mo-go .mo-b3, .mo-ref.mo-busy .mo-b3 { animation-delay:.4s !important; }
.mo-beat .mo-b4, .mo-work .mo-b4, .mo-ref.mo-go .mo-b4, .mo-ref.mo-busy .mo-b4 { animation-delay:.6s !important; }
.mo-ref.mo-go .mo-bar { animation-iteration-count:1 !important; }
.mo-beat .mo-led, .mo-ref .mo-led { animation:none !important; opacity:0; }
.mo-run .mo-lanes i { animation:mo-streakfade 1.4s ease-in-out infinite !important; animation-delay:var(--dl) !important; transform:none !important; }
.mo-run .mo-ghost { opacity:0 !important; transform:none !important; }
.mo-run .mo-main, .mo-run .mo-rig, .mo-run .mo-ground, .mo-run .mo-shock { animation:none !important; transform:none !important; }
.mo-run .mo-ground { opacity:0 !important; }
.mo-clear .mo-tri, .mo-hub .mo-tri { animation:none !important; }
`;

export const MOTION_CSS = `
.mo-sym { display:block; flex:none; overflow:visible; }
.mo-sym .mo-bar, .mo-sym .mo-led, .mo-sym .mo-tri, .mo-sym .mo-chev, .mo-sym .mo-stop { transform-box:fill-box; }
.mo-sym .mo-tri, .mo-sym .mo-stop, .mo-sym .mo-chev, .mo-sym .mo-bar { transition:opacity .6s ease, filter .7s ease; }
.mo-sym .mo-led { opacity:0; }
[data-mode=light] .mo-sym stop.mo-pale { stop-color:var(--mo-l) !important; }
[data-mode=light] .mo-beat .mo-chev, [data-mode=light] .mo-beat .mo-tri { opacity:.5; }

/* Heartbeat: the loader that replaces every spinner. The bars run like a data stream; the light blinks in the dot (20 px and up). */
.mo-beat .mo-chev, .mo-beat .mo-tri, .mo-beat .mo-stop { opacity:.3; }
.mo-beat .mo-bar { animation:mo-wave 1.2s ease-in-out infinite; }
.mo-beat .mo-b2 { animation-delay:.12s } .mo-beat .mo-b3 { animation-delay:.24s } .mo-beat .mo-b4 { animation-delay:.36s }
.mo-beat .mo-led { animation:mo-led 1.1s ease-in-out infinite; }
.mo-mono .mo-chev, .mo-mono .mo-tri, .mo-mono .mo-bar, .mo-mono .mo-stop { fill:currentColor; }
.mo-loading { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; text-align:center; }
.mo-loading.mo-inline { flex-direction:row; justify-content:flex-start; gap:8px; }
.mo-loading .mo-what { font-size:12.5px; }

/* the small per-database status icon: still = idle and fine, bars moving = a live read is running, grey = no data / not live */
.mo-db.mo-off .mo-chev, .mo-db.mo-off .mo-bar, .mo-db.mo-off .mo-tri, .mo-db.mo-off .mo-stop { filter:grayscale(1); opacity:.45; }
.mo-work .mo-bar { animation:mo-wave 1.2s ease-in-out infinite; }
.mo-work .mo-b2 { animation-delay:.12s } .mo-work .mo-b3 { animation-delay:.24s } .mo-work .mo-b4 { animation-delay:.36s }

/* Refresh: the bars run twice on a click, and keep running while the data reloads */
.mo-ref .mo-chev, .mo-ref .mo-tri, .mo-ref .mo-stop { opacity:.9; }
.mo-ref.mo-go .mo-bar { animation:mo-wave 1.1s ease-in-out 2; }
.mo-ref.mo-busy .mo-bar { animation:mo-wave 1.1s ease-in-out infinite; }
.mo-ref.mo-go .mo-b2, .mo-ref.mo-busy .mo-b2 { animation-delay:.1s } .mo-ref.mo-go .mo-b3, .mo-ref.mo-busy .mo-b3 { animation-delay:.2s } .mo-ref.mo-go .mo-b4, .mo-ref.mo-busy .mo-b4 { animation-delay:.3s }
.mo-ref.mo-go .mo-led { animation:mo-led 1.1s ease-in-out 2; }

/* All clear: the symbol at rest; now and then the triangle glows once */
.mo-clear { display:flex; flex-direction:column; align-items:center; gap:10px; text-align:center; }
.mo-clear .mo-tri { animation:mo-calm 6s ease-in-out infinite; }

/* the link to the hub: lost = the symbol goes grey and its triangle fades in and out; back = the colour cross-fades back */
.mo-hub .mo-chev, .mo-hub .mo-bar, .mo-hub .mo-tri { transition:filter .7s ease, opacity .7s ease; }
.mo-hub.mo-lost .mo-chev, .mo-hub.mo-lost .mo-bar { filter:grayscale(1) brightness(.6); }
.mo-hub.mo-lost .mo-tri { filter:grayscale(1) brightness(.6); animation:mo-lostpulse 1.6s ease-in-out infinite; }
.mo-hubcard { position:absolute; left:50%; top:12px; transform:translateX(-50%); z-index:35; display:flex; align-items:center; gap:12px; padding:10px 12px 10px 14px; border-radius:14px; width:max-content; max-width:min(560px, calc(100vw - 32px)); animation:mo-cardin .3s cubic-bezier(.2,.8,.2,1); }
.mo-hubcard .mo-state { font-weight:600; font-size:13px; transition:color .6s ease; }
.mo-hubcard .mo-sub { font-size:12px; }

/* Full speed: only for waits over 2 s. The whole logo races: it leans and shakes, a smeared trail of the D stretches out behind
   it, speed lines rush past and the floor glow streaks under it. When the data arrives it brakes, rocks back and settles. */
.mo-run { position:relative; display:flex; align-items:center; gap:18px; overflow:hidden; }
.mo-run .mo-lanes { position:absolute; left:0; top:0; bottom:0; width:var(--mo-lanes, 170px); overflow:hidden; pointer-events:none;
  -webkit-mask-image:linear-gradient(90deg,transparent,#000 20%,#000 65%,transparent); mask-image:linear-gradient(90deg,transparent,#000 20%,#000 65%,transparent); }
.mo-run .mo-lanes i { position:absolute; left:0; border-radius:4px; background:linear-gradient(90deg,#F2FFD6,rgba(124,255,94,.75) 25%,rgba(60,220,80,0)); box-shadow:0 0 10px rgba(90,255,100,.55);
  opacity:0; transition:opacity .4s; animation:mo-windx var(--d) linear var(--dl) infinite; animation-play-state:paused; }
.mo-run.mo-moving .mo-lanes i { opacity:var(--o); animation-play-state:running; }
.mo-wwrap { position:relative; flex:none; z-index:2; }
.mo-ghost { position:absolute; inset:0; opacity:0; transition:opacity .35s, transform .45s cubic-bezier(.3,1.4,.5,1); }
.mo-moving .mo-ghost { opacity:var(--go); transform:translateX(var(--gx)) skewX(-10deg); filter:blur(var(--gb)); animation:mo-smear .32s ease-in-out infinite alternate; }
.mo-main { transition:transform .5s; }
.mo-moving .mo-main { animation:mo-shake .09s steps(2,jump-none) infinite; }
.mo-rig { transition:transform .5s cubic-bezier(.3,1.6,.5,1); }
.mo-moving .mo-rig { transform:skewX(-10deg) scaleX(1.04); }
.mo-ground { position:absolute; left:-10%; right:-10%; bottom:-12px; height:12px; border-radius:50%; background:radial-gradient(ellipse,rgba(110,255,110,.55),transparent 70%); filter:blur(5px); opacity:0; transition:opacity .4s; }
.mo-moving .mo-ground { opacity:1; animation:mo-groundrun .5s linear infinite; }
.mo-run .mo-led { opacity:0; }
.mo-moving .mo-main .mo-led { animation:mo-led 1.1s ease-in-out infinite; }
.mo-landed .mo-rig { animation:mo-brake .7s cubic-bezier(.3,1.5,.5,1); }
.mo-landed .mo-main .mo-tri { animation:mo-glow 1s ease-out; }
.mo-shock { position:absolute; top:-20%; height:140%; width:30%; right:-24%; border-radius:50%; border-right:3px solid rgba(200,255,150,.8); opacity:0; pointer-events:none; }
.mo-landed .mo-shock { animation:mo-shock .6s ease-out; }
.mo-run .mo-txt { position:relative; z-index:3; min-width:0; font-size:12.5px; }
.mo-run .mo-txt b { display:block; font-size:13px; font-weight:600; }
.mo-run .mo-txt .mo-el { font-variant-numeric:tabular-nums; }

@keyframes mo-wave { 0%,100% { opacity:.25; clip-path:inset(0 42% 0 0) } 40% { opacity:1; clip-path:inset(0 0 0 0) } }
@keyframes mo-led { 0%,100% { opacity:0 } 12%,38% { opacity:1 } 62% { opacity:0 } }
@keyframes mo-breathe { 0%,100% { opacity:.3 } 50% { opacity:1 } }
@keyframes mo-calm { 0%,70%,100% { filter:none } 84% { filter:drop-shadow(0 0 30px rgba(184,242,74,.9)) brightness(1.15) } }
@keyframes mo-lostpulse { 0%,100% { opacity:.35 } 50% { opacity:.8 } }
@keyframes mo-cardin { from { opacity:0; transform:translate(-50%,-8px) } to { opacity:1; transform:translate(-50%,0) } }
@keyframes mo-windx { from { transform:translateX(var(--from)) } to { transform:translateX(var(--to)) } }
@keyframes mo-smear { from { translate:0 0 } to { translate:-6px 0 } }
@keyframes mo-shake { 0% { translate:0 -1px } 100% { translate:1px 1px } }
@keyframes mo-groundrun { 0% { transform:scaleX(1) } 50% { transform:scaleX(1.15) translateX(-6px) } 100% { transform:scaleX(1) } }
@keyframes mo-brake { 0% { transform:skewX(-10deg) scaleX(1.04) } 45% { transform:skewX(6deg) scaleX(.98) translateX(6px) } 100% { transform:none } }
@keyframes mo-shock { 0% { opacity:.9; transform:scale(.6) } 100% { opacity:0; transform:scale(1.8) translateX(30px) } }
@keyframes mo-glow { 0% { filter:drop-shadow(0 0 60px rgba(220,255,150,1)) } 100% { filter:drop-shadow(0 0 0 rgba(220,255,150,0)) } }
@keyframes mo-streakfade { 0%,100% { opacity:0 } 40% { opacity:.7 } }

@media (prefers-reduced-motion: reduce) {${REDUCED}}
${REDUCED.replace(/(^|\n)\./g, '$1.reduce-motion .').replace(/, \./g, ', .reduce-motion .')}
`;
// Why these win: the app-wide reduced rules are `*` (no specificity) and `.reduce-motion *` (one class); every rule above has two
// classes or more, plus !important.
