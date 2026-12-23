-- 059 (batch 85 / Phase 3, feature plan 14.5 AT-15, AT-16): the DBOps account on each ATP database, and its wallet.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic. Only ADDS objects.
--
--   CUR_ATP_ACCOUNT   one row per ATP database (current state, overwritten by each check): who DBOps logs in as, whether that is
--                     ADMIN, the account status and password expiry (from the account's own USER_USERS), how many of the
--                     dictionary reads work, the privileges beyond reading (names only), the whole check as JSON (no secret in it:
--                     view names, privilege and role names, ORA- codes), and when the wallet expires (from its README or certificate).
--                     Filled by "Check grants" (a person, audited as read_atp_grants) and once a day by the ATP collector.
--   ACT_CATALOG       read_atp_grants v1 — READ lane, DATABASE target, run by the HUB through the ATP wallet (hub:atp_tools.py grants).
-- No password, wallet or credential is stored here: they stay in the hub's _atp/ folder (0600, sealed).
-- ID is GENERATED ALWAYS in ACT_CATALOG -- never insert it.
SET SERVEROUTPUT ON
DECLARE
  v NUMBER;
  v_perm NUMBER;
  v_user NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CUR_ATP_ACCOUNT';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE CUR_ATP_ACCOUNT (
      DATABASE_ID        NUMBER         PRIMARY KEY,
      USERNAME           VARCHAR2(128),
      IS_ADMIN           NUMBER(1)      DEFAULT 0 NOT NULL,
      SERVICE_ALIAS      VARCHAR2(256),
      ACCOUNT_STATUS     VARCHAR2(64),
      EXPIRY_DATE        TIMESTAMP,
      READS_OK           NUMBER,
      READS_TOTAL        NUMBER,
      EXTRA_PRIVS        VARCHAR2(1000),
      RESULT_JSON        CLOB,
      CHECK_OK           NUMBER(1)      DEFAULT 0 NOT NULL,
      CHECK_MESSAGE      VARCHAR2(400),
      CHECKED_AT         TIMESTAMP,
      CHECKED_BY         VARCHAR2(100),
      WALLET_EXPIRES_AT  TIMESTAMP,
      WALLET_SOURCE      VARCHAR2(20),
      WALLET_NAME        VARCHAR2(200),
      UPDATED_AT         TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT CUR_ATP_ACCOUNT_ADMIN CHECK (IS_ADMIN IN (0, 1)),
      CONSTRAINT CUR_ATP_ACCOUNT_OK CHECK (CHECK_OK IN (0, 1)),
      CONSTRAINT CUR_ATP_ACCOUNT_JSON CHECK (RESULT_JSON IS JSON),
      CONSTRAINT CUR_ATP_ACCOUNT_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~';
    DBMS_OUTPUT.PUT_LINE('059: created CUR_ATP_ACCOUNT');
  ELSE
    DBMS_OUTPUT.PUT_LINE('059: CUR_ATP_ACCOUNT already exists');
  END IF;

  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MIN(id) INTO v_user FROM SEC_USERS;
  END;
  SELECT COUNT(*) INTO v FROM ACT_CATALOG WHERE lower(name) = 'read_atp_grants' AND version = 1;
  IF v = 0 THEN
    INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_atp_grants', 'DATABASE', 1, 'hub:atp_tools.py grants', v_perm, '{}', v_user, 'READ', 1);
    DBMS_OUTPUT.PUT_LINE('059: added action read_atp_grants v1.');
  ELSE
    DBMS_OUTPUT.PUT_LINE('059: action read_atp_grants v1 already exists.');
  END IF;
  COMMIT;
END;
/
GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_ATP_ACCOUNT TO DBOPS_APP;
BEGIN DBMS_OUTPUT.PUT_LINE('059: ATP access ready.'); END;
/
