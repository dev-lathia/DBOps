// lib/tipText.js — Batch 82: the pure parts of the designed tooltip (design/components/tip.jsx): what it says and where it goes.
// Kept apart so web/test/tip.test.mjs can check them without a browser.
export const SHOW_MS = 400; export const WARM_MS = 300; export const PRESS_MS = 500; const GAP = 8; const EDGE = 8;
const KEY_TAIL = /\s*\(((?:(?:Ctrl|Shift|Alt|Cmd)\s?\+?\s?)?(?:[A-Z0-9?\[\]\/.,;'=+-]|Esc|Enter|Tab|Space|F\d{1,2})(?:\s[A-Z0-9])?)\)\s*$/;
// The text and key hints a tooltip shows for an element. -> { title, text, keys } or null (pure: tested in web/test/tip.test.mjs)
export function tipContent(get) {
  const raw = String(get('data-tip') || '').trim(); const title = String(get('data-tip-title') || '').trim();
  if (!raw && !title) return null;
  let text = raw; const keys = String(get('data-tip-keys') || '').split(',').map((k) => k.trim()).filter(Boolean);
  const m = KEY_TAIL.exec(text);
  if (m && !keys.length) { keys.push(m[1]); text = text.slice(0, m.index).trim(); }
  return { title, text, keys };
}
// Where the box goes: above (or below) the target, centred, kept EDGE px inside the window. -> { left, top, side, arrow }
export function tipPlace(r, box, win, prefer = 'top') {
  const fitsTop = r.top - GAP - box.h >= EDGE; const fitsBottom = r.bottom + GAP + box.h <= win.h - EDGE;
  const side = prefer === 'bottom' ? (fitsBottom || !fitsTop ? 'bottom' : 'top') : (fitsTop || !fitsBottom ? 'top' : 'bottom');
  const top = side === 'top' ? r.top - GAP - box.h : r.bottom + GAP;
  const cx = r.left + r.width / 2;
  const left = Math.max(EDGE, Math.min(win.w - EDGE - box.w, cx - box.w / 2));
  return { left: Math.round(left), top: Math.round(top), side, arrow: Math.round(Math.max(10, Math.min(box.w - 10, cx - left))) };
}
