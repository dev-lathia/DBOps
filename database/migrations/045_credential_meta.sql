-- 045 (batch 41 / Phase C1): tracking of the DBOps database accounts + the credential policy + the migrate action.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic. No secret is
-- ever stored here: passwords live only in the agent's db_creds/<SID>.json on each server (decision 26-11-2026).
--
--   REG_DB_CREDENTIAL_META  one row per (database, DBOps account): status, profile, created, password expiry, lock date,
--                           whether the agent uses it, whether it is a legacy name. Written by the hub from the agent's
--                           hourly report (agent 1.21.0). LAST_ROTATED_AT / NEXT_DUE / LAST_RESULT are filled by C2.
--   CFG_CREDENTIAL_POLICY   one row: expiry 180 d, rotate at 150 d, warn 14 d before expiry, which environments rotate
--                           on their own (PROD always needs an approval click). Used by C2; WARN_DAYS is used now.
--   migrate_db_accounts     WRITE action (agent script): legacy RO/WR accounts -> MON/OPS on the 180-day profile.
SET SERVEROUTPUT ON
DECLARE
  PROCEDURE mk(p_name VARCHAR2, p_ddl VARCHAR2) IS v NUMBER;
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = p_name;
    IF v = 0 THEN EXECUTE IMMEDIATE p_ddl; DBMS_OUTPUT.PUT_LINE('045: created ' || p_name);
    ELSE DBMS_OUTPUT.PUT_LINE('045: ' || p_name || ' already exists'); END IF;
  END;
BEGIN
  mk('REG_DB_CREDENTIAL_META', q'~CREATE TABLE REG_DB_CREDENTIAL_META (
      DATABASE_ID     NUMBER        NOT NULL,
      USERNAME        VARCHAR2(128) NOT NULL,
      KIND            VARCHAR2(3),
      IS_LEGACY       NUMBER(1)     DEFAULT 0 NOT NULL,
      IN_USE          NUMBER(1)     DEFAULT 0 NOT NULL,
      ACCOUNT_STATUS  VARCHAR2(32),
      PROFILE         VARCHAR2(128),
      CREATED_AT      DATE,
      EXPIRY_DATE     DATE,
      LOCK_DATE       DATE,
      LAST_ROTATED_AT DATE,
      NEXT_DUE        DATE,
      LAST_RESULT     VARCHAR2(400),
      REPORTED_AT     TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT REG_DB_CRED_META_PK PRIMARY KEY (DATABASE_ID, USERNAME),
      CONSTRAINT REG_DB_CRED_META_KIND_CK CHECK (KIND IS NULL OR KIND IN ('mon', 'ops')),
      CONSTRAINT REG_DB_CRED_META_FLAGS_CK CHECK (IS_LEGACY IN (0, 1) AND IN_USE IN (0, 1)),
      CONSTRAINT REG_DB_CRED_META_NAME_CK CHECK (REGEXP_LIKE(USERNAME, '^(C##)?DBOPS_[A-Z_]{2,20}$'))
    )~');
  mk('CFG_CREDENTIAL_POLICY', q'~CREATE TABLE CFG_CREDENTIAL_POLICY (
      ID                     NUMBER        DEFAULT 1 PRIMARY KEY,
      EXPIRY_DAYS            NUMBER        DEFAULT 180 NOT NULL,
      ROTATE_AFTER_DAYS      NUMBER        DEFAULT 150 NOT NULL,
      WARN_DAYS              NUMBER        DEFAULT 14 NOT NULL,
      AUTO_ROTATE_ENVS       VARCHAR2(200) DEFAULT 'RND,DEV,TEST' NOT NULL,
      PROD_REQUIRES_APPROVAL NUMBER(1)     DEFAULT 1 NOT NULL,
      UPDATED_AT             TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT CFG_CRED_POLICY_ONE_CK CHECK (ID = 1),
      CONSTRAINT CFG_CRED_POLICY_DAYS_CK CHECK (ROTATE_AFTER_DAYS < EXPIRY_DAYS AND WARN_DAYS BETWEEN 1 AND 60),
      CONSTRAINT CFG_CRED_POLICY_PROD_CK CHECK (PROD_REQUIRES_APPROVAL IN (0, 1))
    )~');
END;
/
MERGE INTO CFG_CREDENTIAL_POLICY t USING (SELECT 1 id FROM dual) s ON (t.id = s.id)
WHEN NOT MATCHED THEN INSERT (id) VALUES (1);
COMMIT;

COMMENT ON TABLE REG_DB_CREDENTIAL_META IS 'DBOps database accounts per database (no passwords): status, profile, expiry, in use, legacy. From the agent''s hourly report. Rotation columns filled by Phase C2.';
COMMENT ON TABLE CFG_CREDENTIAL_POLICY IS 'Single-row credential policy: expiry, rotate-after and warning days; environments that rotate automatically (PROD needs approval).';
GRANT SELECT, INSERT, UPDATE, DELETE ON REG_DB_CREDENTIAL_META TO DBOPS_APP;
GRANT SELECT ON CFG_CREDENTIAL_POLICY TO DBOPS_APP;

-- the WRITE action, copied from provision_database's catalog row (same target type, lane and permission)
DECLARE
  v_perm NUMBER; v_user NUMBER; v_tt VARCHAR2(30); n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM ACT_CATALOG WHERE lower(name) = 'migrate_db_accounts' AND version = 1;
  IF n = 0 THEN
    BEGIN
      SELECT required_permission_id, created_by, target_type INTO v_perm, v_user, v_tt
        FROM ACT_CATALOG WHERE lower(name) = 'provision_database' AND ROWNUM = 1;
    EXCEPTION WHEN NO_DATA_FOUND THEN
      v_perm := NULL; v_tt := 'SERVER'; SELECT MAX(id) INTO v_user FROM SEC_USERS;
    END;
    INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('migrate_db_accounts', v_tt, 1, 'migrate_db_accounts.py', v_perm,
            '{"dbsid":{"type":"string","required":true},"with_write":{"type":"boolean","required":false},"dry_run":{"type":"boolean","required":false}}',
            v_user, 'WRITE', 1);
    DBMS_OUTPUT.PUT_LINE('045: migrate_db_accounts added to ACT_CATALOG (' || v_tt || ' target, WRITE lane)');
  ELSE
    DBMS_OUTPUT.PUT_LINE('045: migrate_db_accounts already in ACT_CATALOG');
  END IF;
  COMMIT;
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('045: REG_DB_CREDENTIAL_META and CFG_CREDENTIAL_POLICY ready.'); END;
/
