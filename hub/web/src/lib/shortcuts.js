// lib/shortcuts.js — Batch 70 (E14): the keyboard shortcuts in ONE list, plus the two-key "G then …" sequence.
// Pure: no React, no DOM except isTyping(target). Unit-tested (tests/test_shortcuts.mjs). The shell wires the keys; the
// "?" sheet and the Ctrl+K hints are drawn from SHORTCUTS, so the list shown is always the list that works.
// Browser keys are never taken (no Ctrl+J / Ctrl+T / Ctrl+W …), and nothing fires while typing in a field.

export const GOTO = { o: 'overview', a: 'alerts', f: 'servers-list', c: 'capacity', s: 'admin-settings', i: 'about', b: 'broadcasts' };   // b: Batch 80
export const GOTO_HINT = Object.fromEntries(Object.entries(GOTO).map(([k, id]) => [id, 'G ' + k.toUpperCase()]));
const GOTO_LABEL = { overview: 'Overview', alerts: 'Alerts', 'servers-list': 'All servers (Fleet)', capacity: 'Capacity', 'admin-settings': 'System settings', about: 'About DBOps', broadcasts: 'Broadcasts' };

export const SHORTCUTS = [
  { group: 'Anywhere', keys: ['Ctrl', 'K'], label: 'Search everything · command palette' },
  { group: 'Anywhere', keys: ['/'], label: 'Filter the left panel' },
  { group: 'Anywhere', keys: ['['], label: 'Collapse / expand the left panel' },
  { group: 'Anywhere', keys: ['R'], label: 'Refresh this view' },
  { group: 'Anywhere', keys: ['T'], label: 'Tell the team (a message from this page)' },   // Batch 80
  { group: 'Anywhere', keys: ['?'], label: 'Show these shortcuts' },
  { group: 'Anywhere', keys: ['Esc'], label: 'Close a pop-up or panel' },
  ...Object.entries(GOTO).map(([k, id]) => ({ group: 'Go to', keys: ['G', k.toUpperCase()], label: GOTO_LABEL[id] })),
  { group: 'On a database page', keys: ['←', '→'], label: 'Previous / next tab (when the tab row has focus)' },
  { group: 'Right-click menu', keys: ['Right-click'], label: 'Actions for a database, server, alert, row, chart or the page' },   // Batch 83
  { group: 'Right-click menu', keys: ['Shift', 'F10'], label: 'The same for what has focus (or the Menu key)' },
  { group: 'Right-click menu', keys: ['Shift', 'Right-click'], label: "The browser's own menu" },
];

// True while the user types in a field: shortcuts must never steal those keys.
export function isTyping(t) {
  return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
}

// feed(key, now) -> { type: 'pending' | 'goto' | 'help' | 'refresh' | 'tell' | 'none', id? }. "G" waits up to timeoutMs for the second key.
export function createSequence(timeoutMs = 1200) {
  let pending = false; let at = 0;
  return function feed(key, now = Date.now()) {
    const k = String(key || '').toLowerCase();
    if (pending && now - at <= timeoutMs) {
      pending = false;
      return GOTO[k] ? { type: 'goto', id: GOTO[k] } : { type: 'none' };
    }
    pending = false;
    if (k === 'g') { pending = true; at = now; return { type: 'pending' }; }
    if (k === '?') return { type: 'help' };
    if (k === 'r') return { type: 'refresh' };
    if (k === 't') return { type: 'tell' };   // Batch 80
    return { type: 'none' };
  };
}
