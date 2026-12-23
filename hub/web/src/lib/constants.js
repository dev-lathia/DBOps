// lib/constants.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Fixed lists and labels shared by many pages.

export const ENV_OPTIONS = ['RND', 'DEV', 'TEST', 'PROD'];
export const CDB_MODES = ['CDB', 'PDB', 'Non-CDB'];
export const DB_ROLES = ['Primary', 'Standby', 'Physical Standby', 'Snapshot'];
export const STEP_LABELS = { connect: 'Connect', read_user: 'Read-only account', write_user: 'Write account', register: 'Register', telemetry: 'First telemetry', blocked: 'Blocked', provision: 'Provision', detect: 'Detect', discover: 'Discover' };
// ===========================================================================
// INFRASTRUCTURE SIDEBAR (Batch 32 / F-3a) — layered containers, not a flat tree:
//   Environment (tinted container, health badge) → Server (neutral container) → CDB (indigo/blue container with its PDBs inset)
//   | non-CDB database (directly under its server — never a fake CDB) | Cron jobs / Bucket utility rows.
// Built ONLY from the registry + the fleet health feed (the same sources as before — no new feed, no hardcoded names).
// Expansion is stored as the set of COLLAPSED ids (localStorage), so new servers/DBs appear open; selecting anything opens its parents.
// ===========================================================================
export const ENV_ORDER = ['PROD', 'TEST', 'DEV', 'RND'];
export const ENV_META = {   // labels; colours come from envHue(c, env) (theme-aware identity hues, design doc §3.2)
  PROD: { label: 'PRODUCTION', color: '#B794F6' }, TEST: { label: 'TESTING', color: '#7CC4FA' },
  DEV: { label: 'DEVELOPMENT', color: '#F28FC6' }, RND: { label: 'R&D', color: '#CDB892' }, OTHER: { label: 'UNASSIGNED', color: '#94A3B8' },
};
export const isCdbMode = (m) => /^(cdb|yes|y|true|1)$/i.test(String(m == null ? '' : m).trim());
// ===========================================================================
// OVERVIEW (Batch 34 / Quiet Signal). Same /api/overview data and navigation as before.
// Hero status line (the app's voice) → 4 KPI cards whose mini-visuals are computed from real numbers (never decorative trends)
// → Needs attention → Database inventory (search + environment filter) → Servers + size chart.
// ===========================================================================
export const envLabel = (e) => { const k = String(e || '').toUpperCase(); return (ENV_META[k] && ENV_META[k].label) || k || '—'; };
