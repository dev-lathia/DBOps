// config/alertThresholds.js — the alert thresholds an admin may change (Batch 54). ONE list: key, label, unit, default,
// allowed range, group. The database (CFG_ALERT_THRESHOLDS, migration 047) stores only overrides; a key without a row,
// an unknown key, or a stored value outside its range uses the default. Defaults are the values that were hard-coded
// before (config/constants.js), so nothing changes until someone edits a value.
export const ALERT_THRESHOLDS = [
  { key: 'ts_warn_pct', group: 'Space', label: 'Tablespace — warning at', unit: '%', def: 85, min: 50, max: 99 },
  { key: 'ts_crit_pct', group: 'Space', label: 'Tablespace — critical at', unit: '%', def: 95, min: 51, max: 100 },
  { key: 'fra_warn_pct', group: 'Space', label: 'Fast Recovery Area — warning at', unit: '%', def: 85, min: 50, max: 99 },
  { key: 'fra_crit_pct', group: 'Space', label: 'Fast Recovery Area — critical at', unit: '%', def: 95, min: 51, max: 100 },
  { key: 'disk_warn_pct', group: 'Space', label: 'Server filesystem — warning at', unit: '%', def: 85, min: 50, max: 99 },
  { key: 'disk_crit_pct', group: 'Space', label: 'Server filesystem — critical at', unit: '%', def: 95, min: 51, max: 100 },
  { key: 'cpu_warn_pct', group: 'Server load', label: 'CPU — warning at', unit: '%', def: 90, min: 50, max: 100 },
  { key: 'mem_warn_pct', group: 'Server load', label: 'Memory — warning at', unit: '%', def: 92, min: 50, max: 100 },
  { key: 'stale_factor', group: 'Telemetry', label: 'Telemetry is stale after', unit: '× collector interval', def: 4, min: 2, max: 20 },
  { key: 'backup_db_warn_h', group: 'Backups', label: 'Database backup older than — warning', unit: 'h', def: 36, min: 6, max: 720 },
  { key: 'backup_db_crit_h', group: 'Backups', label: 'Database backup older than — critical', unit: 'h', def: 72, min: 12, max: 1440 },
  { key: 'backup_arch_warn_h', group: 'Backups', label: 'Archivelog backup older than — warning', unit: 'h', def: 6, min: 1, max: 168 },
  { key: 'backup_arch_crit_h', group: 'Backups', label: 'Archivelog backup older than — critical', unit: 'h', def: 24, min: 2, max: 336 },
  { key: 'backup_fail_window_h', group: 'Backups', label: 'Show a failed RMAN job for', unit: 'h', def: 48, min: 1, max: 336 },
  { key: 'redo_switch_per_day', group: 'Redo', label: 'Redo switches — at least', unit: 'per 24 h', def: 50, min: 10, max: 2000 },
  { key: 'redo_interval_min', group: 'Redo', label: 'Redo switches — average interval under', unit: 'min', def: 10, min: 1, max: 120 },
  { key: 'account_crit_days', group: 'Database accounts', label: 'Password expiry — critical within', unit: 'days', def: 3, min: 0, max: 30 },
  { key: 'forecast_warn_days', group: 'Forecast', label: 'Will be full within — warning', unit: 'days', def: 7, min: 2, max: 90 },   // Batch 79
  { key: 'forecast_crit_days', group: 'Forecast', label: 'Will be full within — critical', unit: 'days', def: 2, min: 1, max: 30 },   // Batch 79
  { key: 'dbops_job_late_h', group: 'DBOps itself', label: 'Clean-up job is late after', unit: 'h', def: 3, min: 2, max: 48 },   // Batch 79
  { key: 'resolve_after_min', group: 'Alert lifecycle', label: 'Mark resolved after the problem is gone for', unit: 'min', def: 2, min: 1, max: 60 },
  { key: 'reopen_window_min', group: 'Alert lifecycle', label: 'Re-open (flapping) when it returns within', unit: 'min', def: 10, min: 0, max: 240 },
  { key: 'resolved_show_days', group: 'Alert lifecycle', label: 'Show resolved alerts for', unit: 'days', def: 7, min: 1, max: 90 },
];
// warning must stay below critical
export const THRESHOLD_PAIRS = [['ts_warn_pct', 'ts_crit_pct'], ['fra_warn_pct', 'fra_crit_pct'], ['disk_warn_pct', 'disk_crit_pct'],
  ['backup_db_warn_h', 'backup_db_crit_h'], ['backup_arch_warn_h', 'backup_arch_crit_h'],
  ['forecast_crit_days', 'forecast_warn_days']];   // Batch 79: days to full — the critical number is the SMALLER one
// The words when a pair is broken.
const pairText = (w, c, a, b) => (w === 'forecast_crit_days' ? `Will be full within — critical (${a} days) must be fewer days than the warning (${b} days)`
  : `${BY_KEY.get(w).label} (${a}) must be lower than its critical value (${b})`);
const BY_KEY = new Map(ALERT_THRESHOLDS.map((d) => [d.key, d]));
const inRange = (d, v) => typeof v === 'number' && Number.isFinite(v) && v >= d.min && v <= d.max;

// The defaults as { key: value }.
export const defaultThresholds = () => Object.fromEntries(ALERT_THRESHOLDS.map((d) => [d.key, d.def]));

// Effective values from stored overrides ({ key: number }): unknown keys are ignored, out-of-range values fall back to the
// default, and a stored pair where warning >= critical falls back to both defaults (never alert on a broken pair).
export function effectiveThresholds(stored) {
  const t = defaultThresholds();
  for (const [k, v] of Object.entries(stored || {})) { const d = BY_KEY.get(k); if (d && inRange(d, Number(v))) t[k] = Number(v); }
  for (const [w, c] of THRESHOLD_PAIRS) if (!(t[w] < t[c])) { t[w] = BY_KEY.get(w).def; t[c] = BY_KEY.get(c).def; }
  return t;
}

// Check an admin change. patch = { key: number | null } (null = back to the default). current = effective values now.
// Returns { ok: true, set: { key: number }, reset: [key] } or { ok: false, errors: [text] }.
export function validateThresholdPatch(patch, current) {
  const errors = []; const set = {}; const reset = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, errors: ['send an object of { setting: value }'] };
  for (const [k, raw] of Object.entries(patch)) {
    const d = BY_KEY.get(k);
    if (!d) { errors.push(`unknown setting: ${k}`); continue; }
    if (raw === null) { reset.push(k); continue; }
    const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (!inRange(d, v)) { errors.push(`${d.label}: must be a number from ${d.min} to ${d.max}`); continue; }
    if (!Number.isInteger(v * 10)) { errors.push(`${d.label}: at most one decimal`); continue; }
    set[k] = v;
  }
  if (!errors.length) {
    const after = { ...(current || defaultThresholds()) };
    for (const k of reset) after[k] = BY_KEY.get(k).def;
    Object.assign(after, set);
    for (const [w, c] of THRESHOLD_PAIRS) if (!(after[w] < after[c])) errors.push(pairText(w, c, after[w], after[c]));
  }
  return errors.length ? { ok: false, errors } : { ok: true, set, reset };
}

// ---- Batch 71 (E7 / E5): per-environment values on top of the global ones -------------------------------------------
// Lifecycle and telemetry settings stay global (they describe DBOps itself, not a database).
const ENV_GLOBAL_ONLY = new Set(['Alert lifecycle', 'Telemetry', 'DBOps itself']);   // 'DBOps itself': Batch 79
export const envAllowed = (key) => { const d = BY_KEY.get(key); return !!d && !ENV_GLOBAL_ONLY.has(d.group); };
// The values for one environment: the global effective values, then that environment's overrides (unknown / global-only /
// out-of-range keys ignored); a broken warning/critical pair falls back to the global pair.
export function envThresholds(globalEff, envStored) {
  const t = { ...globalEff };
  for (const [k, v] of Object.entries(envStored || {})) { const d = BY_KEY.get(k); if (d && envAllowed(k) && inRange(d, Number(v))) t[k] = Number(v); }
  for (const [w, c] of THRESHOLD_PAIRS) if (!(t[w] < t[c])) { t[w] = globalEff[w]; t[c] = globalEff[c]; }
  return t;
}
// Check a change of one environment's overrides. patch = { key: number | null } (null = use the global value again).
export function validateEnvPatch(patch, globalEff, envCurrentStored) {
  const errors = []; const set = {}; const reset = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, errors: ['send an object of { setting: value }'] };
  for (const [k, raw] of Object.entries(patch)) {
    const d = BY_KEY.get(k);
    if (!d) { errors.push(`unknown setting: ${k}`); continue; }
    if (!envAllowed(k)) { errors.push(`${d.label}: applies to every environment (no per-environment value)`); continue; }
    if (raw === null) { reset.push(k); continue; }
    const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (!inRange(d, v)) { errors.push(`${d.label}: must be a number from ${d.min} to ${d.max}`); continue; }
    if (!Number.isInteger(v * 10)) { errors.push(`${d.label}: at most one decimal`); continue; }
    set[k] = v;
  }
  if (!errors.length) {
    const after = { ...(envCurrentStored || {}) }; for (const k of reset) delete after[k]; Object.assign(after, set);
    const merged = { ...globalEff }; for (const [k, v] of Object.entries(after)) merged[k] = v;
    for (const [w, c] of THRESHOLD_PAIRS) if (!(merged[w] < merged[c])) errors.push(w === 'forecast_crit_days' ? pairText(w, c, merged[w], merged[c]) : `${BY_KEY.get(w).label} must stay below ${BY_KEY.get(c).label.toLowerCase()}`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, set, reset };
}
// Attach forEnv(env) and minOf(key) to a global effective set (non-enumerable, so JSON output is unchanged).
export function withEnvironments(globalEff, envStoredByEnv) {
  const per = {}; for (const [env, kv] of Object.entries(envStoredByEnv || {})) per[String(env).toUpperCase()] = envThresholds(globalEff, kv);
  const out = { ...globalEff };
  Object.defineProperty(out, 'forEnv', { enumerable: false, value: (env) => per[String(env || '').toUpperCase()] || globalEff });
  Object.defineProperty(out, 'minOf', { enumerable: false, value: (k) => Math.min(globalEff[k], ...Object.values(per).map((x) => x[k])) });
  return out;
}
