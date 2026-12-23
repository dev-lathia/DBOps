-- 050 (batch 74 / Phase 2, feature plan 1.1 + 1.2): alert kinds A / B and the people side of alerts.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   ALR_ALERTS (new columns)
--     ALERT_CLASS    'A' = a condition (closes by itself when it is gone) · 'B' = an event (stays until a person closes it, or
--                    expires after 7 days). The unplanned-outage "please review" record is class B.
--     ACK_BY/ACK_AT  "I'm on it" (stops reminders; class A still closes by itself)
--     ASSIGNED_TO    the user it was given to
--     SNOOZED_UNTIL  hidden until then; SNOOZE_SEV = the severity when snoozed (worse -> it comes back at once)
--     CLOSED_BY / CLOSE_REASON   who closed a class B record and why: fixed · expected · false_alarm · duplicate · expired
--   ALR_EVENTS   the alert's timeline: note, ack, unack, assign, snooze, unsnooze, close, review. Kept 365 days.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
  PROCEDURE addcol(p_col VARCHAR2, p_def VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tab_columns WHERE table_name = 'ALR_ALERTS' AND column_name = p_col;
    IF v = 0 THEN EXECUTE IMMEDIATE 'ALTER TABLE ALR_ALERTS ADD (' || p_col || ' ' || p_def || ')'; DBMS_OUTPUT.PUT_LINE('050: added ALR_ALERTS.' || p_col);
    ELSE DBMS_OUTPUT.PUT_LINE('050: ALR_ALERTS.' || p_col || ' already exists'); END IF;
  END;
BEGIN
  addcol('ALERT_CLASS', q'~VARCHAR2(1) DEFAULT 'A' NOT NULL~');
  addcol('ACK_BY', 'VARCHAR2(100)');
  addcol('ACK_AT', 'TIMESTAMP');
  addcol('ASSIGNED_TO', 'VARCHAR2(100)');
  addcol('SNOOZED_UNTIL', 'TIMESTAMP');
  addcol('SNOOZE_SEV', 'VARCHAR2(8)');
  addcol('CLOSED_BY', 'VARCHAR2(100)');
  addcol('CLOSE_REASON', 'VARCHAR2(20)');
  BEGIN
    EXECUTE IMMEDIATE q'~ALTER TABLE ALR_ALERTS ADD CONSTRAINT ALR_ALERTS_CLASS_CK CHECK (ALERT_CLASS IN ('A', 'B'))~';
    DBMS_OUTPUT.PUT_LINE('050: added ALR_ALERTS_CLASS_CK');
  EXCEPTION WHEN OTHERS THEN IF SQLCODE IN (-2264, -2275) THEN DBMS_OUTPUT.PUT_LINE('050: ALR_ALERTS_CLASS_CK already exists'); ELSE RAISE; END IF; END;

  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'ALR_EVENTS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE ALR_EVENTS (
      ID        NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ALERT_ID  NUMBER         NOT NULL,
      AT        TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      BY_USER   VARCHAR2(100),
      ACTION    VARCHAR2(20)   NOT NULL,
      TEXT      VARCHAR2(1000),
      CONSTRAINT ALR_EVENTS_ACTION_CK CHECK (ACTION IN ('note', 'ack', 'unack', 'assign', 'snooze', 'unsnooze', 'close', 'review'))
    )~';
    EXECUTE IMMEDIATE 'CREATE INDEX ALR_EVENTS_ALERT_IX ON ALR_EVENTS (ALERT_ID, AT)';
    DBMS_OUTPUT.PUT_LINE('050: created ALR_EVENTS');
  ELSE
    DBMS_OUTPUT.PUT_LINE('050: ALR_EVENTS already exists');
  END IF;
END;
/
COMMENT ON COLUMN ALR_ALERTS.ALERT_CLASS IS 'A = condition (closes by itself) · B = event (closed by a person, or expires after 7 days).';
COMMENT ON TABLE ALR_EVENTS IS 'Alert timeline: notes, acknowledge, assign, snooze, close. Written by the hub (Alerts page actions).';
GRANT SELECT, INSERT ON ALR_EVENTS TO DBOPS_APP;

MERGE INTO CFG_RETENTION t
USING (SELECT 'ALR_EVENTS' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('ALR_EVENTS', 'PURGE', 'AT', 365, 1, 'Alert timeline (notes, acknowledge, assign, snooze, close). 1 year.');
COMMIT;
BEGIN DBMS_OUTPUT.PUT_LINE('050: alert workflow ready.'); END;
/
