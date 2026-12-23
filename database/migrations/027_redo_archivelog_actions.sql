-- 027_redo_archivelog_actions.sql  (Batch 20)
-- Run as DBOPS_ADMIN (the ACT_CATALOG owner) in the DBOps app PDB. Idempotent: guarded by (name, version).
-- Adds 2 READ actions (read_archivelog, read_redo) and 8 WRITE actions for redo logs, archiving and the FRA.
-- The agent (1.8.0) carries the scripts; the hub refuses these actions for PDBs, ATP and any database without a SID.
SET SERVEROUTPUT ON
DECLARE
  v_cnt   NUMBER;
  v_added NUMBER := 0;
  v_total NUMBER := 0;
  v_perm  NUMBER;
  v_user  NUMBER;

  PROCEDURE put_action(p_name VARCHAR2, p_lane VARCHAR2, p_params VARCHAR2) IS
  BEGIN
    v_total := v_total + 1;
    SELECT COUNT(*) INTO v_cnt FROM ACT_CATALOG WHERE lower(name) = lower(p_name) AND version = 1;
    IF v_cnt = 0 THEN
      -- permission + creator are copied from an existing action of the same lane (SEC_PERMISSIONS is empty on the live box;
      -- RBAC is string-based in auth.js), exactly like migration 025 does, so no NULL lookup can break the insert.
      BEGIN
        SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG
         WHERE lower(name) = CASE p_lane WHEN 'READ' THEN 'read_tablespaces' ELSE 'kill_session' END AND ROWNUM = 1;
      EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM SEC_USERS;
      END;
      INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, 'DATABASE', 1, p_name || '.py', v_perm, p_params, v_user, p_lane, 1);
      v_added := v_added + 1;
    END IF;
  END put_action;
BEGIN
  put_action('read_archivelog',     'READ',  '{}');
  put_action('read_redo',           'READ',  '{}');
  put_action('switch_logfile',      'WRITE', '{}');
  put_action('archive_current',     'WRITE', '{}');
  put_action('checkpoint_database', 'WRITE', '{}');
  put_action('add_redo_group',      'WRITE', '{"size_mb":{"type":"integer","required":true},"members":{"type":"integer","required":false},"dry_run":{"type":"boolean","required":false}}');
  put_action('add_redo_member',     'WRITE', '{"group":{"type":"integer","required":true},"dir":{"type":"string","required":false},"dry_run":{"type":"boolean","required":false}}');
  put_action('drop_redo_group',     'WRITE', '{"group":{"type":"integer","required":true},"dry_run":{"type":"boolean","required":false}}');
  put_action('set_fra_size',        'WRITE', '{"size_gb":{"type":"integer","required":true},"dry_run":{"type":"boolean","required":false}}');
  put_action('purge_archivelogs',   'WRITE', '{"keep_hours":{"type":"integer","required":true},"require_backup":{"type":"boolean","required":false},"dry_run":{"type":"boolean","required":false}}');
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('027: ' || v_added || ' of ' || v_total || ' action(s) added (the rest were already present).');
END;
/
