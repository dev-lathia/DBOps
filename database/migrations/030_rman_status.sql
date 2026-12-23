-- 030_rman_status.sql  (Batch 22)
-- Run as DBOPS_ADMIN in the DBOps app PDB. Idempotent. Needs agent 1.10.0 to have anything to store.
-- CUR_RMAN_STATUS : one row per database — latest RMAN backup health (Layer 3, overwritten each poll).
-- MET_RMAN_JOBS   : one row per RMAN job, stored once (updated while it runs) — history for the trend (event table).
--                   The hub trims it itself (365 days).
-- ACT_CATALOG     : read_backups (READ) for the Backups tab.
-- (Deliberately NOT named CUR_BACKUP_STATUS / MET_BACKUP_EVENTS from the original design document, so nothing that may
--  already exist under those names can collide with this shape.)
SET SERVEROUTPUT ON
DECLARE
  v_cnt NUMBER;
  v_perm NUMBER;
  v_user NUMBER;
  PROCEDURE ddl(p_sql VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLCODE NOT IN (-955, -1408, -1430) THEN RAISE; END IF;   -- name in use / index exists / column exists
  END;
BEGIN
  ddl('CREATE TABLE CUR_RMAN_STATUS (
         DB_ID            NUMBER NOT NULL,
         JOBS_90D         NUMBER,
         LAST_DB_OK_AT    TIMESTAMP,
         LAST_FULL_OK_AT  TIMESTAMP,
         LAST_INCR_OK_AT  TIMESTAMP,
         LAST_ARCH_OK_AT  TIMESTAMP,
         FAILED_7D        NUMBER,
         WARNED_7D        NUMBER,
         RUNNING_JOBS     NUMBER,
         LAST_TYPE        VARCHAR2(32),
         LAST_STATUS      VARCHAR2(40),
         LAST_JOB_AT      TIMESTAMP,
         COLLECTED_AT     TIMESTAMP DEFAULT SYSTIMESTAMP,
         CONSTRAINT CUR_RMAN_STATUS_PK PRIMARY KEY (DB_ID))');
  ddl('CREATE TABLE MET_RMAN_JOBS (
         DATABASE_ID   NUMBER NOT NULL,
         SESSION_KEY   NUMBER NOT NULL,
         INPUT_TYPE    VARCHAR2(32),
         STATUS        VARCHAR2(40),
         START_TIME    TIMESTAMP,
         ELAPSED_S     NUMBER,
         INPUT_GB      NUMBER,
         OUTPUT_GB     NUMBER,
         DEVICE        VARCHAR2(32),
         UPDATED_AT    TIMESTAMP DEFAULT SYSTIMESTAMP,
         CONSTRAINT MET_RMAN_JOBS_PK PRIMARY KEY (DATABASE_ID, SESSION_KEY))');
  ddl('CREATE INDEX MET_RMAN_JOBS_IX ON MET_RMAN_JOBS (DATABASE_ID, START_TIME)');
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_RMAN_STATUS TO DBOPS_APP';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON MET_RMAN_JOBS TO DBOPS_APP';

  -- read_backups: permission + creator copied from an existing READ action (SEC_PERMISSIONS is empty; RBAC is string-based)
  SELECT COUNT(*) INTO v_cnt FROM ACT_CATALOG WHERE lower(name) = 'read_backups' AND version = 1;
  IF v_cnt = 0 THEN
    BEGIN
      SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
    EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM SEC_USERS;
    END;
    INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_backups', 'DATABASE', 1, 'read_backups.py', v_perm, '{}', v_user, 'READ', 1);
    COMMIT;
  END IF;
  DBMS_OUTPUT.PUT_LINE('030: CUR_RMAN_STATUS, MET_RMAN_JOBS, read_backups ready.');
END;
/
