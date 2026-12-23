-- 057 (batch 81 / Phase 2, feature plan 6.6): database start / stop buttons.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   ACT_CATALOG  instance_state v1   — READ lane, DATABASE target, scripts/instance_state.py (agent 1.32.0): the live state the start / stop
--                                      dialog shows (up / mounted / open, role, PDBs, sessions, open transactions, RAC, redo apply).
--                instance_control v1 — WRITE lane, DATABASE target, scripts/instance_control.py (agent 1.32.0): mount / open / open read only /
--                                      shutdown immediate | transactional | normal | abort. The hub fills the SID from the registry, allows
--                                      it only through the database page (POST /api/databases/:id/instance), limits ABORT to admins and
--                                      asks PROD for the typed name. Permission: run.actions (as every write action).
--   MNT_WINDOWS  SOURCE may also be 'SHUTDOWN': the planned-downtime window a shutdown from DBOps opens ("planned? for how long?").
--                DBOps ends that window itself when it starts / opens the database again, or when the shutdown fails.
-- ID is GENERATED ALWAYS -- never insert it.
SET SERVEROUTPUT ON
DECLARE
  n      NUMBER;
  v_perm NUMBER;
  v_user NUMBER;
  PROCEDURE add_action(p_name VARCHAR2, p_lane VARCHAR2, p_script VARCHAR2, p_params VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = p_name AND version = 1;
    IF n = 0 THEN
      INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, 'DATABASE', 1, p_script, v_perm, p_params, v_user, p_lane, 1);
      DBMS_OUTPUT.PUT_LINE('057: added action ' || p_name || ' v1 (' || p_lane || ').');
    ELSE
      DBMS_OUTPUT.PUT_LINE('057: action ' || p_name || ' v1 already exists.');
    END IF;
  END;
BEGIN
  BEGIN SELECT id INTO v_perm FROM DBOPS_ADMIN.SEC_PERMISSIONS WHERE name = 'run.actions';
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; END;
  BEGIN SELECT id INTO v_user FROM DBOPS_ADMIN.SEC_USERS WHERE lower(name) = 'admin' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN SELECT MIN(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS; END;
  add_action('instance_state', 'READ', 'instance_state.py', '{"dbsid":{"type":"string","required":false}}');
  add_action('instance_control', 'WRITE', 'instance_control.py',
             '{"op":{"type":"string","required":true},"shutdown_mode":{"type":"string","required":false},"dbsid":{"type":"string","required":false}}');
  COMMIT;
END;
/

-- MNT_WINDOWS.SOURCE: add 'SHUTDOWN' (the constraint is replaced only when it does not allow it yet; 051 must be applied)
DECLARE
  n   NUMBER;
  txt VARCHAR2(4000);
BEGIN
  SELECT COUNT(*) INTO n FROM user_tables WHERE table_name = 'MNT_WINDOWS';
  IF n = 0 THEN
    DBMS_OUTPUT.PUT_LINE('057: MNT_WINDOWS not found (migration 051 missing) - STOP and apply 051 first.');
    RAISE_APPLICATION_ERROR(-20057, 'migration 051 (MNT_WINDOWS) is required before 057');
  END IF;
  BEGIN
    SELECT search_condition_vc INTO txt FROM user_constraints WHERE table_name = 'MNT_WINDOWS' AND constraint_name = 'MNT_WINDOWS_SOURCE_CK';
  EXCEPTION WHEN NO_DATA_FOUND THEN txt := NULL; END;
  IF txt IS NOT NULL AND INSTR(txt, 'SHUTDOWN') > 0 THEN
    DBMS_OUTPUT.PUT_LINE('057: MNT_WINDOWS source already allows SHUTDOWN.');
  ELSE
    IF txt IS NOT NULL THEN EXECUTE IMMEDIATE 'ALTER TABLE MNT_WINDOWS DROP CONSTRAINT MNT_WINDOWS_SOURCE_CK'; END IF;
    EXECUTE IMMEDIATE q'[ALTER TABLE MNT_WINDOWS ADD CONSTRAINT MNT_WINDOWS_SOURCE_CK CHECK (SOURCE IN ('PLAN', 'NOW', 'COMMAND', 'AFTERWARDS', 'SHUTDOWN'))]';
    DBMS_OUTPUT.PUT_LINE('057: MNT_WINDOWS source now allows SHUTDOWN.');
  END IF;
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('057: start / stop buttons ready.'); END;
/
