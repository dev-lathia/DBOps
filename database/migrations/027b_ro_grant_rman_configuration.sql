-- 027b_ro_grant_rman_configuration.sql  (Batch 20, OPTIONAL but recommended)
-- Run as SYS in CDB$ROOT, ONCE per CDB:  sqlplus / as sysdba @027b_ro_grant_rman_configuration.sql
-- Lets the read-only monitoring account read V$RMAN_CONFIGURATION so the Archivelog tab can show the RMAN
-- ARCHIVELOG DELETION POLICY. Without it everything still works; that one field shows "not readable".
-- (The purge action itself reads the policy through the local SYSDBA path and does not need this grant.)
-- The PDB-local DBOPS_RO accounts (if you use them) need the same grant from a fresh session per PDB, as in 021 PART B:
--   GRANT SELECT ON SYS.V_$RMAN_CONFIGURATION TO DBOPS_RO;
SET SERVEROUTPUT ON
BEGIN
  IF SYS_CONTEXT('USERENV','CON_ID') <> '1' THEN
    RAISE_APPLICATION_ERROR(-20001, 'Run in CDB$ROOT.');
  END IF;
  FOR u IN (SELECT username FROM dba_users WHERE username = 'C##DBOPS_RO') LOOP
    EXECUTE IMMEDIATE 'GRANT SELECT ON SYS.V_$RMAN_CONFIGURATION TO ' || u.username || ' CONTAINER=ALL';
    DBMS_OUTPUT.PUT_LINE('granted to ' || u.username);
  END LOOP;
END;
/
