// db/sql/ver.js — SQL catalogue: DBOPS_SCHEMA_VERSION (written by database/dbops_migrate.sh, migration 043). Batch 67.
// A new fixed statement for this table goes HERE, not inline.

// services/version.js schemaState — every migration the runner recorded (APPLIED or BASELINE), oldest first
export const SCHEMA_VERSION_ROWS = `SELECT filename, kind, TO_CHAR(applied_at, 'YYYY-MM-DD"T"HH24:MI:SS') FROM dbops_admin.dbops_schema_version ORDER BY filename`;
