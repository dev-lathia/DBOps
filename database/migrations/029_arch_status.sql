-- 029_arch_status.sql  (Batch 21)
SET SERVEROUTPUT ON
-- Run as DBOPS_ADMIN in the DBOps app PDB. Idempotent. Needs agent 1.9.0 to have anything to store.
-- CUR_ARCH_STATUS : one row per database — the latest archivelog / FRA / redo health (Layer 3, overwritten each poll).
-- MET_ARCH_RAW    : one row per poll — history for the trend chart (Layer 1). The hub trims it itself (90 days).
DECLARE
  PROCEDURE ddl(p_sql VARCHAR2) IS
  BEGIN
    EXECUTE IMMEDIATE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLCODE NOT IN (-955, -1408, -1430) THEN RAISE; END IF;   -- name in use / index exists / column exists
  END;
BEGIN
  ddl('CREATE TABLE CUR_ARCH_STATUS (
         DB_ID                NUMBER        NOT NULL,
         ARCHIVING            NUMBER(1),
         FRA_LOCATION         VARCHAR2(512),
         FRA_LIMIT_GB         NUMBER,
         FRA_USED_GB          NUMBER,
         FRA_RECLAIMABLE_GB   NUMBER,
         FRA_PCT              NUMBER,
         ARCH_LOGS            NUMBER,
         ARCH_GB              NUMBER,
         ARCH_NOT_BACKED_UP   NUMBER,
         REDO_GROUPS          NUMBER,
         REDO_MIN_GROUPS      NUMBER,
         REDO_SINGLE_MEMBER   NUMBER,
         UNARCHIVED_INACTIVE  NUMBER,
         SWITCHES_24H         NUMBER,
         AVG_INTERVAL_MIN     NUMBER,
         DEST_ERRORS          NUMBER,
         COLLECTED_AT         TIMESTAMP DEFAULT SYSTIMESTAMP,
         CONSTRAINT CUR_ARCH_STATUS_PK PRIMARY KEY (DB_ID))');
  ddl('CREATE TABLE MET_ARCH_RAW (
         DATABASE_ID    NUMBER    NOT NULL,
         METRIC_TIME    TIMESTAMP NOT NULL,
         FRA_PCT        NUMBER,
         FRA_USED_GB    NUMBER,
         ARCH_LOGS      NUMBER,
         ARCH_GB        NUMBER,
         SWITCHES_24H   NUMBER)');
  ddl('CREATE INDEX MET_ARCH_RAW_IX ON MET_ARCH_RAW (DATABASE_ID, METRIC_TIME)');
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON CUR_ARCH_STATUS TO DBOPS_APP';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, DELETE ON MET_ARCH_RAW TO DBOPS_APP';
  DBMS_OUTPUT.PUT_LINE('029: CUR_ARCH_STATUS, MET_ARCH_RAW ready.');
END;
/
