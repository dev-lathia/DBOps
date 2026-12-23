-- 037 (batch 26c): CUR_DB_STATUS.DG_CONFIGURED — "is Data Guard configured on this database?" (1 / 0, NULL = unknown). Run as DBOPS_ADMIN. Idempotent.
-- Reported by the agent collector (1.17.0+). NULL means "cannot tell" (e.g. the monitoring account lacks SELECT on V$ARCHIVE_DEST) and the UI then KEEPS
-- the Data Guard tab; only an explicit 0 hides it. The RO account already has SELECT on V_$ARCHIVE_DEST (provision_database.py RO_VIEWS), so no extra grant is needed.
ALTER SESSION SET CONTAINER = DBOPS_PDB;
SET SERVEROUTPUT ON
DECLARE
  n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM all_tab_columns WHERE owner = 'DBOPS_ADMIN' AND table_name = 'CUR_DB_STATUS' AND column_name = 'DG_CONFIGURED';
  IF n = 0 THEN
    EXECUTE IMMEDIATE 'ALTER TABLE DBOPS_ADMIN.CUR_DB_STATUS ADD (DG_CONFIGURED NUMBER(1))';
    DBMS_OUTPUT.PUT_LINE('037: DG_CONFIGURED added.');
  ELSE
    DBMS_OUTPUT.PUT_LINE('037: DG_CONFIGURED already present.');
  END IF;
END;
/
