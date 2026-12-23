// lib/bucketParser.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// ATP Object Storage path parser, backup sets and coverage (unit-tested: test_parser).

// Pure helpers (no React, no DOM). Unit-tested by tests/test_parser.mjs, which imports this module.
export const BK_SCHED = ['Daily', 'Weekly', 'Halfyearly', 'Yearly'];
export const BK_INTERVAL_D = { Daily: 1, Weekly: 7, Halfyearly: 183, Yearly: 366 };   // normal gap between two runs of a schedule
export const BK_GRACE_D = { Daily: 1, Weekly: 2, Halfyearly: 30, Yearly: 45 };       // lateness allowed before the newest run counts as stale
export const BK_TYPES = { full_dump: 'DataPump full', nodata: 'DataPump no-data', additional: 'DataPump additional', rman_full: 'RMAN full', rman_incr: 'RMAN incremental', trace: 'RMAN trace', config: 'Config files', other: 'Other' };
export const BK_DATAPUMP = new Set(['full_dump', 'nodata', 'additional']);
export const BK_AUX = new Set(['trace', 'config']);
export const BK_MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export const BK_PIECE_EXT = /\.(dmp|tar\.gz|tgz|gz|zip)$/i;
export function _bkIso(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d)); if (t.getUTCMonth() !== m - 1) return null;     // rejects 31_02_2026
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
// "21_11_2026" (top folder) -> "2026-11-21"
export function bkDateDmy(s) { const m = /(?:^|_)(\d{1,2})_(\d{1,2})_(\d{4})(?=$|_)/.exec(String(s || '')); return m ? _bkIso(m[3], m[2], m[1]) : null; }
// "Nov212026" (2nd folder / leaf) -> "2026-11-21"; the first valid MonDDYYYY in the string wins
export function bkDateMon(s) {
  const re = /([A-Za-z]{3})(\d{1,2})(\d{4})/g; const str = String(s || ''); let m;
  while ((m = re.exec(str))) { const mo = BK_MON[m[1].toLowerCase()]; const iso = mo ? _bkIso(m[3], mo, m[2]) : null; if (iso) return iso; }
  return null;
}
export function bkType(s) {
  const t = String(s || '').toLowerCase();
  if (t.includes('rmantrace')) return 'trace';
  if (t.includes('config_files')) return 'config';
  if (t.includes('full_dump')) return 'full_dump';
  if (t.includes('nodata')) return 'nodata';
  if (t.includes('additional')) return 'additional';
  if (t.includes('rman')) return /incr/.test(t) ? 'rman_incr' : 'rman_full';
  return null;
}
// parseBucketPath(objectName, bucket) -> { schedule, db, date (YYYY-MM-DD), type, kind (piece|log|config|extra|folder|other), set, setKey, folder, file }
export function parseBucketPath(name, bucket = null) {
  const raw = String(name || ''); const isFolder = raw.endsWith('/');
  const segs = raw.split('/').filter(Boolean); const file = segs.length ? segs[segs.length - 1] : raw;
  const out = { name: raw, bucket, file, isFolder, schedule: null, db: null, date: null, type: 'other', kind: isFolder ? 'folder' : 'other', set: null, setKey: null, folder: null };
  const m1 = segs.length ? /^(daily|weekly|halfyearly|yearly)_([a-z0-9]+)_(\d{1,2}_\d{1,2}_\d{4})$/i.exec(segs[0]) : null;
  if (!m1) {                                       // not a scheduled run: ATP_POC/, oci_upload*, fas_*, FAS_LOG* -> one "Other" group per top folder
    out.folder = segs.length > 1 ? segs[0] : '(bucket root)';
    out.setKey = isFolder ? null : 'other|' + (bucket || '') + '|' + out.folder;
    return out;
  }
  out.schedule = BK_SCHED.find((x) => x.toLowerCase() === m1[1].toLowerCase());
  out.db = m1[2].toLowerCase();
  const d1 = bkDateDmy(m1[3]);
  if (isFolder) { out.folder = segs.slice(0, 2).join('/'); out.date = (segs[1] && bkDateMon(segs[1])) || d1; out.type = (segs[1] && bkType(segs[1])) || 'other'; return out; }
  if (segs.length >= 3) {                          // the normal case: <schedule folder>/<run folder>/<file>
    out.folder = segs[0] + '/' + segs[1];
    out.type = bkType(segs[1]) || bkType(file) || 'other';
    out.date = bkDateMon(segs[1]) || bkDateMon(file) || d1;
    out.setKey = 'run|' + (bucket || '') + '|' + out.folder;
  } else {                                         // a file directly under the schedule folder: its own set per type
    out.folder = segs[0];
    out.type = bkType(file) || 'other';
    out.date = bkDateMon(file) || d1;
    out.setKey = 'run|' + (bucket || '') + '|' + out.folder + '|' + out.type;
  }
  const lf = file.toLowerCase();
  if (lf.endsWith('.log')) out.kind = 'log';
  else if (lf.includes('config_files')) out.kind = 'config';
  else {
    const n = /_(\d{1,3})\.(dmp|tar\.gz|tgz|gz|zip)$/i.exec(file);
    if (n) { out.kind = 'piece'; out.set = Number(n[1]); }
    else if (BK_PIECE_EXT.test(file)) out.kind = 'piece';
    else out.kind = 'extra';                       // ATP-native RMAN .BAK pieces, control files (ctl<DB>_c-…), anything else in the run
  }
  return out;
}
export const bkWhen = (s) => s.latest || (s.date ? s.date + ' 00:00:00' : '');
export function bkAgeDays(s, now) { const w = bkWhen(s); if (!w) return null; const t = new Date(w.replace(' ', 'T')).getTime(); return Number.isFinite(t) ? Math.max(0, (now - t) / 86400000) : null; }
export const BK_KIND_ORDER = { piece: 0, extra: 1, config: 2, log: 3, other: 4 };
// groupIntoSets(objects [{name, bytes, created, modified, bucket}], now) -> sets, newest first
export function groupIntoSets(objects, now = Date.now()) {
  const map = new Map();
  for (const o of objects || []) {
    const p = parseBucketPath(o.name, o.bucket);
    if (p.isFolder || !p.setKey) continue;
    let s = map.get(p.setKey);
    if (!s) { s = { key: p.setKey, bucket: p.bucket, folder: p.folder, schedule: p.schedule, db: p.db, type: p.type, date: p.date, files: [], size: 0, latest: null }; map.set(p.setKey, s); }
    const f = { name: o.name, file: p.file, bytes: Number(o.bytes) || 0, created: o.created || null, modified: o.modified || null, kind: p.kind, set: p.set };
    s.files.push(f); s.size += f.bytes;
    if (f.created && (!s.latest || f.created > s.latest)) s.latest = f.created;
    if (!s.date && p.date) s.date = p.date;
  }
  const sets = [...map.values()];
  const hi = (s) => s.files.reduce((m, f) => (f.kind === 'piece' && f.set != null ? Math.max(m, f.set) : m), 0);
  // DataPump splits into a FIXED number of pieces (e.g. _01…_04). Learn the usual count per DB+type from the data, so a run that is
  // missing its LAST piece (_01…_03 only) is still caught. RMAN piece counts grow with the database, so RMAN uses only its own highest number.
  const votes = new Map();
  for (const s of sets) {
    if (!BK_DATAPUMP.has(s.type)) continue; const h = hi(s); if (!h) continue;
    const k = s.db + '|' + s.type; const v = votes.get(k) || new Map(); v.set(h, (v.get(h) || 0) + 1); votes.set(k, v);
  }
  const usual = new Map();
  for (const [k, v] of votes) { let best = 0, n = -1; for (const [h, cnt] of v) if (cnt > n || (cnt === n && h > best)) { best = h; n = cnt; } usual.set(k, best); }
  for (const s of sets) {
    const pieces = s.files.filter((f) => f.kind === 'piece'); const logs = s.files.filter((f) => f.kind === 'log');
    const extras = s.files.filter((f) => f.kind === 'extra' || f.kind === 'config');
    const nums = new Set(pieces.filter((f) => f.set != null).map((f) => f.set));
    const h = hi(s); const learned = BK_DATAPUMP.has(s.type) ? (usual.get(s.db + '|' + s.type) || 0) : 0;
    const expected = h ? Math.max(h, learned) : pieces.length;
    const present = h ? nums.size : pieces.length;
    const missing = []; if (h) for (let i = 1; i <= expected; i++) if (!nums.has(i)) missing.push(i);
    const emptyPieces = pieces.filter((f) => f.bytes === 0).length;
    const emptyLog = logs.some((f) => f.bytes === 0);
    const noLog = BK_DATAPUMP.has(s.type) && logs.length === 0;
    const issues = []; let status;
    if (s.key.startsWith('other|') || BK_AUX.has(s.type) || s.type === 'other') status = 'other';
    else {
      if (!pieces.length && !extras.length) issues.push('no data pieces (log only)');
      if (missing.length) issues.push((missing.length > 1 ? 'missing pieces ' : 'missing piece ') + missing.join(', '));
      if (emptyPieces) issues.push(emptyPieces + (emptyPieces > 1 ? ' pieces are' : ' piece is') + ' 0 bytes');
      if (emptyLog) issues.push('the log is 0 bytes (possible failed or empty run)');
      if (noLog) issues.push('no .log file');
      status = (!pieces.length && !extras.length) || missing.length || emptyPieces ? 'incomplete' : emptyLog ? 'empty_log' : noLog ? 'no_log' : 'complete';
    }
    s.files.sort((a, b) => (BK_KIND_ORDER[a.kind] ?? 9) - (BK_KIND_ORDER[b.kind] ?? 9) || (a.set ?? 999) - (b.set ?? 999) || a.file.localeCompare(b.file));
    Object.assign(s, { pieces: pieces.length, present, expected, missing, logs: logs.length, extras: extras.length, emptyLog, noLog, issues, status, stale: false, newest: false, ageDays: null });
  }
  // Stale = the NEWEST run of an established cadence (db + schedule + type with >= 3 runs) is older than the schedule allows.
  // One-off / discontinued series (a couple of "Additional" runs) are not flagged forever.
  const groups = new Map();
  for (const s of sets) {
    if (s.status === 'other' || !s.schedule) continue;
    const k = s.db + '|' + s.schedule + '|' + s.type; const g = groups.get(k) || { n: 0, top: null };
    g.n++; if (!g.top || bkWhen(s) > bkWhen(g.top)) g.top = s; groups.set(k, g);
  }
  for (const g of groups.values()) {
    const s = g.top; s.newest = true; s.ageDays = bkAgeDays(s, now);
    const limit = BK_INTERVAL_D[s.schedule] + BK_GRACE_D[s.schedule];
    if (g.n >= 3 && s.ageDays != null && s.ageDays > limit) {
      s.stale = true; if (s.status === 'complete') s.status = 'stale';
      s.issues.push('newest ' + s.schedule.toLowerCase() + ' ' + (BK_TYPES[s.type] || s.type) + ' run is ' + Math.floor(s.ageDays) + ' days old (expected every ' + BK_INTERVAL_D[s.schedule] + 'd)');
    }
  }
  return sets.sort((a, b) => (bkWhen(a) < bkWhen(b) ? 1 : bkWhen(a) > bkWhen(b) ? -1 : 0));
}
// Coverage: schedule x DB -> newest scheduled run (any backup type) + a tone from its age.
export function bucketCoverage(sets, now = Date.now()) {
  const dbs = [...new Set(sets.filter((s) => s.schedule && s.status !== 'other').map((s) => s.db))].sort();
  const cells = {};
  for (const sc of BK_SCHED) {
    cells[sc] = {};
    for (const db of dbs) {
      const top = sets.find((s) => s.schedule === sc && s.db === db && s.status !== 'other');   // sets are newest first
      if (!top) { cells[sc][db] = { tone: 'none', set: null, ageDays: null }; continue; }
      const age = bkAgeDays(top, now); const lim = BK_INTERVAL_D[sc] + BK_GRACE_D[sc];
      cells[sc][db] = { set: top, ageDays: age, tone: age == null ? 'none' : age <= lim ? 'ok' : age <= 2 * lim ? 'warn' : 'crit' };
    }
  }
  return { dbs, cells };
}
// CSV of the selected sets' METADATA (names/sizes/dates already on screen). Cells that a spreadsheet would run as a formula are quoted.
export function bucketSetsCsv(sets) {
  const head = ['bucket', 'db', 'type', 'schedule', 'date', 'pieces_present', 'pieces_expected', 'missing_pieces', 'files', 'size_bytes', 'latest_piece_ist', 'status', 'issues', 'folder'];
  const esc = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = sets.map((s) => [s.bucket, s.db, BK_TYPES[s.type] || s.type, s.schedule, s.date, s.present, s.expected, s.missing.join(' '), s.files.length, s.size, s.latest, s.status, s.issues.join('; '), s.folder]);
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}
