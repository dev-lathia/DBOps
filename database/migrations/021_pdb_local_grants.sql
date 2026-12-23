-- ============================================================================
-- DBOps 021 PART B  ->  021_pdb_local_grants.sql
-- Re-grants the full read set to the LOCAL read user DBOPS_RO of ONE pluggable database.
-- Run in a FRESH session per PDB (see PART A note):
--     sqlplus / as sysdba
--     ALTER SESSION SET CONTAINER = <PDB_NAME>;
--     @021_pdb_local_grants.sql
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
  IF SYS_CONTEXT('USERENV','CON_ID') = '1' THEN
    RAISE_APPLICATION_ERROR(-20002, 'Set the container to a PDB first: ALTER SESSION SET CONTAINER = <PDB_NAME>;');
  END IF;
  FOR u IN (SELECT username FROM dba_users WHERE username = 'DBOPS_RO') LOOP
    n_users := n_users + 1;
    FOR i IN 1 .. vlist.COUNT LOOP
      BEGIN
        EXECUTE IMMEDIATE 'GRANT SELECT ON SYS.' || vlist(i) || ' TO ' || u.username;
        n_ok := n_ok + 1;
      EXCEPTION WHEN OTHERS THEN
        n_bad := n_bad + 1; DBMS_OUTPUT.PUT_LINE('  skipped ' || vlist(i) || ': ' || SUBSTR(SQLERRM, 1, 90));
      END;
    END LOOP;
    DBMS_OUTPUT.PUT_LINE('[' || SYS_CONTEXT('USERENV','CON_NAME') || '] DBOPS_RO: ' || n_ok || ' grants applied, ' || n_bad || ' skipped');
  END LOOP;
  IF n_users = 0 THEN DBMS_OUTPUT.PUT_LINE('No local DBOPS_RO user in ' || SYS_CONTEXT('USERENV','CON_NAME')); END IF;
END;
/
