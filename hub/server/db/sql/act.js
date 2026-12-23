// db/sql/act.js — SQL catalogue: actions (catalogue, run log, approvals). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: act_catalog, act_run_log, reg_databases, reg_servers, sec_users

// audit.js summary
export const SUMMARY_SELECT_RUN_LOG = `SELECT a.lane, j.status, COUNT(*) FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       WHERE j.started_at >= SYSTIMESTAMP - 1 GROUP BY a.lane, j.status`;

// credentials.js waitJob; services/agentBus.js runWriteAndWait; services/reads.js runRead
export const WAIT_JOB_SELECT_RUN_LOG = `SELECT status, output AS "OUTPUT" FROM dbops_admin.act_run_log WHERE id = :id`;

// services/agentBus.js activeCatalog
export const ACTIVE_CATALOG_SELECT_CATALOG = `SELECT name, version, TO_CHAR(script_ref_body), TO_CHAR(parameters), lane
       FROM dbops_admin.act_catalog WHERE is_active = 1 ORDER BY name, version`;

// services/agentBus.js catalogStats
export const CATALOG_STATS_SELECT_CATALOG = `SELECT COUNT(*), MAX(version) FROM dbops_admin.act_catalog WHERE is_active = 1`;

// services/agentBus.js claimNextJob
export const CLAIM_NEXT_JOB_SELECT_RUN_LOG = `SELECT COUNT(*) FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
     WHERE a.lane = 'WRITE' AND j.status IN ('DISPATCHED','RUNNING')
       AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
          OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )`;

// services/agentBus.js claimNextJob
export const CLAIM_NEXT_JOB_SELECT_RUN_LOG_2 = `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING' AND a.lane = 'READ'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY j.started_at
       ) WHERE ROWNUM = 1`;

// services/agentBus.js claimNextJob
export const CLAIM_NEXT_JOB_SELECT_RUN_LOG_3 = `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY CASE a.lane WHEN 'READ' THEN 0 ELSE 1 END, j.started_at
       ) WHERE ROWNUM = 1`;

// services/agentBus.js claimNextJob
export const CLAIM_NEXT_JOB_UPDATE_RUN_LOG = `UPDATE dbops_admin.act_run_log
     SET status = 'DISPATCHED', dispatched_at = SYSTIMESTAMP
     WHERE id = :id AND status = 'PENDING'`;

// services/agentBus.js claimNextJob
export const CLAIM_NEXT_JOB_SELECT_RUN_LOG_4 = `SELECT j.id, a.name, j.action_version, a.lane, TO_CHAR(j.parameters_used)
     FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     WHERE j.id = :id`;

// services/agentBus.js notifyJobFinished
export const NOTIFY_JOB_FINISHED_SELECT_RUN_LOG = `SELECT a.name, a.lane, j.target_type, j.target_id, j.actor_user_id,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END,
              CASE j.target_type WHEN 'SERVER' THEN s.hostname ELSE d.db_name END,
              CASE j.target_type WHEN 'SERVER' THEN s.id ELSE d.server_id END,
              TO_CHAR(SUBSTR(j.parameters_used, 1, 2000))
       FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers s ON j.target_type = 'SERVER' AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`;

// services/agentBus.js reportJobResult
export const REPORT_JOB_RESULT_SELECT_RUN_LOG = `SELECT j.status, j.target_type,
              CASE j.target_type WHEN 'SERVER' THEN j.target_id
                   ELSE d.server_id END AS owner_server_id
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
       WHERE j.id = :id`;

// services/agentBus.js reportJobResult
export const REPORT_JOB_RESULT_UPDATE_RUN_LOG = `UPDATE dbops_admin.act_run_log
       SET status = :st, output = :out, finished_at = SYSTIMESTAMP
       WHERE id = :id AND status IN ('DISPATCHED','RUNNING')`;

// services/agentBus.js sweepTimedOut
export const SWEEP_TIMED_OUT_SELECT_RUN_LOG = `SELECT j.id FROM dbops_admin.act_run_log j WHERE j.status IN ('DISPATCHED','RUNNING') AND j.dispatched_at < SYSTIMESTAMP - :secs/86400`;

// services/agentBus.js sweepTimedOut
export const SWEEP_TIMED_OUT_UPDATE_RUN_LOG = `UPDATE dbops_admin.act_run_log
       SET status = 'TIMED_OUT', finished_at = SYSTIMESTAMP
       WHERE status IN ('DISPATCHED','RUNNING')
         AND dispatched_at < SYSTIMESTAMP - :secs/86400`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_CATALOG = `SELECT id, version, lane, is_active, TO_CHAR(parameters) FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`;

// services/agentBus.js triggerAction
export const TRIGGER_ACTION_SELECT_RUN_LOG = `SELECT COUNT(*) FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id
         WHERE ((j.target_type = 'SERVER' AND j.target_id = :sid)
             OR (j.target_type = 'DATABASE' AND j.target_id IN
                   (SELECT id FROM dbops_admin.reg_databases WHERE server_id = :sid)))
           AND a.lane = 'WRITE'
           AND j.status IN ('PENDING','DISPATCHED','RUNNING')`;

// services/agentBus.js listRecentJobs
export const LIST_RECENT_JOBS_SELECT_RUN_LOG = `SELECT j.id, a.name, j.target_type, j.target_id, j.status, j.actor_user_id,
              u.name, j.started_at, j.dispatched_at, j.finished_at
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id
       ORDER BY j.id DESC FETCH FIRST :n ROWS ONLY`;

// services/agentBus.js getJob
export const GET_JOB_SELECT_RUN_LOG = `SELECT j.id, a.name, a.lane, j.status, j.output AS "OUTPUT", j.finished_at,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END
       FROM dbops_admin.act_run_log j
       JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers   s ON j.target_type = 'SERVER'   AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`;

// services/atpHub.js runReadAtp
export const RUN_READ_ATP_SELECT_RUN_LOG = `SELECT id, output FROM dbops_admin.act_run_log WHERE action_id = :aid AND target_type = 'DATABASE' AND target_id = :tid
            AND status = 'COMPLETED' AND finished_at > SYSTIMESTAMP - :cs/86400 ORDER BY id DESC FETCH FIRST 1 ROW ONLY`;

// services/atpHub.js runReadAtp
export const RUN_READ_ATP_UPDATE_RUN_LOG = `UPDATE dbops_admin.act_run_log SET status = 'COMPLETED', finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`;

// services/atpHub.js runReadAtp
export const RUN_READ_ATP_UPDATE_RUN_LOG_2 = `UPDATE dbops_admin.act_run_log SET status = 'FAILED', finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`;

// services/atpHub.js readAtpBucket; services/atpHub.js readAtpBucketsAll
export const READ_ATP_BUCKET_SELECT_CATALOG = `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1 AND lane = 'READ'
          AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1)`;

// services/atpHub.js readAtpBucket; services/atpHub.js readAtpBucketsAll; services/atpHub.js readAtpPack
export const READ_ATP_BUCKET_UPDATE_RUN_LOG = `UPDATE dbops_admin.act_run_log SET status = :st, finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`;

// services/atpHub.js readAtpPack
export const READ_ATP_PACK_SELECT_CATALOG = `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = :n AND is_active = 1 AND lane = 'READ'
          AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = :n AND is_active = 1)`;

// services/reads.js runRead
export const RUN_READ_SELECT_CATALOG = `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
           AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1)`;

// services/reads.js runRead
export const RUN_READ_SELECT_CATALOG_2 = `SELECT id, version FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`;

// services/reads.js runRead
export const RUN_READ_SELECT_RUN_LOG = `SELECT id FROM dbops_admin.act_run_log
       WHERE action_id = :aid AND target_type = :tt AND target_id = :tid
         AND TO_CHAR(parameters_used) = :pj
         AND (status IN ('PENDING','DISPATCHED','RUNNING')
              OR (:fresh = 0 AND status = 'COMPLETED' AND finished_at > SYSTIMESTAMP - :cs/86400))
       ORDER BY id DESC FETCH FIRST 1 ROW ONLY`;

// services/registry.js removeServer
export const REMOVE_SERVER_SELECT_RUN_LOG = `SELECT COUNT(*) FROM dbops_admin.act_run_log WHERE target_type = 'SERVER' AND target_id = :1 AND status IN ('PENDING','RUNNING')
          AND started_at > SYSTIMESTAMP - INTERVAL '10' MINUTE`;
