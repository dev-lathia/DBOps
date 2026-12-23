-- 032 (batch 25.5): read_privileges (who has what: users, roles, object / system / role grants, effective access).   Run as DBOPS_ADMIN. Idempotent.
-- READ lane, DATABASE target; runs as LOCAL sysdba on the agent (reads DBA_USERS / DBA_ROLES / DBA_SYS_PRIVS / DBA_ROLE_PRIVS / DBA_TAB_PRIVS / DBA_OBJECTS).
-- No new table: results are live reads, never stored. ID is GENERATED ALWAYS — never insert it.
SET SERVEROUTPUT ON
DECLARE
  v_perm NUMBER;
  v_user NUMBER;
  n      NUMBER;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM SEC_USERS;
  END;
  SELECT COUNT(*) INTO n FROM ACT_CATALOG WHERE lower(name) = 'read_privileges' AND version = 1;
  IF n = 0 THEN
    INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_privileges', 'DATABASE', 1, 'read_privileges.py', v_perm, '{}', v_user, 'READ', 1);
  END IF;
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('032: read_privileges ready.');
END;
/
