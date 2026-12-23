-- db_container_id — which container the monitoring session is in (0/1 = root or non-CDB)
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select sys_context('USERENV','CON_ID') from dual
