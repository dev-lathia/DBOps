// config/retentionRules.js — Batch 71 (E12): the pure rules of the data-retention screen (unit-tested; no database).
export const KEEP_MIN = 1, KEEP_MAX = 36500;   // the table's own CHECK (CFG_RETENTION_DAYS_CK)
// Some history must never be switched off or cut too short from the screen (the audit trail and alert history are evidence).
export const RETENTION_FLOOR = { AUDIT_EVENTS: 365, ALR_ALERTS: 30, MET_STATUS_TRANSITIONS: 90, MET_ATP_RAW: 7, MET_ATP_1H: 31 };   // Batch 86: the ATP timeline reads 7 days of minutes and 30 days of hours
const NAME_RE = /^[A-Z][A-Z0-9_$#]{0,127}$/;

// changes = [{ table, action, keep_days, active }]. Validates everything first; nothing is written if one entry is wrong.
export function validateRetentionChanges(changes, current) {
  const errors = []; const ok = [];
  if (!Array.isArray(changes) || !changes.length) return { ok: false, errors: ['send a list of changes'] };
  const byKey = new Map((current || []).map((r) => [r.table + '|' + r.action, r]));
  for (const ch of changes) {
    const t = String((ch && ch.table) || '').toUpperCase(); const a = String((ch && ch.action) || '').toUpperCase();
    const cur = byKey.get(t + '|' + a);
    if (!NAME_RE.test(t) || !cur) { errors.push(`unknown retention rule: ${t} ${a}`); continue; }
    const d = Number(ch.keep_days); const floor = Math.max(KEEP_MIN, RETENTION_FLOOR[t] || KEEP_MIN);
    if (!Number.isInteger(d) || d < floor || d > KEEP_MAX) { errors.push(`${t} (${a}): keep between ${floor} and ${KEEP_MAX} days`); continue; }
    const active = ch.active === undefined ? cur.active : !!ch.active;
    if (!active && RETENTION_FLOOR[t]) { errors.push(`${t}: this history can't be switched off from the screen`); continue; }
    ok.push({ table: t, action: a, keep_days: d, active });
  }
  return errors.length ? { ok: false, errors } : { ok: true, changes: ok };
}
