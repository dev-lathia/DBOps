// Unit tests for db/repositories/audit.js (code reform D3c3, Batch 53). Run: node --test test/repositories/audit.test.mjs
// Each test checks the statement sent, the binds, and how rows become objects. No database is used (test/fakeConn.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
import * as repo from '../../db/repositories/audit.js';
import * as SQL from '../../db/sql/audit.js';
import * as MISC from '../../db/sql/misc.js';

const AT = new Date('2026-11-10T10:00:00Z'), ISO = '2026-11-10T10:00:00.000Z';

test('insertEvent: binds in order, action / ip / browser cut to their column sizes', async () => {
  const c = fakeConn();
  await repo.insertEvent(c, { category: 'AUTH', action: 'a'.repeat(80), outcome: 'OK', actorUserId: 1, actorName: 'ann', targetType: 'USER', targetId: 3,
    targetLabel: 'bob', detail: '{"x":1}', ip: '9'.repeat(70), ua: 'u'.repeat(250) });
  assert.equal(c.calls[0].sql, SQL.RECORD_INSERT_EVENTS);
  assert.deepEqual(c.calls[0].binds, { cat: 'AUTH', act: 'a'.repeat(64), out: 'OK', auid: 1, un: 'ann', tt: 'USER', tid: 3, tl: 'bob', d: '{"x":1}', ip: '9'.repeat(64), ua: 'u'.repeat(200) });
  const c2 = fakeConn();
  await repo.insertEvent(c2, { category: 'OTHER', action: 42, outcome: 'FAILED', actorUserId: null, actorName: null, targetType: null, targetId: null, targetLabel: null, detail: null, ip: '', ua: undefined });
  assert.deepEqual(c2.calls[0].binds, { cat: 'OTHER', act: '42', out: 'FAILED', auid: null, un: null, tt: null, tid: null, tl: null, d: null, ip: null, ua: null });
  assert.equal(c.calls.length, 1, 'the repository never commits');
});
test('runLogHasClientIp: count > 0; no row throws (the caller treats that as "no")', async () => {
  assert.equal(await repo.runLogHasClientIp(fakeConn(rowsFor(new Map([[MISC.RUN_LOG_HAS_IP_SELECT, [[1]]]])))), true);
  assert.equal(await repo.runLogHasClientIp(fakeConn(rowsFor(new Map([[MISC.RUN_LOG_HAS_IP_SELECT, [['0']]]])))), false);
  await assert.rejects(repo.runLogHasClientIp(fakeConn()), TypeError);
});
test('listEventsPage: the page builder\'s text and binds; rows become timeline entries', async () => {
  const args = { before: new Date('2026-11-20T00:00:00Z'), limit: 2, from: null, to: null, f: { actor: 'Ann' }, cats: ['AUTH', 'ACTION'], q: null };
  const c = fakeConn(() => ({ rows: [[41, AT, 'AUTH', 'login', 'OK', '1', 'ann', 'USER', '3', 'bob', 'd', '10.0.0.9', 'UA'], [42, null, 'AUTH', 'login', 'FAILED', null, null, null, null, null, null, null, null]] }));
  const out = await repo.listEventsPage(c, args);
  const want = SQL.selectEventsPage(args);
  assert.equal(c.calls[0].sql, want.sql); assert.deepEqual(c.calls[0].binds, want.binds);
  assert.deepEqual(c.calls[0].binds, { before: args.before, n: 3, actor: 'ann', c0: 'AUTH' });
  assert.deepEqual(out, [
    { key: 'evt-41', kind: 'event', at: ISO, category: 'AUTH', action: 'login', outcome: 'OK', actorId: 1, actor: 'ann', targetType: 'USER', targetId: 3, target: 'bob', summary: 'd', ip: '10.0.0.9', userAgent: 'UA', durationMs: null },
    { key: 'evt-42', kind: 'event', at: null, category: 'AUTH', action: 'login', outcome: 'FAILED', actorId: null, actor: null, targetType: null, targetId: null, target: null, summary: null, ip: null, userAgent: null, durationMs: null }]);
});
test('getEvent: one row mapped (ids kept as stored), none -> null', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.GET_ENTRY_SELECT_EVENTS, [['41', AT, 'USER', 'update_user', 'OK', 1, 'ann', 'USER', 3, 'bob', '{}', '10.0.0.9', 'UA']]]])));
  assert.deepEqual(await repo.getEvent(c, 41), { id: 41, at: ISO, category: 'USER', action: 'update_user', outcome: 'OK', actorId: 1, actor: 'ann', targetType: 'USER', targetId: 3, target: 'bob', detail: '{}', ip: '10.0.0.9', userAgent: 'UA' });
  assert.deepEqual(c.calls[0].binds, { id: 41 });
  assert.equal(await repo.getEvent(fakeConn(), 9), null);
});
test('eventCountsLastDay and distinctActorsLastDay', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SUMMARY_SELECT_EVENTS, [['AUTH', 'login', 'OK', '5']]], [SQL.SUMMARY_SELECT_EVENTS_2, [['4']]]])));
  assert.deepEqual(await repo.eventCountsLastDay(c), [{ category: 'AUTH', action: 'login', outcome: 'OK', count: 5 }]);
  assert.equal(await repo.distinctActorsLastDay(c), 4);
});
test('the range: no range, from only, from and to (binds as Dates)', async () => {
  for (const [range, frag, binds] of [[{}, '', {}], [{ from: '2026-11-01T00:00:00Z' }, ' AND event_at >= :fromTs', { fromTs: new Date('2026-11-01T00:00:00Z') }],
    [{ from: '2026-11-01T00:00:00Z', to: '2026-11-20T00:00:00Z' }, ' AND event_at >= :fromTs AND event_at < :toTs', { fromTs: new Date('2026-11-01T00:00:00Z'), toTs: new Date('2026-11-20T00:00:00Z') }]]) {
    const c = fakeConn();
    await repo.eventFacets(c, range);
    assert.equal(c.calls[0].sql, SQL.selectEventFacets(frag)); assert.deepEqual(c.calls[0].binds, binds);
  }
});
test('eventFacets / eventPeople / eventPeopleIps map their rows', async () => {
  const c = fakeConn((sql) => ({ rows: sql.startsWith('SELECT DISTINCT') ? [['ann', 'login', '10.0.0.9']]
    : sql.startsWith('SELECT actor_name, category') ? [['ann', 'AUTH', 'login', 'OK', '3', AT], [null, 'AGENT', 'enroll', 'FAILED', 1, null]] : [['ann', '10.0.0.9', AT]] }));
  assert.deepEqual(await repo.eventFacets(c, {}), [{ actor: 'ann', action: 'login', ip: '10.0.0.9' }]);
  assert.deepEqual(await repo.eventPeople(c, {}), [{ actor: 'ann', category: 'AUTH', action: 'login', outcome: 'OK', count: 3, lastAt: ISO }, { actor: null, category: 'AGENT', action: 'enroll', outcome: 'FAILED', count: 1, lastAt: null }]);
  assert.deepEqual(await repo.eventPeopleIps(c, {}), [{ actor: 'ann', ip: '10.0.0.9', lastAt: ISO }]);
  assert.equal(c.calls[1].sql, SQL.selectEventPeople('')); assert.equal(c.calls[2].sql, SQL.selectEventPeopleIps(''));
});
test('signinsByIp / signinsByUser: numbers and times', async () => {
  const c = fakeConn((sql) => ({ rows: sql.startsWith('SELECT client_ip') ? [['10.0.0.9', '3', '5', '2', AT]] : [['ann', 3, '1', 2, AT, null]] }));
  assert.deepEqual(await repo.signinsByIp(c, { to: '2026-11-20T00:00:00Z' }), [{ ip: '10.0.0.9', ok: 3, failed: 5, accounts: 2, lastAt: ISO }]);
  assert.equal(c.calls[0].sql, SQL.selectSigninsByIp(' AND event_at < :toTs'));
  assert.deepEqual(await repo.signinsByUser(c, {}), [{ actor: 'ann', ok: 3, failed: 1, ips: 2, lastAt: ISO, lastOkAt: null }]);
});
test('errors (a missing table) go back to the caller', async () => {
  const c = fakeConn(() => { throw new Error('ORA-00942: table or view does not exist'); });
  for (const f of [() => repo.insertEvent(c, { action: 'x' }), () => repo.listEventsPage(c, { before: new Date(), limit: 1, f: {}, cats: [] }), () => repo.eventPeople(c, {}), () => repo.signinsByIp(c, {})])
    await assert.rejects(f(), /ORA-00942/);
});
