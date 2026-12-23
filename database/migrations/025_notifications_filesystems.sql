-- Migration 025 (Batch 18) — Notification & Events center, per-mount filesystems, read_cron_script action
-- Run as DBOPS_ADMIN in the DBOps app PDB (DBOPS_PDB on DEV, DBOPS on LIVE). Idempotent: safe to re-run.
--
--   NOTIFICATIONS        one row per discrete EVENT (enrolled, job failed, DB went down, ATP unreachable, ...).
--                        Alerts (active CONDITIONS) stay separate and are derived from CUR_*; this is the event feed.
--   NOTIFICATION_STATE   per-user "read up to" marker, so unread = events newer than the marker that the user may see.
--   CUR_FILESYSTEM_STATUS one row per (server, mount point) — every real partition the agent reports (Layer 3).
--   read_cron_script     READ-lane action: show the script a cron line runs.

-- ---------------------------------------------------------------- NOTIFICATIONS
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'NOTIFICATIONS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE 'CREATE TABLE NOTIFICATIONS (
      ID           NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      CREATED_AT   TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
      SEVERITY     VARCHAR2(8)  NOT NULL,
      CATEGORY     VARCHAR2(32) NOT NULL,
      TITLE        VARCHAR2(200) NOT NULL,
      MESSAGE      VARCHAR2(1000),
      ENVIRONMENT  VARCHAR2(8),
      SERVER_ID    NUMBER,
      DATABASE_ID  NUMBER,
      ACTOR_USER_ID NUMBER,
      DEDUPE_KEY   VARCHAR2(200),
      CONSTRAINT NOTIFICATIONS_SEV_CHK CHECK (SEVERITY IN (''info'',''ok'',''warn'',''crit''))
    )';
    EXECUTE IMMEDIATE 'CREATE INDEX NOTIFICATIONS_CREATED_IX ON NOTIFICATIONS (CREATED_AT)';
    EXECUTE IMMEDIATE 'CREATE INDEX NOTIFICATIONS_DEDUPE_IX ON NOTIFICATIONS (DEDUPE_KEY, CREATED_AT)';
  END IF;
END;
/
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'NOTIFICATION_STATE';
  IF v = 0 THEN
    EXECUTE IMMEDIATE 'CREATE TABLE NOTIFICATION_STATE (
      USER_ID       NUMBER PRIMARY KEY,
      LAST_SEEN_ID  NUMBER DEFAULT 0 NOT NULL,
      UPDATED_AT    TIMESTAMP DEFAULT SYSTIMESTAMP
    )';
  END IF;
END;
/
-- The app may add and read events and move its own read marker. It may purge old events (retention), never edit them.
GRANT SELECT, INSERT, DELETE ON NOTIFICATIONS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE ON NOTIFICATION_STATE TO DBOPS_APP;

-- ---------------------------------------------------------------- CUR_FILESYSTEM_STATUS
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CUR_FILESYSTEM_STATUS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE 'CREATE TABLE CUR_FILESYSTEM_STATUS (
      SERVER_ID    NUMBER NOT NULL,
      MOUNT_POINT  VARCHAR2(400) NOT NULL,
      DEVICE       VARCHAR2(400),
      FSTYPE       VARCHAR2(32),
      SIZE_GB      NUMBER,
      USED_GB      NUMBER,
      USED_PCT     NUMBER,
      COLLECTED_AT TIMESTAMP DEFAULT SYSTIMESTAMP,
      CONSTRAINT CUR_FILESYSTEM_STATUS_PK PRIMARY KEY (SERVER_ID, MOUNT_POINT)
    )';
  END IF;
END;
/
GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_FILESYSTEM_STATUS TO DBOPS_APP;

-- ---------------------------------------------------------------- read_cron_script action
-- Copies permission + creator from the existing list_cron_entries READ action (SEC_PERMISSIONS is empty on the
-- live box, RBAC is string-based in auth.js), so this never depends on a lookup that may return NULL.
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM ACT_CATALOG WHERE lower(name) = 'read_cron_script' AND version = 1;
  IF v = 0 THEN
    INSERT INTO ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    SELECT 'read_cron_script', 'SERVER', 1, 'read_cron_script.py', required_permission_id,
           '{"cron_line":{"type":"string","required":true}}', created_by, 'READ', 1
      FROM ACT_CATALOG WHERE lower(name) = 'list_cron_entries' AND ROWNUM = 1;
    IF SQL%ROWCOUNT = 0 THEN
      RAISE_APPLICATION_ERROR(-20001, 'list_cron_entries not found in ACT_CATALOG - apply migrations 013..024 first');
    END IF;
  END IF;
  COMMIT;
END;
/
