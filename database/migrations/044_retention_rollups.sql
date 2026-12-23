-- 044 (batch 40 / Phase B, fixes B6): bounded history — retention policy, hourly/daily roll-ups, and an hourly maintenance job.
-- Run as DBOPS_ADMIN inside the DBOps app PDB, through database/dbops_migrate.sh. Idempotent. Container-agnostic.
-- Needs (granted by APPLY before the run, as SYS in the PDB): CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE JOB.
--
-- Before: MET_SERVER_RAW, MET_DB_RAW, MET_TABLESPACE_RAW (one row per agent push), MET_STATUS_TRANSITIONS, AUDIT_EVENTS and
-- ACT_RUN_LOG were never deleted (only MET_ARCH_RAW 90 d, MET_RMAN_JOBS 365 d and NOTIFICATIONS 30 d are trimmed, by the hub).
--
--   CFG_RETENTION            how long each table keeps rows (one row per table + action; change with UPDATE, no code change)
--   MET_SERVER_1H / _1D      server CPU / memory / disk / load per hour and per day (avg, max, p95)
--   MET_DB_1H                database status samples per hour (gaps = hours with fewer samples = possible unlogged outage)
--   MET_TABLESPACE_1D        tablespace used % per day (avg / min / max / last) — the capacity forecast's input
--   MET_TABLESPACE_CAPACITY_V  growth per day + predicted full date from the last 90 daily points (replaces the hub's use
--                            of MET_TABLESPACE_DAILY_MV, which is left in place, untouched)
--   DBOPS_MAINT              package: roll-ups first, then batched purges; every step logged in DBOPS_MAINT_LOG
--   DBOPS_MAINT_HOURLY       scheduler job, created DISABLED. APPLY enables it after a dry run and a first real run.
--
-- Safety: raw rows are never purged past what has been rolled up (watermarks in DBOPS_MAINT_STATE); ACT_RUN_LOG loses only
-- FINISHED rows; deletes run in batches with a commit per batch and a time budget; a failing step is logged and the rest
-- continues. MET_TABLESPACE_RAW purging starts INACTIVE (APPLY turns it on after comparing the new forecast with the MV).
SET SERVEROUTPUT ON

-- ---------------------------------------------------------------------------------------------------------------- tables
DECLARE
  PROCEDURE mk(p_name VARCHAR2, p_ddl VARCHAR2) IS v NUMBER;
  BEGIN
    SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = p_name;
    IF v = 0 THEN EXECUTE IMMEDIATE p_ddl; DBMS_OUTPUT.PUT_LINE('044: created ' || p_name);
    ELSE DBMS_OUTPUT.PUT_LINE('044: ' || p_name || ' already exists'); END IF;
  END;
BEGIN
  mk('CFG_RETENTION', q'~CREATE TABLE CFG_RETENTION (
      TABLE_NAME  VARCHAR2(128) NOT NULL,
      ACTION      VARCHAR2(20)  DEFAULT 'PURGE' NOT NULL,
      TIME_COLUMN VARCHAR2(128) NOT NULL,
      KEEP_DAYS   NUMBER        NOT NULL,
      BATCH_ROWS  NUMBER        DEFAULT 5000 NOT NULL,
      IS_ACTIVE   NUMBER(1)     DEFAULT 1 NOT NULL,
      NOTE        VARCHAR2(400),
      UPDATED_AT  TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT CFG_RETENTION_PK PRIMARY KEY (TABLE_NAME, ACTION),
      CONSTRAINT CFG_RETENTION_ACTION_CK CHECK (ACTION IN ('PURGE', 'TRIM_READ_OUTPUT')),
      CONSTRAINT CFG_RETENTION_DAYS_CK CHECK (KEEP_DAYS >= 1 AND KEEP_DAYS <= 36500),
      CONSTRAINT CFG_RETENTION_BATCH_CK CHECK (BATCH_ROWS BETWEEN 100 AND 100000),
      CONSTRAINT CFG_RETENTION_ACTIVE_CK CHECK (IS_ACTIVE IN (0, 1)),
      CONSTRAINT CFG_RETENTION_NAME_CK CHECK (REGEXP_LIKE(TABLE_NAME, '^[A-Z][A-Z0-9_$#]{0,127}$') AND REGEXP_LIKE(TIME_COLUMN, '^[A-Z][A-Z0-9_$#]{0,127}$'))
    )~');
  mk('DBOPS_MAINT_STATE', q'~CREATE TABLE DBOPS_MAINT_STATE (
      NAME       VARCHAR2(30) PRIMARY KEY,
      WATERMARK  DATE,
      UPDATED_AT TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL
    )~');
  mk('DBOPS_MAINT_LOG', q'~CREATE TABLE DBOPS_MAINT_LOG (
      ID            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      RUN_ID        VARCHAR2(20)  NOT NULL,
      LOGGED_AT     TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      STEP          VARCHAR2(30)  NOT NULL,
      TABLE_NAME    VARCHAR2(128),
      ROWS_AFFECTED NUMBER,
      SECONDS       NUMBER,
      DRY_RUN       NUMBER(1)     DEFAULT 0 NOT NULL,
      OUTCOME       VARCHAR2(8)   NOT NULL,
      MESSAGE       VARCHAR2(1000),
      CONSTRAINT DBOPS_MAINT_LOG_OUTCOME_CK CHECK (OUTCOME IN ('OK', 'SKIPPED', 'ERROR'))
    )~');
  mk('MET_SERVER_1H', q'~CREATE TABLE MET_SERVER_1H (
      SERVER_ID     NUMBER NOT NULL,
      HOUR_START    DATE   NOT NULL,
      SAMPLES       NUMBER NOT NULL,
      CPU_AVG       NUMBER, CPU_MAX NUMBER, CPU_P95 NUMBER,
      MEM_AVG       NUMBER, MEM_MAX NUMBER,
      DISK_ROOT_MAX NUMBER, DISK_U01_MAX NUMBER,
      LOAD1_AVG     NUMBER, LOAD1_MAX NUMBER,
      CONSTRAINT MET_SERVER_1H_PK PRIMARY KEY (SERVER_ID, HOUR_START)
    )~');
  mk('MET_SERVER_1D', q'~CREATE TABLE MET_SERVER_1D (
      SERVER_ID     NUMBER NOT NULL,
      DAY           DATE   NOT NULL,
      SAMPLES       NUMBER NOT NULL,
      CPU_AVG       NUMBER, CPU_MAX NUMBER, CPU_P95_HOURLY_MAX NUMBER,
      MEM_AVG       NUMBER, MEM_MAX NUMBER,
      DISK_ROOT_MAX NUMBER, DISK_U01_MAX NUMBER,
      LOAD1_AVG     NUMBER, LOAD1_MAX NUMBER,
      CONSTRAINT MET_SERVER_1D_PK PRIMARY KEY (SERVER_ID, DAY)
    )~');
  mk('MET_DB_1H', q'~CREATE TABLE MET_DB_1H (
      DATABASE_ID NUMBER       NOT NULL,
      HOUR_START  DATE         NOT NULL,
      STATUS      VARCHAR2(30) NOT NULL,
      SAMPLES     NUMBER       NOT NULL,
      CONSTRAINT MET_DB_1H_PK PRIMARY KEY (DATABASE_ID, HOUR_START, STATUS)
    )~');
  mk('MET_TABLESPACE_1D', q'~CREATE TABLE MET_TABLESPACE_1D (
      DATABASE_ID     NUMBER        NOT NULL,
      TABLESPACE_NAME VARCHAR2(128) NOT NULL,
      DAY             DATE          NOT NULL,
      SAMPLES         NUMBER        NOT NULL,
      AVG_USED_PCT    NUMBER, MIN_USED_PCT NUMBER, MAX_USED_PCT NUMBER,
      AVG_FREE_GB     NUMBER, AVG_TOTAL_GB NUMBER,
      LAST_USED_PCT   NUMBER, LAST_FREE_GB NUMBER, LAST_TOTAL_GB NUMBER,
      CONSTRAINT MET_TABLESPACE_1D_PK PRIMARY KEY (DATABASE_ID, TABLESPACE_NAME, DAY)
    )~');
END;
/

-- ------------------------------------------------------------------------------------------- indexes on the purge columns
-- Created only when no index already starts with exactly these columns. A plain CREATE INDEX briefly blocks inserts into a
-- large table (ONLINE needs Enterprise Edition), so the hub may pause for a few seconds while this runs.
DECLARE
  PROCEDURE ensure_ix(p_tab VARCHAR2, p_cols VARCHAR2, p_name VARCHAR2) IS n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_tables WHERE table_name = p_tab;
    IF n = 0 THEN DBMS_OUTPUT.PUT_LINE('044: no table ' || p_tab || ', index skipped'); RETURN; END IF;
    SELECT COUNT(*) INTO n FROM (
      SELECT index_name, LISTAGG(column_name, ',') WITHIN GROUP (ORDER BY column_position) cols
      FROM user_ind_columns WHERE table_name = p_tab GROUP BY index_name)
    WHERE cols = p_cols OR cols LIKE p_cols || ',%';
    IF n > 0 THEN DBMS_OUTPUT.PUT_LINE('044: ' || p_tab || '(' || p_cols || ') already indexed'); RETURN; END IF;
    SELECT COUNT(*) INTO n FROM user_indexes WHERE index_name = p_name;
    IF n > 0 THEN DBMS_OUTPUT.PUT_LINE('044: index name ' || p_name || ' taken by other columns, skipped'); RETURN; END IF;
    EXECUTE IMMEDIATE 'CREATE INDEX ' || p_name || ' ON ' || p_tab || ' (' || p_cols || ')';
    DBMS_OUTPUT.PUT_LINE('044: created index ' || p_name || ' ON ' || p_tab || '(' || p_cols || ')');
  END;
BEGIN
  ensure_ix('MET_SERVER_RAW',         'SERVER_ID,METRIC_TIME',                   'MET_SERVER_RAW_T_IX');
  ensure_ix('MET_SERVER_RAW',         'METRIC_TIME',                             'MET_SERVER_RAW_MT_IX');
  ensure_ix('MET_DB_RAW',             'DATABASE_ID,METRIC_TIME',                 'MET_DB_RAW_T_IX');
  ensure_ix('MET_DB_RAW',             'METRIC_TIME',                             'MET_DB_RAW_MT_IX');
  ensure_ix('MET_TABLESPACE_RAW',     'DATABASE_ID,TABLESPACE_NAME,METRIC_TIME', 'MET_TABLESPACE_RAW_T_IX');
  ensure_ix('MET_TABLESPACE_RAW',     'METRIC_TIME',                             'MET_TABLESPACE_RAW_MT_IX');
  ensure_ix('MET_STATUS_TRANSITIONS', 'CHANGED_AT',                              'MET_STATUS_TRANS_AT_IX');
  ensure_ix('ACT_RUN_LOG',            'STARTED_AT',                              'ACT_RUN_LOG_STARTED_IX');
  ensure_ix('ACT_RUN_LOG',            'FINISHED_AT',                             'ACT_RUN_LOG_FINISHED_IX');
  ensure_ix('DBOPS_MAINT_LOG',        'LOGGED_AT',                               'DBOPS_MAINT_LOG_AT_IX');
END;
/

-- ------------------------------------------------------------------------------------------------- retention policy seed
-- MERGE ... WHEN NOT MATCHED only: a re-run never overwrites a value someone changed later.
MERGE INTO CFG_RETENTION t
USING (
  SELECT 'MET_SERVER_RAW' tn, 'PURGE' ac, 'METRIC_TIME' tc, 14 kd, 1 act, 'Raw server samples (one per agent push). Rolled up to MET_SERVER_1H first.' nt FROM dual UNION ALL
  SELECT 'MET_SERVER_1H', 'PURGE', 'HOUR_START', 90, 1, 'Hourly server roll-up. Rolled up to MET_SERVER_1D.' FROM dual UNION ALL
  SELECT 'MET_SERVER_1D', 'PURGE', 'DAY', 730, 1, 'Daily server roll-up (2 years).' FROM dual UNION ALL
  SELECT 'MET_DB_RAW', 'PURGE', 'METRIC_TIME', 14, 1, 'Raw database status samples. Rolled up to MET_DB_1H first; state changes are kept in MET_STATUS_TRANSITIONS.' FROM dual UNION ALL
  SELECT 'MET_DB_1H', 'PURGE', 'HOUR_START', 400, 1, 'Hourly status samples (13 months: covers the 12-month availability view).' FROM dual UNION ALL
  SELECT 'MET_TABLESPACE_RAW', 'PURGE', 'METRIC_TIME', 30, 0, 'Raw tablespace samples. INACTIVE until the capacity view is checked against MET_TABLESPACE_DAILY_MV (Batch 40 APPLY).' FROM dual UNION ALL
  SELECT 'MET_TABLESPACE_1D', 'PURGE', 'DAY', 1825, 1, 'Daily tablespace roll-up (5 years): input of the capacity forecast.' FROM dual UNION ALL
  SELECT 'MET_STATUS_TRANSITIONS', 'PURGE', 'CHANGED_AT', 730, 1, 'State changes (went down, came back). 2 years.' FROM dual UNION ALL
  SELECT 'AUDIT_EVENTS', 'PURGE', 'EVENT_AT', 730, 1, 'Audit trail: 2 years. Raise KEEP_DAYS if a longer audit retention is required.' FROM dual UNION ALL
  SELECT 'ACT_RUN_LOG', 'PURGE', 'STARTED_AT', 400, 1, 'Action/job log: FINISHED rows only (never PENDING / DISPATCHED / RUNNING).' FROM dual UNION ALL
  SELECT 'ACT_RUN_LOG', 'TRIM_READ_OUTPUT', 'FINISHED_AT', 30, 1, 'Clears OUTPUT (the result payload, up to ~900 KB) of finished READ-lane actions. Who ran what, when, and the outcome are kept.' FROM dual UNION ALL
  SELECT 'DBOPS_MAINT_LOG', 'PURGE', 'LOGGED_AT', 90, 1, 'This job''s own log.' FROM dual
) s ON (t.table_name = s.tn AND t.action = s.ac)
WHEN NOT MATCHED THEN INSERT (table_name, action, time_column, keep_days, is_active, note) VALUES (s.tn, s.ac, s.tc, s.kd, s.act, s.nt);
COMMIT;

-- ------------------------------------------------------------------------------------------------------- the package
CREATE OR REPLACE PACKAGE DBOPS_MAINT AUTHID DEFINER AS
  -- Roll-ups first, then purges. p_dry_run => TRUE: roll-ups still run (they only add/refresh summary rows), purges only COUNT.
  PROCEDURE run_all(p_dry_run IN BOOLEAN DEFAULT FALSE);
  PROCEDURE hourly;                         -- what the scheduler job calls: run_all(FALSE)
  PROCEDURE rollup_server;
  PROCEDURE rollup_db;
  PROCEDURE rollup_tablespace;
  PROCEDURE purge(p_dry_run IN BOOLEAN DEFAULT FALSE);
END DBOPS_MAINT;
/
CREATE OR REPLACE PACKAGE BODY DBOPS_MAINT AS
  g_run    VARCHAR2(20);
  c_budget CONSTANT NUMBER := 300;          -- seconds per purge row (table + action); the rest continues next hour

  PROCEDURE log_step(p_step VARCHAR2, p_table VARCHAR2, p_rows NUMBER, p_t0 TIMESTAMP WITH TIME ZONE, p_outcome VARCHAR2, p_msg VARCHAR2, p_dry BOOLEAN DEFAULT FALSE) IS
    v_el   INTERVAL DAY(3) TO SECOND(3) := SYSTIMESTAMP - p_t0;
    v_secs NUMBER;
    v_dry  NUMBER(1) := 0;                  -- a PL/SQL BOOLEAN cannot be used inside SQL before 23ai
    v_run  VARCHAR2(20) := NVL(g_run, TO_CHAR(SYSTIMESTAMP, 'YYYYMMDDHH24MISSFF3'));
    v_msg  VARCHAR2(1000) := SUBSTR(p_msg, 1, 1000);
  BEGIN
    IF p_dry THEN v_dry := 1; END IF;
    v_secs := ROUND(EXTRACT(DAY FROM v_el) * 86400 + EXTRACT(HOUR FROM v_el) * 3600 + EXTRACT(MINUTE FROM v_el) * 60 + EXTRACT(SECOND FROM v_el), 1);
    INSERT INTO dbops_maint_log (run_id, step, table_name, rows_affected, seconds, dry_run, outcome, message)
    VALUES (v_run, p_step, p_table, p_rows, v_secs, v_dry, p_outcome, v_msg);
    COMMIT;
  END;

  FUNCTION wm(p_name VARCHAR2) RETURN DATE IS v DATE;
  BEGIN
    SELECT watermark INTO v FROM dbops_maint_state WHERE name = p_name;
    RETURN v;
  EXCEPTION WHEN NO_DATA_FOUND THEN RETURN NULL;
  END;

  PROCEDURE set_wm(p_name VARCHAR2, p_val DATE) IS
  BEGIN
    MERGE INTO dbops_maint_state t USING (SELECT p_name n, p_val v FROM dual) s ON (t.name = s.n)
    WHEN MATCHED THEN UPDATE SET t.watermark = s.v, t.updated_at = SYSTIMESTAMP
    WHEN NOT MATCHED THEN INSERT (name, watermark) VALUES (s.n, s.v);
  END;

  -- ---- server: raw -> 1H (whole hours from the watermark - 2 h), then 1H -> 1D (whole days touched)
  PROCEDURE rollup_server IS
    v_from DATE; v_now DATE := SYSDATE; t0 TIMESTAMP WITH TIME ZONE := SYSTIMESTAMP; n1 NUMBER; n2 NUMBER;
  BEGIN
    v_from := wm('SERVER_1H');
    IF v_from IS NULL THEN SELECT TRUNC(CAST(MIN(metric_time) AS DATE), 'HH') INTO v_from FROM met_server_raw; END IF;
    IF v_from IS NULL THEN log_step('ROLLUP', 'MET_SERVER_1H', 0, t0, 'SKIPPED', 'no raw rows'); RETURN; END IF;
    v_from := TRUNC(v_from, 'HH') - 2/24;
    MERGE INTO met_server_1h t
    USING (SELECT server_id, TRUNC(CAST(metric_time AS DATE), 'HH') hour_start, COUNT(*) samples,
                  ROUND(AVG(cpu_pct), 2) cpu_avg, MAX(cpu_pct) cpu_max,
                  ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY cpu_pct), 2) cpu_p95,
                  ROUND(AVG(mem_used_pct), 2) mem_avg, MAX(mem_used_pct) mem_max,
                  MAX(disk_root_pct) disk_root_max, MAX(disk_u01_pct) disk_u01_max,
                  ROUND(AVG(load_1), 2) load1_avg, MAX(load_1) load1_max
           FROM met_server_raw WHERE metric_time >= v_from
           GROUP BY server_id, TRUNC(CAST(metric_time AS DATE), 'HH')) s
    ON (t.server_id = s.server_id AND t.hour_start = s.hour_start)
    WHEN MATCHED THEN UPDATE SET t.samples = s.samples, t.cpu_avg = s.cpu_avg, t.cpu_max = s.cpu_max, t.cpu_p95 = s.cpu_p95,
      t.mem_avg = s.mem_avg, t.mem_max = s.mem_max, t.disk_root_max = s.disk_root_max, t.disk_u01_max = s.disk_u01_max,
      t.load1_avg = s.load1_avg, t.load1_max = s.load1_max
    WHEN NOT MATCHED THEN INSERT (server_id, hour_start, samples, cpu_avg, cpu_max, cpu_p95, mem_avg, mem_max, disk_root_max, disk_u01_max, load1_avg, load1_max)
      VALUES (s.server_id, s.hour_start, s.samples, s.cpu_avg, s.cpu_max, s.cpu_p95, s.mem_avg, s.mem_max, s.disk_root_max, s.disk_u01_max, s.load1_avg, s.load1_max);
    n1 := SQL%ROWCOUNT;
    MERGE INTO met_server_1d t
    USING (SELECT server_id, TRUNC(hour_start) day, SUM(samples) samples,
                  ROUND(SUM(cpu_avg * samples) / NULLIF(SUM(samples), 0), 2) cpu_avg, MAX(cpu_max) cpu_max, MAX(cpu_p95) cpu_p95_hourly_max,
                  ROUND(SUM(mem_avg * samples) / NULLIF(SUM(samples), 0), 2) mem_avg, MAX(mem_max) mem_max,
                  MAX(disk_root_max) disk_root_max, MAX(disk_u01_max) disk_u01_max,
                  ROUND(SUM(load1_avg * samples) / NULLIF(SUM(samples), 0), 2) load1_avg, MAX(load1_max) load1_max
           FROM met_server_1h WHERE hour_start >= TRUNC(v_from)
           GROUP BY server_id, TRUNC(hour_start)) s
    ON (t.server_id = s.server_id AND t.day = s.day)
    WHEN MATCHED THEN UPDATE SET t.samples = s.samples, t.cpu_avg = s.cpu_avg, t.cpu_max = s.cpu_max, t.cpu_p95_hourly_max = s.cpu_p95_hourly_max,
      t.mem_avg = s.mem_avg, t.mem_max = s.mem_max, t.disk_root_max = s.disk_root_max, t.disk_u01_max = s.disk_u01_max,
      t.load1_avg = s.load1_avg, t.load1_max = s.load1_max
    WHEN NOT MATCHED THEN INSERT (server_id, day, samples, cpu_avg, cpu_max, cpu_p95_hourly_max, mem_avg, mem_max, disk_root_max, disk_u01_max, load1_avg, load1_max)
      VALUES (s.server_id, s.day, s.samples, s.cpu_avg, s.cpu_max, s.cpu_p95_hourly_max, s.mem_avg, s.mem_max, s.disk_root_max, s.disk_u01_max, s.load1_avg, s.load1_max);
    n2 := SQL%ROWCOUNT;
    set_wm('SERVER_1H', TRUNC(v_now, 'HH'));
    COMMIT;
    log_step('ROLLUP', 'MET_SERVER_1H/1D', n1 + n2, t0, 'OK', n1 || ' hourly + ' || n2 || ' daily rows from ' || TO_CHAR(v_from, 'YYYY-MM-DD HH24:MI'));
  END;

  -- ---- database status: raw -> 1H, one row per (database, hour, status)
  PROCEDURE rollup_db IS
    v_from DATE; v_now DATE := SYSDATE; t0 TIMESTAMP WITH TIME ZONE := SYSTIMESTAMP; n1 NUMBER;
  BEGIN
    v_from := wm('DB_1H');
    IF v_from IS NULL THEN SELECT TRUNC(CAST(MIN(metric_time) AS DATE), 'HH') INTO v_from FROM met_db_raw; END IF;
    IF v_from IS NULL THEN log_step('ROLLUP', 'MET_DB_1H', 0, t0, 'SKIPPED', 'no raw rows'); RETURN; END IF;
    v_from := TRUNC(v_from, 'HH') - 2/24;
    MERGE INTO met_db_1h t
    USING (SELECT database_id, TRUNC(CAST(metric_time AS DATE), 'HH') hour_start, NVL(SUBSTR(UPPER(status), 1, 30), 'UNKNOWN') status, COUNT(*) samples
           FROM met_db_raw WHERE metric_time >= v_from
           GROUP BY database_id, TRUNC(CAST(metric_time AS DATE), 'HH'), NVL(SUBSTR(UPPER(status), 1, 30), 'UNKNOWN')) s
    ON (t.database_id = s.database_id AND t.hour_start = s.hour_start AND t.status = s.status)
    WHEN MATCHED THEN UPDATE SET t.samples = s.samples
    WHEN NOT MATCHED THEN INSERT (database_id, hour_start, status, samples) VALUES (s.database_id, s.hour_start, s.status, s.samples);
    n1 := SQL%ROWCOUNT;
    set_wm('DB_1H', TRUNC(v_now, 'HH'));
    COMMIT;
    log_step('ROLLUP', 'MET_DB_1H', n1, t0, 'OK', n1 || ' rows from ' || TO_CHAR(v_from, 'YYYY-MM-DD HH24:MI'));
  END;

  -- ---- tablespace: raw -> 1D (whole days from the watermark - 1 day); today's row is refreshed every run
  PROCEDURE rollup_tablespace IS
    v_from DATE; v_now DATE := SYSDATE; t0 TIMESTAMP WITH TIME ZONE := SYSTIMESTAMP; n1 NUMBER;
  BEGIN
    v_from := wm('TABLESPACE_1D');
    IF v_from IS NULL THEN SELECT TRUNC(CAST(MIN(metric_time) AS DATE)) INTO v_from FROM met_tablespace_raw; END IF;
    IF v_from IS NULL THEN log_step('ROLLUP', 'MET_TABLESPACE_1D', 0, t0, 'SKIPPED', 'no raw rows'); RETURN; END IF;
    v_from := TRUNC(v_from) - 1;
    MERGE INTO met_tablespace_1d t
    USING (SELECT database_id, tablespace_name, TRUNC(CAST(metric_time AS DATE)) day, COUNT(*) samples,
                  ROUND(AVG(used_pct), 2) avg_used_pct, MIN(used_pct) min_used_pct, MAX(used_pct) max_used_pct,
                  ROUND(AVG(free_gb), 2) avg_free_gb, ROUND(AVG(total_gb), 2) avg_total_gb,
                  MAX(used_pct) KEEP (DENSE_RANK LAST ORDER BY metric_time) last_used_pct,
                  MAX(free_gb)  KEEP (DENSE_RANK LAST ORDER BY metric_time) last_free_gb,
                  MAX(total_gb) KEEP (DENSE_RANK LAST ORDER BY metric_time) last_total_gb
           FROM met_tablespace_raw WHERE metric_time >= v_from
           GROUP BY database_id, tablespace_name, TRUNC(CAST(metric_time AS DATE))) s
    ON (t.database_id = s.database_id AND t.tablespace_name = s.tablespace_name AND t.day = s.day)
    WHEN MATCHED THEN UPDATE SET t.samples = s.samples, t.avg_used_pct = s.avg_used_pct, t.min_used_pct = s.min_used_pct,
      t.max_used_pct = s.max_used_pct, t.avg_free_gb = s.avg_free_gb, t.avg_total_gb = s.avg_total_gb,
      t.last_used_pct = s.last_used_pct, t.last_free_gb = s.last_free_gb, t.last_total_gb = s.last_total_gb
    WHEN NOT MATCHED THEN INSERT (database_id, tablespace_name, day, samples, avg_used_pct, min_used_pct, max_used_pct, avg_free_gb,
      avg_total_gb, last_used_pct, last_free_gb, last_total_gb)
      VALUES (s.database_id, s.tablespace_name, s.day, s.samples, s.avg_used_pct, s.min_used_pct, s.max_used_pct, s.avg_free_gb,
      s.avg_total_gb, s.last_used_pct, s.last_free_gb, s.last_total_gb);
    n1 := SQL%ROWCOUNT;
    set_wm('TABLESPACE_1D', TRUNC(v_now));
    COMMIT;
    log_step('ROLLUP', 'MET_TABLESPACE_1D', n1, t0, 'OK', n1 || ' rows from ' || TO_CHAR(v_from, 'YYYY-MM-DD'));
  END;

  -- ---- purges, driven by CFG_RETENTION
  FUNCTION col_ok(p_tab VARCHAR2, p_col VARCHAR2) RETURN BOOLEAN IS n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_tab_columns WHERE table_name = p_tab AND column_name = p_col;
    RETURN n = 1;
  END;

  PROCEDURE purge(p_dry_run IN BOOLEAN DEFAULT FALSE) IS
    v_cut DATE; v_guard DATE; v_pred VARCHAR2(1000); v_tab VARCHAR2(128); v_col VARCHAR2(128);
    n NUMBER; total NUMBER; t0 TIMESTAMP WITH TIME ZONE; v_more BOOLEAN;
  BEGIN
    FOR r IN (SELECT table_name, action, time_column, keep_days, batch_rows FROM cfg_retention WHERE is_active = 1 ORDER BY table_name, action) LOOP
      t0 := SYSTIMESTAMP; total := 0; v_more := FALSE;
      BEGIN
        v_tab := DBMS_ASSERT.SIMPLE_SQL_NAME(r.table_name);
        v_col := DBMS_ASSERT.SIMPLE_SQL_NAME(r.time_column);
        IF NOT col_ok(v_tab, v_col) THEN
          log_step(r.action, v_tab, 0, t0, 'ERROR', 'no column ' || v_col || ' on ' || v_tab, p_dry_run); CONTINUE;
        END IF;
        v_cut := TRUNC(SYSDATE) - r.keep_days;
        -- never purge raw rows that have not been rolled up yet
        v_guard := CASE v_tab WHEN 'MET_SERVER_RAW' THEN wm('SERVER_1H') - 1
                              WHEN 'MET_SERVER_1H'  THEN wm('SERVER_1H') - 2
                              WHEN 'MET_DB_RAW'     THEN wm('DB_1H') - 1
                              WHEN 'MET_TABLESPACE_RAW' THEN wm('TABLESPACE_1D') - 1
                              ELSE v_cut END;
        IF v_guard IS NULL THEN
          log_step(r.action, v_tab, 0, t0, 'SKIPPED', 'not rolled up yet', p_dry_run); CONTINUE;
        END IF;
        v_cut := LEAST(v_cut, v_guard);
        IF r.action = 'PURGE' THEN
          v_pred := v_col || ' < :cut';
          IF v_tab = 'ACT_RUN_LOG' THEN
            v_pred := v_pred || q'~ AND finished_at IS NOT NULL AND status NOT IN ('PENDING', 'DISPATCHED', 'RUNNING')~';
          END IF;
        ELSIF r.action = 'TRIM_READ_OUTPUT' AND v_tab = 'ACT_RUN_LOG' AND col_ok(v_tab, 'OUTPUT') THEN
          v_pred := v_col || q'~ < :cut AND output IS NOT NULL AND status NOT IN ('PENDING', 'DISPATCHED', 'RUNNING')
                      AND action_id IN (SELECT id FROM act_catalog WHERE lane = 'READ')~';
        ELSE
          log_step(r.action, v_tab, 0, t0, 'ERROR', 'action ' || r.action || ' is not supported on ' || v_tab, p_dry_run); CONTINUE;
        END IF;

        IF p_dry_run THEN
          EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM ' || v_tab || ' WHERE ' || v_pred INTO total USING v_cut;
          log_step(r.action, v_tab, total, t0, 'OK', 'DRY RUN: would affect ' || total || ' rows older than ' || TO_CHAR(v_cut, 'YYYY-MM-DD HH24:MI'), TRUE);
        ELSE
          LOOP
            IF r.action = 'PURGE' THEN
              EXECUTE IMMEDIATE 'DELETE FROM ' || v_tab || ' WHERE ' || v_pred || ' AND ROWNUM <= :n' USING v_cut, r.batch_rows;
            ELSE
              EXECUTE IMMEDIATE 'UPDATE ' || v_tab || ' SET output = NULL WHERE ' || v_pred || ' AND ROWNUM <= :n' USING v_cut, r.batch_rows;
            END IF;
            n := SQL%ROWCOUNT; total := total + n;
            COMMIT;
            EXIT WHEN n < r.batch_rows;
            IF SYSTIMESTAMP - t0 > NUMTODSINTERVAL(c_budget, 'SECOND') THEN v_more := TRUE; EXIT; END IF;
          END LOOP;
          log_step(r.action, v_tab, total, t0, 'OK', 'older than ' || TO_CHAR(v_cut, 'YYYY-MM-DD HH24:MI')
                   || CASE WHEN v_more THEN '; time budget reached, continues next run' END);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        ROLLBACK;
        log_step(r.action, r.table_name, total, t0, 'ERROR', SQLERRM, p_dry_run);
      END;
    END LOOP;
  END;

  PROCEDURE run_all(p_dry_run IN BOOLEAN DEFAULT FALSE) IS t0 TIMESTAMP WITH TIME ZONE := SYSTIMESTAMP;
  BEGIN
    g_run := TO_CHAR(SYSTIMESTAMP, 'YYYYMMDDHH24MISSFF3');
    BEGIN rollup_server;     EXCEPTION WHEN OTHERS THEN ROLLBACK; log_step('ROLLUP', 'MET_SERVER_1H/1D', NULL, t0, 'ERROR', SQLERRM); END;
    BEGIN rollup_db;         EXCEPTION WHEN OTHERS THEN ROLLBACK; log_step('ROLLUP', 'MET_DB_1H', NULL, t0, 'ERROR', SQLERRM); END;
    BEGIN rollup_tablespace; EXCEPTION WHEN OTHERS THEN ROLLBACK; log_step('ROLLUP', 'MET_TABLESPACE_1D', NULL, t0, 'ERROR', SQLERRM); END;
    purge(p_dry_run);
    log_step('RUN_ALL', NULL, NULL, t0, 'OK', CASE WHEN p_dry_run THEN 'dry run finished' ELSE 'finished' END, p_dry_run);
    g_run := NULL;
  END;

  PROCEDURE hourly IS
  BEGIN
    run_all(FALSE);
  END;
END DBOPS_MAINT;
/
-- SQL*Plus does not stop on a PL/SQL compilation error ("created with compilation errors"): fail the migration explicitly.
DECLARE n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM user_errors WHERE name = 'DBOPS_MAINT';
  IF n > 0 THEN
    FOR e IN (SELECT type, line, position, text FROM user_errors WHERE name = 'DBOPS_MAINT' ORDER BY type, sequence) LOOP
      DBMS_OUTPUT.PUT_LINE(e.type || ' line ' || e.line || ':' || e.position || ' ' || e.text);
    END LOOP;
    RAISE_APPLICATION_ERROR(-20044, '044: DBOPS_MAINT has ' || n || ' compilation error(s), listed above');
  END IF;
END;
/

-- ------------------------------------------------------------------------------------------------- capacity forecast
-- Same columns the hub reads from MET_TABLESPACE_DAILY_MV, one row per tablespace (the latest day):
--   growth_pct_per_day   REGR_SLOPE of the daily average used % over the last 90 days (NULL below 7 days of history)
--   predicted_full_date  today + (100 - latest used %) / slope, when the slope is positive and the date is within 10 years
-- used % is "of what the tablespace can grow to" (autoextend-aware), the same figure the alerts use.
CREATE OR REPLACE VIEW MET_TABLESPACE_CAPACITY_V AS
WITH d AS (
  SELECT database_id, tablespace_name, day, avg_used_pct, avg_free_gb, avg_total_gb, (day - DATE '2000-01-01') x
  FROM met_tablespace_1d
  WHERE day >= TRUNC(SYSDATE) - 90 AND avg_used_pct IS NOT NULL
), a AS (
  SELECT database_id, tablespace_name, MAX(day) day_bucket,
         MAX(avg_used_pct) KEEP (DENSE_RANK LAST ORDER BY day) last_used,
         MAX(avg_free_gb)  KEEP (DENSE_RANK LAST ORDER BY day) last_free,
         MAX(avg_total_gb) KEEP (DENSE_RANK LAST ORDER BY day) last_total,
         COUNT(*) hist_days,
         REGR_SLOPE(avg_used_pct, x) slope
  FROM d GROUP BY database_id, tablespace_name
)
SELECT database_id, tablespace_name, day_bucket,
       last_used AS avg_used_pct, last_free AS avg_free_gb, last_total AS avg_total_gb, hist_days,
       CASE WHEN hist_days >= 7 THEN ROUND(slope, 4) END AS growth_pct_per_day,
       CASE WHEN hist_days >= 7 AND slope > 0 AND GREATEST(100 - last_used, 0) / slope <= 3650
            THEN TRUNC(SYSDATE) + CEIL(GREATEST(100 - last_used, 0) / slope) END AS predicted_full_date
FROM a;

-- ------------------------------------------------------------------------------------------------------- grants
GRANT SELECT ON CFG_RETENTION TO DBOPS_APP;
GRANT SELECT ON DBOPS_MAINT_LOG TO DBOPS_APP;
GRANT SELECT ON DBOPS_MAINT_STATE TO DBOPS_APP;
GRANT SELECT ON MET_SERVER_1H TO DBOPS_APP;
GRANT SELECT ON MET_SERVER_1D TO DBOPS_APP;
GRANT SELECT ON MET_DB_1H TO DBOPS_APP;
GRANT SELECT ON MET_TABLESPACE_1D TO DBOPS_APP;
GRANT SELECT ON MET_TABLESPACE_CAPACITY_V TO DBOPS_APP;

-- ------------------------------------------------------------------------------------------------- the hourly job
-- Created DISABLED: APPLY runs DBOPS_MAINT.run_all once as a dry run, then for real, then enables it.
DECLARE n NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM user_scheduler_jobs WHERE job_name = 'DBOPS_MAINT_HOURLY';
  IF n = 0 THEN
    DBMS_SCHEDULER.CREATE_JOB(
      job_name        => 'DBOPS_MAINT_HOURLY',
      job_type        => 'STORED_PROCEDURE',
      job_action      => 'DBOPS_MAINT.HOURLY',
      repeat_interval => 'FREQ=HOURLY;BYMINUTE=7;BYSECOND=0',
      enabled         => FALSE,
      comments        => 'DBOps: roll-ups then retention purges (CFG_RETENTION). Log: DBOPS_MAINT_LOG.');
    DBMS_OUTPUT.PUT_LINE('044: job DBOPS_MAINT_HOURLY created (disabled)');
  ELSE
    DBMS_OUTPUT.PUT_LINE('044: job DBOPS_MAINT_HOURLY already exists (left as it is)');
  END IF;
END;
/

-- ----------------------------------------------------------------------------------- comments: the schema documents itself
DECLARE
  PROCEDURE c(p_tab VARCHAR2, p_text VARCHAR2) IS n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_objects WHERE object_name = p_tab AND object_type IN ('TABLE', 'VIEW');
    IF n > 0 THEN EXECUTE IMMEDIATE 'COMMENT ON TABLE ' || p_tab || ' IS ' || DBMS_ASSERT.ENQUOTE_LITERAL(REPLACE(p_text, '''', '''''')); END IF;
  END;
BEGIN
  c('CFG_RETENTION', 'How long each table keeps rows (KEEP_DAYS), applied hourly by DBOPS_MAINT. Change with UPDATE; IS_ACTIVE = 0 pauses one rule.');
  c('DBOPS_MAINT_STATE', 'Roll-up watermarks: raw rows older than a watermark are already summarised and may be purged.');
  c('DBOPS_MAINT_LOG', 'One row per maintenance step (roll-up or purge): rows affected, seconds, outcome.');
  c('MET_SERVER_1H', 'Hourly server metrics rolled up from MET_SERVER_RAW (avg / max / p95). Retention: CFG_RETENTION.');
  c('MET_SERVER_1D', 'Daily server metrics rolled up from MET_SERVER_1H. CPU_P95_HOURLY_MAX = highest hourly p95 of the day.');
  c('MET_DB_1H', 'Database status samples per hour and status. Fewer samples than usual in an hour = the collector did not hear from the database.');
  c('MET_TABLESPACE_1D', 'Daily tablespace used % (of max size) rolled up from MET_TABLESPACE_RAW; input of MET_TABLESPACE_CAPACITY_V.');
  c('MET_TABLESPACE_CAPACITY_V', 'Capacity forecast per tablespace: REGR_SLOPE of the daily used % over 90 days, predicted full date. Read by /api/capacity/tablespaces.');
  c('MET_SERVER_RAW', 'Raw server metrics, one row per agent push. Rolled up to MET_SERVER_1H, then purged (CFG_RETENTION).');
  c('MET_DB_RAW', 'Raw database status, one row per agent push. Rolled up to MET_DB_1H, then purged (CFG_RETENTION).');
  c('MET_TABLESPACE_RAW', 'Raw tablespace used %, one row per tablespace per agent push. Rolled up to MET_TABLESPACE_1D.');
  c('MET_STATUS_TRANSITIONS', 'A row only when a server or database changed state (went down, came back, degraded).');
  c('MET_ARCH_RAW', 'Archivelog / FRA history, one row per push. Trimmed to 90 days by the hub.');
  c('MET_RMAN_JOBS', 'RMAN job history from V$RMAN_BACKUP_JOB_DETAILS. Trimmed to 365 days by the hub.');
  c('CUR_SERVER_STATUS', 'Latest reading per server (one row each), upserted on every agent push.');
  c('CUR_DB_STATUS', 'Latest reading per database (one row each), upserted on every agent push.');
  c('CUR_TABLESPACE_STATUS', 'Latest reading per tablespace (one row each).');
  c('CUR_PDB_STATUS', 'Latest reading per PDB (one row each).');
  c('CUR_FILESYSTEM_STATUS', 'Latest reading per server filesystem (one row each).');
  c('REG_SERVERS', 'Registry: servers (hosts). A hub_direct row is the virtual home of a cloud (ATP) database.');
  c('REG_DATABASES', 'Registry: databases (CDB, non-CDB or ATP).');
  c('REG_PDBS', 'Registry: pluggable databases.');
  c('REG_DB_LOGTABLES', 'Registry: per database, which owner holds the DBA log tables (DR history, downtime, heartbeat).');
  c('ACT_CATALOG', 'Actions DBOps can run: lane (READ / ...), target type, required permission.');
  c('ACT_RUN_LOG', 'Every action run: who, what, when, status, output. Also the job queue (PENDING / DISPATCHED / RUNNING).');
  c('AUDIT_EVENTS', 'Audit trail: logins, user and registry changes, refused actions. INSERT-only for the app.');
  c('SEC_USERS', 'DBOps application users.');
  c('AGT_CREDENTIALS', 'Per-server agent credentials (hashed).');
  c('CFG_ATP_BUCKETS', 'Object Storage buckets shown on the ATP Bucket tab.');
  c('NOTIFICATIONS', 'In-app notifications. Trimmed to 30 days by the hub.');
  DBMS_OUTPUT.PUT_LINE('044: table comments written');
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('044: retention, roll-ups, DBOPS_MAINT and MET_TABLESPACE_CAPACITY_V ready. Job DBOPS_MAINT_HOURLY is DISABLED.'); END;
/
