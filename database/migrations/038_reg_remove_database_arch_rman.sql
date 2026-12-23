-- 038_reg_remove_database_arch_rman.sql  (Batch 26 follow-up, orphan cleanup)
-- Run as DBOPS_ADMIN in the DBOps app PDB. Idempotent (CREATE OR REPLACE).
--
-- GAP: REG_REMOVE_DATABASE (as of migration 034) cleaned the 7 FK-children of REG_DATABASES
--       (so a removal never fails on integrity) but NOT the per-DB telemetry/history tables that
--       were added later without an FK into REG_DATABASES. Those silently kept orphans for a
--       removed database:
--           CUR_ARCH_STATUS, CUR_RMAN_STATUS, MET_ARCH_RAW, MET_RMAN_JOBS
--       (found ~12,500 orphaned MET_ARCH_RAW rows + a few in the others, for removed DBs 61/85/86/107).
--       The two rollup MVs (MET_DB_DAILY_MV, MET_DB_HOURLY_MV) are REFRESH COMPLETE from the raw
--       tables and cannot be DELETEd directly (ORA-01732); once the raw rows are gone the next
--       refresh drops their rows, so they are intentionally NOT in this procedure.
--
-- This re-creates the procedure with the 4 direct per-DB deletes added (before the REG_DATABASES
-- row, after the FK-children). Existing behaviour is unchanged otherwise.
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
  -- Batch 26 follow-up: per-DB archivelog / RMAN current + history (no FK, would otherwise orphan)
  d('DELETE FROM DBOPS_ADMIN.CUR_ARCH_STATUS      WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.CUR_RMAN_STATUS      WHERE db_id = :1');
  d('DELETE FROM DBOPS_ADMIN.MET_ARCH_RAW         WHERE database_id = :1');
  d('DELETE FROM DBOPS_ADMIN.MET_RMAN_JOBS        WHERE database_id = :1');
  DELETE FROM DBOPS_ADMIN.REG_DATABASES WHERE id = p_id;
  IF SQL%ROWCOUNT = 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'unknown database id ' || p_id);
  END IF;
  COMMIT;
END;
/
GRANT EXECUTE ON REG_REMOVE_DATABASE TO DBOPS_APP;
