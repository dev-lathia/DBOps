// features/entry/entryStyle.js — Brand 2: the CSS of the entry moments (login, Power on, Boot meter, 404), ported from the approved
// loader concepts (references/brand/loader-concepts.html). Everything is prefixed dx- so nothing leaks into the app.
//   .dx-reduced   on an entry root = the user asked for reduced motion: fades only, nothing moves.
//   .dx-calm      on a cinematic background = the speed guard stopped its endless motion (clouds, glow breathing, light pulses);
//                 it still fades in and looks the same, it just stands still.
export const ENTRY_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap');
.dx-root { font-family:'Geist','Inter',system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
.dx-mono { font-family:'Geist Mono',ui-monospace,Consolas,monospace; }

/* ---------- the cinematic background (login, Power on, 404): dark, two light strings in the corners, slow fog */
.dx-cine { position:absolute; inset:0; overflow:hidden; opacity:0; background:#001407; pointer-events:none; }
.dx-cine svg { position:absolute; inset:0; width:100%; height:100%; display:block; }
.dx-cine.dx-on { animation:dx-fade .5s forwards; }
.dx-cine .bandsin, .dx-cine .fogin, .dx-cine .peakin { opacity:0; }
.dx-cine.dx-on .bandsin { animation:dx-fade 1.6s .55s forwards; }
.dx-cine.dx-on .tl .bandsin { animation:dx-fade 1.6s .55s forwards, dx-glowB 16s 2.2s ease-in-out infinite alternate; }
.dx-cine.dx-on .br .bandsin { animation:dx-fade 1.6s .55s forwards, dx-glowB 19s 6s ease-in-out infinite alternate; }
.dx-cine.dx-on .fogin { animation:dx-fade 2.4s .9s forwards; }
.dx-cine.dx-on .peakin { animation:dx-fade 1s 1s forwards; }
.dx-cine .cloud { transform-origin:800px 450px; }
.dx-cine .c1 { animation:dx-cloudA 38s ease-in-out infinite alternate, dx-cloudGlow 9s ease-in-out infinite alternate; }
.dx-cine .c2 { animation:dx-cloudB 29s ease-in-out infinite alternate, dx-cloudGlow 7s 2s ease-in-out infinite alternate; }
.dx-cine .flare { transform-box:fill-box; transform-origin:center; }
.dx-cine .tl .flare { animation:dx-flareTL 9s 2s linear infinite; } .dx-cine .br .flare { animation:dx-flareBR 11s 4.5s linear infinite; }
.dx-cine .spark { opacity:0; }
.dx-cine .tl .spark { animation:dx-sparkrun 9s 2s linear infinite; } .dx-cine .br .spark { animation:dx-sparkrun 11s 4.5s linear infinite; }
.dx-cine.dx-calm .tl .bandsin, .dx-cine.dx-calm .br .bandsin { animation:dx-fade 1.6s .55s forwards; }
.dx-cine.dx-calm .cloud, .dx-cine.dx-calm .flare { animation:none !important; }
.dx-cine.dx-calm .spark { display:none; }
.dx-reduced .dx-cine .bandsin { animation:dx-fade 1.6s .55s forwards !important; }
.dx-reduced .dx-cine .cloud, .dx-reduced .dx-cine .flare { animation:none !important; }
.dx-reduced .dx-cine .spark { display:none; }
/* Plain: the graphite stage of the app, a soft brand glow and a faint grid; no filters, nothing moves */
.dx-plain { position:absolute; inset:0; pointer-events:none; background-color:#0B0D10;
  background-image:radial-gradient(ellipse at 50% 45%,rgba(184,242,74,.10),rgba(184,242,74,0) 55%),linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);
  background-size:100% 100%,22px 22px,22px 22px; opacity:0; animation:dx-fade .4s forwards; }
.dx-plain.dx-light { background-color:#F4F5F2; background-image:radial-gradient(ellipse at 50% 45%,rgba(124,190,40,.16),rgba(124,190,40,0) 55%),linear-gradient(rgba(0,0,0,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(0,0,0,.04) 1px,transparent 1px); }

/* ---------- the symbol and its moving parts */
.dx-sym { display:block; overflow:visible; }
.dx-sym .dx-bar, .dx-sym .dx-chev, .dx-sym .dx-tri, .dx-sym .dx-tr, .dx-sym .dx-led, .dx-sym .dx-symg { transform-box:fill-box; }
.dx-sym .dx-ghost, .dx-sym .dx-trail { display:none; }
/* the dot is a cut-out in the top bar; only while something is working does a light blink inside it */
.dx-sym .dx-led { opacity:0; filter:drop-shadow(0 0 40px rgba(220,255,150,.95)); }
.dx-sym .dx-tr { opacity:0; transform-origin:right center; }
.dx-sym .dx-word { clip-path:inset(0 100% 0 0); }

/* ---------- Boot meter: each bar fills when a real loading step finishes, the light blinks while it works */
.dx-boot .dx-chev { fill-opacity:0; stroke-width:16; stroke-linejoin:round; stroke-dasharray:1; stroke-dashoffset:1; }
.dx-boot.dx-draw .dx-chev { animation:dx-draw 1s cubic-bezier(.4,0,.2,1) forwards, dx-fillin .4s .85s forwards; }
.dx-boot .dx-ghost { display:inline; opacity:.13; }
.dx-boot .dx-bar { clip-path:inset(0 100% 0 0); transition:clip-path .5s cubic-bezier(.2,.8,.2,1); }
.dx-boot .dx-bar.dx-on { clip-path:inset(0 0 0 0); }
.dx-boot .dx-led { animation:dx-led 1.1s ease-in-out infinite; }
.dx-boot.dx-complete .dx-led { animation:none; opacity:0; transition:opacity .4s; }
.dx-boot .dx-trail, .dx-power .dx-trail { display:inline; }
.dx-boot .dx-tri, .dx-power .dx-tri { opacity:0; transform:translateX(-125%) scaleX(1.35) skewX(-14deg); filter:blur(18px); }
.dx-boot .dx-tri { transition:opacity .25s, transform .75s cubic-bezier(.5,0,.2,1.22), filter .65s; }
.dx-boot.dx-done .dx-tri { opacity:1; transform:none; filter:blur(0) drop-shadow(0 0 26px rgba(184,242,74,.55)); }
.dx-boot.dx-done .dx-tr { animation:dx-trail .65s .32s cubic-bezier(.2,.8,.2,1) forwards; }
.dx-boot.dx-done .dx-tr.dx-t0 { animation-delay:.36s } .dx-boot.dx-done .dx-tr.dx-t2 { animation-delay:.28s }
.dx-boot .dx-symg { transform:translateX(var(--dx,0px)); transition:transform .7s cubic-bezier(.2,.8,.2,1); }
.dx-boot.dx-named .dx-symg { transform:none; }
.dx-boot .dx-word { transition:clip-path .7s cubic-bezier(.2,.8,.2,1); }
.dx-boot.dx-named .dx-word { clip-path:inset(0 0 0 0); }
.dx-boot.dx-named.dx-rail .dx-word { clip-path:inset(0 100% 0 0); }
.dx-reduced .dx-boot .dx-chev { stroke:none; fill-opacity:0; transition:fill-opacity .5s; }
.dx-reduced .dx-boot.dx-draw .dx-chev { animation:none; fill-opacity:1; }
.dx-reduced .dx-boot .dx-bar { clip-path:none; opacity:0; transition:opacity .45s; }
.dx-reduced .dx-boot .dx-bar.dx-on { opacity:1; }
.dx-reduced .dx-boot .dx-tri { transform:none; filter:none; transition:opacity .5s; }
.dx-reduced .dx-boot .dx-tr { animation:none !important; }
.dx-reduced .dx-boot .dx-symg { transform:none; transition:none; }
.dx-reduced .dx-boot .dx-word { clip-path:none; opacity:0; transition:opacity .5s; }
.dx-reduced .dx-boot.dx-named .dx-word { opacity:1; } .dx-reduced .dx-boot.dx-named.dx-rail .dx-word { opacity:0; }
.dx-bootlayer { position:fixed; inset:0; z-index:90; }
.dx-bootlayer .dx-plain { animation:none; opacity:1; transition:opacity .5s .2s; }
.dx-bootlayer.dx-handoff .dx-plain, .dx-bootlayer.dx-handoff .dx-steps { opacity:0; }
.dx-bootwrap { position:absolute; left:50%; top:46%; transform:translate(-50%,-50%); transform-origin:top left; }
.dx-bootlayer.dx-handoff .dx-bootwrap { transition:transform .8s cubic-bezier(.2,.8,.2,1), opacity .3s .7s; }
.dx-bootlayer.dx-gone { opacity:0; transition:opacity .3s; pointer-events:none; }
.dx-steps { position:absolute; left:50%; top:calc(46% + 84px); transform:translateX(-50%); display:flex; gap:18px; font-size:12px; color:#6B747E; transition:opacity .3s; white-space:nowrap; }
.dx-steps span { display:inline-flex; align-items:center; gap:6px; }
.dx-steps i { width:14px; height:14px; border-radius:50%; border:1.5px solid #262C34; display:inline-flex; transition:all .2s; }
.dx-steps .dx-ok { color:#ECEFF2; } .dx-steps .dx-ok i { background:#B8F24A; border-color:#B8F24A; }
.dx-steps .dx-now i { border-color:#B8F24A; border-top-color:transparent; animation:dx-spin .7s linear infinite; }
.dx-light .dx-steps .dx-ok { color:#15181B; } .dx-light .dx-steps i { border-color:#DFE2DB; }
.dx-light .dx-steps .dx-ok i { background:#4C8A0E; border-color:#4C8A0E; } .dx-light .dx-steps .dx-now i { border-color:#4C8A0E; border-top-color:transparent; }
@media (max-width:640px) { .dx-steps { flex-direction:column; gap:6px; align-items:flex-start; } }

/* ---------- Power on (once, right after signing in): bars, a beat, the triangle runs out, the D closes, the name; any key skips */
/* the entry stage: login and Power on share it, so the background never changes under you; it fades away into the app */
.dx-stage { position:fixed; inset:0; z-index:95; overflow:auto; background:#0B0D10; }
.dx-stage > .dx-cine, .dx-stage > .dx-plain { position:fixed; }
.dx-stage.dx-out { animation:dx-fadeout .6s forwards; pointer-events:none; }
.dx-pwlayer { position:absolute; inset:0; overflow:hidden; cursor:pointer; }
.dx-pw { position:absolute; left:50%; top:47%; transform:translate(-50%,-50%); z-index:2; width:min(530px,86vw); }
.dx-pw .dx-sym { width:100%; height:auto; }
.dx-power .dx-symg { transform:translateX(var(--dx,0px)) scale(1.9); transform-origin:center; }
.dx-go .dx-power .dx-symg { animation:dx-settle .85s calc(var(--t0) + 2.75s) cubic-bezier(.65,0,.2,1) forwards; }
.dx-ring { position:absolute; left:50%; top:47%; width:20px; height:20px; margin:-10px 0 0 -10px; border-radius:50%; border:2px solid #B8F24A; opacity:0; z-index:1; }
.dx-power .dx-chev { clip-path:inset(0 100% 0 0); }
.dx-power .dx-bar { opacity:0; transform:translateX(-60%); }
.dx-sheen { position:absolute; inset:0; z-index:3; pointer-events:none; background:linear-gradient(105deg,transparent 40%,rgba(255,255,255,.16) 50%,transparent 60%); transform:translateX(-100%); }
.dx-welcome { position:absolute; left:50%; top:calc(47% + 96px); z-index:2; transform:translateX(-50%); color:#A3ABB4; font-size:14px; opacity:0; white-space:nowrap; max-width:92vw; overflow:hidden; text-overflow:ellipsis; text-align:center; }
.dx-welcome b { color:#ECEFF2; font-weight:500; }
.dx-skip { position:absolute; right:18px; bottom:14px; z-index:3; font-size:11.5px; color:#6B747E; opacity:0; }
.dx-go .dx-skip { animation:dx-fade .4s calc(var(--t0) + .8s) forwards; }
.dx-go .dx-ring { animation:dx-ring .7s var(--t0) cubic-bezier(.2,.8,.2,1) forwards; }
.dx-go .dx-power .dx-bar { animation:dx-stream .42s cubic-bezier(.2,.8,.2,1) forwards; }
.dx-go .dx-power .dx-b1 { animation-delay:calc(var(--t0) + .1s) } .dx-go .dx-power .dx-b2 { animation-delay:calc(var(--t0) + .18s) }
.dx-go .dx-power .dx-b3 { animation-delay:calc(var(--t0) + .26s) } .dx-go .dx-power .dx-b4 { animation-delay:calc(var(--t0) + .34s) }
.dx-go .dx-power .dx-led { animation:dx-led 1s calc(var(--t0) + .3s) 2 ease-in-out; }
.dx-go.dx-wait .dx-power .dx-led { animation:dx-led 1.1s ease-in-out infinite; }
.dx-go .dx-power .dx-tri { animation:dx-dash .7s calc(var(--t0) + .95s) cubic-bezier(.5,0,.2,1.22) forwards; }
.dx-go .dx-power .dx-tr { animation:dx-trail .65s calc(var(--t0) + 1.25s) cubic-bezier(.2,.8,.2,1) forwards; }
.dx-go .dx-power .dx-tr.dx-t0 { animation-delay:calc(var(--t0) + 1.29s) } .dx-go .dx-power .dx-tr.dx-t2 { animation-delay:calc(var(--t0) + 1.21s) }
.dx-go .dx-power .dx-chev { animation:dx-wipe .75s calc(var(--t0) + 1.8s) cubic-bezier(.4,0,.2,1) forwards; }
.dx-go .dx-power .dx-word { animation:dx-wipe .7s calc(var(--t0) + 3.2s) cubic-bezier(.4,0,.2,1) forwards; }
.dx-go .dx-sheen { animation:dx-sheen .9s calc(var(--t0) + 3.95s) ease-in-out forwards; }
.dx-go .dx-welcome { animation:dx-fade .5s calc(var(--t0) + 4s) forwards; }
.dx-pwlayer:not(.dx-isplain) .dx-sheen { display:none; }
.dx-reduced .dx-pw { opacity:0; }
.dx-reduced .dx-ring, .dx-reduced .dx-sheen { display:none; }
.dx-reduced .dx-power .dx-bar, .dx-reduced .dx-power .dx-tri, .dx-reduced .dx-power .dx-chev, .dx-reduced .dx-power .dx-word, .dx-reduced .dx-power .dx-symg { animation:none !important; opacity:1; transform:none; filter:none; clip-path:none; }
.dx-reduced .dx-power .dx-tr { animation:none !important; }
.dx-reduced.dx-go .dx-pw { animation:dx-fade .7s var(--t0) forwards; }
.dx-reduced.dx-go .dx-welcome { animation-delay:calc(var(--t0) + .8s); }

/* ---------- 404: the triangle runs out of the bars looking for the page, finds nothing, comes back; the dot stays dark */
.dx-nf { position:fixed; inset:0; overflow:auto; background:#021009; color:#ECEFF2; }
.dx-nf .dx-cine, .dx-nf .dx-plain { position:fixed; }
.dx-nf::after { content:""; position:fixed; inset:0; z-index:1; pointer-events:none; background:radial-gradient(ellipse 42% 48% at 50% 52%,rgba(1,8,4,.78),rgba(1,8,4,.35) 60%,transparent 85%); }
.dx-nflogo { position:fixed; left:24px; top:22px; z-index:3; }
.dx-nfmain { position:relative; z-index:2; min-height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:80px 16px 40px; text-align:center; }
.dx-nfhero { display:flex; align-items:center; gap:clamp(14px,3vw,30px); width:min(520px,92%); }
.dx-nfhero .dx-seek { width:30%; height:auto; flex:none; }
.dx-seek .dx-tri { animation:dx-seek 3.2s cubic-bezier(.5,0,.3,1) infinite; }
.dx-seek .dx-trail { display:inline; } .dx-seek .dx-tr { animation:dx-seektrail 3.2s cubic-bezier(.5,0,.3,1) infinite; }
.dx-seek .dx-tr.dx-t0 { animation-delay:.05s } .dx-seek .dx-tr.dx-t2 { animation-delay:-.05s }
.dx-reduced .dx-seek .dx-tri, .dx-reduced .dx-seek .dx-tr { animation:none; }
.dx-nfglyph { flex:1; min-width:0; height:auto; display:block; overflow:visible; }
.dx-olit { filter:drop-shadow(0 0 5px rgba(200,255,150,.8)) drop-shadow(0 0 16px rgba(80,240,90,.6)); opacity:0; animation:dx-neon 5.5s steps(1,end) infinite; }
.dx-reduced .dx-olit { animation:none; opacity:0; }
.dx-nf h1 { margin:24px 0 6px; font:600 28px/1.2 'Geist',system-ui,sans-serif; letter-spacing:-.4px; }
.dx-nfsub { margin:0 0 20px; color:#A3ABB4; font-size:14px; max-width:460px; }
.dx-trace { display:flex; align-items:center; flex-wrap:wrap; justify-content:center; gap:6px; font:500 13px 'Geist Mono',ui-monospace,monospace; min-height:34px; max-width:min(720px,94vw); }
.dx-trace .dx-sep { color:#6B747E; }
.dx-chip { display:inline-flex; align-items:center; gap:7px; padding:6px 11px; border-radius:9px; border:1px solid rgba(255,255,255,.10); background:rgba(5,12,8,.65); color:#6B747E; backdrop-filter:blur(6px); transition:color .25s, border-color .25s, background .25s, box-shadow .25s; max-width:100%; }
.dx-chip > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dx-chip small { color:#6B747E; font-size:11px; }
.dx-chip i { width:14px; height:14px; display:inline-flex; align-items:center; justify-content:center; flex:none; }
.dx-chip.dx-ok { color:#ECEFF2; border-color:rgba(184,242,74,.35); } .dx-chip.dx-ok i { color:#B8F24A; }
.dx-chip.dx-now { color:#ECEFF2; border-color:rgba(184,242,74,.6); box-shadow:0 0 0 3px rgba(184,242,74,.12); }
.dx-chip.dx-bad { color:#F5B53D; border-color:rgba(245,181,61,.55); background:rgba(40,26,4,.55); animation:dx-shake .4s; }
.dx-chip.dx-bad > span { text-decoration:line-through; text-decoration-color:rgba(245,181,61,.7); }
.dx-reduced .dx-chip.dx-bad { animation:none; }
.dx-didyou { margin:16px 0 0; font-size:13px; color:#A3ABB4; opacity:0; transition:opacity .4s; min-height:20px; } .dx-didyou.dx-on { opacity:1; }
.dx-didyou a { color:#B8F24A; text-decoration:underline; text-underline-offset:3px; cursor:pointer; font:500 12.5px 'Geist Mono',ui-monospace,monospace; }
.dx-nfbtns { display:flex; align-items:center; gap:10px; margin-top:22px; flex-wrap:wrap; justify-content:center; }
.dx-btn1, .dx-btn2 { display:inline-flex; align-items:center; gap:8px; height:40px; padding:0 16px; border-radius:10px; font:600 13px 'Geist',system-ui,sans-serif; cursor:pointer; transition:filter .12s, transform .12s, background .12s; }
.dx-btn1 { border:0; background:#B8F24A; color:#0B0D10; } .dx-btn1:hover { filter:brightness(1.06); } .dx-btn1:active, .dx-btn2:active { transform:translateY(1px); }
.dx-btn2 { border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.04); color:#ECEFF2; font-weight:500; } .dx-btn2:hover { background:rgba(255,255,255,.08); }
.dx-btn1:focus-visible, .dx-btn2:focus-visible, .dx-didyou a:focus-visible, .dx-link:focus-visible { outline:2px solid #B8F24A; outline-offset:3px; }
.dx-nfk { margin:14px 0 0; color:#6B747E; font-size:12px; }
.dx-kbd { font:11px 'Geist Mono',ui-monospace,monospace; border:1px solid #262C34; border-bottom-width:2px; border-radius:5px; padding:1px 5px; color:#A3ABB4; }
@media (max-width:640px) { .dx-nf h1 { font-size:22px; } .dx-nflogo { left:16px; top:16px; } }

/* ---------- keyframes */
@keyframes dx-fade { to { opacity:1; } }
@keyframes dx-fadeout { to { opacity:0; } }
@keyframes dx-glowB { 0% { opacity:1 } 100% { opacity:.8 } }
@keyframes dx-cloudA { 0% { translate:0 0; scale:1 } 50% { translate:-140px 50px; scale:1.14 } 100% { translate:70px -40px; scale:1.05 } }
@keyframes dx-cloudB { 0% { translate:0 0; scale:1.08 } 50% { translate:120px -30px; scale:1 } 100% { translate:-60px 60px; scale:1.16 } }
@keyframes dx-cloudGlow { 0% { opacity:.35 } 100% { opacity:.62 } }
@keyframes dx-sparkrun { 0% { opacity:0; transform:translateX(-1150px) } 4% { opacity:1 } 26% { opacity:1 } 30% { opacity:0; transform:translateX(1150px) } 100% { opacity:0; transform:translateX(1150px) } }
@keyframes dx-flareTL { 0%,11% { transform:scale(1); opacity:.8 } 15% { transform:scale(1.45); opacity:1 } 20%,100% { transform:scale(1); opacity:.8 } }
@keyframes dx-flareBR { 0%,10% { transform:scale(1); opacity:.8 } 14.2% { transform:scale(1.45); opacity:1 } 16%,100% { transform:scale(1); opacity:.8 } }
@keyframes dx-draw { to { stroke-dashoffset:0; } }
@keyframes dx-fillin { to { fill-opacity:1; stroke-opacity:0; } }
@keyframes dx-led { 0%,100% { opacity:0 } 12%,38% { opacity:1 } 62% { opacity:0 } }
@keyframes dx-dash { to { opacity:1; transform:none; filter:blur(0) drop-shadow(0 0 26px rgba(184,242,74,.55)); } }
@keyframes dx-trail { 0% { opacity:0; transform:scaleX(.15) } 30% { opacity:.9; transform:scaleX(1) } 100% { opacity:0; transform:translateX(-70%) scaleX(.3) } }
@keyframes dx-spin { to { transform:rotate(360deg) } }
@keyframes dx-ring { 0% { opacity:.9; transform:scale(1) } 100% { opacity:0; transform:scale(14) } }
@keyframes dx-wipe { to { clip-path:inset(0 0 0 0); } }
@keyframes dx-stream { to { opacity:1; transform:none; } }
@keyframes dx-sheen { to { transform:translateX(100%); } }
@keyframes dx-settle { to { transform:none; } }
@keyframes dx-shake { 0%,100% { translate:0 } 20% { translate:-5px } 40% { translate:5px } 60% { translate:-3px } 80% { translate:2px } }
@keyframes dx-neon { 0% { opacity:0 } 3% { opacity:1 } 5% { opacity:0 } 7% { opacity:1 } 8% { opacity:0 } 11% { opacity:1 } 13.5%,100% { opacity:0 } }
@keyframes dx-seektrail { 0%,14% { opacity:0; transform:scaleX(.1) } 26% { opacity:.85; transform:scaleX(1) } 42%,100% { opacity:0; transform:translateX(120%) scaleX(.3) } }
@keyframes dx-seek { 0%,12% { transform:none; opacity:1; } 45% { transform:translateX(150%); opacity:0; } 46% { transform:translateX(-60%); opacity:0; } 70%,100% { transform:none; opacity:1; } }
`;
