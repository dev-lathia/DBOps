// Unit tests for db/repositories/tb.js (Batch 80, team broadcasts). Run: node --test test/repositories/tb.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const tb = await import('../../db/repositories/tb.js');
const SQL = await import('../../db/sql/tb.js');
const T = new Date('2026-12-05T10:00:00Z'); const E = new Date('2026-12-12T10:00:00Z');
const row = (extra = []) => [7, 'axar', '@ravi look', 'IMPORTANT', 1, 'db-12', 'PRODCDB › Backups', 'DATABASE', 12, 'PROD', '@ravi', 0, T, E, ...extra];

test('a broadcast and one row per recipient; the browser\'s view is clipped and typed', async () => {
  const c = fakeConn((sql) => (sql === SQL.INSERT_BROADCAST ? { outBinds: { id: [41] } } : {}));
  const id = await tb.insertBroadcast(c, { sender: 'axar', body: 'b', level: 'IMPORTANT', reply_needed: true, gchat: true, rcpt_spec: '@ravi @ops', template_id: 3,
    view: { id: 'db-12', label: 'L'.repeat(300), entity_type: 'DATABASE', entity_id: '12', environment: 'PROD' } }, ['ravi', 'ops']);
  assert.equal(id, 41);
  const b = c.calls[0].binds;
  assert.equal(b.lvl, 'IMPORTANT'); assert.equal(b.rn, 1); assert.equal(b.gc, 1); assert.equal(b.vlab.length, 200); assert.equal(b.eid, 12); assert.equal(b.days, 7); assert.equal(b.tid, 3);
  assert.deepEqual(c.calls.slice(1).map((x) => x.binds), [{ id: 41, u: 'ravi' }, { id: 41, u: 'ops' }]);
  const plain = fakeConn((sql) => (sql === SQL.INSERT_BROADCAST ? { outBinds: { id: [42] } } : {}));
  await tb.insertBroadcast(plain, { sender: 'axar', body: 'b', level: 'WHATEVER' }, []);
  assert.equal(plain.calls[0].binds.lvl, 'INFO'); assert.equal(plain.calls[0].binds.vid, null); assert.equal(plain.calls[0].binds.tid, null);
});

test('received: the message, its page, and this person\'s Seen / reply; sent: the counts', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_RECEIVED, [row([T, 'on it', T])]], [SQL.SELECT_SENT, [row([5, 3, 1])]]])));
  const [r] = await tb.received(c, 'ravi');
  assert.deepEqual(r.view, { id: 'db-12', label: 'PRODCDB › Backups', entity_type: 'DATABASE', entity_id: 12, environment: 'PROD' });
  assert.equal(r.level, 'IMPORTANT'); assert.equal(r.reply_needed, true); assert.equal(r.reply_text, 'on it'); assert.equal(r.expires_at, E.toISOString());
  assert.deepEqual(c.calls[0].binds, { u: 'ravi', all: 0 });
  const [s] = await tb.sent(c, 'axar', true);
  assert.deepEqual(s.counts, { all: 5, seen: 3, replied: 1 }); assert.deepEqual(c.calls[1].binds, { u: 'axar', all: 1 });
});

test('seen, reply, recipient check, templates', async () => {
  const c = fakeConn((sql) => (sql === SQL.IS_RECIPIENT ? { rows: [[1]] } : sql === SQL.SET_REPLY || sql === SQL.MARK_SEEN ? { rowsAffected: 1 } : {}));
  assert.equal(await tb.isRecipient(c, 7, 'ravi'), true);
  assert.equal(await tb.markSeen(c, 7, 'ravi'), 1);
  assert.equal(await tb.setReply(c, 7, 'ravi', 'r'.repeat(600)), 1); assert.equal(c.calls[2].binds.t.length, 500);
  const t = fakeConn(rowsFor(new Map([[SQL.SELECT_TEMPLATES, [[1, 'FYI', 'For your information', null, 'INFO', 0, 1, 30, 'DBOps', T]]]])));
  assert.deepEqual((await tb.templates(t))[0], { id: 1, name: 'FYI', body: 'For your information', rcpt_spec: '', level: 'INFO', reply_needed: false, gchat: true, sort_no: 30, updated_by: 'DBOps', updated_at: T.toISOString() });
  const ins = fakeConn((sql) => (sql === SQL.INSERT_TEMPLATE ? { outBinds: { id: [9] } } : { rowsAffected: 1 }));
  assert.equal(await tb.insertTemplate(ins, { name: 'X', body: 'b', level: 'IMPORTANT', sort_no: 'x' }, 'ann'), 9);
  assert.equal(ins.calls[0].binds.so, 100); assert.equal(ins.calls[0].binds.spec, null);
  assert.equal(await tb.updateTemplate(ins, 9, { name: 'X', body: 'b' }, 'ann'), 1);
  assert.equal(await tb.deleteTemplate(ins, 9), 1);
});
