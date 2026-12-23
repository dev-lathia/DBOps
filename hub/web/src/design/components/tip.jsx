// design/components/tip.jsx — Batch 82 (feature plan §15.1): the one designed tooltip of DBOps (replaces the browser's grey `title` box).
//   TipLayer   mounted once inside the app root. It shows a tooltip for ANY element carrying `data-tip="…"`, so a page only marks
//              its elements (the Batch 82 sweep turned ~400 `title=` into `data-tip=`). Optional on the element:
//                data-tip-title="…"   a bold first line
//                data-tip-keys="R"    key hints, comma separated ("G B,Ctrl K"); a trailing "(R)" in the text is shown as a key too
//                data-tip-cut="1"     only when the element's own text is actually cut short ("…")
//                data-tip-side="bottom"  prefer below (default above; it flips to stay on screen either way)
//   Tip        the same as a component: <Tip text="Refresh now" keys={['R']}><button…/></Tip> (puts the attributes on its child).
// Behaviour: hover ~400 ms (the next tip within 300 ms shows at once); keyboard focus (:focus-visible) shows it too and links it with
// aria-describedby; hides on leave, scroll, click, Esc; phones: long-press (~500 ms), never a plain tap. Drawn in a layer on top of
// everything (fixed position), max 280 px wide and wrapping, a small arrow; colours from the app root's CSS variables (light / dark).
import { Children, cloneElement, isValidElement, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { PRESS_MS, SHOW_MS, WARM_MS, tipContent, tipPlace } from '../../lib/tipText';
export { tipContent, tipPlace };
const isCut = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;

export function TipLayer() {
  const [tip, setTip] = useState(null);   // { el, content, pos }
  const st = useRef({ el: null, timer: 0, lastHide: 0, press: 0, described: false });
  const boxRef = useRef(null);
  useEffect(() => {
    const s = st.current;
    const target = (n) => (n && n.closest ? n.closest('[data-tip],[data-tip-title]') : null);
    const clear = () => { clearTimeout(s.timer); clearTimeout(s.press); };
    function hide() {
      clear();
      if (s.el) { if (s.described) s.el.removeAttribute('aria-describedby'); s.lastHide = Date.now(); }
      s.el = null; s.described = false; setTip(null);
    }
    function show(el) {
      const content = tipContent((a) => el.getAttribute(a));
      if (!content || (el.hasAttribute('data-tip-cut') && !isCut(el))) return;
      if (!el.hasAttribute('aria-describedby')) { el.setAttribute('aria-describedby', 'dbops-tip'); s.described = true; }
      s.el = el; setTip({ el, content, pos: null });
    }
    function arm(el, now) {
      if (s.el === el) return;
      if (s.el) hide();
      clear(); s.pending = el;
      if (now || Date.now() - s.lastHide < WARM_MS) show(el); else s.timer = setTimeout(() => show(el), SHOW_MS);
    }
    const over = (e) => { if (e.pointerType === 'touch') return; const el = target(e.target); if (el) arm(el); else if (s.el || s.pending) { s.pending = null; hide(); } };
    const out = (e) => { if (e.pointerType === 'touch') return; const el = target(e.target); if (!el) return; if (!el.contains(e.relatedTarget)) { s.pending = null; hide(); } };
    const down = (e) => {
      // Batch 83: on something with a right-click menu, a long-press opens the menu instead (contextMenu.jsx)
      if (e.pointerType === 'touch') { const el = target(e.target); hide(); if (el && !(e.target.closest && e.target.closest('[data-cm],[data-cm-own]'))) s.press = setTimeout(() => show(el), PRESS_MS); return; }
      hide();
    };
    const up = () => clearTimeout(s.press);
    const focusIn = (e) => { const el = target(e.target); let fv = false; try { fv = e.target.matches(':focus-visible'); } catch (_) { fv = false; } if (el && fv) arm(el, true); };
    const focusOut = () => { if (s.el) hide(); };
    const key = (e) => { if (e.key === 'Escape' && s.el) hide(); };
    const scroll = () => { if (s.el || s.pending) { s.pending = null; hide(); } };
    document.addEventListener('pointerover', over); document.addEventListener('pointerout', out);
    document.addEventListener('pointerdown', down, true); document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
    document.addEventListener('focusin', focusIn); document.addEventListener('focusout', focusOut);
    window.addEventListener('keydown', key); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', scroll);
    const gone = setInterval(() => { if (s.el && !s.el.isConnected) hide(); }, 300);
    return () => {
      clear(); clearInterval(gone);
      document.removeEventListener('pointerover', over); document.removeEventListener('pointerout', out);
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true);
      document.removeEventListener('focusin', focusIn); document.removeEventListener('focusout', focusOut);
      window.removeEventListener('keydown', key); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', scroll);
    };
  }, []);
  // place it once its size is known
  useEffect(() => {
    if (!tip || tip.pos || !boxRef.current) return;
    const b = boxRef.current.getBoundingClientRect(); const r = tip.el.getBoundingClientRect();
    setTip((t) => (t && t.el === tip.el ? { ...t, pos: tipPlace(r, { w: b.width, h: b.height }, { w: window.innerWidth, h: window.innerHeight }, tip.el.getAttribute('data-tip-side') || 'top') } : t));
  }, [tip]);
  if (!tip) return null;
  const host = (tip.el.closest && tip.el.closest('.app-root')) || document.querySelector('.app-root') || document.body;
  const { content, pos } = tip;
  return createPortal(
    <div ref={boxRef} id="dbops-tip" role="tooltip" className={pos ? 'tip-box tip-in' : 'tip-box'}
      style={{ position: 'fixed', left: pos ? pos.left : -9999, top: pos ? pos.top : 0, zIndex: 9999, maxWidth: 280, pointerEvents: 'none', padding: '6px 9px',
        borderRadius: 8, fontSize: 12, lineHeight: '17px', whiteSpace: 'pre-line', overflowWrap: 'anywhere',
        backgroundColor: 'var(--c-surface, #121519)', color: 'var(--c-text-primary, #ECEFF2)', border: '1px solid var(--c-hairline, #252A31)',
        boxShadow: 'var(--c-shadow-pop, 0 12px 28px -10px rgba(0,0,0,0.55))' }}>
      <style>{TIP_CSS}</style>
      {content.title && <span className="block font-semibold" style={{ marginBottom: content.text ? 2 : 0 }}>{content.title}</span>}
      {content.text && <span style={{ color: content.title ? 'var(--c-text-secondary, #9BA3AE)' : undefined }}>{content.text}</span>}
      {content.keys.length > 0 && <span className="inline-flex gap-1 align-middle" style={{ marginLeft: content.text || content.title ? 8 : 0 }}>{content.keys.map((k) => <kbd key={k} className="k">{k}</kbd>)}</span>}
      {pos && <span aria-hidden="true" style={{ position: 'absolute', left: pos.arrow - 5, [pos.side === 'top' ? 'bottom' : 'top']: -5, width: 9, height: 9, transform: 'rotate(45deg)',
        backgroundColor: 'var(--c-surface, #121519)', borderRight: pos.side === 'top' ? '1px solid var(--c-hairline, #252A31)' : 'none', borderBottom: pos.side === 'top' ? '1px solid var(--c-hairline, #252A31)' : 'none',
        borderLeft: pos.side === 'bottom' ? '1px solid var(--c-hairline, #252A31)' : 'none', borderTop: pos.side === 'bottom' ? '1px solid var(--c-hairline, #252A31)' : 'none' }} />}
    </div>, host);
}
const TIP_CSS = `@keyframes tip-in { from { opacity: 0; transform: translateY(3px) scale(0.98); } to { opacity: 1; transform: none; } }
.tip-in { animation: tip-in 120ms cubic-bezier(.2,.8,.2,1); }
@media (prefers-reduced-motion: reduce) { .tip-in { animation: none; } }
.reduce-motion .tip-in { animation: none; }`;

// <Tip text="Refresh now" keys={['R']} title="…" cut side="bottom"><button …/></Tip>
export function Tip({ text, title, keys, cut, side, children }) {
  const attrs = { 'data-tip': text || '', ...(title ? { 'data-tip-title': title } : {}), ...(keys && keys.length ? { 'data-tip-keys': keys.join(',') } : {}),
    ...(cut ? { 'data-tip-cut': '1' } : {}), ...(side ? { 'data-tip-side': side } : {}) };
  const only = Children.count(children) === 1 ? Children.only(children) : null;
  if (only && isValidElement(only) && typeof only.type === 'string') return cloneElement(only, attrs);
  return <span className="inline-flex" {...attrs}>{children}</span>;
}
