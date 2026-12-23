// db/sql/reg.js — SQL catalogue: registry (servers, databases, PDBs, credentials meta). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: agt_credentials, agt_enrollment_tokens, cur_db_status, cur_server_status, reg_databases, reg_db_credential_meta, reg_db_logtables, reg_pdbs, reg_remove_database, reg_remove_server, reg_servers, sec_cred_rotations
import { STALE_AGENT_SERVERS } from './agt.js';   // D3c2: shared fragment

// auth.js listServers
export const LIST_SERVERS_SELECT_SERVERS = `SELECT id, hostname, ip, os, is_oci, connection_ref, environment, created_at FROM dbops_admin.reg_servers ORDER BY id`;

// auth.js listServers
export const LIST_SERVERS_SELECT_SERVERS_2 = `SELECT id, install_path, persistence_tier, verification_status, setup_done, agent_hostname FROM dbops_admin.reg_servers`;

// auth.js listServers
export const LIST_SERVERS_SELECT_SERVERS_3 = `SELECT id, install_path, persistence_tier, verification_status FROM dbops_admin.reg_servers`;

// auth.js listServers
export const LIST_SERVERS_SELECT_SERVERS_4 = `SELECT id, connection_method FROM dbops_admin.reg_servers`;

// auth.js listServers
export const LIST_SERVERS_SELECT_DATABASES = `SELECT id, db_type, atp_alias, atp_user, atp_wallet_name FROM dbops_admin.reg_databases`;

// auth.js listServers
export const LIST_SERVERS_SELECT_DATABASES_2 = `SELECT id, db_name, version, cdb_mode, role, environment, connection_ref, sid, cred_managed, ro_user, wr_user FROM dbops_admin.reg_databases WHERE server_id = :1 ORDER BY id`;

// auth.js listServers
export const LIST_SERVERS_SELECT_DATABASES_3 = `SELECT id, db_name, version, cdb_mode, role, environment, connection_ref, NULL, 0, NULL, NULL FROM dbops_admin.reg_databases WHERE server_id = :1 ORDER BY id`;

// auth.js listServers
export const LIST_SERVERS_SELECT_PDBS = `SELECT id, pdb_name FROM dbops_admin.reg_pdbs WHERE database_id = :1 ORDER BY pdb_name`;

// auth.js addServer
export const ADD_SERVER_SELECT_SERVERS = `SELECT id FROM dbops_admin.reg_servers WHERE lower(hostname)=lower(:1)`;

// auth.js addServer
export const ADD_SERVER_INSERT_SERVERS = `INSERT INTO dbops_admin.reg_servers (hostname, ip, os, is_oci, connection_ref, environment)
       VALUES (:1, :2, :3, :4, :5, :6)`;

// auth.js addDatabase
export const ADD_DATABASE_INSERT_DATABASES = `INSERT INTO dbops_admin.reg_databases (server_id, db_name, version, cdb_mode, role, connection_ref, environment, sid, cred_managed, provisioned_at, ro_user, wr_user)
         VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, CASE WHEN :10 = 1 THEN SYSTIMESTAMP END, :11, :12)`;

// auth.js addDatabase
export const ADD_DATABASE_SELECT_DATABASES = `SELECT id FROM dbops_admin.reg_databases WHERE server_id=:1 AND lower(db_name)=lower(:2)`;

// auth.js serverInstallPath
export const SERVER_INSTALL_PATH_SELECT_SERVERS = `SELECT install_path FROM dbops_admin.reg_servers WHERE id = :1`;

// auth.js setDatabaseSid
export const SET_DATABASE_SID_UPDATE_DATABASES = `UPDATE dbops_admin.reg_databases SET sid = :1 WHERE id = :2`;

// auth.js addPdb
export const ADD_PDB_INSERT_PDBS = `INSERT INTO dbops_admin.reg_pdbs (database_id, pdb_name) VALUES (:1, :2)`;

// credentials.js dbRow
export const DB_ROW_SELECT_DATABASES = `SELECT id, db_name, environment, server_id, sid, NVL(db_type, 'LOCAL') FROM dbops_admin.reg_databases WHERE id = :1`;

// credentials.js finishRotation
export const FINISH_ROTATION_UPDATE_DB_CREDENTIAL_META = `UPDATE dbops_admin.reg_db_credential_meta SET last_result = :r,
              last_rotated_at = CASE WHEN :ok = 1 THEN SYSDATE ELSE last_rotated_at END,
              next_due = CASE WHEN :ok = 1 THEN SYSDATE + :rot ELSE next_due END
        WHERE database_id = :d AND in_use = 1 AND is_legacy = 0`;

// credentials.js listCredentials
export const LIST_CREDENTIALS_SELECT_DATABASES = `SELECT d.id, d.db_name, d.environment, s.hostname, d.sid, NVL(d.db_type, 'LOCAL')
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id ORDER BY d.environment, d.db_name`;

// credentials.js listCredentials
export const LIST_CREDENTIALS_SELECT_DB_CREDENTIAL_META = `SELECT database_id, username, kind, is_legacy, in_use, account_status, profile, created_at, expiry_date, lock_date,
                last_rotated_at, next_due, last_result, reported_at
           FROM dbops_admin.reg_db_credential_meta ORDER BY database_id, is_legacy, username`;

// credentials.js rotationTick
export const ROTATION_TICK_SELECT_DB_CREDENTIAL_META = `SELECT d.id, d.db_name, d.environment, d.server_id, d.sid, NVL(d.db_type, 'LOCAL'), MIN(m.next_due)
         FROM dbops_admin.reg_db_credential_meta m JOIN dbops_admin.reg_databases d ON d.id = m.database_id
        WHERE m.in_use = 1 AND m.is_legacy = 0 AND m.next_due IS NOT NULL AND m.next_due <= SYSDATE
          AND NOT EXISTS (SELECT 1 FROM dbops_admin.sec_cred_rotations r WHERE r.database_id = d.id
                           AND (r.status IN ('AWAITING_APPROVAL', 'QUEUED') OR (r.status = 'FAILED' AND r.updated_at > SYSTIMESTAMP - 1)))
        GROUP BY d.id, d.db_name, d.environment, d.server_id, d.sid, NVL(d.db_type, 'LOCAL')`;

// services/agentBus.js authenticateAgent; services/ingest.js ingestTelemetry
export const AUTHENTICATE_AGENT_SELECT_SERVERS = `SELECT id FROM dbops_admin.reg_servers WHERE id = :sid`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_DATABASES = `SELECT id, server_id, environment FROM dbops_admin.reg_databases WHERE id = :id`;

// services/agentBus.js triggerAction; services/reads.js runRead
export const TRIGGER_ACTION_SELECT_SERVERS = `SELECT id, environment FROM dbops_admin.reg_servers WHERE id = :id`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_DATABASES_2 = `SELECT sid, connection_ref FROM dbops_admin.reg_databases WHERE id = :1`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_DATABASES_3 = `SELECT sid, db_type FROM dbops_admin.reg_databases WHERE id = :1`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_DATABASES_4 = `SELECT 1 FROM dbops_admin.reg_databases WHERE server_id = :s AND sid = :x`;

// services/agentBus.js triggerAction; services/reads.js runRead
export const TRIGGER_ACTION_SELECT_SERVERS_2 = `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :id`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_DATABASES = `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, c.status_detail,
              c.down_since, c.collected_at, c.db_role, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_DATABASES_2 = `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, NULL, NULL, c.collected_at, NULL,
              (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_SERVERS = `SELECT s.id, s.hostname, s.environment, s.verification_status, c.status, c.disk_root_pct, c.disk_u01_pct, c.cpu_pct, c.mem_used_pct
       FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct'`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_DB_CREDENTIAL_META = `SELECT m.database_id, d.db_name, d.environment, s.hostname, m.username, m.account_status, m.in_use, m.is_legacy,
              CASE WHEN m.expiry_date IS NULL THEN NULL ELSE TRUNC(m.expiry_date) - TRUNC(SYSDATE) END
         FROM dbops_admin.reg_db_credential_meta m JOIN dbops_admin.reg_databases d ON d.id = m.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE m.account_status <> 'OPEN' OR (m.expiry_date IS NOT NULL AND m.expiry_date < SYSDATE + :w)`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_SERVERS = `SELECT s.id, s.hostname, s.environment, s.os, s.verification_status, c.status, c.cpu_pct, c.mem_used_pct, c.disk_root_pct, c.disk_u01_pct, c.uptime
         FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct' ORDER BY s.hostname`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_DATABASES = `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.db_role, c.db_version,
                c.is_cdb, c.db_size_gb, c.pdb_count, c.uptime, c.log_mode, c.down_since
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_DATABASES_2 = `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.uptime, c.log_mode
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_DATABASES_3 = `SELECT id, db_type FROM dbops_admin.reg_databases`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_SELECT_SERVERS = `SELECT id FROM dbops_admin.reg_servers WHERE connection_method = 'hub_direct' FETCH FIRST 1 ROWS ONLY`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_INSERT_SERVERS = `INSERT INTO dbops_admin.reg_servers (hostname, environment, connection_method, verification_status, created_by, setup_done, os)
         VALUES (:h, 'RND', 'hub_direct', 'VERIFIED', :u, 1, 'Autonomous Database (OCI)')`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_SELECT_SERVERS_2 = `SELECT id FROM dbops_admin.reg_servers WHERE hostname = :h ORDER BY id DESC FETCH FIRST 1 ROWS ONLY`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_SELECT_DATABASES = `SELECT 1 FROM dbops_admin.reg_databases WHERE server_id = :s AND LOWER(db_name) = LOWER(:n)`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_INSERT_DATABASES = `INSERT INTO dbops_admin.reg_databases (server_id, db_name, version, cdb_mode, role, environment, db_type, atp_alias, atp_user, cred_managed)
       VALUES (:s, :n, :v, :m, :r, :e, 'ATP', :a, :u, 0)`;

// services/atpHub.js registerAtpDatabase
export const REGISTER_ATP_DATABASE_SELECT_DATABASES_2 = `SELECT id FROM dbops_admin.reg_databases WHERE server_id = :s AND LOWER(db_name) = LOWER(:n)`;

// services/atpHub.js setAtpWalletName
export const SET_ATP_WALLET_NAME_UPDATE_DATABASES = `UPDATE dbops_admin.reg_databases SET atp_wallet_name = :w WHERE id = :i`;

// services/atpHub.js listAtpDatabases; services/atpHub.js listAtpBuckets
export const LIST_ATP_DATABASES_SELECT_DATABASES = `SELECT id, db_name, environment FROM dbops_admin.reg_databases WHERE db_type = 'ATP' ORDER BY id`;

// services/atpHub.js readAtpBucket; services/atpHub.js readAtpBucketsAll; services/atpHub.js readAtpPack
export const READ_ATP_BUCKET_SELECT_DATABASES = `SELECT id, db_name, environment, db_type FROM dbops_admin.reg_databases WHERE id = :id`;

// services/collectorsConfig.js agentConfig
export const AGENT_CONFIG_SELECT_DATABASES = `SELECT id, connection_ref, sid FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`;

// services/collectorsConfig.js agentConfig
export const AGENT_CONFIG_SELECT_DATABASES_2 = `SELECT id, connection_ref, NULL FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`;

// services/dataguard.js dgResolveSibling
export const DG_RESOLVE_SIBLING_SELECT_DATABASES = `SELECT d.id, d.db_name, d.sid, d.server_id, d.environment, c.db_unique_name, c.db_role, c.open_mode, c.status,
            c.collected_at, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400 AS age_h
     FROM dbops_admin.reg_databases d
     JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
     WHERE d.id <> :aid AND UPPER(NVL(c.db_unique_name, '')) IN (:k1, :k2)`;

// services/dataguard.js dgFindPrimary
export const DG_FIND_PRIMARY_SELECT_DATABASES = `SELECT db_name, sid, role FROM dbops_admin.reg_databases WHERE id = :me`;

// services/dataguard.js dgFindPrimary
export const DG_FIND_PRIMARY_SELECT_DATABASES_2 = `SELECT id, db_name, sid FROM dbops_admin.reg_databases WHERE db_type = 'LOCAL' AND upper(role) LIKE '%PRIMARY%'`;

// services/dataguard.js readDgGroup
export const READ_DG_GROUP_SELECT_DATABASES = `SELECT role FROM dbops_admin.reg_databases WHERE id = :i`;

// services/ingest.js ingestTelemetry; services/install.js enroll
export const INGEST_TELEMETRY_SELECT_SERVERS = `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :sid`;

// services/ingest.js ingestTelemetry; services/install.js enroll
export const INGEST_TELEMETRY_UPDATE_SERVERS = `UPDATE dbops_admin.reg_servers SET verification_status = 'VERIFIED', verified_at = SYSTIMESTAMP WHERE id = :sid`;

// services/ingest.js ingestTelemetry; services/install.js enroll
export const INGEST_TELEMETRY_SELECT_SERVERS_2 = `SELECT hostname, environment FROM dbops_admin.reg_servers WHERE id = :sid`;

// services/ingest.js ingestDbTelemetry
export const INGEST_DB_TELEMETRY_SELECT_DATABASES = `SELECT id FROM dbops_admin.reg_databases WHERE server_id = :sid`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_SELECT_DATABASES = `SELECT db_name, environment, NVL(db_type, 'LOCAL') FROM dbops_admin.reg_databases WHERE id = :id`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_INSERT_PDBS = `INSERT INTO dbops_admin.reg_pdbs (database_id, pdb_name)
             SELECT :d, :n FROM dual WHERE NOT EXISTS (SELECT 1 FROM dbops_admin.reg_pdbs WHERE database_id = :d AND UPPER(pdb_name) = :n)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_DELETE_PDBS = `DELETE FROM dbops_admin.reg_pdbs WHERE database_id = :d`;

// services/ingest.js saveDbAccounts
export const SAVE_DB_ACCOUNTS_MERGE_DB_CREDENTIAL_META = `MERGE INTO dbops_admin.reg_db_credential_meta m
       USING (SELECT :d AS database_id, :u AS username FROM dual) s ON (m.database_id = s.database_id AND m.username = s.username)
       WHEN MATCHED THEN UPDATE SET m.kind = :k, m.is_legacy = :lg, m.in_use = :iu, m.account_status = :st, m.profile = :pf,
         m.created_at = TO_DATE(:cr, 'YYYY-MM-DD HH24:MI:SS'), m.expiry_date = TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS'),
         m.lock_date = TO_DATE(:lk, 'YYYY-MM-DD HH24:MI:SS'), m.reported_at = SYSTIMESTAMP,
         m.last_rotated_at = NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), m.last_rotated_at),
         m.next_due = CASE WHEN :lg = 1 THEN NULL
                           ELSE NVL(NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), m.last_rotated_at), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS') - :expd) + :rot END
       WHEN NOT MATCHED THEN INSERT (database_id, username, kind, is_legacy, in_use, account_status, profile, created_at, expiry_date, lock_date, reported_at,
                                     last_rotated_at, next_due)
         VALUES (:d, :u, :k, :lg, :iu, :st, :pf, TO_DATE(:cr, 'YYYY-MM-DD HH24:MI:SS'), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS'),
                 TO_DATE(:lk, 'YYYY-MM-DD HH24:MI:SS'), SYSTIMESTAMP, TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                 CASE WHEN :lg = 1 THEN NULL ELSE NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS') - :expd) + :rot END)`;

// services/ingest.js saveDbAccounts
export const SAVE_DB_ACCOUNTS_DELETE_DB_CREDENTIAL_META = `DELETE FROM dbops_admin.reg_db_credential_meta WHERE database_id = :d`;

// services/install.js generateInstall
export const GENERATE_INSTALL_SELECT_SERVERS = `SELECT id FROM dbops_admin.reg_servers WHERE id = :id`;

// services/install.js recordAgentHost
export const RECORD_AGENT_HOST_UPDATE_SERVERS = `UPDATE dbops_admin.reg_servers SET agent_hostname = NVL(:host, agent_hostname), ip = NVL(:ip, ip), os = NVL(:os, os),
              install_path = NVL(:path, install_path), persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`;

// services/install.js recordAgentHost
export const RECORD_AGENT_HOST_UPDATE_SERVERS_2 = `UPDATE dbops_admin.reg_servers SET ip = NVL(:ip, ip), os = NVL(:os, os), install_path = NVL(:path, install_path),
              persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`;

// services/install.js quickAddServer
export const QUICK_ADD_SERVER_SELECT_SERVERS = `SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n)`;

// services/install.js quickAddServer
export const QUICK_ADD_SERVER_INSERT_SERVERS = `INSERT INTO dbops_admin.reg_servers (hostname, environment, connection_method, verification_status, created_by, setup_done)
       VALUES (:n, :e, 'agent_pull', 'PENDING', :u, 0)`;

// services/install.js quickAddServer
export const QUICK_ADD_SERVER_SELECT_SERVERS_2 = `SELECT id FROM dbops_admin.reg_servers WHERE hostname = :n ORDER BY id DESC FETCH FIRST 1 ROWS ONLY`;

// services/install.js revokeCredential
export const REVOKE_CREDENTIAL_UPDATE_SERVERS = `UPDATE dbops_admin.reg_servers SET verification_status = 'PENDING' WHERE id = :s`;

// services/install.js completeServerSetup
export const COMPLETE_SERVER_SETUP_SELECT_SERVERS = `SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n) AND id <> :s`;

// services/install.js completeServerSetup
export const COMPLETE_SERVER_SETUP_UPDATE_SERVERS = `UPDATE dbops_admin.reg_servers SET hostname = :n, environment = :e, owner = :o, tags = :t, setup_done = 1 WHERE id = :s`;

// services/install.js agentStatuses
export const AGENT_STATUSES_SELECT_SERVERS = `SELECT s.id, s.verification_status, c.reported_version, c.last_heartbeat_at
       FROM dbops_admin.reg_servers s
       LEFT JOIN dbops_admin.agt_credentials c ON c.server_id = s.id`;

// services/reads.js runRead
export const RUN_READ_SELECT_DATABASES = `SELECT server_id, environment, connection_ref, sid, db_type FROM dbops_admin.reg_databases WHERE id = :id`;

// services/reads.js runRead
export const RUN_READ_SELECT_DATABASES_2 = `SELECT server_id, environment, connection_ref, sid, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`;

// services/reads.js runRead
export const RUN_READ_SELECT_DATABASES_3 = `SELECT server_id, environment, connection_ref, NULL, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`;

// services/reads.js runRead; services/reads.js pdbNameOf
export const RUN_READ_SELECT_PDBS = `SELECT pdb_name FROM dbops_admin.reg_pdbs WHERE id = :p AND database_id = :d`;

// services/reads.js assertDbScope
export const ASSERT_DB_SCOPE_SELECT_DATABASES = `SELECT environment FROM dbops_admin.reg_databases WHERE id = :id`;

// services/reads.js getLogTables
export const GET_LOG_TABLES_SELECT_DB_LOGTABLES = `SELECT table_kind, owner, table_name, resolved, has_data, status, candidates, TO_CHAR(resolved_at, 'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.reg_db_logtables WHERE database_id = :d AND pdb_name = :p ORDER BY table_kind`;

// services/reads.js storeLogTables
export const STORE_LOG_TABLES_MERGE_DB_LOGTABLES = `MERGE INTO dbops_admin.reg_db_logtables x
         USING (SELECT :dbid database_id, :pdb pdb_name, :kind table_kind FROM dual) s
            ON (x.database_id = s.database_id AND x.pdb_name = s.pdb_name AND x.table_kind = s.table_kind)
          WHEN MATCHED THEN UPDATE SET owner = :own, table_name = :tbl, resolved = :res, has_data = :hasd, status = :stat, candidates = :cand, resolved_at = SYSTIMESTAMP
          WHEN NOT MATCHED THEN INSERT (database_id, pdb_name, table_kind, owner, table_name, resolved, has_data, status, candidates, resolved_at)
               VALUES (:dbid, :pdb, :kind, :own, :tbl, :res, :hasd, :stat, :cand, SYSTIMESTAMP)`;

// services/reads.js archHistory; services/reads.js backupHistory
export const ARCH_HISTORY_SELECT_DATABASES = `SELECT environment FROM dbops_admin.reg_databases WHERE id = :1`;

// services/registry.js sweepAbandonedSetups
export const SWEEP_ABANDONED_SETUPS_SELECT_SERVERS = `SELECT s.id FROM dbops_admin.reg_servers s
        WHERE s.verification_status = 'PENDING'
          AND NVL(s.setup_done, 0) = 0
          AND NOT EXISTS (
              SELECT 1 FROM dbops_admin.agt_enrollment_tokens t
               WHERE t.server_id = s.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP
            )
          AND s.created_at < SYSTIMESTAMP - :mins/1440`;

// services/registry.js sweepAbandonedSetups
export const SWEEP_ABANDONED_SETUPS_DELETE_SERVERS = `DELETE FROM dbops_admin.reg_servers WHERE id = :s`;

// services/registry.js syncPdbs
export const SYNC_PDBS_SELECT_PDBS = `SELECT upper(pdb_name) FROM dbops_admin.reg_pdbs WHERE database_id = :d`;

// services/registry.js syncPdbs
export const SYNC_PDBS_INSERT_PDBS = `INSERT INTO dbops_admin.reg_pdbs (database_id, pdb_name) VALUES (:d, :n)`;

// services/registry.js removeDatabase
export const REMOVE_DATABASE_SELECT_DATABASES = `SELECT server_id, environment, db_name, sid, cred_managed FROM dbops_admin.reg_databases WHERE id = :1`;

// services/registry.js removeDatabase
export const REMOVE_DATABASE_SELECT_DATABASES_2 = `SELECT server_id, environment, db_name, NULL, 0 FROM dbops_admin.reg_databases WHERE id = :1`;

// services/registry.js removeDatabase
export const REMOVE_DATABASE_BEGIN_REMOVE_DATABASE = `BEGIN dbops_admin.reg_remove_database(:id); END;`;

// services/registry.js removeDatabase
export const REMOVE_DATABASE_DELETE_DB_LOGTABLES = `DELETE FROM dbops_admin.reg_db_logtables WHERE database_id = :id`;

// services/registry.js removeServer
export const REMOVE_SERVER_SELECT_SERVERS = `SELECT hostname, environment, connection_method FROM dbops_admin.reg_servers WHERE id = :1`;

// services/registry.js removeServer
export const REMOVE_SERVER_SELECT_DATABASES = `SELECT db_name FROM dbops_admin.reg_databases WHERE server_id = :1 ORDER BY db_name`;

// services/registry.js removeServer
export const REMOVE_SERVER_BEGIN_REMOVE_SERVER = `BEGIN dbops_admin.reg_remove_server(:id); END;`;

// services/registry.js dbIdsForServer
export const DB_IDS_FOR_SERVER_SELECT_DATABASES = `SELECT id FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`;

// ---- Built at run time (D3c2, Batch 51), or fixed text assembled from parts. Each makes exactly the text (and binds) its
// call site made before. Builders are lowerCamel; fixed statements are UPPER.

// services/agentBus.js sweepOffline — VERIFIED servers whose agent went silent (bind :secs): list them, then flip them.
export const SWEEP_OFFLINE_SELECT_SERVERS = `SELECT id, hostname, environment FROM dbops_admin.reg_servers WHERE verification_status = 'VERIFIED' AND id IN (` + STALE_AGENT_SERVERS + `)`;
export const SWEEP_OFFLINE_UPDATE_SERVERS = `UPDATE dbops_admin.reg_servers SET verification_status = 'OFFLINE'
       WHERE verification_status = 'VERIFIED' AND id IN (` + STALE_AGENT_SERVERS + `)`;

// services/install.js serverSetupState — one server's set-up state. cols = the two newer columns (setup_done,
// agent_hostname), or '1, NULL' on a schema that does not have them yet (the ORA-00904 fallback).
export const serverSetupState = (cols) => `SELECT s.hostname, s.environment, ${cols}, s.ip, s.os, s.install_path, s.persistence_tier, s.verification_status, s.owner, s.tags,
         (SELECT status FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT reported_version FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT MAX(t.expires_at) FROM dbops_admin.agt_enrollment_tokens t WHERE t.server_id = s.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP)
         FROM dbops_admin.reg_servers s WHERE s.id = :sid`;
export const SERVER_SETUP_STATE_SELECT_SERVERS = serverSetupState('s.setup_done, s.agent_hostname');
export const SERVER_SETUP_STATE_SELECT_SERVERS_OLD = serverSetupState('1, NULL');

// services/ingest.js saveDbAccounts — drop the DBOPS accounts the database no longer has (seen is not empty). Returns { sql, binds }.
export function deleteDbAccountsNotReported(did, seen) {
  const b = { d: did }; seen.forEach((u, i) => { b['n' + i] = u; });
  return { sql: `DELETE FROM dbops_admin.reg_db_credential_meta WHERE database_id = :d AND username NOT IN (${seen.map((_, i) => ':n' + i).join(', ')})`, binds: b };
}

// ---- Batch 85: the ATP account and wallet — what the hub needs to know about one ATP database (bind :id)
export const ATP_ACCESS_SELECT_DATABASE = `SELECT id, db_name, environment, db_type, atp_alias, atp_user, atp_wallet_name FROM dbops_admin.reg_databases WHERE id = :id`;
// "Use this account": the registry shows the new user and service (binds: u a i)
export const ATP_ACCESS_UPDATE_USER_ALIAS = `UPDATE dbops_admin.reg_databases SET atp_user = :u, atp_alias = :a WHERE id = :i AND db_type = 'ATP'`;

// ---- Batch 86 (migration 060): REG_DATABASES.ATP_AUTOSCALE (1 on, 0 off, NULL not set = taken as on)
export const ATP_AUTOSCALE_SELECT_ALL = `SELECT id, db_name, environment, atp_autoscale FROM dbops_admin.reg_databases WHERE db_type = 'ATP' ORDER BY id`;
export const ATP_AUTOSCALE_UPDATE = `UPDATE dbops_admin.reg_databases SET atp_autoscale = :v WHERE id = :d AND db_type = 'ATP'`;
