-- 048 (batch 71 / Phase 1): per-environment threshold overrides, the data-retention screen, the engine field.
-- Run as DBOPS_ADMIN in the DBOps app PDB through database/dbops_migrate.sh. Idempotent. Container-agnostic.
--
--   CFG_THRESHOLD_ENV      per-environment overrides of the alert thresholds (key + environment -> value). The list of settings,
--                          defaults and ranges stays in the hub (server/config/alertThresholds.js). No row = the global value.
--   REG_DATABASES.ENGINE   which database engine a registered database is ('ORACLE' today; 'MYSQL' later, feature plan §12).
--   CFG_RETENTION          the hub may now change KEEP_DAYS / IS_ACTIVE (Admin > Settings > Data retention); everything else stays fixed.
--   CFG_RETENTION_SPACE_V  the space each retained table uses (DBOPS_ADMIN's own segments), for that screen.
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CFG_THRESHOLD_ENV';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE CFG_THRESHOLD_ENV (
      SETTING_KEY    VARCHAR2(40)   NOT NULL,
      ENVIRONMENT    VARCHAR2(16)   NOT NULL,
      SETTING_VALUE  NUMBER         NOT NULL,
      UPDATED_AT     TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL,
      UPDATED_BY     VARCHAR2(100),
      CONSTRAINT CFG_THRESHOLD_ENV_PK PRIMARY KEY (SETTING_KEY, ENVIRONMENT),
      CONSTRAINT CFG_THRESHOLD_ENV_ENV_CK CHECK (REGEXP_LIKE(ENVIRONMENT, '^[A-Z][A-Z0-9_]{0,15}$'))
    )~';
    DBMS_OUTPUT.PUT_LINE('048: created CFG_THRESHOLD_ENV');
  ELSE
    DBMS_OUTPUT.PUT_LINE('048: CFG_THRESHOLD_ENV already exists');
  END IF;

  SELECT COUNT(*) INTO v FROM user_tab_columns WHERE table_name = 'REG_DATABASES' AND column_name = 'ENGINE';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~ALTER TABLE REG_DATABASES ADD (ENGINE VARCHAR2(16) DEFAULT 'ORACLE' NOT NULL)~';
    DBMS_OUTPUT.PUT_LINE('048: added REG_DATABASES.ENGINE (every existing row = ORACLE)');
  ELSE
    DBMS_OUTPUT.PUT_LINE('048: REG_DATABASES.ENGINE already exists');
  END IF;
  BEGIN
    EXECUTE IMMEDIATE q'~ALTER TABLE REG_DATABASES ADD CONSTRAINT REG_DATABASES_ENGINE_CK CHECK (ENGINE IN ('ORACLE', 'MYSQL'))~';
    DBMS_OUTPUT.PUT_LINE('048: added REG_DATABASES_ENGINE_CK');
  EXCEPTION WHEN OTHERS THEN
    IF SQLCODE IN (-2264, -2275) THEN DBMS_OUTPUT.PUT_LINE('048: REG_DATABASES_ENGINE_CK already exists'); ELSE RAISE; END IF;
  END;
END;
/
COMMENT ON TABLE CFG_THRESHOLD_ENV IS 'Per-environment overrides of the alert thresholds (Admin > Settings > Thresholds & limits). No row = the global value.';
COMMENT ON COLUMN REG_DATABASES.ENGINE IS 'Database engine: ORACLE (today) or MYSQL (future mode, feature plan 12).';
GRANT SELECT, INSERT, UPDATE, DELETE ON CFG_THRESHOLD_ENV TO DBOPS_APP;
GRANT UPDATE (KEEP_DAYS, IS_ACTIVE, UPDATED_AT) ON CFG_RETENTION TO DBOPS_APP;

CREATE OR REPLACE VIEW CFG_RETENTION_SPACE_V AS
  SELECT r.table_name,
         ROUND(NVL((SELECT SUM(s.bytes) FROM user_segments s WHERE s.segment_name = r.table_name), 0) / 1048576, 1) AS size_mb,
         (SELECT t.num_rows FROM user_tables t WHERE t.table_name = r.table_name) AS num_rows
  FROM (SELECT DISTINCT table_name FROM cfg_retention) r;
COMMENT ON TABLE CFG_RETENTION_SPACE_V IS 'Space (MB, table segments) and optimizer row count of every table that has a retention rule.';
GRANT SELECT ON CFG_RETENTION_SPACE_V TO DBOPS_APP;

BEGIN DBMS_OUTPUT.PUT_LINE('048: thresholds per environment, retention screen and engine field ready.'); END;
/
