-- db_version_full — the full release (18c+; older releases fall back to V$INSTANCE.VERSION)
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select version_full from v$instance
