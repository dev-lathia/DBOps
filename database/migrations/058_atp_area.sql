-- 058 (batch 84 / Phase 3, feature plan 14.5 AT-1, AT-2): the ATP area's reads.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   ACT_CATALOG  read_atp_overview, read_atp_compute, read_atp_workload, read_atp_storage, read_atp_autonomous, read_atp_checks  v1
--                READ lane, DATABASE target, run by the HUB through the ATP wallet (hub:atp_tools.py pack) — never an agent.
--                One per ATP tab; each read is audited in ACT_RUN_LOG with a summary only. Same permission as read_tablespaces (view.details).
--                read_atp_resources / read_atp_analysis (042) stay in the catalogue for the history of past runs; nothing uses them now.
-- No table is created and nothing is stored (stored ATP samples come with a later Phase 3 batch).
-- ID is GENERATED ALWAYS -- never insert it.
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
      VALUES (p_name, 'DATABASE', 1, 'hub:atp_tools.py pack', v_perm, '{"heavy":{"type":"boolean","required":false}}', v_user, 'READ', 1);
      DBMS_OUTPUT.PUT_LINE('058: added action ' || p_name || ' v1.');
    ELSE
      DBMS_OUTPUT.PUT_LINE('058: action ' || p_name || ' v1 already exists.');
    END IF;
  END;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MIN(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS;
  END;
  ensure('read_atp_overview');
  ensure('read_atp_compute');
  ensure('read_atp_workload');
  ensure('read_atp_storage');
  ensure('read_atp_autonomous');
  ensure('read_atp_checks');
  COMMIT;
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('058: ATP area reads ready.'); END;
/
