// services/oraIgnoreEditor.js — Batch 78b (feature plan D13): the ORA ignore-list editor pop-up (Alert log tab → "ORA ignore list").
//   GET  /api/ora-ignore                 every database the caller may see: its own table, DBOps' copy of its rules, whether it can be
//                                        written, and the "All databases" compare rows                                  (view.details)
//   POST /api/ora-ignore/apply           { changes | source_id, database_ids, prod_confirm } -> a run that writes each chosen database's
//                                        OWN table through its agent, one database after another                        (run.actions)
//   GET  /api/ora-ignore/apply/:run      the run's progress: a result per database                                       (view.details)
// The table stays the one source of truth: nothing is kept in DBOps except its copy (CUR_ORA_IGNORE), refreshed from what the agent
// read back after writing. Each write is an ordinary WRITE job (ACT_RUN_LOG: who, what, where, when, the output), so it is audited
// like every other action; the request itself is in the audit trail too (routes/oraIgnore.js). PROD needs the typed confirmation.
import { getPool } from '../db/pool.js';
import { envScoped, triggerAction } from './agentBus.js';
import * as actRepo from '../db/repositories/act.js';
import * as evtRepo from '../db/repositories/evt.js';
import { cleanRules } from '../lib/oraEvents.js';
import { applyChanges, compareRules, diffToMatch, encodeChanges, prodWord, summarize, validateChanges, writable } from '../lib/oraIgnore.js';
import { sleep } from '../lib/util.js';

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));
const RUNS = new Map();                 // run id -> run (in memory: a run only matters while the pop-up shows it)
const RUN_KEEP_MS = 6 * 3600 * 1000;
let runSeq = 0;

function view(d) {
  const w = writable(d);
  return { id: d.id, name: d.name, env: d.env, host: d.host, own_table: d.ownTable, rules: d.rules, count: d.count, read_error: d.error, read_at: d.readAt,
    rules_from: d.rulesFrom, role: d.role, open_mode: d.openMode, editable: w.ok, why_not: w.why };
}

async function visibleDatabases(conn, user) {
  let rows;
  try { rows = await evtRepo.ignoreOverview(conn); } catch (e) { if (notMigrated(e)) throw bad('migration 053 is not applied yet', 409); throw e; }
  return rows.filter((d) => envScoped(user, d.env)).map(view);
}

export async function ignoreOverview(user) {
  const conn = await (await getPool()).getConnection();
  try {
    const dbs = await visibleDatabases(conn, user);
    return { databases: dbs, compare: compareRules(dbs.map((d) => ({ id: d.id, name: d.name, rules: d.rules }))) };
  } finally { conn.release(); }
}

// The agent's output: its last line is JSON { ok, rules, applied, before, after } (scripts/ora_ignore_write.py)
export function parseWriteOutput(raw) {
  const s = String(raw || ''); const cut = s.indexOf('\n[error] ');
  const lines = (cut >= 0 ? s.slice(0, cut) : s).trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) { try { const o = JSON.parse(lines[i]); if (o && typeof o === 'object') return o; } catch (_) { /* next */ } }
  return null;
}
const errText = (raw) => { const s = String(raw || ''); const i = s.indexOf('[error] '); return (i >= 0 ? s.slice(i + 8) : s).replace(/\s+/g, ' ').trim().slice(0, 300) || 'the agent reported a failure'; };

// One database: queue the write (waiting while another write runs on the same server), then wait for its end.
async function writeOne(item, user, deps) {
  const { trigger = triggerAction, wait = sleep, pool = getPool, now = Date.now } = deps || {};
  let job = null; const queueBy = now() + 90000;
  while (!job) {
    try { job = await trigger({ databaseId: item.id, actionName: 'ora_ignore_write', parameters: { changes: encodeChanges(item.changes) } }, user); }
    catch (e) {
      if (e.status === 409 && /already in progress/.test(String(e.message)) && now() < queueBy) { item.status = 'waiting'; await wait(3000); continue; }
      throw e;
    }
  }
  item.status = 'running'; item.job_id = job.job_id;
  const until = now() + 150000;
  while (now() < until) {
    const c = await (await pool()).getConnection();
    let row; try { row = await actRepo.jobStatus(c, job.job_id); } finally { c.release(); }
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row.status)) return row;
    await wait(1200);
  }
  return { status: 'TIMED_OUT', output: '\n[error] the agent did not finish within 150 s (the job is still in Jobs; it may yet complete)' };
}

// Runs the items one after another (never two writes at once on one server; the order is the order shown).
export async function runItems(run, user, deps) {
  const { pool = getPool } = deps || {};
  for (const item of run.items) {
    if (item.status !== 'queued') continue;
    try {
      const row = await writeOne(item, user, deps);
      const out = parseWriteOutput(row.output);
      if (row.status === 'COMPLETED' && out && out.ok) {
        item.status = 'done'; item.applied = out.applied != null ? Number(out.applied) : null;
        item.rules_after = cleanRules(out.rules);
        try {   // refresh DBOps' copy right away (the agent re-reads every 10 min anyway)
          const c = await (await pool()).getConnection();
          try { await evtRepo.saveIgnoreCopy(c, item.id, item.owner, item.table, item.rules_after, null); await c.commit(); } finally { c.release(); }
        } catch (e) { item.note = 'written; the DBOps copy refreshes within 10 minutes'; }
      } else { item.status = 'failed'; item.error = errText(row.output); }
    } catch (e) { item.status = 'failed'; item.error = String(e.message || e).slice(0, 300); }
  }
  run.finished = true; run.finished_at = new Date().toISOString();
}

// POST /api/ora-ignore/apply
//   body = { changes: [...], database_ids: [..], prod_confirm }   the same changes on every chosen database
//        | { source_id, database_ids: [..], prod_confirm }        "Make the same as <source>": each target gets its own changes
export async function startApply(body, user, deps) {
  const b = body || {};
  const ids = [...new Set((Array.isArray(b.database_ids) ? b.database_ids : []).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) throw bad('choose at least one database');
  if (ids.length > 100) throw bad('at most 100 databases at once');
  const { pool = getPool, start = (run) => { runItems(run, user, deps).catch(() => {}); } } = deps || {};
  const conn = await (await pool()).getConnection();
  let dbs;
  try { dbs = await visibleDatabases(conn, user); } finally { conn.release(); }
  const byId = new Map(dbs.map((d) => [d.id, d]));
  let source = null, common = null;
  if (b.source_id != null) {
    source = byId.get(Number(b.source_id));
    if (!source) throw bad('unknown source database', 404);
    if (!Array.isArray(source.rules)) throw bad('DBOps has not read ' + source.name + "'s list yet", 409);
  } else common = validateChanges(b.changes);
  const targets = ids.map((id) => {
    const d = byId.get(id);
    if (!d) throw bad('unknown database ' + id + ' (or not in your environments)', 404);
    if (!d.editable) throw bad(d.name + ': ' + d.why_not, 409);
    if (source && d.id === source.id) throw bad('the source cannot also be a target');
    return d;
  });
  const word = prodWord(targets);
  if (word && String(b.prod_confirm || '').trim().toUpperCase() !== word.toUpperCase()) throw bad('PRODUCTION: type ' + word + ' to confirm', 428);
  const items = targets.map((d) => {
    const changes = source ? diffToMatch(source.rules, d.rules || []) : common;
    const own = String(d.own_table || '.').split('.');
    const sm = summarize(changes, d.rules);
    // nothing to write when DBOps' copy already matches (a database whose list was never read is written: its copy is unknown)
    const write = changes.length > 0 && (!Array.isArray(d.rules) || sm.n > 0);
    return { id: d.id, name: d.name, env: d.env, owner: own[0], table: own.slice(1).join('.'), changes, summary: sm.text,
      preview: applyChanges(d.rules || [], changes), status: write ? 'queued' : 'same' };
  });
  for (const it of items) if (it.changes.length) encodeChanges(it.changes);   // too long -> 400 now, not half-way
  const now = Date.now();
  for (const [k, r] of RUNS) if (now - r.t > RUN_KEEP_MS) RUNS.delete(k);
  const id = 'r' + now.toString(36) + (++runSeq);
  const run = { id, t: now, started_at: new Date(now).toISOString(), by: user.username || user.email || null, user_id: user.userId != null ? user.userId : user.id,
    source: source ? { id: source.id, name: source.name } : null, items, finished: false };
  RUNS.set(id, run);
  start(run);
  return publicRun(run);
}
export function publicRun(run) {
  return { id: run.id, started_at: run.started_at, by: run.by, source: run.source, finished: run.finished, finished_at: run.finished_at || null,
    items: run.items.map((x) => ({ id: x.id, name: x.name, env: x.env, status: x.status, summary: x.summary, changes: x.changes.length, applied: x.applied != null ? x.applied : null,
      error: x.error || null, note: x.note || null, job_id: x.job_id || null, rules_after: x.rules_after || null })) };
}
export function getRun(runId, user) {
  const run = RUNS.get(String(runId));
  if (!run) throw bad('unknown run (runs are kept for 6 hours)', 404);
  const uid = user.userId != null ? user.userId : user.id;
  if (run.user_id !== uid && !(user.perms || []).includes('view.audit')) throw bad('not your run', 403);
  return publicRun(run);
}
export const _runs = RUNS;   // tests
