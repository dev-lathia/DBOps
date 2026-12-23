// db/sql/misc.js — SQL catalogue: statements without a DBOPS table (dual, PL/SQL blocks). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.

// audit.js runLogHasIp
export const RUN_LOG_HAS_IP_SELECT = `SELECT COUNT(*) FROM all_tab_columns WHERE owner = 'DBOPS_ADMIN' AND table_name = 'ACT_RUN_LOG' AND column_name = 'CLIENT_IP'`;
