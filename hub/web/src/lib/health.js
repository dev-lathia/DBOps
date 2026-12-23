// lib/health.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Health roll-ups: a database's / server's status from its CUR_* fields.

// ===========================================================================
// Batch 12 — fleet health (one cheap call, drives tree dots / overview / alerts), DOWN panel, PDBs tab, Overview, Alerts
// ===========================================================================
export const DOWN_STATES = ['DOWN', 'UNREACHABLE', 'LISTENER_DOWN'];
export const isDownState = (i) => DOWN_STATES.includes(String(i || '').toUpperCase());
export function dbHealth(d) {
  if (!d) return 'unknown';
  const i = String(d.instance_status || '').toUpperCase();
  if (isDownState(i)) return 'crit';
  if (i === 'STARTING') return 'warn';
  const st = String(d.status || '').toLowerCase();
  return ['ok', 'warn', 'crit'].includes(st) ? st : 'unknown';
}
export function serverHealth(x) {
  if (!x) return 'unknown';
  if (x.agent === 'OFFLINE') return 'crit';
  if (x.agent && x.agent !== 'VERIFIED') return 'unknown';
  const st = String(x.status || '').toLowerCase();
  return ['ok', 'warn', 'crit'].includes(st) ? st : 'unknown';
}
export const worstOf = (list) => (list.includes('crit') ? 'crit' : list.includes('warn') ? 'warn' : list.length && list.every((x) => x === 'unknown') ? 'unknown' : list.length ? 'ok' : 'unknown');
