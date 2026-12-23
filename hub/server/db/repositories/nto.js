// db/repositories/nto.js — external notifications (migration 052, Batch 76). Takes an open connection; never commits or releases.
// Unit tests: server/test/repositories/nto.test.mjs.
import oracledb from 'oracledb';
import * as SQL from '../sql/nto.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const outId = () => ({ dir: oracledb.BIND_OUT, type: oracledb.NUMBER });

export async function settings(conn) {
  const out = {}; for (const [k, v, by, at] of (await conn.execute(SQL.SELECT_SETTINGS)).rows) out[k] = { value: v == null ? '' : String(v), updated_by: by || null, updated_at: iso(at) };
  return out;
}
export async function setSetting(conn, k, v, user) { await conn.execute(SQL.MERGE_SETTING, { k, v: clip(v, 500), u: clip(user, 100), k2: k, v2: clip(v, 500), u2: clip(user, 100) }); }

const destOf = (r) => ({ id: Number(r[0]), dtype: r[1], name: r[2], masked: r[3] || '', header_name: r[4] || null, active: Number(r[5]) === 1,
  created_by: r[6] || null, created_at: iso(r[7]), updated_by: r[8] || null, updated_at: iso(r[9]) });
export async function destinations(conn) { return (await conn.execute(SQL.SELECT_DESTINATIONS)).rows.map(destOf); }
export async function insertDest(conn, d, user) {
  const r = await conn.execute(SQL.INSERT_DESTINATION, { t: d.dtype, n: clip(d.name, 100), m: clip(d.masked, 200), h: d.header_name || null, a: d.active === 0 ? 0 : 1, u: clip(user, 100), id: outId() });
  return Number(r.outBinds.id[0]);
}
export async function updateDest(conn, id, d, user) {
  return (await conn.execute(SQL.UPDATE_DESTINATION, { n: d.name == null ? null : clip(d.name, 100), m: d.masked == null ? null : clip(d.masked, 200), h: d.header_name || null,
    a: d.active == null ? null : (d.active ? 1 : 0), u: clip(user, 100), id })).rowsAffected || 0;
}
export async function deleteDest(conn, id) { await conn.execute(SQL.DELETE_DEST_MEMBERS, { id }); return (await conn.execute(SQL.DELETE_DESTINATION, { id })).rowsAffected || 0; }

export async function groups(conn) {
  const gs = (await conn.execute(SQL.SELECT_GROUPS)).rows.map((r) => ({ id: Number(r[0]), name: r[1], note: r[2] || '', created_by: r[3] || null, created_at: iso(r[4]),
    updated_by: r[5] || null, updated_at: iso(r[6]), members: [] }));
  const byId = new Map(gs.map((g) => [g.id, g]));
  for (const [gid, t, e, d] of (await conn.execute(SQL.SELECT_MEMBERS)).rows) { const g = byId.get(Number(gid)); if (g) g.members.push({ member_type: t, email: e || null, dest_id: d == null ? null : Number(d) }); }
  return gs;
}
async function setMembers(conn, id, g) {
  await conn.execute(SQL.DELETE_GROUP_MEMBERS, { id });
  for (const e of g.emails) await conn.execute(SQL.INSERT_MEMBER, { g: id, t: 'EMAIL', e: clip(e, 254), d: null });
  for (const d of g.dest_ids) await conn.execute(SQL.INSERT_MEMBER, { g: id, t: 'DEST', e: null, d });
}
export async function insertGroup(conn, g, user) {
  const r = await conn.execute(SQL.INSERT_GROUP, { n: clip(g.name, 100), note: clip(g.note, 300), u: clip(user, 100), id: outId() });
  const id = Number(r.outBinds.id[0]); await setMembers(conn, id, g); return id;
}
export async function updateGroup(conn, id, g, user) {
  const n = (await conn.execute(SQL.UPDATE_GROUP, { n: clip(g.name, 100), note: clip(g.note, 300), u: clip(user, 100), id })).rowsAffected || 0;
  if (n) await setMembers(conn, id, g); return n;
}
export async function rulesUsingGroup(conn, id) { return Number((await conn.execute(SQL.COUNT_RULES_FOR_GROUP, { id })).rows[0][0]); }
export async function deleteGroup(conn, id) { await conn.execute(SQL.DELETE_GROUP_MEMBERS, { id }); return (await conn.execute(SQL.DELETE_GROUP, { id })).rowsAffected || 0; }

const ruleOf = (r) => ({ id: Number(r[0]), position: Number(r[1]), name: r[2], active: Number(r[3]) === 1, environments: r[4] || 'ANY', min_sev: r[5], categories: r[6] || 'ANY',
  group_ids: String(r[7] || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0), via: r[8] || '', on_raise: Number(r[9]) === 1, on_worse: Number(r[10]) === 1, on_resolve: Number(r[11]) === 1,
  remind_min: Number(r[12] || 0), remind_max: Number(r[13] || 0), created_by: r[14] || null, created_at: iso(r[15]), updated_by: r[16] || null, updated_at: iso(r[17]) });
export async function rules(conn) { return (await conn.execute(SQL.SELECT_RULES)).rows.map(ruleOf); }
const ruleBinds = (v, user) => ({ p: v.position, n: clip(v.name, 100), a: v.active, env: v.environments, sev: v.min_sev, cat: v.categories, g: v.group_ids.join(','), via: v.via,
  r1: v.on_raise, r2: v.on_worse, r3: v.on_resolve, rm: v.remind_min, rx: v.remind_max, u: clip(user, 100) });
export async function insertRule(conn, v, user) { const r = await conn.execute(SQL.INSERT_RULE, { ...ruleBinds(v, user), id: outId() }); return Number(r.outBinds.id[0]); }
export async function updateRule(conn, id, v, user) { return (await conn.execute(SQL.UPDATE_RULE, { ...ruleBinds(v, user), id })).rowsAffected || 0; }
export async function deleteRule(conn, id) { return (await conn.execute(SQL.DELETE_RULE, { id })).rowsAffected || 0; }

export async function states(conn) {
  const m = new Map();
  for (const [id, sev, rs, rv, ro, rm, ls] of (await conn.execute(SQL.SELECT_STATE)).rows)
    m.set(Number(id), { sent_sev: sev || null, raised_sent: Number(rs) || 0, resolved_sent: Number(rv) || 0, reopen_seen: Number(ro) || 0, reminders: Number(rm) || 0, last_sent_at: iso(ls) });
  return m;
}
export async function stateCount(conn) { return Number((await conn.execute(SQL.COUNT_STATE)).rows[0][0]); }
export async function saveState(conn, p) {
  const b = { id: p.alert_id, sev: p.sent_sev, rs: p.raised_sent ? 1 : 0, rv: p.resolved_sent ? 1 : 0, ro: Number(p.reopen_seen) || 0, rm: Number(p.reminders) || 0, ls: p.last_sent_at ? new Date(p.last_sent_at) : null };
  await conn.execute(SQL.MERGE_STATE, { ...b, id2: b.id, sev2: b.sev, rs2: b.rs, rv2: b.rv, ro2: b.ro, rm2: b.rm, ls2: b.ls });
}
export async function keepOpenState(conn) { return (await conn.execute(SQL.KEEP_OPEN_STATE)).rowsAffected || 0; }

export async function logDelivery(conn, d) {
  await conn.execute(SQL.INSERT_DELIVERY, { ev: clip(d.event, 10), aid: d.alert_id ?? null, rid: d.rule_id ?? null, ch: d.channel, did: d.dest_id ?? null,
    tg: clip(d.target, 400), st: d.ok ? 'SENT' : 'FAILED', er: d.ok ? null : clip(d.error, 500), ti: clip(d.title, 300) });
}
export async function deliveries(conn, days, status) {
  const st = status === 'SENT' || status === 'FAILED' ? status : null;
  return (await conn.execute(SQL.SELECT_DELIVERIES, { d: days, st, st2: st })).rows.map((r) => ({ id: Number(r[0]), sent_at: iso(r[1]), event: r[2], alert_id: r[3] == null ? null : Number(r[3]),
    rule_id: r[4] == null ? null : Number(r[4]), channel: r[5], dest_id: r[6] == null ? null : Number(r[6]), target: r[7] || '', status: r[8], error: r[9] || null, title: r[10] || '' }));
}
export async function lastResults(conn) {
  return (await conn.execute(SQL.LAST_RESULTS)).rows.map(([ch, did, st, er, at]) => ({ channel: ch, dest_id: did == null ? null : Number(did), status: st, error: er || null, sent_at: iso(at) }));
}
