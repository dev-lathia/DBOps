-- 034_reg_remove_database_pdb_status.sql  (Batch 25.6, item R9)
-- Run as DBOPS_ADMIN in the DBOps app PDB. Idempotent (CREATE OR REPLACE).
--
-- BUG (R9): removing ANY CDB with PDBs failed at the registry step with
--   ORA-02292: integrity constraint (DBOPS_ADMIN.CUR_PDB_FK) violated
-- because REG_REMOVE_DATABASE deleted 6 child tables but NOT CUR_PDB_STATUS,
-- which has an FK into REG_DATABASES. This migration re-creates the procedure
-- with the missing delete added (CUR_PDB_STATUS before REG_PDBS / REG_DATABASES).
--
-- Complete FK-children audit into REG_DATABASES (7 tables): MET_TABLESPACE_RAW,
-- MET_DB_RAW, CUR_TABLESPACE_STATUS, CUR_DB_STATUS, CUR_SESSION_STATUS,
-- MET_STATUS_TRANSITIONS, REG_PDBS, CUR_PDB_STATUS. The prior version handled all
-- but CUR_PDB_STATUS. This version handles all of them.
CREATE OR REPLACE PROCEDURE REG_REMOVE_DATABASE (p_id IN NUMBER) AUTHID DEFINER AS
  PROCEDURE d(p_sql VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE p_sql USING p_id;
  EXCEPTION WHEN OTHERS THEN
    IF SQLCODE <> -942 THEN RAISE; END IF;   -- only 'table does not exist' is skipped; a wrong column must fail loudly
  END;
BEGIN
  -- children first (telemetry, current-state, status history, PDBs), then the database row
  d('DELETE FROM DBOPS_ADMIN.MET_TABLESPACE_RAW   WHERE database_id = :1');
  d('DELETE FROM DBOPS_ADMIN.MET_DB_RAW           WHERE database_id = :1');
  d('DELETE FROM DBOPS_ADMIN.CUR_TABLESPACE_STATUS WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.CUR_DB_STATUS        WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.CUR_SESSION_STATUS   WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.CUR_PDB_STATUS       WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.MET_STATUS_TRANSITIONS WHERE entity_type = ''DATABASE'' AND entity_id = :1');
  d('DELETE FROM DBOPS_ADMIN.REG_PDBS             WHERE database_id = :1');
  DELETE FROM DBOPS_ADMIN.REG_DATABASES WHERE id = p_id;
  IF SQL%ROWCOUNT = 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'unknown database id ' || p_id);
  END IF;
  COMMIT;
END;
/
GRANT EXECUTE ON REG_REMOVE_DATABASE TO DBOPS_APP;
