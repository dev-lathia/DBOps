// logtables.js — pure helpers for the per-database log-table registry (batch 24). No DB, no I/O: unit-testable.
// The DBA's own operational log tables have the SAME NAMES on every database but a DIFFERENT OWNER per database. The agent discovers the owner
// (resolve_logtables); the hub validates what came back, stores it per database (REG_DB_LOGTABLES) and uses that — never a global owner.
export const LOG_KINDS = ['BACKUP_DETAILS', 'ORA_ALERT_LOG_DETAILS', 'ORA_ERROR_IGNORE_LIST', 'DR_ALERT_HISTORY', 'DOWNTIME_DETAILS', 'DB_HEARTBEAT'];
export const IDENT = /^[A-Z][A-Z0-9_$#]{0,127}$/;
const STATUSES = new Set(['RESOLVED', 'AMBIGUOUS', 'NOT_FOUND']);

// '-' = the database itself (CDB root / non-CDB); otherwise the (validated, upper-cased) PDB name.
export function pdbKey(name) {
  if (name == null || name === '' || name === '-') return '-';
  const n = String(name).toUpperCase();
  if (!IDENT.test(n)) throw Object.assign(new Error('PDB name is not usable'), { status: 400 });
  return n;
}

// Agent output -> rows safe to store and later splice into SQL as identifiers. Anything unexpected is dropped or marked unresolved.
export function normalizeResolve(data) {
  const out = []; const warnings = [];
  const list = data && Array.isArray(data.tables) ? data.tables : [];
  const byKind = new Map(list.filter((t) => t && typeof t.kind === 'string').map((t) => [t.kind.toUpperCase(), t]));
  for (const kind of LOG_KINDS) {
    const t = byKind.get(kind);
    const owner = t && t.owner != null ? String(t.owner).toUpperCase() : null;
    const table = t && t.table != null ? String(t.table).toUpperCase() : null;
    const valid = !!(t && t.resolved === true && owner && table && IDENT.test(owner) && IDENT.test(table) && table === kind);
    if (t && t.resolved === true && !valid) warnings.push(kind + ': the owner/table the agent reported was not usable — treated as not found');
    const cands = Array.isArray(t && t.candidates) ? t.candidates.map((x) => String(x).toUpperCase()).filter((x) => IDENT.test(x)).slice(0, 10) : [];
    out.push({
      kind, resolved: valid, owner: valid ? owner : null, table: valid ? table : null,
      hasData: valid ? (t.has_data === true ? true : t.has_data === false ? false : null) : null,
      status: valid ? (cands.length > 1 ? 'AMBIGUOUS' : (STATUSES.has(t.status) ? t.status : 'RESOLVED')) : 'NOT_FOUND', candidates: cands,
    });
  }
  return { tables: out, warnings: warnings.concat((data && Array.isArray(data.warnings) ? data.warnings : []).map((w) => String(w).slice(0, 200))) };
}

// the two identifiers a read script gets as --logowner/--logtable (null when this table is not resolved for the database)
export function logTableParams(rows, kind) {
  const r = (rows || []).find((x) => x.kind === kind);
  return r && r.resolved && IDENT.test(r.owner || '') && IDENT.test(r.table || '') ? { logowner: r.owner, logtable: r.table } : null;
}

// same, for a second table of the same read (e.g. the ignore list next to the alert-log table): the caller names the two argv keys
export function logTableParamsAs(rows, kind, ownerKey, tableKey) {
  const p = logTableParams(rows, kind);
  return p ? { [ownerKey]: p.logowner, [tableKey]: p.logtable } : null;
}
