-- 049 (batch 72 / Phase 1, E10): stored Data Guard groups, built from what Oracle itself reports.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   REG_DG_GROUPS        one row per Data Guard configuration. Key = DBID + DB_NAME (the same on a primary and its physical standbys).
--   REG_DG_MEMBERS       its members by DB_UNIQUE_NAME (from V$DATAGUARD_CONFIG): the registered database (if any), the role each member
--                        last reported for itself, who sends it redo (PARENT_UNIQUE_NAME, 12c+), when it was first / last seen.
--   MET_DG_ROLE_CHANGES  every role change DBOps saw (switchover / failover), with when it was detected. Kept 2 years.
-- Written only by the hub (services/dgGroups.js) after each Data Guard read and by its daily refresh.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
  PROCEDURE mk(p_name VARCHAR2, p_ddl VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = p_name;
    IF v = 0 THEN EXECUTE IMMEDIATE p_ddl; DBMS_OUTPUT.PUT_LINE('049: created ' || p_name);
    ELSE DBMS_OUTPUT.PUT_LINE('049: ' || p_name || ' already exists'); END IF;
  END;
BEGIN
  mk('REG_DG_GROUPS', q'~CREATE TABLE REG_DG_GROUPS (
      GROUP_ID      NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      DBID          NUMBER         NOT NULL,
      DB_NAME       VARCHAR2(30)   NOT NULL,
      CREATED_AT    TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_AT    TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT REG_DG_GROUPS_UQ UNIQUE (DBID, DB_NAME)
    )~');
  mk('REG_DG_MEMBERS', q'~CREATE TABLE REG_DG_MEMBERS (
      GROUP_ID            NUMBER        NOT NULL,
      DB_UNIQUE_NAME      VARCHAR2(30)  NOT NULL,
      DATABASE_ID         NUMBER,
      ROLE                VARCHAR2(30),
      PARENT_UNIQUE_NAME  VARCHAR2(30),
      FIRST_SEEN_AT       TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      LAST_SEEN_AT        TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      ROLE_CHANGED_AT     TIMESTAMP,
      CONSTRAINT REG_DG_MEMBERS_PK PRIMARY KEY (GROUP_ID, DB_UNIQUE_NAME),
      CONSTRAINT REG_DG_MEMBERS_GRP_FK FOREIGN KEY (GROUP_ID) REFERENCES REG_DG_GROUPS (GROUP_ID) ON DELETE CASCADE
    )~');
  mk('MET_DG_ROLE_CHANGES', q'~CREATE TABLE MET_DG_ROLE_CHANGES (
      ID              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      GROUP_ID        NUMBER        NOT NULL,
      DB_UNIQUE_NAME  VARCHAR2(30)  NOT NULL,
      DATABASE_ID     NUMBER,
      OLD_ROLE        VARCHAR2(30),
      NEW_ROLE        VARCHAR2(30),
      CHANGED_AT      TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL
    )~');
END;
/
BEGIN
  FOR r IN (SELECT 1 FROM dual WHERE NOT EXISTS (SELECT 1 FROM user_indexes WHERE index_name = 'MET_DG_ROLE_CHANGES_GRP_IX')) LOOP
    EXECUTE IMMEDIATE 'CREATE INDEX MET_DG_ROLE_CHANGES_GRP_IX ON MET_DG_ROLE_CHANGES (GROUP_ID, CHANGED_AT)';
    DBMS_OUTPUT.PUT_LINE('049: created MET_DG_ROLE_CHANGES_GRP_IX');
  END LOOP;
END;
/
COMMENT ON TABLE REG_DG_GROUPS IS 'Data Guard groups (E10): key DBID + DB_NAME, built from V$DATABASE / V$DATAGUARD_CONFIG by the hub.';
COMMENT ON TABLE REG_DG_MEMBERS IS 'Members of a Data Guard group by DB_UNIQUE_NAME; ROLE = what the member last reported for itself.';
COMMENT ON TABLE MET_DG_ROLE_CHANGES IS 'Role changes (switchover / failover) detected by DBOps. Retention: 730 days (CFG_RETENTION).';
GRANT SELECT, INSERT, UPDATE, DELETE ON REG_DG_GROUPS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON REG_DG_MEMBERS TO DBOPS_APP;
GRANT SELECT, INSERT ON MET_DG_ROLE_CHANGES TO DBOPS_APP;

MERGE INTO CFG_RETENTION t
USING (SELECT 'MET_DG_ROLE_CHANGES' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('MET_DG_ROLE_CHANGES', 'PURGE', 'CHANGED_AT', 730, 1, 'Data Guard role changes (switchover / failover). 2 years.');
COMMIT;
BEGIN DBMS_OUTPUT.PUT_LINE('049: Data Guard groups ready.'); END;
/
