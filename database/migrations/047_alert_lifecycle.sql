-- 047 (batch 54): alert lifecycle + admin-editable alert thresholds.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   ALR_ALERTS            one row per alert occurrence: what (kind, key, entity), how bad (current and peak severity), the latest
--                         message, first seen / last seen, and when it was RESOLVED (NULL while open). Written only by the hub's
--                         alert evaluator (every 60 s). At most ONE open row per alert key (unique function-based index).
--                         A problem that comes back within the re-open window re-opens its row (REOPEN_COUNT) instead of a new one.
--   CFG_ALERT_THRESHOLDS  admin overrides of the alert thresholds (key -> value). The list of settings, their defaults and their
--                         allowed ranges live in the hub (server/config/alertThresholds.js); a key without a row uses its default.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'ALR_ALERTS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE ALR_ALERTS (
      ID             NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ALERT_KEY      VARCHAR2(300)  NOT NULL,
      KIND           VARCHAR2(40)   NOT NULL,
      SEV            VARCHAR2(8)    NOT NULL,
      PEAK_SEV       VARCHAR2(8)    NOT NULL,
      ENTITY_TYPE    VARCHAR2(16)   NOT NULL,
      ENTITY_ID      NUMBER,
      SOURCE         VARCHAR2(200),
      HOST           VARCHAR2(200),
      ENVIRONMENT    VARCHAR2(30),
      MSG            VARCHAR2(1000),
      FIRST_SEEN     TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      LAST_SEEN      TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CLEAR_SINCE    TIMESTAMP,
      RESOLVED_AT    TIMESTAMP,
      RESOLVE_NOTE   VARCHAR2(40),
      REOPEN_COUNT   NUMBER         DEFAULT 0 NOT NULL,
      CONSTRAINT ALR_ALERTS_SEV_CK CHECK (SEV IN ('crit', 'warn', 'info')),
      CONSTRAINT ALR_ALERTS_PEAK_CK CHECK (PEAK_SEV IN ('crit', 'warn', 'info')),
      CONSTRAINT ALR_ALERTS_ET_CK CHECK (ENTITY_TYPE IN ('DATABASE', 'SERVER', 'OTHER'))
    )~';
    -- one OPEN row per key: rows with RESOLVED_AT set drop out of this index
    EXECUTE IMMEDIATE 'CREATE UNIQUE INDEX ALR_ALERTS_OPEN_UX ON ALR_ALERTS (CASE WHEN RESOLVED_AT IS NULL THEN ALERT_KEY END)';
    EXECUTE IMMEDIATE 'CREATE INDEX ALR_ALERTS_KEY_IX ON ALR_ALERTS (ALERT_KEY, RESOLVED_AT)';
    EXECUTE IMMEDIATE 'CREATE INDEX ALR_ALERTS_RESOLVED_IX ON ALR_ALERTS (RESOLVED_AT)';
    DBMS_OUTPUT.PUT_LINE('047: created ALR_ALERTS');
  ELSE
    DBMS_OUTPUT.PUT_LINE('047: ALR_ALERTS already exists');
  END IF;
END;
/
COMMENT ON TABLE ALR_ALERTS IS 'Alert occurrences: kind, key, entity, current and peak severity, first/last seen, resolved time (NULL = open). Written by the hub alert evaluator.';
COMMENT ON COLUMN ALR_ALERTS.ALERT_KEY IS 'Stable identity of the problem, e.g. tablespace:db:7:USERS. At most one open row per key.';
COMMENT ON COLUMN ALR_ALERTS.CLEAR_SINCE IS 'Set when the evaluator first stops seeing the problem; the alert resolves once it stays clear for the resolve-after time.';
COMMENT ON COLUMN ALR_ALERTS.RESOLVE_NOTE IS 'Why it closed: cleared (condition gone) or target_removed (database/server no longer registered).';
COMMENT ON COLUMN ALR_ALERTS.REOPEN_COUNT IS 'How often the problem came back within the re-open window (flapping).';
GRANT SELECT, INSERT, UPDATE ON ALR_ALERTS TO DBOPS_APP;

DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CFG_ALERT_THRESHOLDS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE CFG_ALERT_THRESHOLDS (
      SETTING_KEY    VARCHAR2(40)   PRIMARY KEY,
      SETTING_VALUE  NUMBER         NOT NULL,
      UPDATED_AT     TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_BY     VARCHAR2(100)
    )~';
    DBMS_OUTPUT.PUT_LINE('047: created CFG_ALERT_THRESHOLDS');
  ELSE
    DBMS_OUTPUT.PUT_LINE('047: CFG_ALERT_THRESHOLDS already exists');
  END IF;
END;
/
COMMENT ON TABLE CFG_ALERT_THRESHOLDS IS 'Admin overrides of alert thresholds (Admin > Settings). Keys, defaults and allowed ranges are defined by the hub; no row = default.';
GRANT SELECT, INSERT, UPDATE, DELETE ON CFG_ALERT_THRESHOLDS TO DBOPS_APP;

-- retention: resolved alerts are kept 180 days (open ones have RESOLVED_AT NULL and are never purged)
MERGE INTO CFG_RETENTION t
USING (SELECT 'ALR_ALERTS' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('ALR_ALERTS', 'PURGE', 'RESOLVED_AT', 180, 1, 'Resolved alert occurrences. 180 days; open alerts are never purged.');
COMMIT;
BEGIN DBMS_OUTPUT.PUT_LINE('047: alert lifecycle ready.'); END;
/
