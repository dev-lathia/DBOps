-- 031 (batch 24): log-table resolution + logical backup + instance (SGA/PGA, parameters).   Run as DBOPS_ADMIN (unqualified names). Idempotent.
-- REG_DB_LOGTABLES : for each database (and PDB), WHICH SCHEMA OWNS each of the DBA's own operational log tables. The table names are the
--                    same everywhere; the owner differs per database (ADMINDBA / DBADMIN / ...) so it is discovered once and stored here —
--                    every later read uses the stored owner.table for THAT database, never a global one. No FK on purpose (the
--                    REG_REMOVE_DATABASE procedure is not part of the project files; the hub deletes these rows when a database is removed).
-- ACT_CATALOG      : resolve_logtables, read_logical_backups, read_instance, read_parameters (all READ lane, local sysdba on the agent).
SET SERVEROUTPUT ON
DECLARE
  v_cnt NUMBER;
  v_perm NUMBER;
  v_user NUMBER;
  PROCEDURE ddl(p_sql VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLCODE NOT IN (-955, -1408, -1430) THEN RAISE; END IF;   -- name in use / index exists / column exists
  END;
  PROCEDURE add_read(p_name VARCHAR2, p_script VARCHAR2) IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM ACT_CATALOG WHERE lower(name) = lower(p_name) AND version = 1;
    IF n = 0 THEN
      INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, 'DATABASE', 1, p_script, v_perm, '{}', v_user, 'READ', 1);   -- ID is GENERATED ALWAYS: never insert it
    END IF;
  END;
BEGIN
  ddl('CREATE TABLE REG_DB_LOGTABLES (
         DATABASE_ID  NUMBER        NOT NULL,
         PDB_NAME     VARCHAR2(128) DEFAULT ''-'' NOT NULL,
         TABLE_KIND   VARCHAR2(40)  NOT NULL,
         OWNER        VARCHAR2(128),
         TABLE_NAME   VARCHAR2(128),
         RESOLVED     CHAR(1)       DEFAULT ''N'' NOT NULL,
         HAS_DATA     CHAR(1),
         STATUS       VARCHAR2(12),
         CANDIDATES   VARCHAR2(400),
         RESOLVED_AT  TIMESTAMP     DEFAULT SYSTIMESTAMP,
         CONSTRAINT PK_REG_DB_LOGTABLES PRIMARY KEY (DATABASE_ID, PDB_NAME, TABLE_KIND))');
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON REG_DB_LOGTABLES TO DBOPS_APP';

  -- permission + creator copied from an existing READ action (SEC_PERMISSIONS is empty; RBAC is string-based)
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM SEC_USERS;
  END;
  add_read('resolve_logtables', 'resolve_logtables.py');
  add_read('read_logical_backups', 'read_logical_backups.py');
  add_read('read_instance', 'read_instance.py');
  add_read('read_parameters', 'read_parameters.py');
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('031: REG_DB_LOGTABLES + resolve_logtables / read_logical_backups / read_instance / read_parameters ready.');
END;
/
