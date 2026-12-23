-- db_identity — the database's identity and state (V$DATABASE is always granted)
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select name, open_mode, log_mode, database_role, cdb, dbid, db_unique_name from v$database
