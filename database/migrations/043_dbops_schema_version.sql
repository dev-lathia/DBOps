-- 043 (batch 40 / Phase B): DBOPS_SCHEMA_VERSION — the record of which migrations ran, when, by whom, with which file checksum.
-- Run as DBOPS_ADMIN inside the DBOps app PDB (DBOPS_PDB on DEV, DBOPS on LIVE). Idempotent. Container-agnostic: no ALTER SESSION
-- SET CONTAINER here, the connection (database/dbops_migrate.sh) already lands in the right PDB.
--
-- From 043 on, migrations are applied ONLY through database/dbops_migrate.sh, which
--   * applies pending files in name order, each in its own session with WHENEVER SQLERROR EXIT,
--   * records a row here after a file succeeds (same session, same commit),
--   * refuses to continue if an already-applied file was edited (checksum differs).
-- Files up to 042 were run by hand before this table existed; the runner records them as BASELINE (not re-run).
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'DBOPS_SCHEMA_VERSION';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE DBOPS_SCHEMA_VERSION (
      ID          NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      FILENAME    VARCHAR2(200) NOT NULL,
      CHECKSUM    VARCHAR2(64),
      KIND        VARCHAR2(10)  DEFAULT 'APPLIED' NOT NULL,
      APPLIED_AT  TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
      APPLIED_BY  VARCHAR2(128) DEFAULT SYS_CONTEXT('USERENV', 'OS_USER') NOT NULL,
      DURATION_S  NUMBER,
      NOTE        VARCHAR2(400),
      CONSTRAINT DBOPS_SCHEMA_VERSION_UQ UNIQUE (FILENAME),
      CONSTRAINT DBOPS_SCHEMA_VERSION_KIND_CK CHECK (KIND IN ('APPLIED', 'BASELINE')),
      CONSTRAINT DBOPS_SCHEMA_VERSION_SUM_CK CHECK (CHECKSUM IS NULL OR REGEXP_LIKE(CHECKSUM, '^[0-9a-f]{64}$'))
    )~';
  END IF;
END;
/
COMMENT ON TABLE DBOPS_SCHEMA_VERSION IS 'One row per migration file: APPLIED by database/dbops_migrate.sh, or BASELINE (run by hand before the runner existed). CHECKSUM = sha256 of the file with LF endings.';
COMMENT ON COLUMN DBOPS_SCHEMA_VERSION.KIND IS 'APPLIED = run by the runner; BASELINE = recorded as already present, never run by the runner.';
GRANT SELECT ON DBOPS_SCHEMA_VERSION TO DBOPS_APP;
BEGIN DBMS_OUTPUT.PUT_LINE('043: DBOPS_SCHEMA_VERSION ready.'); END;
/
