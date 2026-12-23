// lib/atpVerdicts.js — Batch 84 (feature plan §14.5 AT-1, AT-2): an ATP read section (from GET /api/atp/pack) becomes an ANSWER.
// Each section gets a verdict { tone, headline, why } — tone ok | warn | crit | info | none (none = nothing to judge: waiting for a
// grant, runs on request, empty). The Overview tab's tiles, the service hints and the Checks findings are built here too.
// Pure (no React), unit-tested by web/test/atp.test.mjs. Thresholds are deliberately few and written out in the "why" line.

export const ATP_TABS = [['overview', 'Overview'], ['compute', 'Compute'], ['workload', 'Workload'], ['storage', 'Storage'], ['autonomous', 'Autonomous'], ['checks', 'Checks']];

// a section's rows as objects ({column: value}); [] when it did not run
export function rowsOf(sec) {
  if (!sec || !sec.ok || !Array.isArray(sec.rows) || !Array.isArray(sec.columns)) return [];
  return sec.rows.map((r) => Object.fromEntries(sec.columns.map((k, i) => [k, r[i]])));
}
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const f0 = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
const f1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString('en-US'));
const plural = (n, one, many) => (n === 1 ? one : many || one + 's');

// what an error number means, in plain words (client errors on ATP)
export const ORA_TEXT = {
  1005: 'empty password', 1017: 'wrong user name or password', 28000: 'account locked', 28001: 'password expired', 12506: 'refused by the access list (ACL)',
  12505: 'unknown service', 12514: 'unknown service', 29024: 'certificate check failed (wallet)', 12170: 'connect timed out', 3113: 'connection dropped',
  3135: 'connection lost', 1013: 'cancelled by the user', 942: 'table or view does not exist', 1555: 'snapshot too old', 4031: 'out of shared memory',
  1652: 'TEMP could not grow', 4036: 'PGA limit reached', 20: 'too many processes', 18: 'too many sessions',
};
export function oraText(n) { const k = num(n); return k == null ? '' : ORA_TEXT[k] || ''; }

// an ATP service name ends in its tier: <db>_tpurgent | _tp | _high | _medium | _low
export function serviceTier(name) {
  const m = /_(tpurgent|tp|high|medium|low)(\.|$)/i.exec(String(name || ''));
  return m ? m[1].toUpperCase() : null;
}

const NONE = (headline, why = '') => ({ tone: 'none', headline, why });
function notRun(sec) {
  if (!sec) return NONE('Not read');
  if (sec.kind === 'on_request') return NONE('Runs when you ask', 'It reads the whole dictionary, so it never runs by itself.');
  if (sec.kind === 'privilege') return NONE('Waiting for a grant', 'The DBOps account on this ATP cannot read this view yet; it fills in by itself once granted.');
  if (sec.kind === 'unsupported') return NONE('Not on this version', 'This view or column does not exist on this database version.');
  if (sec.kind === 'timeout') return { tone: 'warn', headline: 'Took too long', why: 'The query was stopped after 30 s. Try again later.' };
  if (sec.kind === 'skipped') return NONE('Skipped this time', 'The time for this read was used up; Refresh to read it.');
  return { tone: 'warn', headline: 'Could not read', why: String(sec.message || '').slice(0, 200) };
}

// ------------------------------------------------------------------------------------------------ one verdict per section
export function verdict(sec, all = []) {
  if (!sec || !sec.ok) return notRun(sec);
  const rows = rowsOf(sec); const r = rows[0] || {};
  switch (sec.id) {
    case 'cpu_now': {
      const u = num(r.cpu_util_pct); const lim = num(r.cpu_limit_pct); const q = num(r.queued) || 0; const cpus = num(r.num_cpus);
      if (u == null) return NONE('No sample yet');
      const ceiling = lim != null && lim > 0 && u >= lim * 0.95;
      const tone = q >= 1 || (ceiling && q > 0) ? 'crit' : u >= 80 || q > 0 ? 'warn' : 'ok';
      const why = (cpus != null ? f0(cpus) + ' ' + plural(cpus, 'CPU') + ' available' : 'CPUs not reported') + (lim != null ? ' · limit ' + f0(lim) + '%' : '')
        + (q > 0 ? ' · ' + f1(q) + ' sessions waiting for CPU' : ' · nothing waits for CPU');
      return { tone, headline: (ceiling ? 'At its ceiling · ' : '') + 'CPU ' + f0(u) + '%', why };
    }
    case 'cpu_hour': {
      if (!rows.length) return NONE(sec.empty || 'No history yet');
      const us = rows.map((x) => num(x.cpu_util_pct)).filter((x) => x != null); const qs = rows.map((x) => num(x.queued) || 0);
      const peak = us.length ? Math.max(...us) : null; const avg = us.length ? us.reduce((a, b) => a + b, 0) / us.length : null;
      const waited = qs.filter((x) => x > 0).length;
      const tone = waited >= 5 ? 'crit' : waited > 0 || (peak != null && peak >= 90) ? 'warn' : 'ok';
      return { tone, headline: 'Peak ' + f0(peak) + '% · average ' + f0(avg) + '%', why: waited ? 'Sessions waited for CPU in ' + waited + ' of the last ' + rows.length + ' minutes.' : 'No minute in the last hour had sessions waiting for CPU.' };
    }
    case 'cpu_day': {
      if (!rows.length) return NONE(sec.empty || 'No AWR history yet');
      const peak = Math.max(...rows.map((x) => num(x.peak_cpu_pct) || 0));
      return { tone: peak >= 90 ? 'warn' : 'ok', headline: 'Highest hour peaked at ' + f0(peak) + '%', why: rows.length + ' hours of AWR history.' };
    }
    case 'storage': {
      const used = num(r.used_gb); const lim = num(r.limit_gb);
      if (used == null) return NONE('Not reported');
      if (!lim) return { tone: 'info', headline: f1(used) + ' GB used', why: 'No storage limit is reported to SQL (see the OCI console).' };
      const pct = (used / lim) * 100;
      return { tone: pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : 'ok', headline: f0(pct) + '% of the storage limit', why: f1(used) + ' GB used of ' + f1(lim) + ' GB. Dumps left in DATA_PUMP_DIR count too.' };
    }
    case 'services': {
      if (!rows.length) return { tone: 'ok', headline: 'No user sessions', why: '' };
      const tot = rows.reduce((a, x) => a + (num(x.sessions) || 0), 0); const act = rows.reduce((a, x) => a + (num(x.active) || 0), 0); const q = rows.reduce((a, x) => a + (num(x.queued) || 0), 0);
      const hints = serviceHints(rows, rowsOf(all.find((s) => s.id === 'programs')));
      return { tone: q > 0 ? 'warn' : hints.length ? 'info' : 'ok', headline: f0(tot) + ' ' + plural(tot, 'session') + ' · ' + f0(act) + ' active', why: q > 0 ? f0(q) + ' waiting for CPU (Scheduler).' : hints.length ? hints[0].text : 'Every service has room.' };
    }
    case 'programs': {
      if (!rows.length) return { tone: 'ok', headline: 'No user sessions', why: '' };
      const hints = serviceHints([], rows);
      return { tone: hints.length ? 'info' : 'ok', headline: rows.length + ' ' + plural(rows.length, 'program') + ' connected', why: hints.length ? hints[0].text : 'Nothing looks on the wrong service.' };
    }
    case 'client_errors_sum': {
      const n = num(r.errors) || 0; const l = num(r.login_errors) || 0;
      if (!n) return { tone: 'ok', headline: 'No client errors', why: 'In the last 24 hours.' };
      return { tone: l >= 20 ? 'crit' : l > 0 || n >= 50 ? 'warn' : 'info', headline: f0(n) + ' client ' + plural(n, 'error') + (l ? ' · ' + f0(l) + ' failed ' + plural(l, 'login') : ''), why: 'Last one ' + String(r.last_seen || '—') + '. Workload tab lists them by kind.' };
    }
    case 'client_errors': {
      if (!rows.length) return { tone: 'ok', headline: 'No client errors', why: 'In the last 24 hours.' };
      const top = rows[0]; const t = oraText(top.error_number);
      return { tone: 'warn', headline: 'Most often ORA-' + String(top.error_number).padStart(5, '0') + (t ? ' (' + t + ')' : ''), why: f0(num(top.occurrences)) + ' times; ' + rows.length + ' kinds in all.' };
    }
    case 'undo': {
      const e1555 = num(r.ora_01555_count) || 0; const sp = num(r.undo_space_errors) || 0;
      if (sp) return { tone: 'crit', headline: f0(sp) + ' undo-space ' + plural(sp, 'error'), why: 'Transactions failed for lack of undo in the last 24 hours.' };
      if (e1555) return { tone: 'warn', headline: f0(e1555) + ' × ORA-01555', why: 'Long queries ran into "snapshot too old" in the last 24 hours.' };
      return { tone: 'ok', headline: 'No undo errors', why: 'Undo kept about ' + f0(num(r.avg_tuned_retention_min)) + ' min of history.' };
    }
    case 'temp': {
      if (!rows.length) return { tone: 'ok', headline: 'TEMP not in use', why: '' };
      const gb = rows.reduce((a, x) => a + (num(x.temp_used_gb) || 0), 0);
      return { tone: 'info', headline: f1(gb) + ' GB of TEMP in use', why: rows.reduce((a, x) => a + (num(x.sessions) || 0), 0) + ' sessions are sorting or hashing on disk.' };
    }
    case 'auto_index': {
      const mode = String((rows.find((x) => x.parameter_name === 'AUTO_INDEX_MODE') || {}).parameter_value || '').toUpperCase();
      if (!mode) return NONE('Not reported');
      if (mode === 'IMPLEMENT') return { tone: 'ok', headline: 'Creating indexes by itself', why: 'Automatic indexing is on (IMPLEMENT).' };
      if (mode === 'REPORT ONLY') return { tone: 'info', headline: 'Suggesting only', why: 'Automatic indexing finds indexes but leaves them invisible (REPORT ONLY).' };
      return { tone: 'info', headline: 'Off', why: 'Automatic indexing is off.' };
    }
    case 'auto_index_exec': {
      if (!rows.length) return NONE(sec.empty || 'No runs recorded');
      const bad = rows.find((x) => x.error_message);
      return bad ? { tone: 'warn', headline: 'A run reported an error', why: String(bad.started_at || '') + ': ' + String(bad.error_message).slice(0, 160) } : { tone: 'ok', headline: 'Last run ' + String(rows[0].started_at || '—'), why: String(rows[0].status || '').toLowerCase() };
    }
    case 'auto_index_act': {
      if (!rows.length) return { tone: 'info', headline: 'No index changes recorded', why: '' };
      const created = rows.filter((x) => /CREATE/i.test(String(x.command || ''))).length; const dropped = rows.filter((x) => /DROP/i.test(String(x.command || ''))).length;
      return { tone: 'info', headline: created + ' created · ' + dropped + ' dropped', why: 'Among the latest ' + rows.length + ' actions.' };
    }
    case 'autotask': {
      const off = rows.filter((x) => String(x.status || '').toUpperCase() !== 'ENABLED');
      const stats = rows.find((x) => /stats/i.test(String(x.client_name || '')));
      if (stats && String(stats.status).toUpperCase() !== 'ENABLED') return { tone: 'warn', headline: 'Automatic statistics are off', why: 'The optimizer works from statistics that are no longer refreshed.' };
      return { tone: off.length ? 'info' : 'ok', headline: off.length ? off.length + ' of ' + rows.length + ' tasks off' : 'All ' + rows.length + ' tasks on', why: off.map((x) => x.client_name).join(', ') };
    }
    case 'stats_ops': {
      if (!rows.length) return NONE(sec.empty || 'No runs recorded');
      const failed = rows.filter((x) => /FAIL/i.test(String(x.status || '')));
      return failed.length ? { tone: 'warn', headline: failed.length + ' of the last ' + rows.length + ' statistics runs failed', why: String(failed[0].started_at || '') + ' ' + String(failed[0].operation || '') }
        : { tone: 'ok', headline: 'Last run ' + String(rows[0].started_at || '—'), why: String(rows[0].operation || '') };
    }
    case 'rsrc_mgr': {
      const q = rows.filter((x) => (num(x.avg_queued) || 0) > 0);
      return q.length ? { tone: 'warn', headline: q.map((x) => x.consumer_group_name).join(', ') + ' ' + plural(q.length, 'queues', 'queue'), why: 'Statements wait for their group\'s CPU share or concurrency limit.' }
        : { tone: 'ok', headline: 'No group queues', why: rows.length + ' consumer groups.' };
    }
    case 'identity': return { tone: 'info', headline: String(r.version || '—'), why: r.started ? 'Running since ' + r.started : '' };
    case 'limits': case 'memory': return { tone: 'info', headline: rows.length + ' values', why: '' };
    case 'ts_quota': {
      const hi = rows.filter((x) => (num(x.pct_of_max) || 0) >= 85);
      return hi.length ? { tone: 'warn', headline: hi.map((x) => x.tablespace_name).join(', ') + ' above 85% of maximum', why: '' } : { tone: 'ok', headline: 'Every tablespace has room', why: rows.length + ' tablespaces.' };
    }
    default: {
      const fs = checkFindings([sec]);
      if (fs.length) return { tone: fs[0].tone, headline: fs[0].title, why: fs[0].text };
      return rows.length ? { tone: 'info', headline: rows.length + ' rows', why: '' } : { tone: 'ok', headline: sec.empty || 'Nothing found', why: '' };
    }
  }
}

// ------------------------------------------------------------------------------------------------ hints: which service an app should use
// ATP services differ by how many statements may run at once: HIGH 3, MEDIUM about 1.25 × the CPUs, LOW / TP / TPURGENT many.
export function serviceHints(services, programs) {
  const out = [];
  for (const s of services || []) {
    const t = serviceTier(s.service); const act = num(s.active) || 0; const q = num(s.queued) || 0;
    if (t === 'HIGH' && (act > 3 || q > 0)) out.push({ tone: 'warn', service: s.service, text: s.service + ': ' + f0(act) + ' active — HIGH runs at most 3 statements at a time and the rest wait. Short transactions belong on TP.' });
    else if (t === 'MEDIUM' && q > 0) out.push({ tone: 'warn', service: s.service, text: s.service + ': ' + f0(q) + ' waiting — MEDIUM caps how many statements run at once.' });
    else if (t === 'TPURGENT' && (num(s.sessions) || 0) > 20) out.push({ tone: 'info', service: s.service, text: s.service + ' has ' + f0(num(s.sessions)) + ' sessions — TPURGENT is meant for the few most time-critical transactions.' });
  }
  for (const p of programs || []) {
    const t = serviceTier(p.service); const n = num(p.sessions) || 0;
    if ((t === 'HIGH' || t === 'MEDIUM') && n >= 10) out.push({ tone: 'info', service: p.service, program: p.program, text: String(p.program) + ' (' + String(p.username) + ') keeps ' + f0(n) + ' sessions on ' + t + ' — a connection pool of an OLTP application usually belongs on TP.' });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ Checks: findings with a severity
export function checkFindings(sections) {
  const out = [];
  for (const sec of sections || []) {
    const rows = rowsOf(sec); if (!rows.length) continue;
    if (sec.id === 'seq_near_max') {
      for (const x of rows) {
        const p = num(x.pct_used) || 0; const cyc = String(x.cycle_flag || '').toUpperCase() === 'Y';
        out.push({ id: 'seq:' + x.sequence_owner + '.' + x.sequence_name, tone: !cyc && p >= 95 ? 'crit' : 'warn', title: 'Sequence ' + x.sequence_owner + '.' + x.sequence_name + ' is ' + f1(p) + '% used',
          text: cyc ? 'It cycles: numbers will start again from its minimum.' : 'When it reaches its maximum, inserts that use it fail. Raise MAXVALUE or switch to a bigger key.' });
      }
    } else if (sec.id === 'tables_no_pk') {
      out.push({ id: 'nopk', tone: 'info', title: rows.length + (rows.length >= 100 ? '+' : '') + ' ' + plural(rows.length, 'table') + ' without a primary key',
        text: 'Biggest: ' + rows.slice(0, 3).map((x) => x.owner + '.' + x.table_name).join(', ') + '. Rows cannot be told apart for replication, GoldenGate or safe updates.' });
    } else if (sec.id === 'reclaim_estimate') {
      const gb = rows.reduce((a, x) => a + (num(x.wasted_gb) || 0), 0);
      out.push({ id: 'reclaim', tone: 'info', title: 'About ' + f1(gb) + ' GB could be reclaimed', text: rows.length + ' ' + plural(rows.length, 'table') + '; biggest ' + rows[0].owner + '.' + rows[0].table_name + ' (' + f1(num(rows[0].wasted_gb)) + ' GB). An estimate from statistics.' });
    } else if (sec.id === 'advisor') {
      out.push({ id: 'advisor', tone: 'info', title: rows.length + ' Segment Advisor ' + plural(rows.length, 'finding'), text: String(rows[0].message || '').slice(0, 200) });
    }
  }
  const rank = { crit: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

// ------------------------------------------------------------------------------------------------ the Overview tab's tiles
// -> [{ id, label, tone, value, unit, foot, spark? , tab }] in a fixed order; a tile whose section did not run says why
export function overviewTiles(sections) {
  const by = (id) => (sections || []).find((s) => s.id === id);
  const v = (id) => verdict(by(id), sections);
  const r0 = (id) => rowsOf(by(id))[0] || {};
  const hour = rowsOf(by('cpu_hour'));
  const cpu = r0('cpu_now'); const st = r0('storage'); const ce = r0('client_errors_sum'); const un = r0('undo');
  const svc = rowsOf(by('services'));
  const tiles = [
    { id: 'cpu', label: 'CPU', tab: 'compute', v: v('cpu_now'), value: num(cpu.cpu_util_pct) == null ? '—' : f0(num(cpu.cpu_util_pct)), unit: num(cpu.cpu_util_pct) == null ? '' : '%', spark: hour.map((x) => num(x.cpu_util_pct)) },
    { id: 'queued', label: 'Waiting for CPU', tab: 'compute', v: v('cpu_hour'), value: num(cpu.queued) == null ? '—' : f1(num(cpu.queued)), unit: 'now', spark: hour.map((x) => num(x.queued)) },
    { id: 'storage', label: 'Storage', tab: 'storage', v: v('storage'), value: num(st.used_gb) == null ? '—' : num(st.limit_gb) ? f0((num(st.used_gb) / num(st.limit_gb)) * 100) : f1(num(st.used_gb)), unit: num(st.used_gb) == null ? '' : num(st.limit_gb) ? '%' : 'GB', pct: num(st.limit_gb) ? (num(st.used_gb) / num(st.limit_gb)) * 100 : null },
    { id: 'sessions', label: 'Sessions', tab: 'workload', v: v('services'), value: svc.length || by('services') && by('services').ok ? f0(svc.reduce((a, x) => a + (num(x.sessions) || 0), 0)) : '—', unit: '', bars: svc.slice(0, 5).map((x) => ({ label: serviceTier(x.service) || String(x.service), n: num(x.sessions) || 0, q: num(x.queued) || 0 })) },
    { id: 'errors', label: 'Client errors · 24 h', tab: 'workload', v: v('client_errors_sum'), value: num(ce.errors) == null ? '—' : f0(num(ce.errors)), unit: '' },
    { id: 'undo', label: 'Undo · 24 h', tab: 'storage', v: v('undo'), value: num(un.ora_01555_count) == null ? '—' : f0((num(un.ora_01555_count) || 0) + (num(un.undo_space_errors) || 0)), unit: 'errors' },
    { id: 'autoindex', label: 'Automatic indexing', tab: 'autonomous', v: v('auto_index'), value: v('auto_index').headline, unit: '', text: true },
    { id: 'version', label: 'Version', tab: null, v: v('identity'), value: String(r0('identity').version || '—'), unit: '', text: true },
  ];
  return tiles.map((t) => ({ ...t, tone: t.v.tone, foot: t.id === 'autoindex' || t.id === 'version' ? t.v.why : t.v.headline + (t.v.why ? ' — ' + t.v.why : '') }));
}

// the worst tone of a list of verdicts (for a tab's summary line)
export function worstTone(tones) {
  const order = ['crit', 'warn', 'info', 'ok', 'none'];
  return (tones || []).reduce((w, t) => (order.indexOf(t) < order.indexOf(w) ? t : w), 'none');
}
