// design/components/contextMenu.jsx — Batch 83 (feature plan §15.2): the DBOps right-click menu.
//   MenuHost        mounted once around the app (OpsDashboard). It listens for right-clicks, the Menu key / Shift+F10 and a
//                   long-press on phones, decides between OUR menu and the browser's (lib/menuModel.js wantsNative), and draws it.
//                   Things say what they are with an attribute, the host builds their menu from the app's own functions:
//                     data-cm="db-12" | "pdb-5" | "srv-3"   a database / PDB / server anywhere (sidebar, Overview, lists, fleet strip)
//                     data-cm-page                          the empty page area (Refresh, Copy link, Tell the team, Shortcuts)
//                     a recharts chart                      Copy as image, Download PNG, Copy the data as CSV (with chartData())
//   useContextMenu  for rows that build their own menu (alerts, table rows, broadcasts, bell items):
//                     const cm = useContextMenu((e, { entity }) => spec | null);  <tr {...cm}> — entity = the menu of a data-cm
//                     thing inside the row (a table row of databases gets the database's items + the table's).
//   ContextMenu     the look: a header line naming the thing, 32 px rows (icon, label, key hint), hairline groups, submenus with a
//                   chevron, risky items last in rose (they open the same confirmation as their button). 220–280 px, pop shadow.
// Keys: ↑ ↓ Home End move, Enter / Space run, → opens a submenu, ← closes it, Esc / Tab close. Opened by the keyboard, the first
// row is lit; focus goes back to where it was. Shift + right-click always gives the browser's menu.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignJustify, ArrowUpRight, Bell, BellOff, BookOpen, CalendarClock, Check, ChevronRight, Clock, Cloud, Copy, Crosshair, Database, Download, ExternalLink,
  EyeOff, Filter, GitBranch, Hand, Image, Keyboard, KeyRound, Lightbulb, Link2, PanelTop, Plug, Power, RefreshCw, Reply, Share2, Table, UserPlus, Users,
} from 'lucide-react';
import { NATIVE_SEL, chartItems, firstIndex, lastIndex, nextIndex, normalize, placeMenu, placeSub, wantsNative } from '../../lib/menuModel';
import { toCsv } from '../../lib/exportTables';
import { hexToRgba } from '../tokens';

const ICON = { refresh: RefreshCw, link: Link2, share: Share2, keyboard: Keyboard, open: ArrowUpRight, tabs: PanelTop, external: ExternalLink, copy: Copy, plug: Plug,
  calendar: CalendarClock, power: Power, cloud: Cloud, clock: Clock, hand: Hand, user: UserPlus, bell: Bell, snooze: BellOff, database: Database, book: BookOpen,
  bulb: Lightbulb, rows: AlignJustify, table: Table, filter: Filter, eyeoff: EyeOff, image: Image, download: Download, check: Check, reply: Reply, users: Users,
  branch: GitBranch, focus: Crosshair, key: KeyRound };

export const MenuCtx = createContext(null);
const KBD_MS = 700; const PRESS_MS = 500;

// a chart can carry its rows, so "Copy the data as CSV" is offered: <div {...chartData('Database size', rows)}><ResponsiveContainer…
export function chartData(name, rows) { return { 'data-chart': name, ref: (el) => { if (el) el.__dbopsChart = { name, rows: rows || [] }; } }; }

function nativeWanted(e, kbdAt) {
  const t = e.target; const keyboard = Date.now() - kbdAt < KBD_MS;
  const inNative = !!(t && t.closest && t.closest(NATIVE_SEL));
  let selected = false;
  try { const s = window.getSelection(); if (s && !s.isCollapsed && String(s).trim()) for (let i = 0; i < s.rangeCount; i++) if (s.getRangeAt(i).intersectsNode(t)) selected = true; } catch (_e) { selected = false; }
  return wantsNative({ inNative, shift: e.shiftKey, keyboard, selected });
}

// ------------------------------------------------------------------------------------------------ chart: picture and data
async function svgToPng(svg, bg) {
  const r = svg.getBoundingClientRect(); const w = Math.max(1, Math.ceil(r.width)); const h = Math.max(1, Math.ceil(r.height)); const k = 2;
  const cl = svg.cloneNode(true); const cs = getComputedStyle(svg);
  cl.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); cl.setAttribute('width', String(w)); cl.setAttribute('height', String(h));
  cl.style.fontFamily = cs.fontFamily; cl.style.color = cs.color; cl.style.fontSize = cs.fontSize;
  const img = new window.Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(cl));
  await img.decode();
  const cv = document.createElement('canvas'); cv.width = w * k; cv.height = h * k; const g = cv.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, cv.width, cv.height); g.scale(k, k); g.drawImage(img, 0, 0, w, h);
  return new Promise((res) => cv.toBlob(res, 'image/png'));
}
const stamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()); };
const slug = (s) => String(s || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chart';
function chartSpec(wrapper, app) {
  const svg = wrapper.querySelector('svg.recharts-surface') || wrapper.querySelector('svg'); if (!svg) return null;
  const host = wrapper.closest('[data-chart]'); const data = host && host.__dbopsChart;
  const card = wrapper.closest('[data-card-title]');
  const title = (data && data.name) || (card && card.getAttribute('data-card-title')) || 'Chart';
  const bg = getComputedStyle(document.querySelector('.app-root') || document.body).getPropertyValue('--c-surface').trim() || '#121519';
  const fail = (e) => app.toast && app.toast.err('Could not make the picture: ' + (e && e.message ? e.message : 'unknown error'));
  return chartItems({
    title,
    canCopyImage: !!(window.isSecureContext && window.ClipboardItem && navigator.clipboard && navigator.clipboard.write),
    copyImage: () => svgToPng(svg, bg).then((b) => navigator.clipboard.write([new window.ClipboardItem({ 'image/png': b })])).then(() => app.toast && app.toast.ok('Chart copied as a picture')).catch(fail),
    downloadPng: () => svgToPng(svg, bg).then((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'dbops-' + slug(title) + '-' + stamp() + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }).catch(fail),
    copyCsv: data && data.rows && data.rows.length ? () => {
      const keys = [...new Set(data.rows.flatMap((r) => Object.keys(r || {})))].filter((k) => !k.startsWith('_'));
      return app.act.copy(toCsv([[keys, ...data.rows.map((r) => keys.map((k) => (r[k] == null ? '' : r[k])))]]), 'Chart data (CSV)');
    } : null,
  }, app.act);
}

// ------------------------------------------------------------------------------------------------ the host
export function MenuHost({ c, app, children }) {
  const appRef = useRef(app); appRef.current = app;
  const [menu, setMenu] = useState(null);                       // { spec, at, keyboard, origin }
  const st = useRef({ kbdAt: 0, press: 0, pressAt: null, openedAt: 0, eatClick: 0 });
  const open = useCallback((spec0, at, keyboard, origin) => {
    const spec = normalize(spec0); if (!spec) return false;
    if (Date.now() - st.current.openedAt < 350) return true;        // a long-press and the phone's own event: open once
    st.current.openedAt = Date.now();
    setMenu({ spec, at, keyboard, origin, key: Date.now() });
    return true;
  }, []);
  const close = useCallback((restore) => {
    setMenu((m) => { if (m && restore && m.origin && m.origin.focus) { try { m.origin.focus({ preventScroll: true }); } catch (_e) { /* gone */ } } return null; });
  }, []);
  const where = useCallback((e, el) => {
    const s = st.current; const keyboard = Date.now() - s.kbdAt < KBD_MS;
    if (keyboard || (!e.clientX && !e.clientY)) {
      const r = (el || e.target).getBoundingClientRect(); return { at: { x: Math.round(r.left + Math.min(24, r.width / 2)), y: Math.round(r.top + Math.min(r.height, 30)) }, keyboard: true };
    }
    return { at: { x: e.clientX, y: e.clientY }, keyboard: false };
  }, []);
  const ctx = useMemo(() => ({
    native: (e) => nativeWanted(e, st.current.kbdAt),
    resolve: (id) => (appRef.current.resolve ? appRef.current.resolve(id) : null),
    get act() { return appRef.current.act; },
    get can() { return appRef.current.can || {}; },
    get toast() { return appRef.current.toast; },
    openFrom: (e, spec, el) => { const w = where(e, el); return open(spec, w.at, w.keyboard, w.keyboard ? (document.activeElement || el) : null); },
    close,
  }), [open, close, where]);

  useEffect(() => {
    const s = st.current;
    const onKey = (e) => { if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) s.kbdAt = Date.now(); };
    const onCtx = (e) => {
      const root = e.target && e.target.closest ? e.target.closest('.app-root') : null;
      if (!root) return;
      clearTimeout(s.press); s.pressAt = null;
      if (e.target.closest('[data-cm-menu]')) { e.preventDefault(); return; }      // no browser menu on top of ours
      if (e.defaultPrevented) return;                                                // a row's own menu took it (useContextMenu)
      if (nativeWanted(e, s.kbdAt)) { close(false); return; }
      const a = appRef.current;
      const ent = e.target.closest('[data-cm]');
      let spec = ent ? a.resolve(ent.getAttribute('data-cm')) : null; let el = ent;
      if (!spec) { const ch = e.target.closest('.recharts-wrapper'); if (ch) { spec = chartSpec(ch, a); el = ch; } }
      if (!spec && e.target.closest('[data-cm-page]')) { spec = a.page ? a.page() : null; el = null; }
      if (!spec) return;
      e.preventDefault();
      const w = where(e, el); open(spec, w.at, w.keyboard, w.keyboard ? document.activeElement : null);
    };
    // phones: a long-press on something with a menu opens it (never a plain tap); the tap that ends it does not also click
    const down = (e) => {
      if (e.pointerType !== 'touch') return;
      const t = e.target; if (!t || !t.closest || !t.closest('.app-root') || !t.closest('[data-cm],[data-cm-own]') || t.closest(NATIVE_SEL)) return;
      clearTimeout(s.press); s.pressAt = { x: e.clientX, y: e.clientY, t };
      s.press = setTimeout(() => {
        const p = s.pressAt; if (!p) return; s.pressAt = null;
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y });
        if (!p.t.dispatchEvent(ev)) s.eatClick = Date.now();
      }, PRESS_MS);
    };
    const move = (e) => { const p = s.pressAt; if (p && (Math.abs(e.clientX - p.x) > 10 || Math.abs(e.clientY - p.y) > 10)) { clearTimeout(s.press); s.pressAt = null; } };
    const up = () => { clearTimeout(s.press); s.pressAt = null; };
    const eat = (e) => { if (Date.now() - s.eatClick < 800 && !(e.target.closest && e.target.closest('[data-cm-menu]'))) { e.preventDefault(); e.stopPropagation(); s.eatClick = 0; } };
    window.addEventListener('keydown', onKey, true); document.addEventListener('contextmenu', onCtx);
    document.addEventListener('pointerdown', down, true); document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true); document.addEventListener('click', eat, true);
    return () => {
      clearTimeout(s.press);
      window.removeEventListener('keydown', onKey, true); document.removeEventListener('contextmenu', onCtx);
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true); document.removeEventListener('click', eat, true);
    };
  }, [open, close, where]);

  // close on a press elsewhere, scroll, resize, leaving the window
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e) => { if (!(e.target.closest && e.target.closest('[data-cm-menu]'))) close(false); };
    const scroll = (e) => { if (!(e.target && e.target.closest && e.target.closest('[data-cm-menu]'))) close(false); };
    const gone = () => close(false);
    document.addEventListener('pointerdown', away, true); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', gone); window.addEventListener('blur', gone);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', gone); window.removeEventListener('blur', gone); };
  }, [menu, close]);

  const host = typeof document !== 'undefined' ? (document.querySelector('.app-root') || document.body) : null;
  return (
    <MenuCtx.Provider value={ctx}>
      {children}
      {menu && host && createPortal(<ContextMenu key={menu.key} c={c} spec={menu.spec} at={menu.at} keyboard={menu.keyboard} onClose={close} />, host)}
    </MenuCtx.Provider>);
}

// rows that build their own menu. itemsFor(e, { entity, el }) -> spec | null (null = not this row's: the host decides)
export function useContextMenu(itemsFor) {
  const ctx = useContext(MenuCtx);
  const ref = useRef(itemsFor); ref.current = itemsFor;
  const onContextMenu = useCallback((e) => {
    if (!ctx) return;
    const ne = e.nativeEvent;
    if (ne.__dbopsMenu || ctx.native(e)) return;
    const cur = e.currentTarget;
    const entEl = e.target.closest ? e.target.closest('[data-cm]') : null;
    const inside = entEl && (entEl === cur || cur.contains(entEl));
    const entity = inside ? ctx.resolve(entEl.getAttribute('data-cm')) : null;
    let spec = null;
    try { spec = ref.current(e, { entity, el: inside ? entEl : null, act: ctx.act, can: ctx.can, toast: ctx.toast }); } catch (_e) { spec = null; }
    if (!spec) return;
    if (ctx.openFrom(e, spec, cur)) { e.preventDefault(); ne.__dbopsMenu = true; }
  }, [ctx]);
  return { onContextMenu, 'data-cm-own': '' };
}
// for a component whose library gives it the right-click (React Flow's onNodeContextMenu): openMenu(e, (x) => spec)
export function useMenuOpen() {
  const ctx = useContext(MenuCtx);
  return useCallback((e, build) => {
    if (!ctx || ctx.native(e)) return false;
    let spec = null; try { spec = build({ act: ctx.act, can: ctx.can, toast: ctx.toast }); } catch (_e) { spec = null; }
    if (!spec) return false;
    if (ctx.openFrom(e, spec, e.currentTarget || e.target)) { e.preventDefault(); if (e.nativeEvent) e.nativeEvent.__dbopsMenu = true; return true; }
    return false;
  }, [ctx]);
}
// the app's functions, for a component that runs an item itself (Copy, Tell the team …)
export function useMenuApp() { const ctx = useContext(MenuCtx); return ctx ? { act: ctx.act, can: ctx.can, toast: ctx.toast } : null; }

// ------------------------------------------------------------------------------------------------ the look
export function ContextMenu({ c, spec, at, keyboard, onClose, level = 0, rowRect = null, onBack }) {
  const box = useRef(null);
  const items = spec.items;
  const [pos, setPos] = useState(null);
  const [act, setAct] = useState(() => (keyboard ? firstIndex(items) : -1));
  const [sub, setSub] = useState(null);           // { i, rect, keyboard }
  const subT = useRef(0);
  useLayoutEffect(() => {
    if (!box.current) return;
    const r = box.current.getBoundingClientRect(); const win = { w: window.innerWidth, h: window.innerHeight };
    setPos(level === 0 ? placeMenu(at, { w: r.width, h: r.height }, win) : placeSub(rowRect, { w: r.width, h: r.height }, win));
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (box.current) box.current.focus({ preventScroll: true }); return () => clearTimeout(subT.current); }, []);
  const closeAll = (restore) => onClose(restore);
  const rowEl = (i) => (box.current ? box.current.querySelector(`[data-i="${i}"]`) : null);
  const openSub = (i, kb) => { const el = rowEl(i); if (!el) return; setSub({ i, rect: el.getBoundingClientRect(), keyboard: kb }); };
  const run = (i, kb) => {
    const it = items[i]; if (!it || it === '-' || it.disabled) return;
    if (it.items) { openSub(i, kb); return; }
    closeAll(kb);
    if (it.run) setTimeout(() => { try { it.run(); } catch (_e) { /* the action reports its own errors */ } }, 0);
  };
  const key = (e) => {
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); setAct((a) => nextIndex(items, a, 1)); }
    else if (k === 'ArrowUp') { e.preventDefault(); setAct((a) => nextIndex(items, a < 0 ? items.length : a, -1)); }
    else if (k === 'Home') { e.preventDefault(); setAct(firstIndex(items)); }
    else if (k === 'End') { e.preventDefault(); setAct(lastIndex(items)); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); if (act >= 0) run(act, true); }
    else if (k === 'ArrowRight') { e.preventDefault(); if (act >= 0 && items[act].items && !items[act].disabled) openSub(act, true); }
    else if (k === 'ArrowLeft') { if (level > 0) { e.preventDefault(); e.stopPropagation(); onBack(); } }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAll(true); }
    else if (k === 'Tab') { e.preventDefault(); closeAll(true); }
    else if (k.length === 1 && /\S/.test(k)) {
      const ch = k.toLowerCase(); const n = items.length;
      for (let s = 1; s <= n; s++) { const i = ((act < 0 ? -1 : act) + s + n) % n; const it = items[i]; if (it !== '-' && !it.disabled && String(it.label).toLowerCase().startsWith(ch)) { setAct(i); break; } }
    }
  };
  const crit = c.crit;
  return (
    <>
      <div ref={box} data-cm-menu="" role="menu" aria-label={spec.title || 'Actions'} tabIndex={-1} onKeyDown={key} onContextMenu={(e) => e.preventDefault()}
        className={pos ? 'pop-in' : ''}
        style={{ position: 'fixed', left: pos ? pos.left : -9999, top: pos ? pos.top : 0, zIndex: 9500, minWidth: 220, maxWidth: 280, padding: 4, borderRadius: 10, outline: 'none',
          backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop || '0 16px 32px -12px rgba(0,0,0,0.5)', color: c.textPrimary, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
        {level === 0 && spec.title && (
          <div className="px-2.5 pt-1.5 pb-2 mb-1 text-[11px] truncate" style={{ color: c.textTertiary, borderBottom: `1px solid ${c.hairline}` }} data-tip-cut="1" data-tip={spec.title}>{spec.title}</div>)}
        {items.map((it, i) => {
          if (it === '-') return <div key={'s' + i} role="separator" style={{ height: 1, margin: '4px 6px', backgroundColor: c.hairline }} />;
          const I = it.icon ? ICON[it.icon] : null; const on = i === act; const tone = it.risky ? crit : null;
          return (
            <div key={it.id || i} data-i={i} role="menuitem" aria-disabled={it.disabled || undefined} aria-haspopup={it.items ? 'menu' : undefined} aria-expanded={it.items ? !!(sub && sub.i === i) : undefined}
              data-tip={it.disabled && it.why ? it.why : undefined}
              onPointerEnter={() => { setAct(it.disabled ? -1 : i); clearTimeout(subT.current); if (it.items && !it.disabled) subT.current = setTimeout(() => openSub(i, false), 140); else if (sub) subT.current = setTimeout(() => setSub(null), 160); }}
              onClick={() => run(i, false)}
              className="flex items-center gap-2.5 rounded-md select-none"
              style={{ height: 32, padding: '0 10px', fontSize: 13, cursor: it.disabled ? 'not-allowed' : 'pointer', opacity: it.disabled ? 0.45 : 1,
                color: tone || c.textPrimary, backgroundColor: on || (sub && sub.i === i) ? (tone ? hexToRgba(tone, 0.14) : c.raised) : 'transparent' }}>
              <span className="inline-flex items-center justify-center shrink-0" style={{ width: 16, color: tone || c.textTertiary }}>{I ? <I size={15} /> : null}</span>
              <span className="flex-1 min-w-0 truncate">{it.label}</span>
              {it.keys && it.keys.length > 0 && <span className="inline-flex gap-1 shrink-0">{it.keys.map((k) => <kbd key={k} className="k">{k}</kbd>)}</span>}
              {it.items && <ChevronRight size={14} className="shrink-0" style={{ color: c.textTertiary }} />}
            </div>);
        })}
      </div>
      {sub && items[sub.i] && items[sub.i].items && (
        <ContextMenu key={'sub' + sub.i} c={c} spec={{ title: items[sub.i].label, items: items[sub.i].items }} at={null} keyboard={sub.keyboard} level={level + 1} rowRect={sub.rect}
          onClose={onClose} onBack={() => { setSub(null); if (box.current) box.current.focus({ preventScroll: true }); }} />)}
    </>);
}
