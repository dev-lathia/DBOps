-- 040: grant DELETE on the Add-Server registry tables to DBOPS_APP, so the hub's
--      abandoned-Add-Server sweep (sweepAbandonedSetups, batch 30) can remove an
--      abandoned "start Add Server" trail: a PENDING reg_servers row + its expired
--      install token + any credential, from every place. Run as DBOPS_ADMIN. Idempotent.
--      (DELETE is the only privilege not previously granted; SELECT/INSERT/UPDATE already exist.)
ALTER SESSION SET CONTAINER = DBOPS_PDB;
SET SERVEROUTPUT ON
BEGIN
  EXECUTE IMMEDIATE 'GRANT DELETE ON REG_SERVERS TO DBOPS_APP';
  EXECUTE IMMEDIATE 'GRANT DELETE ON AGT_ENROLLMENT_TOKENS TO DBOPS_APP';
  EXECUTE IMMEDIATE 'GRANT DELETE ON AGT_CREDENTIALS TO DBOPS_APP';
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('040: DELETE granted to DBOPS_APP on REG_SERVERS / AGT_ENROLLMENT_TOKENS / AGT_CREDENTIALS.');
END;
/
