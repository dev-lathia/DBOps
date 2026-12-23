// db/sql/sec.js — SQL catalogue: security (users, roles, sessions, links). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: act_run_log, reg_databases, reg_servers, sec_cred_rotations, sec_roles, sec_user_env_scopes, sec_user_roles, sec_user_tokens, sec_users

// auth.js loadUser
export const LOAD_USER_SELECT_USERS = `SELECT id, name, email, status FROM dbops_admin.sec_users WHERE lower(name) = lower(:1)`;

// auth.js loadUser; auth.js listUsers
export const LOAD_USER_SELECT_ROLES = `SELECT r.name FROM dbops_admin.sec_roles r JOIN dbops_admin.sec_user_roles ur ON ur.role_id = r.id WHERE ur.user_id = :1 ORDER BY r.name`;

// auth.js loadUser; auth.js listUsers
export const LOAD_USER_SELECT_USER_ENV_SCOPES = `SELECT env FROM dbops_admin.sec_user_env_scopes WHERE user_id = :1 ORDER BY env`;

// auth.js authenticate
export const AUTHENTICATE_SELECT_USERS = `SELECT password_hash, status FROM dbops_admin.sec_users WHERE lower(name) = lower(:1)`;

// auth.js userExists
export const USER_EXISTS_SELECT_USERS = `SELECT COUNT(*) FROM dbops_admin.sec_users WHERE lower(name) = lower(:1)`;

// auth.js userBrief
export const USER_BRIEF_SELECT_USERS = `SELECT name FROM dbops_admin.sec_users WHERE id = :1`;

// auth.js listUsers
export const LIST_USERS_SELECT_USERS = `SELECT id, name, email, status, created_at FROM dbops_admin.sec_users ORDER BY id`;

// auth.js createUser; auth.js inviteUser
export const CREATE_USER_SELECT_USERS = `SELECT id FROM dbops_admin.sec_users WHERE lower(name)=lower(:1)`;

// auth.js createUser
export const CREATE_USER_INSERT_USERS = `INSERT INTO dbops_admin.sec_users (name, email, password_hash, password_algo, status, created_at)
       VALUES (:1, :2, :3, 'SCRYPT', 'ACTIVE', SYSTIMESTAMP)`;

// auth.js createUser; auth.js inviteUser; auth.js updateUser
export const CREATE_USER_INSERT_USER_ENV_SCOPES = `INSERT INTO dbops_admin.sec_user_env_scopes (user_id, env) VALUES (:1, :2)`;

// auth.js assignRole
export const ASSIGN_ROLE_SELECT_ROLES = `SELECT id FROM dbops_admin.sec_roles WHERE upper(name)=upper(:1)`;

// auth.js assignRole
export const ASSIGN_ROLE_INSERT_USER_ROLES = `INSERT INTO dbops_admin.sec_user_roles (user_id, role_id) VALUES (:1, :2)`;

// auth.js changeOwnPassword
export const CHANGE_OWN_PASSWORD_SELECT_USERS = `SELECT password_hash FROM dbops_admin.sec_users WHERE id = :1 AND status = 'ACTIVE'`;

// auth.js changeOwnPassword
export const CHANGE_OWN_PASSWORD_UPDATE_USERS = `UPDATE dbops_admin.sec_users SET password_hash = :1 WHERE id = :2`;

// auth.js inviteUser
export const INVITE_USER_INSERT_USERS = `INSERT INTO dbops_admin.sec_users (name, email, password_hash, password_algo, status, created_at, created_by)
       VALUES (:1, :2, :3, 'SCRYPT', 'INVITED', SYSTIMESTAMP, :4)`;

// auth.js issueTokenTx
export const ISSUE_TOKEN_TX_UPDATE_USER_TOKENS = `UPDATE dbops_admin.sec_user_tokens SET used_at = SYSTIMESTAMP WHERE user_id = :1 AND used_at IS NULL`;

// auth.js issueTokenTx
export const ISSUE_TOKEN_TX_INSERT_USER_TOKENS = `INSERT INTO dbops_admin.sec_user_tokens (user_id, token_hash, purpose, created_by, expires_at)
     VALUES (:1, :2, :3, :4, SYSTIMESTAMP + NUMTODSINTERVAL(:5, 'HOUR'))`;

// auth.js issueUserLink
export const ISSUE_USER_LINK_SELECT_USERS = `SELECT name, email, status FROM dbops_admin.sec_users WHERE id = :1`;

// auth.js describeToken
export const DESCRIBE_TOKEN_SELECT_USER_TOKENS = `SELECT u.name, t.purpose FROM dbops_admin.sec_user_tokens t JOIN dbops_admin.sec_users u ON u.id = t.user_id
       WHERE t.token_hash = :1 AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP AND u.status IN ('INVITED','ACTIVE')`;

// auth.js redeemToken
export const REDEEM_TOKEN_UPDATE_USER_TOKENS = `UPDATE dbops_admin.sec_user_tokens SET used_at = SYSTIMESTAMP
       WHERE token_hash = :1 AND used_at IS NULL AND expires_at > SYSTIMESTAMP`;

// auth.js redeemToken
export const REDEEM_TOKEN_SELECT_USER_TOKENS = `SELECT user_id FROM dbops_admin.sec_user_tokens WHERE token_hash = :1`;

// auth.js redeemToken
export const REDEEM_TOKEN_UPDATE_USERS = `UPDATE dbops_admin.sec_users SET password_hash = :1, status = 'ACTIVE'
       WHERE id = :2 AND status IN ('INVITED','ACTIVE')`;

// auth.js updateUser
export const UPDATE_USER_SELECT_USERS = `SELECT id, status FROM dbops_admin.sec_users WHERE id=:1`;

// auth.js updateUser
export const UPDATE_USER_SELECT_ROLES = `SELECT r.name FROM dbops_admin.sec_roles r JOIN dbops_admin.sec_user_roles ur ON ur.role_id = r.id WHERE ur.user_id = :1`;

// auth.js updateUser
export const UPDATE_USER_SELECT_USERS_2 = `SELECT COUNT(*) FROM dbops_admin.sec_users u WHERE u.status='ACTIVE'
         AND EXISTS (SELECT 1 FROM dbops_admin.sec_user_roles ur JOIN dbops_admin.sec_roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND lower(r.name)='admin')`;

// auth.js updateUser
export const UPDATE_USER_UPDATE_USERS = `UPDATE dbops_admin.sec_users SET email=:1 WHERE id=:2`;

// auth.js updateUser
export const UPDATE_USER_UPDATE_USERS_2 = `UPDATE dbops_admin.sec_users SET status=:1 WHERE id=:2`;

// auth.js updateUser
export const UPDATE_USER_UPDATE_USERS_3 = `UPDATE dbops_admin.sec_users SET password_hash=:1 WHERE id=:2`;

// auth.js updateUser; auth.js deleteUser
export const UPDATE_USER_DELETE_USER_ROLES = `DELETE FROM dbops_admin.sec_user_roles WHERE user_id=:1`;

// auth.js updateUser; auth.js deleteUser
export const UPDATE_USER_DELETE_USER_ENV_SCOPES = `DELETE FROM dbops_admin.sec_user_env_scopes WHERE user_id=:1`;

// auth.js updateUser
export const UPDATE_USER_SELECT_USERS_3 = `SELECT name FROM dbops_admin.sec_users WHERE id=:1`;

// auth.js deleteUser
export const DELETE_USER_SELECT_USERS = `SELECT COUNT(*) c FROM dbops_admin.sec_users u WHERE u.id=:1 AND u.status='ACTIVE'
       AND EXISTS (SELECT 1 FROM dbops_admin.sec_user_roles ur JOIN dbops_admin.sec_roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND lower(r.name)='admin')`;

// auth.js deleteUser
export const DELETE_USER_SELECT_USERS_2 = `SELECT COUNT(*) c FROM dbops_admin.sec_users u WHERE u.status='ACTIVE'
       AND EXISTS (SELECT 1 FROM dbops_admin.sec_user_roles ur JOIN dbops_admin.sec_roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND lower(r.name)='admin')`;

// auth.js deleteUser
export const DELETE_USER_DELETE_USERS = `DELETE FROM dbops_admin.sec_users WHERE id=:1`;

// auth.js listRoles
export const LIST_ROLES_SELECT_ROLES = `SELECT id, name FROM dbops_admin.sec_roles ORDER BY id`;

// auth.js sweepExpiredInvites
export const SWEEP_EXPIRED_INVITES_SELECT_USERS = `SELECT u.id FROM dbops_admin.sec_users u
        WHERE u.status = 'INVITED'
          AND NOT EXISTS (SELECT 1 FROM dbops_admin.sec_user_tokens t WHERE t.user_id = u.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP)
          AND EXISTS (SELECT 1 FROM dbops_admin.sec_user_tokens t WHERE t.user_id = u.id)`;

// auth.js sweepExpiredInvites
export const SWEEP_EXPIRED_INVITES_DELETE_USER_TOKENS = `DELETE FROM dbops_admin.sec_user_tokens WHERE user_id = :1`;

// auth.js sweepExpiredInvites
export const SWEEP_EXPIRED_INVITES_DELETE_USER_ROLES = `DELETE FROM dbops_admin.sec_user_roles WHERE user_id = :1`;

// auth.js sweepExpiredInvites
export const SWEEP_EXPIRED_INVITES_DELETE_USER_ENV_SCOPES = `DELETE FROM dbops_admin.sec_user_env_scopes WHERE user_id = :1`;

// auth.js sweepExpiredInvites
export const SWEEP_EXPIRED_INVITES_DELETE_USERS = `DELETE FROM dbops_admin.sec_users WHERE id = :1 AND status = 'INVITED'`;

// credentials.js finishRotation
export const FINISH_ROTATION_UPDATE_CRED_ROTATIONS = `UPDATE dbops_admin.sec_cred_rotations SET status = :s, result = :r, updated_at = SYSTIMESTAMP WHERE id = :i`;

// credentials.js queueRotation
export const QUEUE_ROTATION_UPDATE_CRED_ROTATIONS = `UPDATE dbops_admin.sec_cred_rotations SET status = 'QUEUED', job_id = :j, approved_by = :a, approved_at = SYSTIMESTAMP, updated_at = SYSTIMESTAMP WHERE id = :i`;

// credentials.js queueRotation
export const QUEUE_ROTATION_INSERT_CRED_ROTATIONS = `INSERT INTO dbops_admin.sec_cred_rotations (database_id, reason, status, requested_by, approved_by, approved_at, job_id)
         VALUES (:d, :re, 'QUEUED', :rb, :a, SYSTIMESTAMP, :j) RETURNING id INTO :rid`;

// credentials.js listCredentials
export const LIST_CREDENTIALS_SELECT_CRED_ROTATIONS = `SELECT id, database_id, reason, status, requested_at, requested_by, approved_by, approved_at, job_id, result
           FROM dbops_admin.sec_cred_rotations
          WHERE status IN ('AWAITING_APPROVAL', 'QUEUED') OR requested_at > SYSTIMESTAMP - 90 ORDER BY id DESC`;

// credentials.js runCredentialAction
export const RUN_CREDENTIAL_ACTION_SELECT_CRED_ROTATIONS = `SELECT id FROM dbops_admin.sec_cred_rotations WHERE database_id = :d AND status = 'QUEUED'`;

// credentials.js runCredentialAction
export const RUN_CREDENTIAL_ACTION_SELECT_CRED_ROTATIONS_2 = `SELECT id FROM dbops_admin.sec_cred_rotations WHERE database_id = :d AND status = 'AWAITING_APPROVAL' ORDER BY id DESC FETCH FIRST 1 ROW ONLY`;

// credentials.js approveRotation
export const APPROVE_ROTATION_SELECT_CRED_ROTATIONS = `SELECT id, database_id, status FROM dbops_admin.sec_cred_rotations WHERE id = :i`;

// credentials.js cancelRotation
export const CANCEL_ROTATION_SELECT_CRED_ROTATIONS = `SELECT database_id, status FROM dbops_admin.sec_cred_rotations WHERE id = :i`;

// credentials.js cancelRotation
export const CANCEL_ROTATION_UPDATE_CRED_ROTATIONS = `UPDATE dbops_admin.sec_cred_rotations SET status = 'CANCELLED', result = :r, updated_at = SYSTIMESTAMP WHERE id = :i`;

// credentials.js schedulerUser
export const SCHEDULER_USER_SELECT_USERS = `SELECT id, name FROM dbops_admin.sec_users WHERE lower(name) = 'dbops-scheduler'`;

// credentials.js rotationTick
export const ROTATION_TICK_SELECT_CRED_ROTATIONS = `SELECT r.id, r.database_id, r.job_id, j.status, j.output AS "OUTPUT", (SYSDATE - CAST(r.updated_at AS DATE)) * 24
           FROM dbops_admin.sec_cred_rotations r LEFT JOIN dbops_admin.act_run_log j ON j.id = r.job_id
          WHERE r.status = 'QUEUED'`;

// credentials.js rotationTick
export const ROTATION_TICK_INSERT_CRED_ROTATIONS = `INSERT INTO dbops_admin.sec_cred_rotations (database_id, reason, status, requested_by, result)
                            VALUES (:d, 'DUE', 'AWAITING_APPROVAL', 'dbops-scheduler', :r)`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_CRED_ROTATIONS = `SELECT r.database_id, d.db_name, d.environment, s.hostname, r.status, r.result, r.requested_at
         FROM dbops_admin.sec_cred_rotations r JOIN dbops_admin.reg_databases d ON d.id = r.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE r.status = 'AWAITING_APPROVAL'
           OR (r.status = 'FAILED' AND r.updated_at > SYSTIMESTAMP - 7
               AND NOT EXISTS (SELECT 1 FROM dbops_admin.sec_cred_rotations r2 WHERE r2.database_id = r.database_id AND r2.status = 'DONE' AND r2.id > r.id))`;
