-- sysdba_block_corruption: the same facts as db_block_corruption.sql, read by the local SYSDBA (bequeath) when the monitoring account
-- has no grant on V$DATABASE_BLOCK_CORRUPTION (or the database is only MOUNTED). Batch 78, agent 1.30.0. Output: @@I|instance  @@B|ranges|blocks|files|nologging
SELECT '@@I|'||instance_name FROM v$instance;
SELECT '@@B|'||NVL(SUM(CASE WHEN corruption_type <> 'NOLOGGING' THEN 1 ELSE 0 END), 0)||'|'||NVL(SUM(CASE WHEN corruption_type <> 'NOLOGGING' THEN blocks ELSE 0 END), 0)||'|'||COUNT(DISTINCT CASE WHEN corruption_type <> 'NOLOGGING' THEN file# END)||'|'||NVL(SUM(CASE WHEN corruption_type = 'NOLOGGING' THEN blocks ELSE 0 END), 0) FROM v$database_block_corruption;
