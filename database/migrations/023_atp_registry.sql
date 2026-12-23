-- Migration 023 (Batch 15) — Oracle ATP / Autonomous DB (agentless, wallet-based)
--
-- Adds a way to register an ATP database that is reached by the HUB directly through an
-- OCI mTLS wallet (no agent, no OS). REG_DATABASES gains:
--   DB_TYPE          : 'LOCAL' (default; reached through an agent) | 'ATP' (hub->wallet)
--   ATP_ALIAS        : the service alias from the wallet's tnsnames.ora (connect target)
--   ATP_USER         : the schema user on the ATP
--   ATP_WALLET_NAME  : the name under _atp/wallets/<dbid>/ of this database's staged wallet
-- (the DB password itself lives ONLY in the encrypted creds store _atp/creds/<dbid>.json,
--  never in the registry — see atp.js / migration note.)
--
-- The ATP database's SERVER_ID points at a persistent virtual server
-- "Oracle ATP (cloud)" (connection_method='hub_direct') auto-created on first ATP add.
--
-- Idempotent: adds columns only if absent; sets a sane default for DB_TYPE.

BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_DATABASES' AND column_name = 'DB_TYPE') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_DATABASES ADD (DB_TYPE VARCHAR2(16) DEFAULT ''LOCAL'')';
  END LOOP;
END;
/
BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_DATABASES' AND column_name = 'ATP_ALIAS') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_DATABASES ADD (ATP_ALIAS VARCHAR2(256))';
  END LOOP;
END;
/
BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_DATABASES' AND column_name = 'ATP_USER') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_DATABASES ADD (ATP_USER VARCHAR2(128))';
  END LOOP;
END;
/
BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_DATABASES' AND column_name = 'ATP_WALLET_NAME') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_DATABASES ADD (ATP_WALLET_NAME VARCHAR2(256))';
  END LOOP;
END;
/
-- Backfill: every pre-existing database is a LOCAL (agent) database.
UPDATE dbops_admin.REG_DATABASES SET DB_TYPE = 'LOCAL' WHERE DB_TYPE IS NULL;
COMMIT;

-- DB_TYPE must be one of the two known values.
BEGIN
  EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_DATABASES
     ADD CONSTRAINT REG_DATABASES_DB_TYPE_CHK CHECK (DB_TYPE IN (''LOCAL'',''ATP''))';
EXCEPTION WHEN OTHERS THEN
  IF SQLCODE != -2260 THEN RAISE; END IF;   -- constraint already exists
END;
/
COMMENT ON COLUMN dbops_admin.REG_DATABASES.DB_TYPE IS 'LOCAL = reached through an agent; ATP = hub connects via OCI wallet';
COMMENT ON COLUMN dbops_admin.REG_DATABASES.ATP_ALIAS IS 'service alias from the wallet tnsnames.ora';
COMMENT ON COLUMN dbops_admin.REG_DATABASES.ATP_USER IS 'schema user on the ATP';
COMMENT ON COLUMN dbops_admin.REG_DATABASES.ATP_WALLET_NAME IS 'wallet name under _atp/wallets/<dbid>/';
