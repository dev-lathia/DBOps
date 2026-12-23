-- 051 (batch 75 / Phase 2, feature plan 1.3): planned downtime.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   MNT_WINDOWS  one row per planned downtime: on a DATABASE, a SERVER (all its databases) or a whole ENVIRONMENT; one-off or
--                repeating DAILY / WEEKLY (on RECUR_DAYS, e.g. 'SUN') at the same time, until RECUR_UNTIL. SOURCE says how it was
--                made: PLAN (ahead), NOW ("start maintenance now"), COMMAND (the dbops-maint command on a server, Batch 78) or
--                AFTERWARDS ("this was planned" on an outage review). ENDED_AT = ended early / cancelled (never deleted: availability
--                and the outage history keep using it). STATUS: TENTATIVE (proposed: shown, but alerts are not affected) or CONFIRMED
--                (the real planned window); CONFIRMED_BY / CONFIRMED_AT say who decided.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'MNT_WINDOWS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE MNT_WINDOWS (
      ID           NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      SCOPE_TYPE   VARCHAR2(12)   NOT NULL,
      SCOPE_ID     NUMBER,
      ENVIRONMENT  VARCHAR2(16),
      REASON       VARCHAR2(300)  NOT NULL,
      STARTS_AT    TIMESTAMP      NOT NULL,
      ENDS_AT      TIMESTAMP      NOT NULL,
      RECUR        VARCHAR2(8)    DEFAULT 'NONE' NOT NULL,
      RECUR_DAYS   VARCHAR2(30),
      RECUR_UNTIL  TIMESTAMP,
      SOURCE       VARCHAR2(12)   DEFAULT 'PLAN' NOT NULL,
      CREATED_BY   VARCHAR2(100),
      CREATED_AT   TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      ENDED_AT     TIMESTAMP,
      ENDED_BY     VARCHAR2(100),
      STATUS       VARCHAR2(10)   DEFAULT 'CONFIRMED' NOT NULL,
      CONFIRMED_BY VARCHAR2(100),
      CONFIRMED_AT TIMESTAMP,
      CONSTRAINT MNT_WINDOWS_SCOPE_CK  CHECK (SCOPE_TYPE IN ('DATABASE', 'SERVER', 'ENVIRONMENT')),
      CONSTRAINT MNT_WINDOWS_RECUR_CK  CHECK (RECUR IN ('NONE', 'DAILY', 'WEEKLY')),
      CONSTRAINT MNT_WINDOWS_SOURCE_CK CHECK (SOURCE IN ('PLAN', 'NOW', 'COMMAND', 'AFTERWARDS')),
      CONSTRAINT MNT_WINDOWS_TIME_CK   CHECK (ENDS_AT > STARTS_AT),
      CONSTRAINT MNT_WINDOWS_STATUS_CK CHECK (STATUS IN ('TENTATIVE', 'CONFIRMED'))
    )~';
    EXECUTE IMMEDIATE 'CREATE INDEX MNT_WINDOWS_TIME_IX ON MNT_WINDOWS (ENDS_AT, RECUR)';
    DBMS_OUTPUT.PUT_LINE('051: created MNT_WINDOWS');
  ELSE
    DBMS_OUTPUT.PUT_LINE('051: MNT_WINDOWS already exists');
  END IF;
END;
/
COMMENT ON TABLE MNT_WINDOWS IS 'Planned downtime windows (feature plan 1.3): database / server / environment, one-off or repeating. Written by the hub.';
GRANT SELECT, INSERT, UPDATE ON MNT_WINDOWS TO DBOPS_APP;
BEGIN DBMS_OUTPUT.PUT_LINE('051: planned downtime ready.'); END;
/
