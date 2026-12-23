-- 042 (batch 31 / F-2b): audit actions for the ATP Resources and Analysis tabs.   Run as DBOPS_ADMIN in the DBOps app PDB
-- (DBOPS_PDB on DEV, DBOPS on LIVE). Idempotent. READ lane, DATABASE target, run by the HUB through the ATP wallet (never an agent).
-- No table is created and nothing is stored: each refresh is a live read, audited in ACT_RUN_LOG with a summary only.
ALTER SESSION SET CONTAINER = DBOPS_PDB;
SET SERVEROUTPUT ON
DECLARE
  v_perm NUMBER;
  v_user NUMBER;
  n      NUMBER;
  PROCEDURE ensure(p_name VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = p_name AND version = 1;
    IF n = 0 THEN
      INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, 'DATABASE', 1, 'hub:atp_tools.py pack', v_perm, '{}', v_user, 'READ', 1);
    END IF;
  END;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS;
  END;
  ensure('read_atp_resources');
  ensure('read_atp_analysis');
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('042: read_atp_resources / read_atp_analysis ready.');
END;
/
