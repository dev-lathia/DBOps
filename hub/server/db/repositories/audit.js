// db/repositories/audit.js — the audit trail's own table AUDIT_EVENTS (insert-only, migration 026), plus the dictionary
// check "does ACT_RUN_LOG have CLIENT_IP yet". The job side of the timeline (ACT_RUN_LOG) is in db/repositories/act.js
// once that slice is done; until then audit.js reads it through db/sql/act.js.
// Code reform D3c3 (Batch 53). A repository function takes an open connection, runs its catalogue statement(s), and turns
// rows into plain objects (and objects into binds, cut to the column sizes). It does NOT open, commit or release
// connections, and it does not decide what a missing table means: errors go back to the caller.
// Unit tests: server/test/repositories/audit.test.mjs (node --test).
import * as SQL from '../sql/audit.js';
import * as MISC from '../sql/misc.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);

// Store one event (ev as built by audit.js eventFor). The action, address and browser are cut to their column sizes.
export async function insertEvent(conn, ev) {
  await conn.execute(SQL.RECORD_INSERT_EVENTS,
    { cat: ev.category, act: String(ev.action).slice(0, 64), out: ev.outcome, auid: ev.actorUserId, un: ev.actorName, tt: ev.targetType, tid: ev.targetId,
      tl: ev.targetLabel, d: ev.detail, ip: ev.ip ? String(ev.ip).slice(0, 64) : null, ua: ev.ua ? String(ev.ua).slice(0, 200) : null });
}
// Does ACT_RUN_LOG have the CLIENT_IP column (migration 026)? (Throws when the dictionary cannot be read.)
export async function runLogHasClientIp(conn) {
  const r = await conn.execute(MISC.RUN_LOG_HAS_IP_SELECT);
  return Number(r.rows[0][0]) > 0;
}

// One page of events for the timeline, newest first, as timeline entries (kind 'event').
// args: { before, limit, from, to, f (cleaned filters), cats, q (LIKE pattern) } — see SQL.selectEventsPage.
export async function listEventsPage(conn, args) {
  const ev = SQL.selectEventsPage(args);
  const r = await conn.execute(ev.sql, ev.binds);
  return r.rows.map((x) => ({ key: 'evt-' + x[0], kind: 'event', at: iso(x[1]), category: x[2], action: x[3], outcome: x[4], actorId: x[5] != null ? Number(x[5]) : null,
    actor: x[6], targetType: x[7], targetId: x[8] != null ? Number(x[8]) : null, target: x[9], summary: x[10], ip: x[11], userAgent: x[12], durationMs: null }));
}
// One event with its full detail; null when there is none.
export async function getEvent(conn, id) {
  const r = await conn.execute(SQL.GET_ENTRY_SELECT_EVENTS, { id });
  if (!r.rows.length) return null;
  const x = r.rows[0];
  return { id: Number(x[0]), at: iso(x[1]), category: x[2], action: x[3], outcome: x[4], actorId: x[5], actor: x[6], targetType: x[7], targetId: x[8], target: x[9], detail: x[10], ip: x[11], userAgent: x[12] };
}

// ---- headline numbers (last 24 h)
// [{ category, action, outcome, count }]
export async function eventCountsLastDay(conn) {
  const e = await conn.execute(SQL.SUMMARY_SELECT_EVENTS);
  return e.rows.map(([category, action, outcome, n]) => ({ category, action, outcome, count: Number(n) }));
}
// How many different people did anything (events and jobs).
export async function distinctActorsLastDay(conn) {
  const a = await conn.execute(SQL.SUMMARY_SELECT_EVENTS_2);
  return Number(a.rows[0][0]);
}

// ---- admin views; range = { from?, to? } (ISO or Date), see SQL.rangeWhere
// Distinct people, actions and source addresses: [{ actor, action, ip }]
export async function eventFacets(conn, range) {
  const b = {}; const r = SQL.rangeWhere(range, 'event_at', b);
  const e = await conn.execute(SQL.selectEventFacets(r), b);
  return e.rows.map(([actor, action, ip]) => ({ actor, action, ip }));
}
// What each person did: [{ actor, category, action, outcome, count, lastAt }]
export async function eventPeople(conn, range) {
  const b = {}; const rr = SQL.rangeWhere(range, 'event_at', b);
  const e = await conn.execute(SQL.selectEventPeople(rr), b);
  return e.rows.map(([actor, category, action, outcome, n, at]) => ({ actor, category, action, outcome, count: Number(n), lastAt: iso(at) }));
}
// The source addresses each person used: [{ actor, ip, lastAt }]
export async function eventPeopleIps(conn, range) {
  const b = {}; const rr = SQL.rangeWhere(range, 'event_at', b);
  const l = await conn.execute(SQL.selectEventPeopleIps(rr), b);
  return l.rows.map(([actor, ip, at]) => ({ actor, ip, lastAt: iso(at) }));
}
// Sign-ins per source address (most failures first, 100 at most): [{ ip, ok, failed, accounts, lastAt }]
export async function signinsByIp(conn, range) {
  const b = {}; const rr = SQL.rangeWhere(range, 'event_at', b);
  const ip = await conn.execute(SQL.selectSigninsByIp(rr), b);
  return ip.rows.map((x) => ({ ip: x[0], ok: Number(x[1]), failed: Number(x[2]), accounts: Number(x[3]), lastAt: iso(x[4]) }));
}
// Sign-ins per account (most failures first, 200 at most): [{ actor, ok, failed, ips, lastAt, lastOkAt }]
export async function signinsByUser(conn, range) {
  const b = {}; const rr = SQL.rangeWhere(range, 'event_at', b);
  const us = await conn.execute(SQL.selectSigninsByUser(rr), b);
  return us.rows.map((x) => ({ actor: x[0], ok: Number(x[1]), failed: Number(x[2]), ips: Number(x[3]), lastAt: iso(x[4]), lastOkAt: iso(x[5]) }));
}
