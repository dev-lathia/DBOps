-- 053 (batch 78 / Phase 2, feature plan 1.1, 1.3 way 5, D13): what the agent now reads from each database's alert log, and block corruption.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic. Only ADDS columns and one table.
--
--   CUR_DB_STATUS (new columns, one row per database, overwritten by the agent's reports)
--     STOP_KIND      how the instance last went down, from its alert log: CLEAN (SHUTDOWN NORMAL / IMMEDIATE / TRANSACTIONAL) · ABORT
--                    (SHUTDOWN ABORT) · CRASH (instance terminated) · REBOOT (restarted with no shutdown logged, the host booted) · UNKNOWN
--     STOP_MODE      normal / immediate / transactional / abort (CLEAN and ABORT only)
--     STOP_AT        when it began (UTC, from the alert log); STOP_STARTED = when the instance started again (NULL while still down)
--     STOP_EVIDENCE  the alert-log line that says so (credential-looking text masked by the agent)
--     STOP_COMPLETE  1 = "Instance shutdown complete" was logged
--     CORRUPT_RANGES / CORRUPT_BLOCKS / CORRUPT_FILES   from V$DATABASE_BLOCK_CORRUPTION (NOLOGGING blocks apart: NOLOGGING_BLOCKS);
--                    NULL = not known (no grant, not readable) — never read as 0
--     CORRUPT_VIA    'monitoring account' or 'local sysdba';  CORRUPT_AT = when it was read
--     ALOG_WATCHING  1 = the agent reads this database's alert log;  ALOG_RULES_FROM = whose ignore list it applies ('own:OWNER.TABLE',
--                    'hub:<primary> (primary)', 'none');  ALOG_ERROR = why it cannot;  ALOG_AT = last report
--   CUR_ORA_IGNORE   the rules the agent last read from a database's OWN ignore table (ORA_ERROR_IGNORE_LIST — the table stays the one
--                    source of truth, D13; this is only DBOps' copy, to show them and to hand a primary's list to its standbys)
--   ALR_ALERTS.OCCURRENCES   how many times an event (kind B) happened while it was open (e.g. ORA-01555 × 7)
SET SERVEROUTPUT ON
DECLARE v NUMBER;
  PROCEDURE addcol(p_tab VARCHAR2, p_col VARCHAR2, p_def VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tab_columns WHERE table_name = p_tab AND column_name = p_col;
    IF v = 0 THEN EXECUTE IMMEDIATE 'ALTER TABLE ' || p_tab || ' ADD (' || p_col || ' ' || p_def || ')'; DBMS_OUTPUT.PUT_LINE('053: added ' || p_tab || '.' || p_col);
    ELSE DBMS_OUTPUT.PUT_LINE('053: ' || p_tab || '.' || p_col || ' already exists'); END IF;
  END;
BEGIN
  addcol('CUR_DB_STATUS', 'STOP_KIND', 'VARCHAR2(12)');
  addcol('CUR_DB_STATUS', 'STOP_MODE', 'VARCHAR2(16)');
  addcol('CUR_DB_STATUS', 'STOP_AT', 'TIMESTAMP');
  addcol('CUR_DB_STATUS', 'STOP_STARTED', 'TIMESTAMP');
  addcol('CUR_DB_STATUS', 'STOP_EVIDENCE', 'VARCHAR2(300)');
  addcol('CUR_DB_STATUS', 'STOP_COMPLETE', 'NUMBER(1)');
  addcol('CUR_DB_STATUS', 'CORRUPT_RANGES', 'NUMBER');
  addcol('CUR_DB_STATUS', 'CORRUPT_BLOCKS', 'NUMBER');
  addcol('CUR_DB_STATUS', 'CORRUPT_FILES', 'NUMBER');
  addcol('CUR_DB_STATUS', 'NOLOGGING_BLOCKS', 'NUMBER');
  addcol('CUR_DB_STATUS', 'CORRUPT_VIA', 'VARCHAR2(30)');
  addcol('CUR_DB_STATUS', 'CORRUPT_AT', 'TIMESTAMP');
  addcol('CUR_DB_STATUS', 'ALOG_WATCHING', 'NUMBER(1)');
  addcol('CUR_DB_STATUS', 'ALOG_RULES_FROM', 'VARCHAR2(160)');
  addcol('CUR_DB_STATUS', 'ALOG_ERROR', 'VARCHAR2(300)');
  addcol('CUR_DB_STATUS', 'ALOG_AT', 'TIMESTAMP');
  addcol('ALR_ALERTS', 'OCCURRENCES', 'NUMBER DEFAULT 1 NOT NULL');

  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CUR_ORA_IGNORE';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE CUR_ORA_IGNORE (
      DATABASE_ID  NUMBER         NOT NULL PRIMARY KEY,
      SRC_OWNER    VARCHAR2(128),
      SRC_TABLE    VARCHAR2(128),
      RULES        CLOB,
      RULE_COUNT   NUMBER,
      READ_ERROR   VARCHAR2(300),
      READ_AT      TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL
    )~';
    DBMS_OUTPUT.PUT_LINE('053: created CUR_ORA_IGNORE');
  ELSE
    DBMS_OUTPUT.PUT_LINE('053: CUR_ORA_IGNORE already exists');
  END IF;
END;
/
COMMENT ON TABLE CUR_ORA_IGNORE IS 'DBOps'' copy of each database''s own ORA_ERROR_IGNORE_LIST rules (as the agent last read them). The database table stays the source of truth (D13).';
GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_ORA_IGNORE TO DBOPS_APP;
BEGIN DBMS_OUTPUT.PUT_LINE('053: alert-log events ready.'); END;
/
