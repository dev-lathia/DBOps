-- ============================================================================
-- DBOps 021 PART A  ->  021_ro_grants_repair.sql
-- Run as SYS in CDB$ROOT, ONCE per CDB.  sqlplus / as sysdba  @021_ro_grants_repair.sql
-- Grants the full read set to the COMMON monitoring user C##DBOPS_RO with CONTAINER=ALL (propagates to every PDB)
-- and GRANT SET CONTAINER (common user only, root only).
-- The LOCAL user DBOPS_RO of each PDB is PART B (021_pdb_local_grants.sql) — it MUST run in a FRESH sqlplus session
-- per PDB: on 26ai a local grant in the same session that just issued CONTAINER=ALL returns ORA-01031.
-- (Corrections found on a real 26ai: PL/SQL variable can't be named VIEWS; common-user grants only from CDB$ROOT;
--  V_$TEMPSEG_USAGE does not exist on 26ai and is not granted.)
-- ============================================================================
SET SERVEROUTPUT ON SIZE UNLIMITED
DECLARE
  TYPE t_list IS TABLE OF VARCHAR2(64);
  vlist t_list := t_list(
    'V_$INSTANCE','V_$DATABASE','V_$PARAMETER','V_$PDBS','V_$CONTAINERS','V_$DATAFILE','V_$TEMPFILE','V_$CONTROLFILE',
    'V_$SESSION','V_$SQL','V_$SQLAREA','V_$SESSION_LONGOPS','V_$TRANSACTION','V_$PROCESS','V_$OPEN_CURSOR',
    'V_$SORT_SEGMENT','V_$LOCK','V_$LOCKED_OBJECT','V_$PGASTAT','V_$SGAINFO','V_$SYSSTAT','V_$OSSTAT',
    'V_$LOG','V_$LOGFILE','V_$LOG_HISTORY','V_$ARCHIVED_LOG','V_$ARCHIVE_DEST','V_$ARCHIVE_DEST_STATUS','V_$RECOVERY_FILE_DEST',
    'V_$RECOVERY_AREA_USAGE','V_$FLASHBACK_DATABASE_LOG','V_$RMAN_BACKUP_JOB_DETAILS','V_$BACKUP_SET','V_$BACKUP_DATAFILE',
    'V_$DATAGUARD_STATS','V_$DATAGUARD_STATUS','V_$MANAGED_STANDBY','V_$STANDBY_LOG','V_$ARCHIVE_GAP',
    'DBA_USERS','DBA_OBJECTS','DBA_SEGMENTS','DBA_EXTENTS','DBA_DATA_FILES','DBA_TEMP_FILES','DBA_TEMP_FREE_SPACE','DBA_FREE_SPACE',
    'DBA_TABLESPACES','DBA_INDEXES','DBA_IND_COLUMNS','DBA_TABLES','DBA_TAB_PARTITIONS','DBA_LOBS','DBA_CONSTRAINTS','DBA_DEPENDENCIES',
    'DBA_TRIGGERS','DBA_MVIEWS','DBA_SYNONYMS','DBA_SEQUENCES','DBA_RECYCLEBIN','DBA_DB_LINKS','DBA_PROFILES',
    'DBA_SCHEDULER_JOBS','DBA_ROLE_PRIVS','DBA_SYS_PRIVS','DBA_TAB_PRIVS','DBA_DIRECTORIES');
  n_ok PLS_INTEGER := 0; n_bad PLS_INTEGER := 0; n_users PLS_INTEGER := 0;
BEGIN
  IF SYS_CONTEXT('USERENV','CON_ID') <> '1' THEN
    RAISE_APPLICATION_ERROR(-20001, 'Run PART A in CDB$ROOT. For a PDB local user use 021_pdb_local_grants.sql.');
  END IF;
  FOR u IN (SELECT username FROM dba_users WHERE username = 'C##DBOPS_RO') LOOP
    n_users := n_users + 1;
    FOR i IN 1 .. vlist.COUNT LOOP
      BEGIN
        EXECUTE IMMEDIATE 'GRANT SELECT ON SYS.' || vlist(i) || ' TO ' || u.username || ' CONTAINER=ALL';
        n_ok := n_ok + 1;
      EXCEPTION WHEN OTHERS THEN
        n_bad := n_bad + 1; DBMS_OUTPUT.PUT_LINE('  skipped ' || vlist(i) || ': ' || SUBSTR(SQLERRM, 1, 90));
      END;
    END LOOP;
    BEGIN EXECUTE IMMEDIATE 'GRANT SET CONTAINER TO ' || u.username || ' CONTAINER=ALL'; EXCEPTION WHEN OTHERS THEN DBMS_OUTPUT.PUT_LINE('  SET CONTAINER: ' || SQLERRM); END;
    DBMS_OUTPUT.PUT_LINE('C##DBOPS_RO: ' || n_ok || ' grants applied, ' || n_bad || ' skipped');
  END LOOP;
  IF n_users = 0 THEN DBMS_OUTPUT.PUT_LINE('No C##DBOPS_RO user in this CDB (nothing to do for PART A).'); END IF;
END;
/
