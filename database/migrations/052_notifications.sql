-- 052 (batch 76 / Phase 2, feature plan 1.4): external notifications — email, Google Chat, generic webhook.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   NTF_SETTINGS       key / value: email sender address, display name, reply-to, the link base for "Open in DBOps",
--                      how many new alerts on one server make one grouped message.
--   NTF_DESTINATIONS   Google Chat spaces and generic webhooks: name, type, a MASKED address for display, header name.
--                      The webhook URL itself (it carries the key) and any secret header value are NOT stored here: the hub
--                      keeps them in a 0600 file (_notify/destinations.json, sealed with DBOPS_SECRET_KEY when it is set).
--   NTF_GROUPS         recipient groups ("PROD DBAs", "Managers" …); NTF_GROUP_MEMBERS = email addresses and destinations.
--   NTF_RULES          routing: environments · lowest severity · categories → one or more groups, which channels, and on which changes
--                      (raised, got worse, resolved) plus reminders (every N minutes, at most M) while nobody is on it.
--   NTF_ALERT_STATE    what was already sent per alert (so each change is sent once, also across hub restarts).
--   NTF_DELIVERIES     the delivery log: every message sent or failed, with the channel and error. Kept 90 days.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
  PROCEDURE mk(p_name VARCHAR2, p_ddl VARCHAR2) IS
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = p_name;
    IF v = 0 THEN EXECUTE IMMEDIATE p_ddl; DBMS_OUTPUT.PUT_LINE('052: created ' || p_name);
    ELSE DBMS_OUTPUT.PUT_LINE('052: ' || p_name || ' already exists'); END IF;
  END;
BEGIN
  mk('NTF_SETTINGS', q'~CREATE TABLE NTF_SETTINGS (
      SKEY        VARCHAR2(40)   PRIMARY KEY,
      SVALUE      VARCHAR2(500),
      UPDATED_BY  VARCHAR2(100),
      UPDATED_AT  TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL
    )~');
  mk('NTF_DESTINATIONS', q'~CREATE TABLE NTF_DESTINATIONS (
      ID           NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      DTYPE        VARCHAR2(10)   NOT NULL,
      NAME         VARCHAR2(100)  NOT NULL,
      MASKED       VARCHAR2(200),
      HEADER_NAME  VARCHAR2(100),
      ACTIVE       NUMBER(1)      DEFAULT 1 NOT NULL,
      CREATED_BY   VARCHAR2(100),
      CREATED_AT   TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_BY   VARCHAR2(100),
      UPDATED_AT   TIMESTAMP,
      CONSTRAINT NTF_DEST_TYPE_CK CHECK (DTYPE IN ('GCHAT', 'WEBHOOK')),
      CONSTRAINT NTF_DEST_NAME_UK UNIQUE (NAME)
    )~');
  mk('NTF_GROUPS', q'~CREATE TABLE NTF_GROUPS (
      ID          NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      NAME        VARCHAR2(100)  NOT NULL,
      NOTE        VARCHAR2(300),
      CREATED_BY  VARCHAR2(100),
      CREATED_AT  TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_BY  VARCHAR2(100),
      UPDATED_AT  TIMESTAMP,
      CONSTRAINT NTF_GROUPS_NAME_UK UNIQUE (NAME)
    )~');
  mk('NTF_GROUP_MEMBERS', q'~CREATE TABLE NTF_GROUP_MEMBERS (
      ID           NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      GROUP_ID     NUMBER         NOT NULL,
      MEMBER_TYPE  VARCHAR2(6)    NOT NULL,
      EMAIL        VARCHAR2(254),
      DEST_ID      NUMBER,
      CONSTRAINT NTF_GM_TYPE_CK CHECK (MEMBER_TYPE IN ('EMAIL', 'DEST')),
      CONSTRAINT NTF_GM_ONE_CK  CHECK ((MEMBER_TYPE = 'EMAIL' AND EMAIL IS NOT NULL) OR (MEMBER_TYPE = 'DEST' AND DEST_ID IS NOT NULL))
    )~');
  mk('NTF_RULES', q'~CREATE TABLE NTF_RULES (
      ID            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      POSITION      NUMBER         DEFAULT 100 NOT NULL,
      NAME          VARCHAR2(100)  NOT NULL,
      ACTIVE        NUMBER(1)      DEFAULT 1 NOT NULL,
      ENVIRONMENTS  VARCHAR2(200)  DEFAULT 'ANY' NOT NULL,
      MIN_SEV       VARCHAR2(5)    DEFAULT 'warn' NOT NULL,
      CATEGORIES    VARCHAR2(300)  DEFAULT 'ANY' NOT NULL,
      GROUP_IDS     VARCHAR2(400)  NOT NULL,   -- one or more recipient groups, comma-separated ids (e.g. 7,8)
      VIA           VARCHAR2(40)   DEFAULT 'EMAIL,GCHAT,WEBHOOK' NOT NULL,
      ON_RAISE      NUMBER(1)      DEFAULT 1 NOT NULL,
      ON_WORSE      NUMBER(1)      DEFAULT 1 NOT NULL,
      ON_RESOLVE    NUMBER(1)      DEFAULT 1 NOT NULL,
      REMIND_MIN    NUMBER(5)      DEFAULT 0 NOT NULL,
      REMIND_MAX    NUMBER(3)      DEFAULT 0 NOT NULL,
      CREATED_BY    VARCHAR2(100),
      CREATED_AT    TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_BY    VARCHAR2(100),
      UPDATED_AT    TIMESTAMP,
      CONSTRAINT NTF_RULES_SEV_CK CHECK (MIN_SEV IN ('crit', 'warn', 'info'))
    )~');
  mk('NTF_ALERT_STATE', q'~CREATE TABLE NTF_ALERT_STATE (
      ALERT_ID       NUMBER         PRIMARY KEY,
      SENT_SEV       VARCHAR2(5),
      RAISED_SENT    NUMBER(1)      DEFAULT 0 NOT NULL,
      RESOLVED_SENT  NUMBER(1)      DEFAULT 0 NOT NULL,
      REOPEN_SEEN    NUMBER(5)      DEFAULT 0 NOT NULL,
      REMINDERS      NUMBER(3)      DEFAULT 0 NOT NULL,
      LAST_SENT_AT   TIMESTAMP,
      UPDATED_AT     TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL
    )~');
  mk('NTF_DELIVERIES', q'~CREATE TABLE NTF_DELIVERIES (
      ID         NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      SENT_AT    TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      EVENT      VARCHAR2(10)   NOT NULL,
      ALERT_ID   NUMBER,
      RULE_ID    NUMBER,
      CHANNEL    VARCHAR2(10)   NOT NULL,
      DEST_ID    NUMBER,
      TARGET     VARCHAR2(400),
      STATUS     VARCHAR2(6)    NOT NULL,
      ERROR      VARCHAR2(500),
      TITLE      VARCHAR2(300),
      CONSTRAINT NTF_DEL_STATUS_CK CHECK (STATUS IN ('SENT', 'FAILED'))
    )~');
  SELECT COUNT(*) INTO v FROM user_indexes WHERE index_name = 'NTF_DELIVERIES_AT_IX';
  IF v = 0 THEN EXECUTE IMMEDIATE 'CREATE INDEX NTF_DELIVERIES_AT_IX ON NTF_DELIVERIES (SENT_AT)'; END IF;
  SELECT COUNT(*) INTO v FROM user_indexes WHERE index_name = 'NTF_GM_GROUP_IX';
  IF v = 0 THEN EXECUTE IMMEDIATE 'CREATE INDEX NTF_GM_GROUP_IX ON NTF_GROUP_MEMBERS (GROUP_ID)'; END IF;
END;
/
COMMENT ON TABLE NTF_DESTINATIONS IS 'Google Chat / webhook destinations (feature plan 1.4). The URL is NOT here: the hub keeps it in a 0600 file.';
COMMENT ON TABLE NTF_RULES IS 'Routing rules: environments, lowest severity, categories -> recipient groups (one or more), channels, raise/worse/resolve, reminders.';
COMMENT ON TABLE NTF_DELIVERIES IS 'Delivery log of external notifications (sent / failed). Kept 90 days.';
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_SETTINGS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_DESTINATIONS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_GROUPS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_GROUP_MEMBERS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_RULES TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON NTF_ALERT_STATE TO DBOPS_APP;
GRANT SELECT, INSERT ON NTF_DELIVERIES TO DBOPS_APP;

MERGE INTO NTF_SETTINGS t USING (
  SELECT 'email_from' k, 'dbops-alerts@example.com' v FROM dual UNION ALL
  SELECT 'email_name', 'DBOps Alerts' FROM dual UNION ALL
  SELECT 'group_min', '4' FROM dual) s
ON (t.skey = s.k) WHEN NOT MATCHED THEN INSERT (skey, svalue, updated_by) VALUES (s.k, s.v, 'migration 052');
MERGE INTO CFG_RETENTION t
USING (SELECT 'NTF_DELIVERIES' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('NTF_DELIVERIES', 'PURGE', 'SENT_AT', 90, 1, 'Delivery log of emails / Google Chat / webhook messages. 90 days.');
MERGE INTO CFG_RETENTION t
USING (SELECT 'NTF_ALERT_STATE' tn, 'PURGE' ac FROM dual) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note)
  VALUES ('NTF_ALERT_STATE', 'PURGE', 'UPDATED_AT', 30, 1, 'What was already sent per alert (only needed while the alert is recent). 30 days.');
COMMIT;
BEGIN DBMS_OUTPUT.PUT_LINE('052: external notifications ready.'); END;
/
