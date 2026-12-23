-- 054 (batch 78b / Phase 2, feature plan D13): the ORA ignore-list editor's write action.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic. Adds ONE catalogue row, nothing else.
--
--   ACT_CATALOG  ora_ignore_write v1 — WRITE lane, DATABASE target, script scripts/ora_ignore_write.py (agent 1.31.0).
--                It changes rows of the database's OWN ignore table (the team's ORA_ERROR_IGNORE_LIST, which stays the one source of truth)
--                through local sysdba on that database's server, the same way the agent already READS that table (Batch 78).
--                Parameters: changes (the change list, up to 30000 characters), owner / table / dbsid — the hub ALWAYS fills these three from
--                the registry (services/agentBus.js triggerAction), whatever a caller sends. Permission: run.actions (as every write action).
-- ID is GENERATED ALWAYS -- never insert it.
SET SERVEROUTPUT ON
DECLARE
  n      NUMBER;
  v_perm NUMBER;
  v_user NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'ora_ignore_write' AND version = 1;
  IF n = 0 THEN
    BEGIN SELECT id INTO v_perm FROM DBOPS_ADMIN.SEC_PERMISSIONS WHERE name = 'run.actions';
    EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; END;
    BEGIN SELECT id INTO v_user FROM DBOPS_ADMIN.SEC_USERS WHERE lower(name) = 'admin' AND ROWNUM = 1;
    EXCEPTION WHEN NO_DATA_FOUND THEN SELECT MIN(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS; END;
    INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('ora_ignore_write', 'DATABASE', 1, 'ora_ignore_write.py', v_perm,
            '{"changes":{"type":"string","required":true,"max":30000},"owner":{"type":"string","required":false},"table":{"type":"string","required":false},"dbsid":{"type":"string","required":false}}',
            v_user, 'WRITE', 1);
    DBMS_OUTPUT.PUT_LINE('054: added action ora_ignore_write v1.');
  ELSE
    DBMS_OUTPUT.PUT_LINE('054: action ora_ignore_write v1 already exists.');
  END IF;
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('054: ora ignore-list editor ready.');
END;
/
