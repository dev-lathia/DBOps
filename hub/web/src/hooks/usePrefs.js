// hooks/usePrefs.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.

export const PREF_DEFAULTS = { fontSize: 'md', reduceMotion: false, refresh: '30', sidebar: 'open', sidebarW: 288 };
export const FONT_PX = { sm: 14, md: 16, lg: 18 };
export function loadPrefs() { try { return { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem('dbops_prefs') || '{}') }; } catch (_e) { return { ...PREF_DEFAULTS }; } }
