-- 041 (batch 30 / F-2a): ATP Object-Storage "Bucket" view.   Run as DBOPS_ADMIN in the DBOps app PDB (DBOPS_PDB on DEV, DBOPS on LIVE). Idempotent.
--   1. CFG_ATP_BUCKETS  - the configurable bucket list (seeded with the 3 known buckets). Read-only for the app account;
--                         an admin changes it with SQL for now (a settings screen can come later). Strict CHECKs on the credential
--                         name and the location URI are the database-side twin of the hub's and the Python tool's validation.
--   2. read_atp_bucket  - the READ-lane catalog action the hub audits each bucket listing under (ACT_RUN_LOG). It is run by the HUB
--                         through the ATP wallet connection, never by an agent.
-- Nothing here touches the ATP database. ID is GENERATED ALWAYS -- never insert it.
ALTER SESSION SET CONTAINER = DBOPS_PDB;
SET SERVEROUTPUT ON
DECLARE v NUMBER;
BEGIN
  SELECT COUNT(*) INTO v FROM user_tables WHERE table_name = 'CFG_ATP_BUCKETS';
  IF v = 0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE CFG_ATP_BUCKETS (
      ID              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      LABEL           VARCHAR2(64)  NOT NULL,
      BUCKET_NAME     VARCHAR2(128) NOT NULL,
      LOCATION_URI    VARCHAR2(600) NOT NULL,
      CREDENTIAL_NAME VARCHAR2(128) NOT NULL,
      SORT_ORDER      NUMBER DEFAULT 100 NOT NULL,
      IS_ACTIVE       NUMBER(1) DEFAULT 1 NOT NULL,
      CREATED_AT      TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
      CONSTRAINT CFG_ATP_BUCKETS_NAME_UQ UNIQUE (BUCKET_NAME),
      CONSTRAINT CFG_ATP_BUCKETS_ACTIVE_CK CHECK (IS_ACTIVE IN (0,1)),
      CONSTRAINT CFG_ATP_BUCKETS_CRED_CK CHECK (REGEXP_LIKE(CREDENTIAL_NAME, '^[A-Za-z][A-Za-z0-9_$#]{0,127}$')),
      CONSTRAINT CFG_ATP_BUCKETS_URI_CK CHECK (REGEXP_LIKE(LOCATION_URI, '^https://[A-Za-z0-9.-]{3,200}/n/[A-Za-z0-9_-]{1,100}/b/[A-Za-z0-9_.-]{1,256}/o/?[A-Za-z0-9_./-]{0,400}$'))
    )~';
  END IF;
END;
/
GRANT SELECT ON CFG_ATP_BUCKETS TO DBOPS_APP;

-- seed the 3 known buckets (never overwrites an existing row, so later edits survive a re-run)
MERGE INTO CFG_ATP_BUCKETS t
USING (
  SELECT 'bucket1'   AS label, 'dbops-backups-1'   AS bucket_name, 'https://objectstorage.<oci-region>.oraclecloud.com/n/<oci-namespace>/b/dbops-backups-1/o/'   AS location_uri, 'OCI_CREDENTIAL_NAME' AS credential_name, 10 AS sort_order FROM dual UNION ALL
  SELECT 'bucket2',     'dbops-backups-2',     'https://objectstorage.<oci-region>.oraclecloud.com/n/<oci-namespace>/b/dbops-backups-2/o/',     'OCI_CREDENTIAL_NAME', 20 FROM dual UNION ALL
  SELECT 'bucket3',  'dbops-backups-3',  'https://objectstorage.<oci-region>.oraclecloud.com/n/<oci-namespace>/b/dbops-backups-3/o/',  'OCI_CREDENTIAL_NAME', 30 FROM dual
) s ON (t.bucket_name = s.bucket_name)
WHEN NOT MATCHED THEN INSERT (label, bucket_name, location_uri, credential_name, sort_order)
  VALUES (s.label, s.bucket_name, s.location_uri, s.credential_name, s.sort_order);
COMMIT;

DECLARE
  v_perm NUMBER;
  v_user NUMBER;
  n      NUMBER;
  nb     NUMBER;
BEGIN
  BEGIN
    SELECT required_permission_id, created_by INTO v_perm, v_user FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_tablespaces' AND ROWNUM = 1;
  EXCEPTION WHEN NO_DATA_FOUND THEN v_perm := NULL; SELECT MAX(id) INTO v_user FROM DBOPS_ADMIN.SEC_USERS;
  END;
  SELECT COUNT(*) INTO n FROM DBOPS_ADMIN.ACT_CATALOG WHERE lower(name) = 'read_atp_bucket' AND version = 1;
  IF n = 0 THEN
    INSERT INTO DBOPS_ADMIN.ACT_CATALOG (name, target_type, version, script_ref_body, required_permission_id, parameters, created_by, lane, is_active)
    VALUES ('read_atp_bucket', 'DATABASE', 1, 'hub:atp_tools.py bucket', v_perm, '{}', v_user, 'READ', 1);
  END IF;
  COMMIT;
  SELECT COUNT(*) INTO nb FROM CFG_ATP_BUCKETS;
  DBMS_OUTPUT.PUT_LINE('041: CFG_ATP_BUCKETS ready (' || nb || ' buckets); read_atp_bucket in the catalog.');
END;
/
