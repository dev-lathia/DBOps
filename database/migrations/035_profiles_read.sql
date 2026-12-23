-- 035 (batch 25.6, R8): read_profiles (Oracle user PROFILES + their limits + which users use each).   Run as DBOPS_ADMIN. Idempotent.
-- READ lane, DATABASE target; runs as LOCAL sysdba on the agent (reads DBA_PROFILES + DBA_USERS).
-- No new table: results are live reads, never stored. ID is GENERATED ALWAYS -- never insert it.
ALTER SESSION SET CONTAINER = DBOPS_PDB;
SET SERVEROUTPUT ON
DECLARE
  v_perm NUMBER;
  v_user NUMBER;
  n      NUMBER;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS;
  END;
  SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_profiles' AND version = 1;
  IF n = 0 THEN
    INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_profiles', 'DATABASE', 1, 'read_profiles.py', v_perm, '{}', v_user, 'READ', 1);
  END IF;
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('035: read_profiles ready.');
END;
/
