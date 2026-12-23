-- sysdba_standby_probe — sqlplus (local SYSDBA, bequeath): instance + database facts of a database the monitoring account
-- cannot log in to (a MOUNTED physical standby). Used by: dbops_agent.py sysdba_standby_probe, after _orasys.PRELUDE
-- (moved verbatim in Batch 61, D4b).
SELECT '@@S|'||i.instance_name||'|'||i.status||'|'||d.database_role||'|'||d.open_mode||'|'||NVL(TO_CHAR(i.startup_time,'YYYY-MM-DD HH24:MI:SS'),'')||'|'||TRUNC((SYSDATE-i.startup_time)*24)||'|'||d.db_unique_name||'|'||i.host_name||'|'||d.log_mode||'|'||i.version FROM v$instance i, v$database d;
