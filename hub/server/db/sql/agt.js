// db/sql/agt.js — SQL catalogue: agents (credentials, enrollment tokens). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: agt_credentials, agt_enrollment_tokens

// services/agentBus.js authenticateAgent; services/ingest.js ingestTelemetry; services/ingest.js ingestDbTelemetry
export const AUTHENTICATE_AGENT_SELECT_CREDENTIALS = `SELECT id, server_id, credential_hash FROM dbops_admin.agt_credentials
       WHERE server_id = :sid AND status = 'ACTIVE'`;

// services/ingest.js ingestTelemetry
export const INGEST_TELEMETRY_UPDATE_CREDENTIALS = `UPDATE dbops_admin.agt_credentials
       SET last_heartbeat_at = SYSTIMESTAMP, reported_version = :rv WHERE id = :id`;

// services/install.js generateInstall
export const GENERATE_INSTALL_INSERT_ENROLLMENT_TOKENS = `INSERT INTO dbops_admin.agt_enrollment_tokens (server_id, token_hash, created_by, created_at, expires_at)
       VALUES (:sid, :th, :cb, SYSTIMESTAMP, :exp)`;

// services/install.js enroll
export const ENROLL_SELECT_ENROLLMENT_TOKENS = `SELECT id FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`;

// services/install.js enroll
export const ENROLL_SELECT_CREDENTIALS = `SELECT id FROM dbops_admin.agt_credentials WHERE server_id = :sid`;

// services/install.js enroll
export const ENROLL_UPDATE_CREDENTIALS = `UPDATE dbops_admin.agt_credentials
         SET credential_hash = :ch, issued_at = SYSTIMESTAMP, status = 'ACTIVE', revoked_at = NULL
         WHERE server_id = :sid`;

// services/install.js enroll
export const ENROLL_INSERT_CREDENTIALS = `INSERT INTO dbops_admin.agt_credentials (server_id, credential_hash, issued_at, status)
         VALUES (:sid, :ch, SYSTIMESTAMP, 'ACTIVE')`;

// services/install.js enroll
export const ENROLL_UPDATE_ENROLLMENT_TOKENS = `UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE id = :id`;

// services/install.js checkBootstrapToken
export const CHECK_BOOTSTRAP_TOKEN_SELECT_ENROLLMENT_TOKENS = `SELECT COUNT(*) FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`;

// services/install.js regenerateInstall; services/install.js revokeCredential
export const REGENERATE_INSTALL_UPDATE_ENROLLMENT_TOKENS = `UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE server_id = :s AND used_at IS NULL`;

// services/install.js revokeCredential
export const REVOKE_CREDENTIAL_UPDATE_CREDENTIALS = `UPDATE dbops_admin.agt_credentials SET status = 'REVOKED', revoked_at = SYSTIMESTAMP WHERE server_id = :s AND status = 'ACTIVE'`;

// services/registry.js sweepAbandonedSetups
export const SWEEP_ABANDONED_SETUPS_DELETE_ENROLLMENT_TOKENS = `DELETE FROM dbops_admin.agt_enrollment_tokens WHERE server_id = :s`;

// services/registry.js sweepAbandonedSetups
export const SWEEP_ABANDONED_SETUPS_DELETE_CREDENTIALS = `DELETE FROM dbops_admin.agt_credentials WHERE server_id = :s`;

// ---- Fixed text assembled from parts (D3c2, Batch 51).
// services/agentBus.js sweepOffline — the servers whose ACTIVE agent has not sent a heartbeat for :secs seconds. Used as a
// sub-query by SWEEP_OFFLINE_SELECT_SERVERS / _UPDATE_SERVERS (reg.js) and SWEEP_OFFLINE_UPDATE_SERVER_STATUS (cur.js).
export const STALE_AGENT_SERVERS = `SELECT c.server_id FROM dbops_admin.agt_credentials c
                   WHERE c.status = 'ACTIVE' AND c.last_heartbeat_at IS NOT NULL
                     AND c.last_heartbeat_at < SYSTIMESTAMP - :secs/86400`;
