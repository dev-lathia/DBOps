-- 028_reg_remove_server.sql  (Batch 20.1)
-- Run as DBOPS_ADMIN in the DBOps app PDB. Idempotent (CREATE OR REPLACE).
-- REG_REMOVE_SERVER(p_id): removes one server from the registry — ONLY when it has no database registered.
-- Same pattern as REG_REMOVE_DATABASE: a definer-rights procedure owned by DBOPS_ADMIN so the runtime account
-- (DBOPS_APP) needs no DELETE privilege on the registry or telemetry tables.
--
-- It does not need to know the schema by heart: it deletes the server's rows from every real TABLE that has a SERVER_ID column
-- (materialized views are excluded — they cannot be DELETEd and refresh themselves)
-- (agent credential + install tokens, current state, filesystems, raw telemetry, cron inventory, ...) except the records that
-- must survive a removal — the audit log, the job log and notifications — and then the REG_SERVERS row itself.
-- Child-before-parent ordering is handled by repeating the pass while foreign-key errors (ORA-02292) occur.
CREATE OR REPLACE PROCEDURE REG_REMOVE_SERVER (p_id IN NUMBER) AS
  v_cnt     NUMBER;
  v_left    NUMBER;
  v_pass    NUMBER := 0;
  TYPE t_names IS TABLE OF VARCHAR2(128);
  v_todo    t_names := t_names();
  v_next    t_names;
  v_last    VARCHAR2(400);
BEGIN
  IF p_id IS NULL THEN RAISE_APPLICATION_ERROR(-20011, 'server id required'); END IF;
  SELECT COUNT(*) INTO v_cnt FROM REG_SERVERS WHERE id = p_id;
  IF v_cnt = 0 THEN RAISE_APPLICATION_ERROR(-20012, 'unknown server'); END IF;
  SELECT COUNT(*) INTO v_cnt FROM REG_DATABASES WHERE server_id = p_id;
  IF v_cnt > 0 THEN
    RAISE_APPLICATION_ERROR(-20010, 'server still has ' || v_cnt || ' database(s) registered — remove them first');
  END IF;

  FOR t IN (SELECT DISTINCT c.table_name
              FROM user_tab_columns c JOIN user_tables ut ON ut.table_name = c.table_name
             WHERE c.column_name = 'SERVER_ID'
               AND c.table_name NOT IN ('REG_SERVERS', 'REG_DATABASES', 'ACT_RUN_LOG', 'AUDIT_EVENTS')
               AND c.table_name NOT LIKE 'NOTIFICATION%'
               AND c.table_name NOT LIKE 'BIN$%'
               AND NOT EXISTS (SELECT 1 FROM user_mviews mv WHERE mv.mview_name = c.table_name)) LOOP
    v_todo.EXTEND; v_todo(v_todo.COUNT) := t.table_name;
  END LOOP;

  -- status-transition history is keyed by (entity_type, entity_id), not SERVER_ID
  BEGIN
    EXECUTE IMMEDIATE 'DELETE FROM MET_STATUS_TRANSITIONS WHERE entity_type = ''SERVER'' AND entity_id = :1' USING p_id;
  EXCEPTION WHEN OTHERS THEN NULL;   -- table/column shape differs: history is not worth blocking a removal
  END;

  WHILE v_todo.COUNT > 0 AND v_pass < 5 LOOP
    v_pass := v_pass + 1;
    v_next := t_names();
    FOR i IN 1 .. v_todo.COUNT LOOP
      BEGIN
        EXECUTE IMMEDIATE 'DELETE FROM "' || v_todo(i) || '" WHERE server_id = :1' USING p_id;
      EXCEPTION WHEN OTHERS THEN
        IF SQLCODE = -2292 THEN v_next.EXTEND; v_next(v_next.COUNT) := v_todo(i);   -- a child still references it: next pass
        ELSE v_last := v_todo(i) || ': ' || SQLERRM; RAISE_APPLICATION_ERROR(-20013, 'cannot clear ' || SUBSTR(v_last, 1, 300));
        END IF;
      END;
    END LOOP;
    v_todo := v_next;
  END LOOP;
  IF v_todo.COUNT > 0 THEN RAISE_APPLICATION_ERROR(-20013, 'could not clear ' || v_todo(1) || ' (foreign key)'); END IF;

  DELETE FROM REG_SERVERS WHERE id = p_id;
  COMMIT;
END REG_REMOVE_SERVER;
/
GRANT EXECUTE ON REG_REMOVE_SERVER TO DBOPS_APP;
