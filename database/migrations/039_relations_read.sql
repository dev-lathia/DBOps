-- 039 (batch 29, was 27B): read_relations — the Map button (ring-1 neighbourhood of an object / tablespace / database|PDB).   Run as DBOPS_ADMIN. Idempotent.
-- READ lane, DATABASE target; local sysdba on the agent (bequeath). Optional --pdb scopes it to a PDB. No table is created: results are live reads, never stored.
-- ID is GENERATED ALWAYS -- never insert it.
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
  SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_relations' AND version = 1;
  IF n = 0 THEN
    INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_relations', 'DATABASE', 1, 'read_relations.py', v_perm, '{}', v_user, 'READ', 1);
  END IF;
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('039: read_relations ready.');
END;
/
