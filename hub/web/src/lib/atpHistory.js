// lib/atpHistory.js — Batch 86 (feature plan §14.5 AT-3, AT-4, AT-5): what the auto-scaling timeline, the nightly check and the
// node-card spark SAY, as pure functions (no React). The hub sends UTC minutes ('YYYY-MM-DD HH:MI'); everything shown is local time.
// Unit-tested by web/test/atpHistory.test.mjs.

export const RANGES = [['day', '24 h'], ['week', '7 days'], ['month', '30 days']];
export const AUTOSCALE_OPTIONS = [['on', 'On'], ['off', 'Off'], ['unset', 'Not set']];
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const fmt = (v) => (v == null ? '—' : String(r1(v)).replace(/\.0$/, ''));
const p2 = (n) => String(n).padStart(2, '0');
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const utcDate = (t) => (t ? new Date(String(t).replace(' ', 'T') + ':00Z') : null);
// axis label in local time: day -> 14:05, week -> Tue 14:00, month -> 09-12
export function axisLabel(t, range) {
  const d = utcDate(t); if (!d || Number.isNaN(d.getTime())) return '';
  if (range === 'month') return p2(d.getDate()) + '-' + p2(d.getMonth() + 1);
  if (range === 'week') return WD[d.getDay()] + ' ' + p2(d.getHours()) + ':00';
  return p2(d.getHours()) + ':' + p2(d.getMinutes());
}
export function tipLabel(t, range) {
  const d = utcDate(t); if (!d) return '';
  const day = p2(d.getDate()) + '-' + p2(d.getMonth() + 1) + '-' + d.getFullYear();
  const hm = p2(d.getHours()) + ':' + p2(d.getMinutes());
  return range === 'day' ? hm + ' (' + day + ')' : range === 'week' ? WD[d.getDay()] + ' ' + day + ' · ' + hm + ' (hour)' : day + ' · ' + hm + ' (hour)';
}

// the chart's rows: the band between base and ceiling (where auto-scaling works), CPUs in use, the peak, sessions waiting
export function chartRows(points, range) {
  return (points || []).map((p) => ({
    t: p.t, x: axisLabel(p.t, range), tip: tipLabel(p.t, range),
    running: num(p.running), peak: num(p.peak), queued: num(p.queued) || 0,
    base: num(p.base), ceiling: num(p.ceiling), band: num(p.base) != null && num(p.ceiling) != null ? [num(p.base), num(p.ceiling)] : null,
  }));
}
// the y axis top: a little above the ceiling or the highest value, rounded to a whole CPU
export function yTop(rows) {
  const m = Math.max(1, ...(rows || []).flatMap((r) => [r.ceiling, r.peak, r.running].filter((v) => v != null)));
  return Math.ceil(m * 1.08);
}

// what the model means, in one or two sentences (the footnote under the chart)
export function modelNote(model) {
  if (!model || model.how === 'unknown') return 'No CPU count read yet: the first samples come within five minutes of the hub starting.';
  const cc = fmt(model.cpuCount);
  if (model.how === 'no_autoscale') return `Auto-scaling is set off for this ATP: it never uses more than its ${cc} CPUs; sessions wait instead.`;
  if (model.how === 'count_is_base') return `CPU_COUNT (${cc}) is this ATP's base: it has run more sessions on CPU than that, so auto-scaling is at work and may take it up to 3 × = ${fmt(model.ceiling)}.`;
  return `Base about ${fmt(model.base)}, ceiling ${fmt(model.ceiling)}: DBOps takes CPU_COUNT (${cc}) as the ceiling until a minute runs above it (then it is the base). The OCI console shows the real base.`;
}
// the state pill: tone + label (+ a short "now" line)
export function stateLine(view) {
  const s = (view && view.state) || { key: 'unknown', label: 'No sample yet', tone: 'none' };
  const n = view && view.now;
  const now = n && n.running != null ? fmt(n.running) + ' on CPU' + (num(n.queued) > 0.05 ? ' · ' + fmt(n.queued) + ' waiting' : '') : '';
  return { tone: s.tone, label: s.label, now, key: s.key };
}
// the four numbers above the chart
export function headline(view) {
  const s = (view && view.summary) || {}; const m = (view && view.model) || {};
  const hrs = (min) => (min == null ? '—' : min >= 90 ? Math.round(min / 60) + ' h' : min + ' min');
  return [
    { k: 'base', label: m.how === 'no_autoscale' ? 'CPUs' : 'Base', value: fmt(m.base), foot: m.assumed && m.how === 'count_is_ceiling' ? 'assumed' : m.how === 'no_autoscale' ? 'no auto-scaling' : 'CPU_COUNT' },
    { k: 'ceiling', label: m.how === 'no_autoscale' ? 'Limit' : 'Ceiling', value: fmt(m.ceiling), foot: m.how === 'no_autoscale' ? 'same as base' : '3 × base' },
    { k: 'peak', label: 'Peak on CPU', value: fmt(s.peak), foot: 'average ' + fmt(s.avg) },
    { k: 'scaled', label: m.how === 'no_autoscale' ? 'At the limit' : 'Scaled up', value: hrs(m.how === 'no_autoscale' ? s.ceilMin : s.scaledMin), foot: (s.episodes || 0) + ' × at the ceiling', tone: s.episodes ? (s.queuedMin >= 30 ? 'warn' : 'info') : 'ok' },
  ];
}
// "Sampled every 5 min · last 2 min ago" / the error of the last sample
export function sampleLine(view, now = Date.now()) {
  const l = view && view.last_sample; const every = (view && view.sample_every_min) || 5;
  if (!l) return { tone: 'none', text: 'Sampled every ' + every + ' min by the hub (no sample since it started).' };
  const ago = Math.max(0, Math.round((now - new Date(l.at).getTime()) / 60000));
  if (!l.ok) return { tone: 'warn', text: 'The last sample failed ' + ago + ' min ago: ' + String(l.message || '').slice(0, 140) };
  return { tone: 'ok', text: 'Sampled every ' + every + ' min · last ' + (ago < 1 ? 'just now' : ago + ' min ago') + (l.message ? ' · ' + l.message : '') };
}
export function coverageNote(view) {
  const cv = num(view && view.coverage); if (cv == null || cv >= 0.9) return null;
  return cv === 0 ? null : 'History covers ' + Math.round(cv * 100) + '% of this range (the hub keeps samples from when it was running).';
}
export const autoscaleValue = (a) => (a === true ? 'on' : a === false ? 'off' : 'unset');
export const autoscaleBody = (v) => ({ autoscale: v === 'on' ? true : v === 'off' ? false : null });

// storage: used / limit, and when it will be full
export function storageView(st) {
  if (!st || st.used_gb == null) return { pct: null, tone: 'none', headline: 'No storage sample yet', why: '' };
  const pct = st.limit_gb ? (st.used_gb / st.limit_gb) * 100 : null;
  const full = st.fullInDays;
  const tone = pct != null && pct >= 95 ? 'crit' : (pct != null && pct >= 85) || (full != null && full <= 7) ? (full != null && full <= 7 ? 'crit' : 'warn') : full != null && full <= 30 ? 'warn' : 'ok';
  const headline = full != null ? 'Full in about ' + full + ' day' + (full === 1 ? '' : 's') : pct != null ? Math.round(pct) + '% of the limit, no steady growth' : fmt(st.used_gb) + ' GB used';
  const why = fmt(st.used_gb) + ' GB of ' + fmt(st.limit_gb) + ' GB' + (st.perDayGb != null && st.perDayGb > 0 ? ' · growing about ' + fmt(st.perDayGb) + ' GB a day' : '') + (st.temp_gb ? ' · TEMP ' + fmt(st.temp_gb) + ' GB' : '');
  return { pct, tone, headline, why };
}

// the nightly check line: "Checked 6 h ago by DBOps (nightly) · 6 findings" / never / failed parts
export function nightlyLine(view, now = Date.now()) {
  const w = view && view.window; const win = w ? p2(w.from_hour) + ':00–' + p2(w.to_hour) + ':00' : '03:00–06:00';
  const s = view && view.sweep;
  if (!s) return { tone: 'none', text: 'Not checked yet. DBOps checks every ATP each night between ' + win + ' (hub time), or press Check all tabs now.' };
  const h = (now - new Date(s.run_at).getTime()) / 3600000;
  const ago = h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago';
  const who = /nightly/i.test(String(s.run_by || '')) ? 'the nightly check' : String(s.run_by || 'someone');
  return { tone: !s.ok ? 'warn' : h > 30 ? 'warn' : 'ok', text: 'Last checked ' + ago + ' by ' + who + (s.findings != null ? ' · ' + s.findings + ' finding' + (s.findings === 1 ? '' : 's') : '') + (s.message ? ' · ' + s.message : '') + '. Next: tonight ' + win + '.' };
}
// a finding's "since" line
export function sinceLine(f, now = Date.now()) {
  if (!f || !f.first_seen) return '';
  const d = (now - new Date(f.first_seen).getTime()) / 86400000;
  return d < 1 ? 'found today' : 'found ' + Math.round(d) + ' day' + (Math.round(d) === 1 ? '' : 's') + ' ago';
}
export const SOURCE_TAB = { seq_near_max: 'checks', tables_no_pk: 'checks', reclaim_estimate: 'checks', advisor: 'checks', undo: 'storage', ts_quota: 'storage',
  client_errors_sum: 'workload', autotask: 'autonomous', stats_ops: 'autonomous', auto_index_exec: 'autonomous' };

// the node card's 24-hour spark: an SVG path for CPUs in use and the ceiling line, in a w × h box
export function sparkPaths(spark, model, w = 100, h = 28) {
  const pts = (spark || []).map((p, i) => [i, num(p.running)]).filter(([, v]) => v != null);
  if (pts.length < 2) return null;
  const top = Math.max(1, num(model && model.ceiling) || 0, ...pts.map(([, v]) => v)) * 1.05;
  const n = (spark.length - 1) || 1; const y = (v) => (h - 1 - (v / top) * (h - 2)).toFixed(2); const x = (i) => ((i / n) * w).toFixed(2);
  const line = pts.map(([i, v], k) => (k ? 'L' : 'M') + x(i) + ' ' + y(v)).join(' ');
  const ceil = num(model && model.ceiling); const base = num(model && model.base);
  return { line, area: line + ` L ${x(pts[pts.length - 1][0])} ${h} L ${x(pts[0][0])} ${h} Z`, ceilY: ceil != null ? y(ceil) : null, baseY: base != null && model.how !== 'no_autoscale' ? y(base) : null,
    waited: (spark || []).some((p) => num(p.queued) > 0.05) };
}
