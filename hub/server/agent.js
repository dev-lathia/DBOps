// agent.js — DBOps Phase 1: agent enrollment + OS telemetry ingest.
// Runs as DBOPS_APP (least-privilege DML only) via the oracledb pool, matching auth.js conventions.
//
// Security model (architecture doc §4.2, §5, §6.1):
//   - AGT_ENROLLMENT_TOKENS.token_hash  = SHA-256  (NOT scrypt).
//   - AGT_CREDENTIALS.credential_hash   = SHA-256  (NOT scrypt).
//     These are high-entropy machine-generated random secrets, not human passwords.
//     scrypt's random per-row salt would make "recompute SHA256(candidate) and compare to the
//     stored hash" impossible without already knowing which row to check — so SHA-256 (fast,
//     deterministic, no salt) is the correct primitive here. SEC_USERS.password_hash stays scrypt.
//   - Raw bootstrap token and raw agent credential are returned to the caller EXACTLY ONCE
//     (at generation / at enrollment). The hub stores only their hashes; it never logs or
//     re-returns the raw value.
//
// NOTE on binds: oracledb thin mode is used with NAMED binds (object params) throughout,
// because positional :n bind arrays with mixed types (number + string) mis-assign column
// types in thin mode (a known quirk). Named binds are the reliable pattern in this stack.
import oracledb from 'oracledb';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as atp from './atp.js';
import { normalizeResolve, logTableParams, logTableParamsAs, pdbKey } from './logtables.js';

// ===========================================================================
// BATCH 2 — agent installer support
// ===========================================================================
import { currentCtx } from './reqctx.js';
import { runLogHasIp } from './audit.js';
// Batch 18: this default is the LIVE agent tree. A DEV hub that forgot DBOPS_AGENT_SRC would silently hand DEV
// servers the LIVE agent code, so say so loudly at startup (and in the log of every package build).
if (!process.env.DBOPS_AGENT_SRC) console.warn('[agent] WARNING: DBOPS_AGENT_SRC is not set — packaging agents from the default ' + AGENT_SRC_DIR + '. A DEV hub (port 8091) must set DBOPS_AGENT_SRC to its own agent tree.');

export { getPool, generateInstall, enroll, ingestTelemetry, ingestDbTelemetry, currentServer,
         authenticateAgent, pollJobs, reportJobResult, sweepTimedOut, sweepExpiredPending, sweepOffline, triggerAction, listRecentJobs, activeCatalog, catalogStats,
         listCapacityTablespaces, listAuditLog, close, notifyEvent, listNotifications, markNotificationsRead, purgeNotifications,
         readLive, resolveLogTables, listLogTables, updatePackage, readCron, readCronScript, syncPdbs, listOratab, detectDatabase, testConnection, provisionDatabase, verifyDatabase, removeDatabase, removeServer, archHistory, backupHistory, ingestOneDb, listCollectors, setCollector, invalidateAgentConfig, getJob, streamAgentPackage, checkBootstrapToken, dbIdsForServer, agentStatuses, latestAgentVersion, fleetOverview, listAlerts, registerAtpDatabase, setAtpWalletName, listAtpDatabases, listAtpBuckets, readAtpBucket, readAtpBucketsAll, readAtpPack, atpTabCheck, startAtpCollector, atpPollOnce, sweepAbandonedSetups,
         envScoped, emitNotification,
         evaluateAlerts, describeAlertThresholds, setAlertThresholds,   // Batch 54: alert lifecycle + admin thresholds
         renderInstaller, installerErrorScript, quickAddServer, regenerateInstall, revokeCredential, serverSetupState, completeServerSetup, DEFAULT_AGENT_HOME
};

// ---- code reform D3a (Batch 47): this file is now a FACADE — the code lives in db/, lib/, config/, services/ and paths.js; the export list below is unchanged ----
import { close, getPool } from './db/pool.js';
import { DEFAULT_AGENT_HOME } from './config/constants.js';
import { emitNotification, listNotifications, markNotificationsRead, notifyEvent, purgeNotifications } from './services/notifications.js';
import { invalidateAgentConfig, listCollectors, setCollector } from './services/collectorsConfig.js';
import { activeCatalog, authenticateAgent, catalogStats, envScoped, getJob, listRecentJobs, pollJobs, reportJobResult, sweepExpiredPending, sweepOffline, sweepTimedOut, triggerAction } from './services/agentBus.js';
import { AGENT_SRC_DIR, agentStatuses, checkBootstrapToken, completeServerSetup, enroll, generateInstall, installerErrorScript, latestAgentVersion, quickAddServer, regenerateInstall, renderInstaller, revokeCredential, serverSetupState, streamAgentPackage, updatePackage } from './services/install.js';
import { evaluateAlerts, fleetOverview, listAlerts } from './services/alerts.js';
import { describeAlertThresholds, setAlertThresholds } from './services/alertLifecycle.js';
import { listCapacityTablespaces } from './services/capacity.js';
import { listAuditLog } from './services/auditLog.js';
import { currentServer, ingestDbTelemetry, ingestOneDb, ingestTelemetry } from './services/ingest.js';
import { atpPollOnce, listAtpBuckets, listAtpDatabases, readAtpBucket, readAtpBucketsAll, readAtpPack, registerAtpDatabase, setAtpWalletName, startAtpCollector } from './services/atpHub.js';
import { archHistory, atpTabCheck, backupHistory, listLogTables, readCron, readCronScript, resolveLogTables } from './services/reads.js';
import { readLive } from './services/live.js';
import { dbIdsForServer, detectDatabase, listOratab, provisionDatabase, removeDatabase, removeServer, sweepAbandonedSetups, syncPdbs, testConnection, verifyDatabase } from './services/registry.js';