-- sysdba_pdb_inventory_no_recovery — sqlplus (local SYSDBA, bequeath): the instance name (the guard) and every PDB of this CDB
-- For releases without V$PDBS.RECOVERY_STATUS (ORA-00904): the same, with an empty last field.
-- Used by: dbops_agent.py sysdba_pdb_inventory, after _orasys.PRELUDE (moved verbatim in Batch 61, D4b).
SELECT '@@I|'||name FROM v$instance;
SELECT '@@P|'||name||'|'||con_id||'|'||open_mode||'|'||restricted||'|'||NVL(TO_CHAR(open_time,'YYYY-MM-DD HH24:MI:SS'),'')||'|'||ROUND(total_size/1073741824,2)||'|'||'' FROM v$pdbs ORDER BY con_id;
