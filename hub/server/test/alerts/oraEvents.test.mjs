// Unit tests for lib/oraEvents.js, the outage-review hint (lib/alertWorkflow.js), the corruption family (lib/alertPlan.js), the
// "Database errors" category (lib/notifyMessage.js) and dbops_maint.py's validation (lib/maintenance.js). Batch 78.
// Run: node --test test/alerts/oraEvents.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLASS_B_KINDS, classOfKind, cleanGroups, cleanHint, cleanRules, corruptionAlert, eventKey, eventMsg, hintApplies, hintWords, planEvents, sevOfCode } from '../../lib/oraEvents.js';
import { outageReview } from '../../lib/alertWorkflow.js';
import { KIND_FAMILY, plan } from '../../lib/alertPlan.js';
import { CATEGORIES, categoryOf } from '../../lib/notifyMessage.js';
import { validateCommand } from '../../lib/maintenance.js';

test('severity per code: real trouble is critical, other ORA- warn, TNS / UDE / EXP are info', () => {
  assert.equal(sevOfCode('ORA-00600'), 'crit'); assert.equal(sevOfCode('ORA-01578'), 'crit'); assert.equal(sevOfCode('ORA-00257'), 'crit');
  assert.equal(sevOfCode('ORA-01555'), 'warn'); assert.equal(sevOfCode('TNS-12535'), 'info'); assert.equal(sevOfCode('EXP-00056'), 'info');
});
test('the agent groups are cleaned: odd codes, counts, times and PDB names are dropped', () => {
  const g = cleanGroups([{ code: 'ora-01555', n: 3, first: '2026-12-03T04:30:00Z', last: 'yesterday', line: 'ORA-01555: snapshot too old', pdb: 'apppdb' },
    { code: 'ORA-01555; DROP', n: 1 }, { code: 'ORA-1', n: 0 }, { code: 'ORA-00060', n: 2.5 }, null, 'x']);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0], { code: 'ORA-01555', n: 3, first: '2026-12-03T04:30:00Z', last: null, line: 'ORA-01555: snapshot too old', context: null, pdb: 'APPPDB' });
  assert.deepEqual(cleanGroups('nope'), []);
});
test('one open event per database and code: a new one is inserted, a repeat adds to its count and keeps the worst severity', () => {
  const now = new Date('2026-12-03T06:00:00Z');
  const groups = cleanGroups([{ code: 'ORA-01555', n: 2, first: '2026-12-03T04:30:00Z', last: '2026-12-03T04:36:00Z', line: 'ORA-01555: snapshot too old: rollback segment 9' },
    { code: 'ORA-00600', n: 1, first: '2026-12-03T05:00:00Z', last: '2026-12-03T05:00:00Z', line: 'ORA-00600: internal error code, arguments: [kcbz]', context: 'ORA-06512: at line 1' }]);
  const open = new Map([[eventKey(7, 'ORA-01555'), { id: 41, occurrences: 5, first_seen: '2026-12-03T01:00:00Z', sev: 'warn' }]]);
  const p = planEvents(7, groups, open, now);
  assert.equal(p.touch.length, 1); assert.equal(p.insert.length, 1);
  assert.equal(p.touch[0].id, 41); assert.equal(p.touch[0].add, 2); assert.match(p.touch[0].msg, /^ORA-01555 × 7 in the alert log: snapshot too old/);
  assert.equal(p.insert[0].key, 'ora_error:db:7:ORA-00600'); assert.equal(p.insert[0].sev, 'crit'); assert.equal(p.insert[0].kind, 'ora_error');
  assert.match(p.insert[0].text, /^1 × ORA-00600: internal error code, arguments: \[kcbz\] \| ORA-06512: at line 1$/);
  assert.doesNotMatch(p.insert[0].msg, /×/);   // one occurrence: no count
});
test('eventMsg names the PDB and the time span', () => {
  const g = { code: 'ORA-01652', line: 'APPPDB(3):ORA-01652: unable to extend temp segment', pdb: 'APPPDB' };
  const a = new Date(2026, 11, 3, 10, 0), b = new Date(2026, 11, 3, 10, 7);
  assert.equal(eventMsg(g, 3, a, b), 'ORA-01652 × 3 in the alert log (APPPDB): unable to extend temp segment — 03-12 10:00–10:07');
});
test('stop hints: cleaned, matched to the outage, worded', () => {
  assert.equal(cleanHint({ kind: 'oops' }), null);
  const h = cleanHint({ kind: 'clean', mode: 'immediate', at: '2026-12-03T03:01:00Z', started: 'later', evidence: 'Shutting down instance (immediate)', complete: true });
  assert.deepEqual({ ...h, evidence: undefined }, { kind: 'clean', mode: 'immediate', at: '2026-12-03T03:01:00Z', started: null, evidence: undefined, complete: true });
  assert.equal(hintApplies(h, '2026-12-03T03:05:00Z'), true);                         // shutdown began 4 min before it was seen down
  assert.equal(hintApplies(h, '2026-12-03T05:00:00Z'), false);                        // an older stop says nothing about this outage
  assert.equal(hintApplies(h, '2026-12-03T03:05:00Z', '2026-12-03T02:00:00Z'), false); // ...nor one after it ended
  const w = hintWords(h);
  assert.equal(w.planned, true); assert.equal(w.cause, 'planned_work'); assert.match(w.short, /^shut down cleanly \(SHUTDOWN IMMEDIATE at \d\d:\d\d\)$/); assert.match(w.review, /probably planned, please confirm/);
  assert.match(hintWords({ kind: 'crash', at: null, evidence: 'ORA-00600 → Instance terminated by PMON' }).review, /^Crash: ORA-00600 → Instance terminated by PMON — unplanned\.$/);
  assert.equal(hintWords({ kind: 'abort' }).planned, null);
  assert.match(hintWords({ kind: 'reboot', at: '2026-12-03T03:01:00Z' }).short, /server restarted without a database shutdown/);
  assert.match(hintWords({ kind: 'unknown' }).review, /Nothing in the alert log/);
});
test('the outage review carries the hint (and a suggested cause)', () => {
  const row = { kind: 'db_down', entity_type: 'DATABASE', entity_id: 7, id: 99, first_seen: new Date(2026, 11, 3, 3, 2).toISOString(), source: 'APPDB3', env: 'PROD' };
  const rv = outageReview(row, new Date(2026, 11, 3, 3, 7), hintWords({ kind: 'clean', mode: 'immediate', at: new Date(2026, 11, 3, 3, 1).toISOString() }));
  assert.equal(rv.msg, 'Unplanned outage 03-12 03:02–03:07 (5 min) — Clean shutdown (SHUTDOWN IMMEDIATE at 03:01) — probably planned, please confirm.');
  assert.equal(rv.cause_hint, 'planned_work');
  assert.match(outageReview(row, new Date(2026, 11, 3, 3, 7)).msg, /please review: what caused it\?$/);   // without a hint: as before
});
test('block corruption: a critical condition alert while blocks are corrupt; nothing when 0 or unknown', () => {
  const a = corruptionAlert({ db_id: 7, name: 'APPDB3', env: 'PROD', host: 'db3', ranges: 2, blocks: 5, files: 1 });
  assert.equal(a.kind, 'block_corruption'); assert.equal(a.sev, 'crit'); assert.equal(a.key, 'block_corruption:db:7');
  assert.match(a.msg, /^5 corrupt blocks in 1 datafile \(2 ranges/);
  assert.equal(corruptionAlert({ db_id: 7, blocks: 0 }), null); assert.equal(corruptionAlert({ db_id: 7, blocks: null }), null);
  assert.equal(KIND_FAMILY.block_corruption, 'corruption');
  const open = [{ id: 1, key: 'block_corruption:db:7', kind: 'block_corruption', entity_type: 'DATABASE', entity_id: 7, peak_sev: 'crit' }];
  assert.deepEqual(plan({ open, recent: [], live: [], evaluated: new Set(['db']), known: { DATABASE: new Set([7]) } }).held, [1]);       // not read: held, never resolved
  assert.deepEqual(plan({ open, recent: [], live: [], evaluated: new Set(['db', 'corruption']), known: { DATABASE: new Set([7]) } }).clearing, [1]);   // read and gone: clears
});
test('events and reviews are class B; the new category routes them', () => {
  assert.equal(classOfKind('ora_error'), 'B'); assert.equal(classOfKind('outage_review'), 'B'); assert.equal(classOfKind('db_down'), 'A'); assert.ok(CLASS_B_KINDS.has('ora_error'));
  assert.equal(categoryOf('ora_error'), 'errors'); assert.equal(categoryOf('block_corruption'), 'errors'); assert.ok(CATEGORIES.some(([k]) => k === 'errors'));
  const open = [{ id: 5, key: 'ora_error:db:7:ORA-01555', kind: 'ora_error', entity_type: 'DATABASE', entity_id: 7 }];
  assert.deepEqual(plan({ open, recent: [], live: [], evaluated: new Set(['db']), known: { DATABASE: new Set([7]) } }).held, [5]);   // the lifecycle never closes an event
});
test('the ignore-list copy is cleaned', () => {
  assert.deepEqual(cleanRules([{ srno: '3', code: 'ORA-12012', role: 'primary', enabled: true, info: 'job noise' }, { code: 'TNS-12535', role: 'weird', enabled: 'Y' }, { role: 'COMMON' }]),
    [{ srno: 3, code: 'ORA-12012', role: 'PRIMARY', enabled: true, info: 'job noise' }, { srno: null, code: 'TNS-12535', role: 'COMMON', enabled: false, info: null }]);
});
test('dbops_maint.py requests are validated on the hub too', () => {
  assert.deepEqual(validateCommand({ action: 'start', scope: 'database', db: 'APPDB3', minutes: 120, reason: '  OS patch ', by: 'oracle@db3;rm' }),
    { ok: true, action: 'start', scope: 'DATABASE', db: 'APPDB3', minutes: 120, reason: 'OS patch', by: 'oracle@db3rm' });
  assert.equal(validateCommand({ action: 'start', scope: 'DATABASE', db: 'APPDB3', minutes: 2, reason: 'x patch' }).ok, false);
  assert.equal(validateCommand({ action: 'start', scope: 'DATABASE', db: 'APPDB3', minutes: 60, reason: 'ok' }).ok, false);
  assert.equal(validateCommand({ action: 'start', scope: 'DATABASE', db: "x' OR 1=1", minutes: 60, reason: 'patch' }).ok, false);
  assert.equal(validateCommand({ action: 'stop' }).ok, false);
  assert.deepEqual(validateCommand({ action: 'status' }), { ok: true, action: 'status', scope: null, db: null, minutes: null, reason: null, by: 'unknown' });
  assert.equal(validateCommand({ action: 'drop' }).ok, false);
});
