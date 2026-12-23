// lib/runbooks.js — Batch 79 (feature plan 1.7 #3 runbooks, 10.2 learn from each fix): what to do when an alert of a kind fires,
// and what fixed it the last times. Pure: no database, no I/O. Tests: test/alerts/runbooks.test.mjs.
//
// A runbook belongs to an alert KIND, for every environment or for one (a PROD runbook wins over the general one for PROD alerts).
// The team writes it in plain text, with four simple marks (shown as a numbered checklist with copyable commands):
//     # Heading          1. A step   (or "- A step")          $ a command (copy button; belongs to the step above)
//     ! A caution        anything else is a paragraph
// Until the team writes one, DBOps shows its STARTER for the kind (marked "DBOps starter — not yet checked by your team").
// Runbooks and fixes are shown on screens and in emails, so text that looks like a password, a key or a webhook address is refused.
import { categoryOf, CATEGORIES } from './notifyMessage.js';

// Every alert kind a person may write a runbook for, with its plain name (category comes from notifyMessage).
export const RUNBOOK_KINDS = [
  ['db_down', 'Database down'], ['server_offline', 'Server offline / agent stopped'], ['no_data', 'No telemetry from a database yet'],
  ['outage_review', 'Unplanned outage — review'],
  ['tablespace', 'Tablespace full'], ['forecast', 'Will fill up soon (forecast)'], ['fra', 'Fast Recovery Area full'], ['disk', 'Server filesystem full'],
  ['archiver_stuck', 'Archiver stuck'], ['archive_dest', 'Archive destination error'], ['noarchivelog', 'NOARCHIVELOG mode'],
  ['backup_failed', 'RMAN job failed'], ['no_backup', 'No RMAN backup'], ['backup_stale', 'Database backup too old'], ['archbackup_stale', 'Archivelog backup too old'],
  ['cpu', 'CPU high'], ['mem', 'Memory high'], ['redo_switch', 'Redo logs switch too often'], ['db_crit', 'Database reports a critical state'], ['db_warn', 'Database reports a warning'],
  ['two_primaries', 'Two primaries (Data Guard)'], ['primary_unmonitored', 'Primary not monitored (Data Guard)'], ['config_gap', 'Data Guard configuration gap'],
  ['db_account', 'DBOps account expiring / locked'], ['db_rotation', 'Password rotation due / failed'],
  ['atp_access', 'ATP wallet expiring / DBOps account on an ATP'],   // Batch 85
  ['atp_load', 'ATP waits for CPU / at its ceiling'], ['atp_storage', 'ATP storage full soon'], ['atp_finding', 'An ATP check found something'],   // Batch 86
  ['ora_error', 'ORA- error in the alert log'], ['block_corruption', 'Block corruption'],
  ['stale', 'Telemetry stale'], ['unregistered', 'Database not registered'], ['dbops_health', 'DBOps itself (collectors, own space, notifications, clean-up job)'],
];
const KIND_LABEL = new Map(RUNBOOK_KINDS);
export const kindLabel = (k) => KIND_LABEL.get(k) || String(k || '').replace(/_/g, ' ');
export const isRunbookKind = (k) => KIND_LABEL.has(k);
// Kinds grouped by category, in the category order of the routing rules.
export function kindsByCategory() {
  return CATEGORIES.map(([cat, label]) => ({ category: cat, label: label.replace(/ \(.*$/, ''), kinds: RUNBOOK_KINDS.filter(([k]) => categoryOf(k) === cat).map(([k, l]) => ({ kind: k, label: l })) }))
    .filter((g) => g.kinds.length);
}

export const BODY_MAX = 8000;
export const TITLE_MAX = 120;
export const FIX_MAX = 1000;
export const SCRIPT_MAX = 4000;

// Text that must never be stored where screens and emails show it.
const SECRET_RES = [
  /\b(pass(word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key)\s*[:=]\s*\S{3,}/i,     // password=..., token: ...
  /\bidentified\s+by\s+(?!values\b)("[^"]+"|\S+)/i,                                     // ALTER USER x IDENTIFIED BY secret
  /[a-z][\w+.-]*\/[^\s/@]+@[\w.-]+(:\d+)?\/\w+/i,                                         // user/password@host:port/service
  /chat\.googleapis\.com\/v1\/spaces\/[^\s]+key=/i, /hooks\.slack\.com\/services\//i, /outlook\.office\.com\/webhook/i,   // webhook addresses
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
export function looksSecret(s) {
  const t = String(s || '');
  return SECRET_RES.some((re) => re.test(t));
}
const placeholderOnly = (s) => /identified\s+by\s+<[^>]+>/i.test(s);   // "IDENTIFIED BY <new password>" is a placeholder, fine

// Check a runbook save. b = { kind, environment (null / '' = every environment), title, body }; environments = allowed names.
export function validateRunbook(b, environments = []) {
  const errors = [];
  const kind = String((b && b.kind) || '');
  if (!isRunbookKind(kind)) errors.push('choose an alert kind');
  const envRaw = b && b.environment != null ? String(b.environment).trim().toUpperCase() : '';
  const environment = envRaw || null;
  if (environment && !environments.includes(environment)) errors.push('unknown environment: ' + environment);
  const title = String((b && b.title) || '').trim().slice(0, TITLE_MAX) || kindLabel(kind);
  const body = String((b && b.body) || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
  if (!body) errors.push('write at least one step');
  if (body.length > BODY_MAX) errors.push(`the runbook is too long (${body.length} of ${BODY_MAX} characters)`);
  const bodyNoPh = body.split('\n').filter((l) => !placeholderOnly(l)).join('\n');
  if (looksSecret(bodyNoPh) || looksSecret(title)) errors.push('it contains something that looks like a password, a key or a webhook address — write a placeholder such as <password> instead');
  return errors.length ? { ok: false, errors } : { ok: true, value: { kind, environment, title, body } };
}
// Check "what fixed it". b = { text, script }
export function validateFix(b) {
  const text = String((b && b.text) || '').replace(/\s+/g, ' ').trim();
  const script = String((b && b.script) || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
  if (text.length < 3) return { ok: false, error: 'say in a few words what fixed it' };
  if (text.length > FIX_MAX) return { ok: false, error: `keep it under ${FIX_MAX} characters (the script field takes the commands)` };
  if (script.length > SCRIPT_MAX) return { ok: false, error: `the script is too long (${script.length} of ${SCRIPT_MAX} characters)` };
  const scriptNoPh = script.split('\n').filter((l) => !placeholderOnly(l)).join('\n');
  if (looksSecret(text) || looksSecret(scriptNoPh)) return { ok: false, error: 'it contains something that looks like a password, a key or a webhook address — leave it out' };
  return { ok: true, text, script: script || null };
}

// body -> blocks for the screen and the email:
//   { type: 'heading', text } | { type: 'step', n, text, code: [lines] } | { type: 'code', lines } | { type: 'caution', text } | { type: 'text', text }
export function runbookBlocks(body) {
  const out = []; let n = 0; let last = null;
  for (const raw of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { last = last && last.type === 'step' ? last : null; continue; }
    let m;
    if ((m = /^\s*\$\s?(.*)$/.exec(line))) {
      if (last && last.type === 'step') last.code.push(m[1]);
      else if (last && last.type === 'code') last.lines.push(m[1]);
      else { last = { type: 'code', lines: [m[1]] }; out.push(last); }
      continue;
    }
    if ((m = /^\s*#{1,3}\s+(.*)$/.exec(line))) { last = { type: 'heading', text: m[1].trim() }; out.push(last); n = 0; continue; }
    if ((m = /^\s*(?:\d{1,2}[.)]|[-*•])\s+(.*)$/.exec(line))) { last = { type: 'step', n: ++n, text: m[1].trim(), code: [] }; out.push(last); continue; }
    if ((m = /^\s*!\s*(.*)$/.exec(line))) { last = { type: 'caution', text: m[1].trim() }; out.push(last); continue; }
    if (last && last.type === 'step' && /^\s{2,}\S/.test(raw)) { last.text += ' ' + line.trim(); continue; }   // an indented line continues the step
    last = { type: 'text', text: line.trim() }; out.push(last);
  }
  return out;
}
// The first `max` steps as plain lines (for Chat and the plain-text email).
export function runbookSteps(body, max = 5) {
  return runbookBlocks(body).filter((b) => b.type === 'step').slice(0, max).map((b) => `${b.n}. ${b.text}`);
}

// Which runbook applies to an alert: the one for its environment, else the general one, else DBOps' starter, else null.
// rows = saved runbooks [{ kind, environment, title, body, updated_by, updated_at }]
export function pickRunbook(rows, kind, env) {
  const E = env ? String(env).toUpperCase() : null;
  const mine = (rows || []).filter((r) => r.kind === kind);
  const hit = (E && mine.find((r) => r.environment && String(r.environment).toUpperCase() === E)) || mine.find((r) => !r.environment);
  if (hit) return { ...hit, starter: false, for_env: hit.environment || null };
  const s = STARTERS[kind];
  return s ? { kind, environment: null, title: s.title, body: s.body, starter: true, for_env: null } : null;
}

// A fix as a runbook draft ("Use as the runbook"): its words become step 1, its script the commands under it.
export function draftFromFix(fix, kind) {
  const lines = [`# ${kindLabel(kind)}`, `1. ${String((fix && fix.text) || '').trim()}`];
  for (const l of String((fix && fix.script) || '').split('\n')) if (l.trim()) lines.push('$ ' + l.replace(/^\s*\$\s?/, ''));
  lines.push('2. Write what you did under "What fixed it?" so the next person sees it.');
  return lines.join('\n');
}

// DBOps' starters: generic, safe first steps (nothing destructive), to be replaced by the team's own words.
const LAST = 'Write what you did under "What fixed it?" on the alert, so the next person sees it.';
export const STARTERS = {
  db_down: { title: 'Database down', body: [
    '# Database down',
    '1. Open the alert: the outage line says how the instance went down (clean shutdown, abort, crash, host reboot), read from its alert log.',
    '2. Check that the server itself answers (Servers page: agent online, filesystems not full).',
    '3. Look at the last lines of the alert log for the reason (DBOps › database › Alert log).',
    '$ tail -200 $ORACLE_BASE/diag/rdbms/<db>/<instance>/trace/alert_<instance>.log',
    '4. If nobody is working on it on purpose, start it with the database\'s Start button in DBOps (or as the oracle user).',
    '$ sqlplus / as sysdba',
    '$ startup',
    '! A planned stop belongs in a maintenance window first, so it does not page anyone.',
    `5. ${LAST}`].join('\n') },
  outage_review: { title: 'Unplanned outage — review', body: [
    '# Unplanned outage — review',
    '1. Read the outage line: DBOps says how the instance went down, from its alert log (clean shutdown, abort, crash, host reboot).',
    '2. Ask around: was somebody patching, restarting or moving it? A clean shutdown usually means a person did it.',
    '3. Choose what caused it and close the review. Planned after all: press "This was planned" (it then counts as planned downtime).',
    '! Next time, plan the window first (Planned downtime) so nobody is paged and no review is asked.',
    `4. ${LAST}`].join('\n') },
  server_offline: { title: 'Server offline / agent stopped', body: [
    '# Server offline',
    '1. Ping the server and try ssh as oracle. No answer: it is a host or network problem — call the system team.',
    '2. It answers: check the DBOps agent.',
    '$ systemctl status dbops-agent',
    '3. Restart the agent if it stopped, and read its log for the reason.',
    '$ journalctl -u dbops-agent --since "1 hour ago" | tail -50',
    '! While the server is offline, its databases\' other alerts are held as "unconfirmed", never closed.',
    `4. ${LAST}`].join('\n') },
  tablespace: { title: 'Tablespace full', body: [
    '# Tablespace filling up',
    '1. Open the database\'s Tablespaces tab: how fast it grows and when it will be full.',
    '2. Find what grew: the biggest segments of that tablespace (Space tab).',
    '3. Expected growth: add space — resize a datafile, or add one with autoextend and a MAXSIZE.',
    '$ ALTER TABLESPACE <name> ADD DATAFILE SIZE 1G AUTOEXTEND ON NEXT 256M MAXSIZE 32G;',
    '4. Unexpected growth: find the job or session that writes the data before adding space.',
    `5. ${LAST}`].join('\n') },
  forecast: { title: 'Will fill up soon (forecast)', body: [
    '# Will fill up soon',
    '1. Nothing is full yet: DBOps measured the growth and says when it will be. Check the trend on the database or server page.',
    '2. Decide now, in working hours: add space, clean up, or accept it (then raise the forecast days in Admin › System settings › Thresholds).',
    '3. For a tablespace: see the "Tablespace full" runbook. For the FRA: see "Fast Recovery Area full". For a filesystem: see "Server filesystem full".',
    `4. ${LAST}`].join('\n') },
  fra: { title: 'Fast Recovery Area full', body: [
    '# Fast Recovery Area filling up',
    '! When the FRA is full, archiving stops and the database hangs. Act before 100%.',
    '1. Check that the archivelog backups run (Backups tab): archivelogs can only be deleted once they are backed up.',
    '2. Run an archivelog backup now that deletes the backed-up logs, if the backup policy allows it.',
    '$ rman target / <<< "BACKUP ARCHIVELOG ALL DELETE INPUT;"',
    '3. If space is still short, raise the FRA size (only if the disk has room).',
    '$ ALTER SYSTEM SET db_recovery_file_dest_size = <size>G SCOPE=BOTH;',
    `4. ${LAST}`].join('\n') },
  disk: { title: 'Server filesystem full', body: [
    '# Filesystem filling up',
    '1. Find the biggest directories (as oracle; only where you are allowed to look).',
    '$ du -xh <mount> 2>/dev/null | sort -h | tail -20',
    '2. Usual suspects: old trace / audit files, old exports, logs nobody rotates.',
    '$ adrci exec="show homes"',
    '3. Remove only what you are sure about; ask the system team to extend the filesystem otherwise.',
    `4. ${LAST}`].join('\n') },
  archiver_stuck: { title: 'Archiver stuck', body: [
    '# Archiver stuck',
    '! The database stops accepting changes when every redo group waits to be archived.',
    '1. Check the archive destination and the FRA (space, errors) on the database page.',
    '$ SELECT dest_name, status, error FROM v$archive_dest WHERE status <> \'INACTIVE\';',
    '2. Free space in the destination (see "Fast Recovery Area full"), then check that the logs archive again.',
    '$ ALTER SYSTEM ARCHIVE LOG CURRENT;',
    `3. ${LAST}`].join('\n') },
  archive_dest: { title: 'Archive destination error', body: [
    '# Archive destination error',
    '1. See which destination fails and why.',
    '$ SELECT dest_id, dest_name, status, error FROM v$archive_dest WHERE status = \'ERROR\';',
    '2. A standby destination: check the standby and the network. A local one: check space and permissions.',
    `3. ${LAST}`].join('\n') },
  backup_failed: { title: 'RMAN job failed', body: [
    '# RMAN job failed',
    '1. Open the Backups tab: which job, when, and its output.',
    '2. Common causes: no space at the backup target, a datafile that could not be read, a channel / tape error.',
    '3. Fix the cause and run the job again from its usual scheduler (Jenkins / cron).',
    `4. ${LAST}`].join('\n') },
  backup_stale: { title: 'Database backup too old', body: [
    '# Database backup too old',
    '1. Check that the backup job is still scheduled and ran (Jenkins / cron) — a disabled job fails silently.',
    '2. Look at the last run in the Backups tab: did it fail or never start?',
    '3. Run a backup now if the window allows it.',
    `4. ${LAST}`].join('\n') },
  archbackup_stale: { title: 'Archivelog backup too old', body: [
    '# Archivelog backup too old',
    '1. Check the archivelog backup job (Jenkins / cron) and its last output.',
    '2. Without these backups the FRA fills up: run one now.',
    `3. ${LAST}`].join('\n') },
  cpu: { title: 'CPU high', body: [
    '# CPU high',
    '1. See which processes use the CPU on the server.',
    '$ top -b -n 1 | head -20',
    '2. An Oracle process: open the database\'s Sessions tab and find the session and its SQL.',
    '3. Short peaks during batch jobs are normal; a long plateau needs a look at the SQL or the job schedule.',
    `4. ${LAST}`].join('\n') },
  mem: { title: 'Memory high', body: [
    '# Memory high',
    '1. See what uses the memory and whether the server swaps.',
    '$ free -m; vmstat 5 3',
    '2. Check the SGA / PGA sizes against the server\'s memory before changing anything.',
    `3. ${LAST}`].join('\n') },
  block_corruption: { title: 'Block corruption', body: [
    '# Block corruption',
    '! Do not restart or drop anything before you know which objects are hit.',
    '1. See which blocks and files (the Alert log tab lists them).',
    '$ SELECT * FROM v$database_block_corruption;',
    '2. Find the objects that own the blocks, then decide: block media recovery from backup, or rebuild the object.',
    '$ rman target / <<< "RECOVER CORRUPTION LIST;"',
    `3. ${LAST}`].join('\n') },
  ora_error: { title: 'ORA- error in the alert log', body: [
    '# ORA- error in the alert log',
    '1. Open the database\'s Alert log tab at the time of the error and read the lines around it.',
    '2. Look the error up (oerr) and check whether it repeats.',
    '$ oerr ora <number>',
    '3. A known harmless error: add it to the database\'s ignore list (Alert log tab › Ignore list) so it stops raising alerts.',
    `4. ${LAST}`].join('\n') },
  db_account: { title: 'DBOps account expiring / locked', body: [
    '# DBOps account expiring or locked',
    '1. Open Admin › Database accounts: which account, and when it expires.',
    '2. Use the rotation there (it asks for a PROD approval) instead of changing the password by hand.',
    '! Never paste the password into a note, a runbook or a chat.',
    `3. ${LAST}`].join('\n') },
  atp_access: { title: 'ATP wallet / DBOps account on an ATP', body: [
    '# ATP wallet expiring, or the DBOps account on an ATP',
    '1. Wallet: in the OCI console open the Autonomous Database › Database connection › Download wallet (instance wallet).',
    '2. In DBOps: the ATP node › the database\'s card › its key line (DBOps access) › Wallet › Replace wallet. DBOps tests the login through the new wallet before it swaps it in.',
    '3. Account: the same dialog, step 1. Use "Show me the script" (run it as ADMIN), then "Use this account" with the same password.',
    '! Never paste a password or a wallet file into a note, a runbook or a chat.',
    `4. ${LAST}`].join('\n') },
  atp_load: { title: 'ATP waits for CPU / at its auto-scaling ceiling', body: [
    '# ATP: sessions wait for CPU, or it runs at its ceiling',
    '1. In DBOps: the ATP database › Compute › the auto-scaling timeline. Is it a spike (one batch job) or every day at the same time?',
    '2. Workload tab: which service and which program hold the active sessions. Batch work on HIGH / MEDIUM queues by design; OLTP belongs on TP / LOW.',
    '3. Is compute auto-scaling on? (OCI console › the Autonomous Database › Edit compute). Without it the ATP never goes above its base.',
    '4. At the ceiling every day: raise the base ECPU / OCPU count in the OCI console (a person with OCI rights; DBOps never changes it).',
    `5. ${LAST}`].join('\n') },
  atp_storage: { title: 'ATP storage full soon', body: [
    '# ATP storage near its limit',
    '1. In DBOps: the ATP database › Storage: what grows (segments, TEMP, dumps left in DATA_PUMP_DIR).',
    '2. Checks tab › "Space to reclaim": tables with much free space after deletes.',
    '3. Old Data Pump dumps in DATA_PUMP_DIR count against the limit; remove the ones no longer needed (with their owner).',
    '4. Or raise the storage in the OCI console (a person with OCI rights; storage auto-scaling is a separate setting).',
    `5. ${LAST}`].join('\n') },
  atp_finding: { title: 'An ATP check found something', body: [
    '# An ATP check found something',
    '1. In DBOps: the ATP database › Checks (or the tab named in the alert). The finding says what and why.',
    '2. Sequence near its maximum: raise MAXVALUE or move to a bigger key with the application owner, before inserts fail.',
    '3. Automatic statistics off / statistics runs failing: the optimizer plans from old numbers; ask why it was switched off before switching it on.',
    '4. ORA-01555 / undo-space errors: find the long query (Workload) and the batch that runs beside it.',
    '5. Once fixed, the finding goes away after the next nightly check (or press "Run all checks now").',
    `6. ${LAST}`].join('\n') },
  dbops_health: { title: 'DBOps itself', body: [
    '# DBOps itself',
    '1. A collector stopped: check Admin › Collectors and the agents on the servers.',
    '2. DBOps\' own database fills up: check Admin › System settings › Data retention, and the clean-up job.',
    '3. Notifications fail: Admin › External notifications › Delivery log shows the error; send a test after the fix.',
    '4. The clean-up job is late or failed: as DBOPS_ADMIN, read its log.',
    '$ SELECT step, table_name, outcome, message FROM dbops_admin.dbops_maint_log ORDER BY id DESC FETCH FIRST 20 ROWS ONLY;',
    `5. ${LAST}`].join('\n') },
};
