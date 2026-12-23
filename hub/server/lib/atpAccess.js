// lib/atpAccess.js — Batch 85 (feature plan 14.5 AT-15, AT-16): the DBOps account on an ATP database and its wallet, as pure functions.
//   accountScript()   the exact script DBOps shows ("Show me the script"): a profile, the user, CREATE SESSION and SELECT grants only.
//                     You run it once as ADMIN; DBOps never asks for or uses the ADMIN password. The password is a placeholder here:
//                     the browser fills in the one it generated, and the hub never sees it until you paste it into "Use this account".
//   summarizeCheck()  turns atp_tools.py `grants` output into an answer: which reads work per tab, the GRANT lines still missing,
//                     whether the account is ADMIN or can do more than read, its password expiry.
//   walletState()     days until the wallet expires, with a tone (60 / 30 / 7 days).
//   accessAlerts()    alert kind `atp_access` from the stored rows (CUR_ATP_ACCOUNT, migration 059).
// No database, no clock of its own. Tests: test/atp/atpAccess.test.mjs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GRANTS = JSON.parse(readFileSync(path.join(HERE, '..', 'config', 'atpGrants.json'), 'utf8'));
export const ACCOUNT = GRANTS.account;
export const PROFILE = GRANTS.profile;
export const PASSWORD_TOKEN = '<password>';
const DAY = 86400000;

const NAME_RE = /^[A-Z][A-Z0-9_$#]{0,29}$/;
const RESERVED = new Set(['ADMIN', 'SYS', 'SYSTEM', 'C##CLOUD$SERVICE', 'GGADMIN', 'ADBSNMP', 'XDB', 'DBSNMP', 'PUBLIC']);
// a user name DBOps will put into a script or store: plain Oracle name, upper case, not a built-in account
export function cleanUser(u) {
  const x = String(u || '').trim().toUpperCase();
  if (!NAME_RE.test(x)) throw Object.assign(new Error('the user name must start with a letter and use only letters, digits, _ $ # (30 at most)'), { status: 400 });
  return x;
}
export const isReservedUser = (u) => RESERVED.has(String(u || '').toUpperCase());

// every view of the list once, in file order; and the groups
export function grantObjects() {
  const seen = new Set(); const out = [];
  for (const g of GRANTS.groups) for (const o of g.objects) if (!seen.has(o)) { seen.add(o); out.push(o); }
  return out;
}
// V$X -> SYS.V_$X (a grant goes on the real view, not the public synonym); DBA_X -> SYS.DBA_X; OWNER.TABLE stays
export function grantTarget(obj) {
  const o = String(obj).toUpperCase();
  if (/^GV\$/.test(o)) return 'SYS.GV_$' + o.slice(3);
  if (/^V\$/.test(o)) return 'SYS.V_$' + o.slice(2);
  if (/^DBA_/.test(o)) return 'SYS.' + o;
  return o;
}
export const grantLine = (obj, user = ACCOUNT) => `GRANT SELECT ON ${grantTarget(obj)} TO ${user}`;

// ADB's own password rule (and ours): 12-30 characters, an upper-case letter, a lower-case letter and a digit, no double quote,
// not the user name. Returns the problems in words ([] = fine). The password itself is never logged or echoed.
export function passwordProblems(pw, user) {
  const p = String(pw || ''); const out = [];
  if (p.length < 12 || p.length > 30) out.push('12 to 30 characters');
  if (!/[A-Z]/.test(p)) out.push('an upper-case letter');
  if (!/[a-z]/.test(p)) out.push('a lower-case letter');
  if (!/[0-9]/.test(p)) out.push('a digit');
  if (/["'\]\s]/.test(p)) out.push('no quote, ] or space');
  if (user && p.toUpperCase().includes(String(user).toUpperCase())) out.push('not the user name');
  return out;
}

// The script. tables = the log tables DBOps found on this database (REG_DB_LOGTABLES: [{ owner, table }]) — read by Backups / Alert log.
export function accountScript({ dbName, alias, user = ACCOUNT, tables = [] } = {}) {
  const u = cleanUser(user);
  if (isReservedUser(u)) throw Object.assign(new Error(u + ' is a built-in account; pick a name for DBOps\' own account'), { status: 400 });
  const run = (sql, what) => `  run(q'[${sql}]', '${what.replace(/'/g, "''")}');`;
  const lines = [
    `-- DBOps monitoring account for ${dbName || 'this ATP database'}${alias ? ' (service ' + alias + ')' : ''}`,
    '-- Run it ONCE as ADMIN: Database Actions > SQL, paste, "Run Script" (F5). Or SQL Developer / SQLcl as ADMIN.',
    `-- It creates the profile ${PROFILE} and the user ${u}, who can log in and READ the dictionary views DBOps shows. Nothing else:`,
    '-- no table, no write, no DBA role. DBOps never asks for or uses the ADMIN password.',
    '-- Each line reports "ok" or "not" in the output; a "not" line does not stop the rest. Run it again at any time (it is safe).',
    '-- The password is in the two IDENTIFIED BY lines below (between the double quotes). DBOps fills in the one it generated for you.',
    'SET SERVEROUTPUT ON',
    'DECLARE',
    '  n NUMBER;',
    '  PROCEDURE run(p_sql VARCHAR2, p_what VARCHAR2) IS',
    '  BEGIN',
    "    EXECUTE IMMEDIATE p_sql; DBMS_OUTPUT.PUT_LINE('ok    ' || p_what);",
    '  EXCEPTION WHEN OTHERS THEN',
    "    DBMS_OUTPUT.PUT_LINE('not   ' || p_what || ' -- ' || SQLERRM);",
    '  END;',
    'BEGIN',
    `  SELECT COUNT(*) INTO n FROM dba_profiles WHERE profile = '${PROFILE}';`,
    `  IF n = 0 THEN`,
    run(`CREATE PROFILE ${PROFILE} LIMIT ${GRANTS.profile_limits}`, 'profile ' + PROFILE),
    '  END IF;',
    `  SELECT COUNT(*) INTO n FROM dba_users WHERE username = '${u}';`,
    '  IF n = 0 THEN',
    run(`CREATE USER ${u} IDENTIFIED BY "${PASSWORD_TOKEN}" PROFILE ${PROFILE}`, 'user ' + u),
    '  ELSE',
    run(`ALTER USER ${u} IDENTIFIED BY "${PASSWORD_TOKEN}" ACCOUNT UNLOCK PROFILE ${PROFILE}`, 'user ' + u + ' (already there: new password, unlocked)'),
    '  END IF;',
    run(`GRANT CREATE SESSION TO ${u}`, 'log in'),
    '  -- one privilege that covers every dictionary view below, when this ATP allows it; the views one by one cover the rest',
    run(`GRANT SELECT ANY DICTIONARY TO ${u}`, 'SELECT ANY DICTIONARY'),
  ];
  const seen = new Set();   // a view listed under two groups is granted once
  for (const g of GRANTS.groups) {
    const fresh = g.objects.filter((o) => !seen.has(o)); if (!fresh.length) continue;
    lines.push(`  -- ${g.label}`);
    for (const o of fresh) { seen.add(o); lines.push(run(grantLine(o, u), o)); }
  }
  const tb = (tables || []).filter((t) => t && NAME_RE.test(String(t.owner || '').toUpperCase()) && NAME_RE.test(String(t.table || '').toUpperCase()));
  if (tb.length) {
    lines.push('  -- your log tables (Backups, Alert log, Downtime tabs)');
    for (const t of tb) { const o = String(t.owner).toUpperCase() + '.' + String(t.table).toUpperCase(); lines.push(run(`GRANT SELECT ON ${o} TO ${u}`, o)); }
  }
  lines.push('END;', '/', '', `-- Then in DBOps: "Use this account" with ${u} and the same password, and "Check grants".`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- the check, summarised
const ALLOWED_PRIVS = new Set(['CREATE SESSION', 'SELECT ANY DICTIONARY']);
const QUIET_ROLES = new Set(['CONNECT', 'SELECT_CATALOG_ROLE']);
const WRITE_RE = /^(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|EXECUTE ANY|GRANT|BECOME|ADMINISTER|AUDIT|FLASHBACK ANY|LOCK ANY|MANAGE|RESTRICTED|UNLIMITED|EXEMPT|DEBUG|ANALYZE ANY|COMMENT ANY|MERGE ANY|SYSDBA|SYSOPER|SET CONTAINER|SELECT ANY TABLE|READ ANY TABLE)/;
const iso = (v) => (v ? new Date(v).toISOString() : null);

export function summarizeCheck(raw, { warnDays = 14, now = new Date() } = {}) {
  if (!raw || !raw.ok) return { ok: false, kind: (raw && raw.kind) || 'other', message: String((raw && raw.message) || 'the check could not run').slice(0, 300) };
  const a = raw.account || {}; const user = String(a.username || '').toUpperCase();
  const byObj = new Map((raw.reads || []).map((r) => [String(r.object).toUpperCase(), r]));
  const groups = GRANTS.groups.map((g) => {
    const missing = g.objects.filter((o) => !(byObj.get(o) || {}).ok);
    return { id: g.id, label: g.label, tabs: g.tabs, total: g.objects.length, ok: g.objects.length - missing.length, missing };
  });
  const tables = (raw.reads || []).filter((r) => !/^(G?V\$|DBA_)/.test(String(r.object).toUpperCase()));
  if (tables.length) groups.push({ id: 'tables', label: 'Your log tables', tabs: ['backups', 'alertlog', 'downtime'], total: tables.length, ok: tables.filter((r) => r.ok).length, missing: tables.filter((r) => !r.ok).map((r) => r.object) });
  const reads = raw.reads || [];
  const missing = [...new Set(groups.flatMap((g) => g.missing))];
  const extraPrivs = (raw.privileges || []).filter((p) => !ALLOWED_PRIVS.has(p) && WRITE_RE.test(p));
  const extraRoles = (raw.roles || []).filter((r) => !QUIET_ROLES.has(r));
  const isAdmin = user === 'ADMIN';
  const exp = a.expiry_date ? new Date(a.expiry_date + (String(a.expiry_date).endsWith('Z') ? '' : 'Z')) : null;
  const daysLeft = exp && !Number.isNaN(exp.getTime()) ? Math.floor((exp - now) / DAY) : null;
  const status = String(a.account_status || 'OPEN').toUpperCase();
  let verdict;
  if (/LOCKED|EXPIRED/.test(status) && !/GRACE/.test(status)) verdict = { tone: 'crit', headline: `${user} is ${status.toLowerCase()}`, why: 'DBOps cannot keep logging in with it. Unlock it or set a new password (the script does both), then "Use this account".' };
  else if (isAdmin) verdict = { tone: 'warn', headline: 'DBOps logs in as ADMIN', why: `Create DBOps' own read-only account with "Show me the script", then "Use this account". ADMIN can change anything; DBOps only needs to read.` };
  else if (extraPrivs.length) verdict = { tone: 'warn', headline: `${user} can do more than read`, why: `It holds ${extraPrivs.slice(0, 4).join(', ')}${extraPrivs.length > 4 ? ' and ' + (extraPrivs.length - 4) + ' more' : ''}. DBOps only needs CREATE SESSION and SELECT on the views below — the dedicated account has exactly that.` };
  else if (daysLeft != null && daysLeft <= warnDays) verdict = { tone: 'warn', headline: `The password of ${user} expires in ${Math.max(0, daysLeft)} day${daysLeft === 1 ? '' : 's'}`, why: 'Set a new one (run the script again with a new password) and "Use this account" with it.' };
  else if (missing.length) verdict = { tone: 'info', headline: `${reads.length - reads.filter((r) => !r.ok).length} of ${reads.length} reads work`, why: `${missing.length} view${missing.length === 1 ? '' : 's'} still need a grant: the tabs that use them stay greyed out. The lines to give ADMIN are below.` };
  else verdict = { tone: 'ok', headline: `${user} reads everything DBOps shows`, why: `${reads.length} of ${reads.length} reads work, and it can do nothing else.` };
  return {
    ok: true, user, isAdmin, service: a.service || null, accountStatus: status, expiryDate: iso(exp), daysLeft,
    readsOk: reads.filter((r) => r.ok).length, readsTotal: reads.length, groups, missing,
    grantLines: missing.map((o) => grantLine(o, isAdmin ? ACCOUNT : user || ACCOUNT)),
    extraPrivs, extraRoles, roles: raw.roles || [], bucket: raw.bucket || null, verdict,
  };
}

// the ATP service tier from an alias: monitoring belongs on LOW (its reads never take CPU from HIGH / MEDIUM / TP users)
export function serviceHint(alias) {
  const m = /_(tpurgent|tp|high|medium|low)$/i.exec(String(alias || ''));
  if (!m || m[1].toLowerCase() === 'low') return null;
  return `DBOps reads through ${alias} (${m[1].toUpperCase()}). Monitoring belongs on the LOW service (…_low): its reads then never take CPU or a concurrency slot from your applications.`;
}

// ---------------------------------------------------------------- the wallet
export function walletState(expiresAt, now = new Date()) {
  if (!expiresAt) return { days: null, tone: 'none', text: 'Expiry not known (the wallet has no README date or certificate DBOps can read)' };
  const at = new Date(String(expiresAt).endsWith('Z') || /[+-]\d\d:\d\d$/.test(String(expiresAt)) ? expiresAt : expiresAt + 'Z');
  if (Number.isNaN(at.getTime())) return { days: null, tone: 'none', text: 'Expiry not known' };
  const days = Math.floor((at - now) / DAY);
  if (days < 0) return { days, tone: 'crit', text: 'Expired ' + (-days) + ' day' + (days === -1 ? '' : 's') + ' ago — DBOps cannot connect until the wallet is replaced' };
  const tone = days <= 7 ? 'crit' : days <= 30 ? 'warn' : days <= 60 ? 'info' : 'ok';
  return { days, tone, text: days === 0 ? 'Expires today' : 'Expires in ' + days + ' day' + (days === 1 ? '' : 's') };
}

// ---------------------------------------------------------------- alerts (kind atp_access)
// rows: [{ databaseId, dbName, env, username, isAdmin, accountStatus, expiryDate, walletExpiresAt, extraPrivs }]; t: { account_crit_days }
export function accessAlerts(rows, { warnDays = 14, critDays = 3, now = new Date() } = {}) {
  const out = [];
  for (const r of rows || []) {
    const id = Number(r.databaseId); const base = { source: r.dbName, host: 'Oracle ATP (cloud)', env: r.env || null, db_id: id, kind: 'atp_access', since: null };
    const w = walletState(r.walletExpiresAt, now);
    if (w.days != null && w.tone !== 'ok') {
      out.push({ ...base, key: 'atp_access:db:' + id + ':wallet', sev: w.tone === 'info' ? 'info' : w.tone,
        msg: w.days < 0 ? 'ATP wallet has expired — replace it (ATP node › DBOps access › Wallet)' : `ATP wallet expires in ${w.days} day${w.days === 1 ? '' : 's'} — download a new one from the OCI console and replace it in DBOps` });
    }
    const u = String(r.username || '').toUpperCase(); if (!u) continue;
    const st = String(r.accountStatus || 'OPEN').toUpperCase();
    if (/LOCKED|EXPIRED/.test(st) && !/GRACE/.test(st)) out.push({ ...base, key: 'atp_access:db:' + id + ':status', sev: 'crit', msg: `DBOps account ${u} on this ATP is ${st.toLowerCase()}` });
    else if (r.expiryDate) {
      const days = Math.floor((new Date(r.expiryDate) - now) / DAY);
      if (days <= warnDays) out.push({ ...base, key: 'atp_access:db:' + id + ':password', sev: days <= critDays ? 'crit' : 'warn', msg: `Password of DBOps account ${u} on this ATP expires in ${Math.max(0, days)} day${days === 1 ? '' : 's'}` });
    }
    if (Number(r.isAdmin) === 1 || u === 'ADMIN') out.push({ ...base, key: 'atp_access:db:' + id + ':admin', sev: 'warn', msg: 'DBOps reaches this ATP as ADMIN — create its own read-only account (ATP node › DBOps access › Show me the script)' });
    else if (r.extraPrivs) out.push({ ...base, key: 'atp_access:db:' + id + ':extra', sev: 'info', msg: `DBOps account ${u} on this ATP can do more than read (${String(r.extraPrivs).slice(0, 120)})` });
  }
  return out;
}
