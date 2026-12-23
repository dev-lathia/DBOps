// db/sql/audit.js — SQL catalogue: audit trail. Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: act_run_log, audit_events, sec_users

// audit.js record
export const RECORD_INSERT_EVENTS = `INSERT INTO dbops_admin.audit_events (category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent)
       VALUES (:cat, :act, :out, :auid, :un, :tt, :tid, :tl, :d, :ip, :ua)`;

// audit.js getEntry
export const GET_ENTRY_SELECT_EVENTS = `SELECT id, event_at, category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent FROM dbops_admin.audit_events WHERE id = :id`;

// audit.js summary
export const SUMMARY_SELECT_EVENTS = `SELECT category, action, outcome, COUNT(*) FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 GROUP BY category, action, outcome`;

// audit.js summary
export const SUMMARY_SELECT_EVENTS_2 = `SELECT COUNT(DISTINCT n) FROM (SELECT actor_name n FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 AND actor_name IS NOT NULL
           UNION SELECT u.name FROM dbops_admin.act_run_log j JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id WHERE j.started_at >= SYSTIMESTAMP - 1)`;

// ---- Built at run time (D3c2, Batch 51). Moved from audit.js: each builder makes exactly the text (and binds) the
// call site made before. Builders are lowerCamel; fixed statements above are UPPER.

// The optional time range of the admin views: ` AND <col> >= :fromTs` / ` AND <col> < :toTs`, binds added to b. (Was audit.js rangeBind.)
export const rangeWhere = (opts, col, b) => { let w = ''; if (opts.from) { w += ` AND ${col} >= :fromTs`; b.fromTs = new Date(opts.from); } if (opts.to) { w += ` AND ${col} < :toTs`; b.toTs = new Date(opts.to); } return w; };

// audit.js list — one page of AUDIT_EVENTS with the user's filters. Returns { sql, binds }.
export function selectEventsPage({ before, limit, from, to, f, cats, q }) {
  const b = { before, n: limit + 1 };
  let w = 'event_at < :before';
  if (from) { w += ' AND event_at >= :fromTs'; b.fromTs = from; }
  if (to) { w += ' AND event_at < :toTs'; b.toTs = to; }
  if (f.actor) { w += ' AND LOWER(actor_name) = :actor'; b.actor = f.actor.toLowerCase(); }
  if (f.outcome) { w += ' AND outcome = :outc'; b.outc = f.outcome; }
  if (f.action) { w += ' AND action = :actn'; b.actn = f.action; }
  if (f.ip) { w += ' AND client_ip = :cip'; b.cip = f.ip; }
  if (f.targetType) { w += ' AND target_type = :ttype'; b.ttype = f.targetType; }
  if (f.targetId != null) { w += ' AND target_id = :tid'; b.tid = f.targetId; }
  const ec = cats.filter((c) => c !== 'ACTION');
  if (ec.length) { w += ' AND category IN (' + ec.map((c, i) => { b['c' + i] = c; return ':c' + i; }).join(',') + ')'; }
  if (q) { w += ` AND LOWER(action || ' ' || NVL(target_label, '') || ' ' || NVL(actor_name, '') || ' ' || NVL(detail, '')) LIKE :q ESCAPE '\\'`; b.q = q; }
  return { sql: `SELECT id, event_at, category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent
           FROM dbops_admin.audit_events WHERE ${w} ORDER BY event_at DESC, id DESC FETCH FIRST :n ROWS ONLY`, binds: b };
}

// audit.js facets — distinct people / actions / sources in the range (r = rangeWhere(…, 'event_at', …)).
export const selectEventFacets = (r) => `SELECT DISTINCT actor_name, action, client_ip FROM dbops_admin.audit_events WHERE 1 = 1${r} FETCH FIRST 2000 ROWS ONLY`;

// audit.js people — what each person did in the range; and the source addresses per person.
export const selectEventPeople = (rr) => `SELECT actor_name, category, action, outcome, COUNT(*), MAX(event_at) FROM dbops_admin.audit_events WHERE 1 = 1${rr} GROUP BY actor_name, category, action, outcome`;
export const selectEventPeopleIps = (rr) => `SELECT actor_name, client_ip, MAX(event_at) FROM dbops_admin.audit_events WHERE actor_name IS NOT NULL${rr} GROUP BY actor_name, client_ip`;

// audit.js signins — sign-ins per source address, and per account.
export const selectSigninsByIp = (rr) => `SELECT client_ip, SUM(CASE WHEN action = 'login' THEN 1 ELSE 0 END), SUM(CASE WHEN action = 'login_failed' THEN 1 ELSE 0 END), COUNT(DISTINCT CASE WHEN action = 'login_failed' THEN actor_name END), MAX(event_at)
        FROM dbops_admin.audit_events WHERE category = 'AUTH' AND action IN ('login', 'login_failed')${rr} GROUP BY client_ip ORDER BY 3 DESC, 5 DESC FETCH FIRST 100 ROWS ONLY`;
export const selectSigninsByUser = (rr) => `SELECT actor_name, SUM(CASE WHEN action = 'login' THEN 1 ELSE 0 END), SUM(CASE WHEN action = 'login_failed' THEN 1 ELSE 0 END), COUNT(DISTINCT client_ip), MAX(event_at),
          MAX(CASE WHEN action = 'login' THEN event_at END)
        FROM dbops_admin.audit_events WHERE category = 'AUTH' AND action IN ('login', 'login_failed') AND actor_name IS NOT NULL${rr} GROUP BY actor_name ORDER BY 3 DESC, 5 DESC FETCH FIRST 200 ROWS ONLY`;
