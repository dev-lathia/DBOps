-- db_block_corruption: block corruption the database itself knows about (V$DATABASE_BLOCK_CORRUPTION — filled by RMAN BACKUP /
-- VALIDATE and when a session meets a bad block). Batch 78, agent 1.30.0. Used by the collector (_agent_db.py) with the monitoring
-- account; NOLOGGING blocks (12.2+: unrecoverable after a NOLOGGING operation) are counted apart, they are not damaged data.
-- Columns: corrupt ranges, corrupt blocks, files with corruption, NOLOGGING blocks.
SELECT NVL(SUM(CASE WHEN corruption_type <> 'NOLOGGING' THEN 1 ELSE 0 END), 0), NVL(SUM(CASE WHEN corruption_type <> 'NOLOGGING' THEN blocks ELSE 0 END), 0), COUNT(DISTINCT CASE WHEN corruption_type <> 'NOLOGGING' THEN file# END), NVL(SUM(CASE WHEN corruption_type = 'NOLOGGING' THEN blocks ELSE 0 END), 0) FROM v$database_block_corruption
