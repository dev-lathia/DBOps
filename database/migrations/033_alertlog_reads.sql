-- 033 (batch 25): alert log — historical (read_alert_history) + live tail (tail_alert_log).   Run as DBOPS_ADMIN. Idempotent.
-- Both are READ-lane DATABASE actions that run on the agent: the history one reads <owner>.ORA_ALERT_LOG_DETAILS / ORA_ERROR_IGNORE_LIST (owner from
-- REG_DB_LOGTABLES, created in 031); the tail reads the instance alert log file. No new table. ID is GENERATED ALWAYS — never insert it.
SET SERVEROUTPUT ON
DECLARE
  v_perm NUMBER;
  v_user NUMBER;
  PROCEDURE add_read(p_name VARCHAR2, p_script VARCHAR2) IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM ACT_CATALOG WHERE lower(name) = lower(p_name) AND version = 1;
    IF n = 0 THEN
      INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, 'DATABASE', 1, p_script, v_perm, '{}', v_user, 'READ', 1);
    END IF;
  END;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM SEC_USERS;
  END;
  add_read('read_alert_history', 'read_alert_history.py');
  add_read('tail_alert_log', 'tail_alert_log.py');
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('033: read_alert_history + tail_alert_log ready.');
END;
/
