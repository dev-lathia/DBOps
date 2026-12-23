-- 046 (batch 42 / Phase C2): password rotation — requests/approvals, the two new actions, and the scheduler's identity.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   SEC_CRED_ROTATIONS     one row per rotation of one database's DBOps passwords: why (DUE / MANUAL), state, who asked,
--                          who approved, the job, the result. PROD (CFG_CREDENTIAL_POLICY.PROD_REQUIRES_APPROVAL) waits in
--                          AWAITING_APPROVAL until a person approves; RND/DEV/TEST (AUTO_ROTATE_ENVS) are queued directly.
--   rotate_db_credential   WRITE action (agent 1.22.0): new password -> staged file -> ALTER USER -> atomic switch -> verify.
--   retire_legacy_accounts WRITE action (agent 1.22.0): LOCKS legacy RO/WR accounts nothing uses any more (reversible).
--   dbops-scheduler        a SEC_USERS row with status DISABLED (cannot log in): the actor recorded in ACT_RUN_LOG and the
--                          audit trail when the hub rotates on its own, so automatic work is never attributed to a person.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'SEC_CRED_ROTATIONS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE SEC_CRED_ROTATIONS (
      ID             NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      DATABASE_ID    NUMBER        NOT NULL,
      REASON         VARCHAR2(10)  NOT NULL,
      STATUS         VARCHAR2(20)  NOT NULL,
      REQUESTED_AT   TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      REQUESTED_BY   VARCHAR2(100),
      APPROVED_BY    VARCHAR2(100),
      APPROVED_AT    TIMESTAMP,
      JOB_ID         NUMBER,
      RESULT         VARCHAR2(1000),
      UPDATED_AT     TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT SEC_CRED_ROT_REASON_CK CHECK (REASON IN ('DUE', 'MANUAL')),
      CONSTRAINT SEC_CRED_ROT_STATUS_CK CHECK (STATUS IN ('AWAITING_APPROVAL', 'QUEUED', 'DONE', 'FAILED', 'CANCELLED'))
    )~';
    EXECUTE IMMEDIATE 'CREATE INDEX SEC_CRED_ROT_DB_IX ON SEC_CRED_ROTATIONS (DATABASE_ID, STATUS)';
    DBMS_OUTPUT.PUT_LINE('046: created SEC_CRED_ROTATIONS');
  ELSE
    DBMS_OUTPUT.PUT_LINE('046: SEC_CRED_ROTATIONS already exists');
  END IF;
END;
/
COMMENT ON TABLE SEC_CRED_ROTATIONS IS 'Password rotations of DBOps database accounts: reason, state (AWAITING_APPROVAL for PROD), requester, approver, job, result. No secrets.';
GRANT SELECT, INSERT, UPDATE ON SEC_CRED_ROTATIONS TO DBOPS_APP;

-- retention: keep the rotation history 2 years (CFG_RETENTION from migration 044)
MERGE INTO CFG_RETENTION t
USING (SELECT 'SEC_CRED_ROTATIONS' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('SEC_CRED_ROTATIONS', 'PURGE', 'REQUESTED_AT', 730, 1, 'Password rotation history (no secrets). 2 years.');
COMMIT;

-- the two WRITE actions, copied from provision_database (same target type, lane and permission)
DECLARE
  v_perm NUMBER; v_user NUMBER; v_tt VARCHAR2(30);
  PROCEDURE put(p_name VARCHAR2, p_params VARCHAR2) IS n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM ACT_CATALOG WHERE lower(name) = p_name AND version = 1;
    IF n = 0 THEN
      INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
      VALUES (p_name, v_tt, 1, p_name || '.py', v_perm, p_params, v_user, 'WRITE', 1);
      DBMS_OUTPUT.PUT_LINE('046: ' || p_name || ' added to ACT_CATALOG');
    ELSE
      DBMS_OUTPUT.PUT_LINE('046: ' || p_name || ' already in ACT_CATALOG');
    END IF;
  END;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by, target_type INTO v_perm, v_user, v_tt
      FROM ACT_CATALOG WHERE lower(name) = 'provision_database' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN
    v_perm := NULL; v_tt := 'SERVER'; SELECT MAX(id) INTO v_user FROM SEC_USERS;
  END;
  put('rotate_db_credential', '{"dbsid":{"type":"string","required":true},"kind":{"type":"string","required":false},"dry_run":{"type":"boolean","required":false}}');
  put('retire_legacy_accounts', '{"dbsid":{"type":"string","required":true},"dry_run":{"type":"boolean","required":false}}');
  COMMIT;
END;
/

-- the scheduler's identity: DISABLED, no usable password, no roles, no scopes
DECLARE n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM SEC_USERS WHERE lower(name) = 'dbops-scheduler';
  IF n = 0 THEN
    INSERT INTO SEC_USERS (name, email, password_hash, password_algo, status, created_at)
    -- login checks STATUS = 'ACTIVE' before the hash, and this hash is not "salt:key" hex, so it can never verify
    VALUES ('dbops-scheduler', NULL, 'NO-LOGIN-SYSTEM-ACCOUNT', 'SCRYPT', 'DISABLED', SYSTIMESTAMP);
    DBMS_OUTPUT.PUT_LINE('046: SEC_USERS dbops-scheduler created (DISABLED, cannot log in)');
  ELSE
    UPDATE SEC_USERS SET status = 'DISABLED' WHERE lower(name) = 'dbops-scheduler';
    DBMS_OUTPUT.PUT_LINE('046: SEC_USERS dbops-scheduler already exists (kept DISABLED)');
  END IF;
  COMMIT;
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('046: credential rotation ready.'); END;
/
