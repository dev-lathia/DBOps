// lib/atpFindings.js — Batch 86 (feature plan 14.5 AT-3): what the ATP's own checks found, kept between reads and raised as alerts.
// A server copy of the web's rules (web/src/lib/atpVerdicts.js: checkFindings + the warn / crit verdicts of a few sections). The two
// are held equal by a parity test (server/test/atp/atpHistory.test.mjs reads the web file). Pure: no database, no clock of its own.
//
// A finding = { id, source (the section id), tone info | warn | crit, title, detail }.
// Only sections that were READ (ok) replace their findings; a section that did not run (waiting for a grant, on request, timed out)
// leaves what was found before as it is.

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const f0 = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
const f1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString('en-US'));
const plural = (n, one, many) => (n === 1 ? one : many || one + 's');
export function rowsOf(sec) {
  if (!sec || !sec.ok || !Array.isArray(sec.rows) || !Array.isArray(sec.columns)) return [];
  return sec.rows.map((r) => Object.fromEntries(sec.columns.map((k, i) => [k, r[i]])));
}

// the sections whose findings are kept (the rest are measures, not findings)
export const FINDING_SECTIONS = ['seq_near_max', 'tables_no_pk', 'reclaim_estimate', 'advisor', 'undo', 'client_errors_sum', 'autotask', 'stats_ops', 'auto_index_exec', 'ts_quota'];

// one read section -> its findings ([] = it found nothing; null = not a findings section or it did not run)
export function findingsOfSection(sec) {
  if (!sec || !FINDING_SECTIONS.includes(sec.id) || !sec.ok) return null;
  const rows = rowsOf(sec); const r = rows[0] || {}; const id = sec.id;
  const one = (tone, title, detail) => [{ id, source: id, tone, title, detail: String(detail || '').slice(0, 1000) }];
  switch (id) {
    case 'seq_near_max':
      return rows.map((x) => { const p = num(x.pct_used) || 0; const cyc = String(x.cycle_flag || '').toUpperCase() === 'Y';
        return { id: 'seq:' + x.sequence_owner + '.' + x.sequence_name, source: id, tone: !cyc && p >= 95 ? 'crit' : 'warn', title: 'Sequence ' + x.sequence_owner + '.' + x.sequence_name + ' is ' + f1(p) + '% used',
          detail: cyc ? 'It cycles: numbers will start again from its minimum.' : 'When it reaches its maximum, inserts that use it fail. Raise MAXVALUE or switch to a bigger key.' }; });
    case 'tables_no_pk':
      return rows.length ? [{ id: 'nopk', source: id, tone: 'info', title: rows.length + (rows.length >= 100 ? '+' : '') + ' ' + plural(rows.length, 'table') + ' without a primary key',
        detail: 'Biggest: ' + rows.slice(0, 3).map((x) => x.owner + '.' + x.table_name).join(', ') + '. Rows cannot be told apart for replication, GoldenGate or safe updates.' }] : [];
    case 'reclaim_estimate': {
      if (!rows.length) return [];
      const gb = rows.reduce((a, x) => a + (num(x.wasted_gb) || 0), 0);
      return [{ id: 'reclaim', source: id, tone: 'info', title: 'About ' + f1(gb) + ' GB could be reclaimed', detail: rows.length + ' ' + plural(rows.length, 'table') + '; biggest ' + rows[0].owner + '.' + rows[0].table_name + ' (' + f1(num(rows[0].wasted_gb)) + ' GB). An estimate from statistics.' }];
    }
    case 'advisor':
      return rows.length ? [{ id: 'advisor', source: id, tone: 'info', title: rows.length + ' Segment Advisor ' + plural(rows.length, 'finding'), detail: String(rows[0].message || '').slice(0, 200) }] : [];
    case 'undo': {
      const e1555 = num(r.ora_01555_count) || 0; const sp = num(r.undo_space_errors) || 0;
      if (sp) return one('crit', f0(sp) + ' undo-space ' + plural(sp, 'error'), 'Transactions failed for lack of undo in the last 24 hours.');
      if (e1555) return one('warn', f0(e1555) + ' × ORA-01555', 'Long queries ran into "snapshot too old" in the last 24 hours.');
      return [];
    }
    case 'client_errors_sum': {
      const n = num(r.errors) || 0; const l = num(r.login_errors) || 0;
      const tone = !n ? null : l >= 20 ? 'crit' : l > 0 || n >= 50 ? 'warn' : null;
      return tone ? one(tone, f0(n) + ' client ' + plural(n, 'error') + (l ? ' · ' + f0(l) + ' failed ' + plural(l, 'login') : ''), 'Last one ' + String(r.last_seen || '—') + '. Workload tab lists them by kind.') : [];
    }
    case 'autotask': {
      const stats = rows.find((x) => /stats/i.test(String(x.client_name || '')));
      return stats && String(stats.status).toUpperCase() !== 'ENABLED' ? one('warn', 'Automatic statistics are off', 'The optimizer works from statistics that are no longer refreshed.') : [];
    }
    case 'stats_ops': {
      const failed = rows.filter((x) => /FAIL/i.test(String(x.status || '')));
      return failed.length ? one('warn', failed.length + ' of the last ' + rows.length + ' statistics runs failed', String(failed[0].started_at || '') + ' ' + String(failed[0].operation || '')) : [];
    }
    case 'auto_index_exec': {
      const bad = rows.find((x) => x.error_message);
      return bad ? one('warn', 'An automatic-indexing run reported an error', String(bad.started_at || '') + ': ' + String(bad.error_message).slice(0, 160)) : [];
    }
    case 'ts_quota': {
      const hi = rows.filter((x) => (num(x.pct_of_max) || 0) >= 85);
      return hi.length ? one('warn', hi.map((x) => x.tablespace_name).join(', ') + ' above 85% of maximum', 'Segments against the tablespace maximum.') : [];
    }
    default: return null;
  }
}

// a whole read (pack answer) -> { sources: [section ids that were read], findings: [...] }
export function findingsFromSections(sections) {
  const sources = []; const findings = [];
  for (const sec of sections || []) {
    const fs = findingsOfSection(sec); if (fs == null) continue;
    sources.push(sec.id); for (const f of fs) findings.push({ ...f, id: String(f.id).slice(0, 200), title: String(f.title).slice(0, 300) });
  }
  return { sources: [...new Set(sources)], findings };
}

// what to write: keep the first_seen of findings that were already there, drop those of the re-read sources that are gone
export function planFindings(existing, read) {
  const have = new Map((existing || []).map((f) => [f.id, f]));
  const srcs = new Set(read.sources || []);
  const upsert = (read.findings || []).map((f) => ({ ...f, isNew: !have.has(f.id) }));
  const keep = new Set(upsert.map((f) => f.id));
  const remove = (existing || []).filter((f) => srcs.has(f.source) && !keep.has(f.id)).map((f) => f.id);
  return { upsert, remove };
}

// findings -> alerts (kind atp_finding). Only warn / crit (info findings stay on the Checks tab). A finding not seen again for
// STALE_H hours is not alerted on (its section has not been read since: the nightly check missed, or the grant was taken away).
export const STALE_H = 48;
export function findingAlerts(rows, dbs, { now = new Date() } = {}) {
  const byId = dbs instanceof Map ? dbs : new Map((dbs || []).map((d) => [Number(d.id), d]));
  const out = [];
  for (const f of rows || []) {
    if (f.tone !== 'warn' && f.tone !== 'crit') continue;
    const d = byId.get(Number(f.databaseId)); if (!d) continue;
    const seen = f.lastSeen ? new Date(f.lastSeen) : null;
    if (!seen || (now - seen) / 3600000 > STALE_H) continue;
    out.push({ key: 'atp_finding:db:' + Number(f.databaseId) + ':' + f.findingId, source: d.name, host: 'Oracle ATP (cloud)', env: d.env || null, db_id: Number(f.databaseId),
      kind: 'atp_finding', sev: f.tone, since: f.firstSeen ? new Date(f.firstSeen).toISOString() : null, msg: f.title + (f.detail ? ' — ' + String(f.detail).slice(0, 200) : '') });
  }
  return out;
}

// the nightly sweep: due when the hub's local hour is in [3, 6) and the last sweep of that database is older than 20 hours
export const SWEEP = { fromHour: 3, toHour: 6, minGapH: 20, packs: [['overview', false], ['autonomous', false], ['storage', true], ['checks', true]] };
export function sweepDue(lastRunAt, now = new Date()) {
  const h = now.getHours(); if (h < SWEEP.fromHour || h >= SWEEP.toHour) return false;
  if (!lastRunAt) return true;
  return (now - new Date(lastRunAt)) / 3600000 >= SWEEP.minGapH;
}
