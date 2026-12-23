-- Migration 026 (Batch 19) — complete audit trail
-- Run as DBOPS_ADMIN in the DBOps app PDB (DBOPS_PDB on DEV, DBOPS on LIVE). Idempotent.
--
-- Until now the audit trail was ACT_RUN_LOG only (queued actions). Not recorded anywhere: logins and FAILED logins,
-- user create/role/disable/delete, password changes, registry add/remove, agent enroll/revoke/re-key,
-- collector/settings changes, and actions that were REFUSED before a job was ever queued.
--
--   AUDIT_EVENTS  immutable: the app account gets SELECT + INSERT only (no UPDATE, no DELETE), like ACT_RUN_LOG.
--                 actor/target names are SNAPSHOTS so the record survives a deleted user, server or database.
--   ACT_RUN_LOG.CLIENT_IP  where each action came from (INSERT-only; the hub detects the column, so hub and
--                 migration can be deployed in either order).

DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'AUDIT_EVENTS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE 'CREATE TABLE AUDIT_EVENTS (
      ID            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      EVENT_AT      TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
      CATEGORY      VARCHAR2(16)  NOT NULL,
      ACTION        VARCHAR2(64)  NOT NULL,
      OUTCOME       VARCHAR2(8)   NOT NULL,
      ACTOR_USER_ID NUMBER,
      ACTOR_NAME    VARCHAR2(100),
      TARGET_TYPE   VARCHAR2(16),
      TARGET_ID     NUMBER,
      TARGET_LABEL  VARCHAR2(200),
      DETAIL        VARCHAR2(2000),
      CLIENT_IP     VARCHAR2(64),
      USER_AGENT    VARCHAR2(200),
      CONSTRAINT AUDIT_EVENTS_OUTCOME_CHK CHECK (OUTCOME IN (''OK'',''DENIED'',''FAILED''))
    )';
    EXECUTE IMMEDIATE 'CREATE INDEX AUDIT_EVENTS_AT_IX ON AUDIT_EVENTS (EVENT_AT)';
    EXECUTE IMMEDIATE 'CREATE INDEX AUDIT_EVENTS_ACTOR_IX ON AUDIT_EVENTS (ACTOR_NAME, EVENT_AT)';
    EXECUTE IMMEDIATE 'CREATE INDEX AUDIT_EVENTS_CAT_IX ON AUDIT_EVENTS (CATEGORY, EVENT_AT)';
  END IF;
END;
/
GRANT SELECT, INSERT ON AUDIT_EVENTS TO DBOPS_APP;

DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tab_columns WHERE table_name = 'ACT_RUN_LOG' AND column_name = 'CLIENT_IP';
  IF v = 0 THEN EXECUTE IMMEDIATE 'ALTER TABLE ACT_RUN_LOG ADD (CLIENT_IP VARCHAR2(64))'; END IF;
END;
/
-- table-level INSERT already exists from migration 012; re-stating it is harmless and covers the new column.
-- UPDATE is deliberately NOT granted on CLIENT_IP: the audit trail stays write-once.
GRANT INSERT ON ACT_RUN_LOG TO DBOPS_APP;
