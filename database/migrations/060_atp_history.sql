-- 060 (batch 86 / Phase 3, feature plan 14.5 AT-3, AT-4, AT-5): stored ATP samples, the auto-scaling history, findings kept between reads.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic. Only ADDS objects.
--
--   MET_ATP_RAW       one row per ATP database and minute (UTC), from V$RSRCPDBMETRIC_HISTORY: CPU in use, sessions on CPU and waiting,
--                     the CPU_COUNT seen; the newest minute of each read also carries storage, TEMP and sessions (SERVICES_JSON:
--                     [[service, sessions, active]]). Written by the hub's sampler every 5 minutes (each read returns the last hour,
--                     so a short gap fills itself). Keeps 7 days.
--   MET_ATP_1H        hourly roll-up (written by the hub, not DBOPS_MAINT): averages and peaks, minutes scaled above the base, minutes
--                     at the ceiling, ceiling episodes, minutes with sessions waiting, storage at the end of the hour. Keeps 90 days.
--   MET_ATP_1D        daily roll-up of the hours. Keeps 2 years (the storage forecast reads it).
--   CUR_ATP_FINDINGS  the findings of the ATP's own checks (sequences near their end, tables without a primary key, space to reclaim,
--                     advisor findings, undo / client errors, auto-task and statistics state, quota): kept from the last read of each
--                     section, by the nightly sweep or a person's read. They raise alerts (kind atp_finding).
--   CUR_ATP_SWEEP     one row per ATP database: when the nightly sweep last ran, by whom, how it went.
--   REG_DATABASES.ATP_AUTOSCALE   1 = compute auto-scaling on, 0 = off, NULL = not set (taken as on, Oracle's default).
-- Nothing here holds a credential. Times are UTC.
SET SERVEROUTPUT ON
DECLARE
  v NUMBER;
  PROCEDURE mk(p_name VARCHAR2, p_ddl VARCHAR2) IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_tables WHERE table_name = p_name;
    IF n = 0 THEN
      EXECUTE IMMEDIATE p_ddl;
      DBMS_OUTPUT.PUT_LINE('060: created ' || p_name);
    ELSE
      DBMS_OUTPUT.PUT_LINE('060: ' || p_name || ' already exists');
    END IF;
  END;
BEGIN
  mk('MET_ATP_RAW', q'~CREATE TABLE MET_ATP_RAW (
      DATABASE_ID        NUMBER         NOT NULL,
      SAMPLE_TIME        TIMESTAMP      NOT NULL,
      CPU_PCT            NUMBER,
      CPU_LIMIT_PCT      NUMBER,
      RUNNING            NUMBER,
      QUEUED             NUMBER,
      CPU_WAIT_S         NUMBER,
      IO_THROTTLE_MS     NUMBER,
      CPU_COUNT          NUMBER,
      NUM_CPUS           NUMBER,
      STORAGE_USED_GB    NUMBER,
      STORAGE_LIMIT_GB   NUMBER,
      TEMP_GB            NUMBER,
      SESSIONS           NUMBER,
      ACTIVE             NUMBER,
      SERVICES_JSON      VARCHAR2(4000),
      COLLECTED_AT       TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT MET_ATP_RAW_PK PRIMARY KEY (DATABASE_ID, SAMPLE_TIME),
      CONSTRAINT MET_ATP_RAW_JSON CHECK (SERVICES_JSON IS JSON),
      CONSTRAINT MET_ATP_RAW_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~');
  mk('MET_ATP_1H', q'~CREATE TABLE MET_ATP_1H (
      DATABASE_ID        NUMBER         NOT NULL,
      HOUR_START         TIMESTAMP      NOT NULL,
      SAMPLES            NUMBER         NOT NULL,
      CPU_COUNT          NUMBER,
      RUNNING_AVG        NUMBER,
      RUNNING_MAX        NUMBER,
      QUEUED_AVG         NUMBER,
      QUEUED_MAX         NUMBER,
      CPU_PCT_AVG        NUMBER,
      CPU_PCT_MAX        NUMBER,
      MIN_SCALED         NUMBER,
      MIN_CEILING        NUMBER,
      CEIL_EPISODES      NUMBER,
      MIN_QUEUED         NUMBER,
      STORAGE_USED_GB    NUMBER,
      STORAGE_LIMIT_GB   NUMBER,
      TEMP_MAX_GB        NUMBER,
      SESSIONS_MAX       NUMBER,
      UPDATED_AT         TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT MET_ATP_1H_PK PRIMARY KEY (DATABASE_ID, HOUR_START),
      CONSTRAINT MET_ATP_1H_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~');
  mk('MET_ATP_1D', q'~CREATE TABLE MET_ATP_1D (
      DATABASE_ID        NUMBER         NOT NULL,
      DAY                DATE           NOT NULL,
      SAMPLES            NUMBER         NOT NULL,
      CPU_COUNT          NUMBER,
      RUNNING_AVG        NUMBER,
      RUNNING_MAX        NUMBER,
      QUEUED_AVG         NUMBER,
      QUEUED_MAX         NUMBER,
      CPU_PCT_AVG        NUMBER,
      CPU_PCT_MAX        NUMBER,
      MIN_SCALED         NUMBER,
      MIN_CEILING        NUMBER,
      CEIL_EPISODES      NUMBER,
      MIN_QUEUED         NUMBER,
      STORAGE_USED_GB    NUMBER,
      STORAGE_LIMIT_GB   NUMBER,
      TEMP_MAX_GB        NUMBER,
      SESSIONS_MAX       NUMBER,
      UPDATED_AT         TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT MET_ATP_1D_PK PRIMARY KEY (DATABASE_ID, DAY),
      CONSTRAINT MET_ATP_1D_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~');
  mk('CUR_ATP_FINDINGS', q'~CREATE TABLE CUR_ATP_FINDINGS (
      DATABASE_ID        NUMBER         NOT NULL,
      FINDING_ID         VARCHAR2(200)  NOT NULL,
      SOURCE             VARCHAR2(40)   NOT NULL,
      TONE               VARCHAR2(8)    NOT NULL,
      TITLE              VARCHAR2(300)  NOT NULL,
      DETAIL             VARCHAR2(1000),
      FIRST_SEEN         TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      LAST_SEEN          TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT CUR_ATP_FINDINGS_PK PRIMARY KEY (DATABASE_ID, FINDING_ID),
      CONSTRAINT CUR_ATP_FINDINGS_TONE CHECK (TONE IN ('info', 'warn', 'crit')),
      CONSTRAINT CUR_ATP_FINDINGS_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~');
  mk('CUR_ATP_SWEEP', q'~CREATE TABLE CUR_ATP_SWEEP (
      DATABASE_ID        NUMBER         PRIMARY KEY,
      RUN_AT             TIMESTAMP      NOT NULL,
      RUN_BY             VARCHAR2(100)  NOT NULL,
      OK                 NUMBER(1)      DEFAULT 0 NOT NULL,
      MESSAGE            VARCHAR2(400),
      FINDINGS           NUMBER,
      CONSTRAINT CUR_ATP_SWEEP_OK CHECK (OK IN (0, 1)),
      CONSTRAINT CUR_ATP_SWEEP_FK FOREIGN KEY (DATABASE_ID) REFERENCES REG_DATABASES (ID) ON DELETE CASCADE
    )~');

  SELECT COUNT(*) INTO v FROM user_tab_columns WHERE table_name = 'REG_DATABASES' AND column_name = 'ATP_AUTOSCALE';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~ALTER TABLE REG_DATABASES ADD (ATP_AUTOSCALE NUMBER(1) CONSTRAINT REG_DATABASES_AUTOSCALE CHECK (ATP_AUTOSCALE IN (0, 1)))~';
    DBMS_OUTPUT.PUT_LINE('060: added REG_DATABASES.ATP_AUTOSCALE (empty = taken as on)');
  ELSE
    DBMS_OUTPUT.PUT_LINE('060: REG_DATABASES.ATP_AUTOSCALE already exists');
  END IF;
END;
/
-- retention: MERGE ... WHEN NOT MATCHED only (a re-run never overwrites a value someone changed later). DBOPS_MAINT purges them hourly.
MERGE INTO CFG_RETENTION t
USING (
  SELECT 'MET_ATP_RAW' tn, 'PURGE' ac, 'SAMPLE_TIME' tc, 7 kd, 1 act, 'ATP minutes (V$RSRCPDBMETRIC_HISTORY). The hub rolls them up to MET_ATP_1H as it writes them.' nt FROM dual UNION ALL
  SELECT 'MET_ATP_1H', 'PURGE', 'HOUR_START', 90, 1, 'Hourly ATP roll-up (the month view of the auto-scaling timeline).' FROM dual UNION ALL
  SELECT 'MET_ATP_1D', 'PURGE', 'DAY', 730, 1, 'Daily ATP roll-up (2 years): input of the ATP storage forecast.' FROM dual
) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note) VALUES (s.tn, s.ac, s.tc, s.kd, s.act, s.nt);
COMMIT;
GRANT SELECT, INSERT, UPDATE, DELETE ON MET_ATP_RAW TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON MET_ATP_1H TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON MET_ATP_1D TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_ATP_FINDINGS TO DBOPS_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_ATP_SWEEP TO DBOPS_APP;
GRANT UPDATE (ATP_AUTOSCALE) ON REG_DATABASES TO DBOPS_APP;
COMMENT ON TABLE MET_ATP_RAW IS 'ATP minutes (UTC) from V$RSRCPDBMETRIC_HISTORY, written by the hub sampler every 5 min. Retention: CFG_RETENTION.';
COMMENT ON TABLE MET_ATP_1H IS 'Hourly ATP roll-up written by the hub (scaled / ceiling / queued minutes). Retention: CFG_RETENTION.';
COMMENT ON TABLE MET_ATP_1D IS 'Daily ATP roll-up written by the hub. Retention: CFG_RETENTION.';
COMMENT ON TABLE CUR_ATP_FINDINGS IS 'Findings of the ATP checks, kept from the last read of each section; they raise atp_finding alerts.';
COMMENT ON TABLE CUR_ATP_SWEEP IS 'Last nightly ATP check per database.';
BEGIN DBMS_OUTPUT.PUT_LINE('060: ATP history ready.'); END;
/
