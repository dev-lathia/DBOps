// lib/infraTree.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// The sidebar's environment -> server -> CDB -> PDB tree (unit-tested: test_infra).
import { ENV_META, ENV_ORDER, isCdbMode } from './constants';
import { dbHealth, serverHealth, worstOf } from './health';

// Pure helpers (no React). Unit-tested by tests/test_infra.mjs, which imports this module.
export function buildServerNodes(servers, fleet) {
  const fd = (fleet && fleet.databases) || [], fs = (fleet && fleet.servers) || [];
  const dbById = Object.fromEntries(fd.map((d) => [d.id, d])), srvById = Object.fromEntries(fs.map((x) => [x.id, x]));
  const have = !!fleet;
  return (servers || []).map((s) => {
    const dbs = (s.databases || []).map((db) => {
      const h = have ? dbHealth(dbById[db.id]) : 'unknown';
      // PDBs come from the SAME discovery list as the PDBs tab / counts / header (fleet.pdb_list = CUR_PDB_STATUS);
      // the registry list is only the fallback before the first discovery.
      const fl = dbById[db.id] && dbById[db.id].pdb_list;
      const src = fl ? fl.filter((x) => x.registered_id != null).map((x) => ({ id: x.registered_id, name: x.name, open_mode: x.open_mode, restricted: x.restricted })) : (db.pdbs || []).map((x) => ({ id: x.id, name: x.name }));
      const pdbs = src.map((pdb) => {
        const open = pdb.open_mode == null ? true : String(pdb.open_mode).toUpperCase().startsWith('READ');
        const st = h === 'crit' ? 'crit' : h === 'unknown' ? 'unknown' : (!open || pdb.restricted === 'YES') ? 'warn' : 'ok';
        return { id: `pdb-${pdb.id}`, label: pdb.name, kind: 'pdb', status: st, note: !open ? String(pdb.open_mode || '').toLowerCase() : pdb.restricted === 'YES' ? 'restricted' : '' };
      });
      const isCdb = db.dbType !== 'ATP' && (isCdbMode(db.cdbMode) || pdbs.length > 0);
      return { id: `db-${db.id}`, label: db.name, kind: 'database', status: h, isCdb, atp: db.dbType === 'ATP', role: db.role || '', children: pdbs };
    });
    const cloud = s.connectionMethod === 'hub_direct';
    const sh = have ? serverHealth(srvById[s.id]) : 'unknown';
    const utils = cloud ? [{ id: `bucket-${s.id}`, label: 'Bucket', kind: 'bucket' }] : [{ id: `cron-${s.id}`, label: 'Cron jobs', kind: 'cron' }];
    const lbl = s.agentStatus === 'PENDING' ? `${s.hostname} · waiting` : (s.setupDone === false ? `${s.agentHostname || s.hostname} · new` : s.hostname);
    const status = cloud ? worstOf(dbs.map((d) => d.status)) : (sh === 'ok' && dbs.some((d) => d.status === 'crit') ? 'warn' : sh);
    const issues = dbs.reduce((n, d) => n + (d.status === 'crit' || d.status === 'warn' ? 1 : 0) + d.children.filter((p) => p.status === 'crit' || p.status === 'warn').length, 0);
    return { id: `srv-${s.id}`, label: cloud ? s.hostname : lbl, kind: 'server', cloud, env: String(s.environment || '').toUpperCase(), status, issues, dbs, utils };
  });
}
export function buildInfra(servers, fleet) {
  const nodes = buildServerNodes(servers, fleet);
  const by = new Map();
  for (const n of nodes) { const e = ENV_ORDER.includes(n.env) ? n.env : 'OTHER'; if (!by.has(e)) by.set(e, []); by.get(e).push(n); }
  const keys = [...ENV_ORDER, ...(by.has('OTHER') ? ['OTHER'] : [])];
  return keys.map((e) => {
    const list = by.get(e) || [];
    const status = list.length ? worstOf(list.map((s) => s.status)) : 'none';
    return { id: `env-${e}`, env: e, label: ENV_META[e].label, color: ENV_META[e].color, status, servers: list, issues: list.filter((s) => s.status === 'crit' || s.status === 'warn').length };
  });
}
// id -> list of ancestor container ids (env, server, CDB) — used to open the path to whatever is selected
export function infraAncestors(envs) {
  const m = new Map();
  for (const e of envs) for (const s of e.servers) {
    m.set(s.id, [e.id]);
    for (const u of s.utils) m.set(u.id, [e.id, s.id]);
    for (const d of s.dbs) { m.set(d.id, [e.id, s.id]); for (const p of d.children) m.set(p.id, [e.id, s.id, d.id]); }
  }
  return m;
}
// search keeps the hierarchy: a matching container keeps ALL its contents; otherwise only matching descendants (and their parents) stay
export function filterInfra(envs, q) {
  const qq = String(q || '').trim().toLowerCase(); if (!qq) return envs;
  const hit = (x) => String(x || '').toLowerCase().includes(qq);
  const out = [];
  for (const e of envs) {
    if (hit(e.label) || hit(e.env)) { if (e.servers.length) out.push(e); continue; }
    const servers = [];
    for (const s of e.servers) {
      if (hit(s.label)) { servers.push(s); continue; }
      const dbs = s.dbs.map((d) => (hit(d.label) ? d : { ...d, children: d.children.filter((p) => hit(p.label)) })).filter((d) => hit(d.label) || d.children.length);
      const utils = s.utils.filter((u) => hit(u.label));
      if (dbs.length || utils.length) servers.push({ ...s, dbs, utils });
    }
    if (servers.length) out.push({ ...e, servers, base: e });   // base: the badge keeps counting the whole environment
  }
  return out;
}
