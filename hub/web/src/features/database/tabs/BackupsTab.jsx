// features/database/tabs/BackupsTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { _pad2, fmtAgeH, fmtAxis, fmtB, fmtDate, fmtDateTime, fmtDur, fmtNum, fmtSecs } from '../../../lib/format';
import { hexToRgba } from '../../../design/tokens';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { Area, Bar, BarChart, Cell, ComposedChart, Legend, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SectionCard } from '../../../design/components/card';
import { KpiTile, LiveEmpty, LiveErr, LiveSpinner, WarnNote } from '../../../design/components/core';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { DataTable } from '../../../design/components/DataTable';
import { FindingList, LogTableNote, toneCol } from '../shared';
import { groupIntoSets } from '../../../lib/bucketParser';   // Batch 66: ATP bucket check
import { Check, Select } from '../../../design/components/forms';
import { chartData } from '../../../design/components/contextMenu';   // Batch 83: right-click a chart -> Copy the data as CSV

// ---- Backups: recovery point meter (age of the last good DB backup vs the 36 h / 72 h alert thresholds) + 14-day run timeline ----
export function BackupRpo({ c, sm, jobs }) {
  const age = sm.db_ok_h; const scale = 96; const pos = age == null ? null : Math.min(100, (age / scale) * 100);
  const tone = age == null ? 'crit' : age >= 72 ? 'crit' : age >= 36 ? 'warn' : 'ok';
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (13 - i)); const k = d.getFullYear() + '-' + _pad2(d.getMonth() + 1) + '-' + _pad2(d.getDate()); return { k, d, runs: [] }; });
  const byK = Object.fromEntries(days.map((x) => [x.k, x]));
  for (const j of jobs || []) { const k = String(j.start || '').slice(0, 10); if (byK[k]) byK[k].runs.push(j); }
  const maxRuns = Math.max(1, ...days.map((x) => x.runs.length));
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'ok' ? c.hairline : hexToRgba(toneCol(c, tone), 0.45)}`, boxShadow: c.shadow }}>
        <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>Recovery point</span><span className="text-[11px]" style={{ color: c.textTertiary }}>warn 36 h · crit 72 h</span></div>
        <p className="text-[26px] mono font-medium mt-1" style={{ color: toneCol(c, tone) }}>{age == null ? 'no backup' : fmtAgeH(age)}</p>
        <p className="text-xs" style={{ color: c.textTertiary }}>{age == null ? 'No successful database backup in 90 days.' : 'since the last good database backup'}</p>
        <div className="relative mt-4 h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${hexToRgba(c.ok, 0.35)} 0 37.5%, ${hexToRgba(c.warn, 0.35)} 37.5% 75%, ${hexToRgba(c.crit, 0.35)} 75% 100%)` }}>
          {pos != null && <span className="absolute -top-1 h-4 w-1 rounded-full" style={{ left: `calc(${pos}% - 2px)`, backgroundColor: toneCol(c, tone), boxShadow: `0 0 0 2px ${c.surface}`, transition: 'left 700ms cubic-bezier(.2,.8,.2,1)' }} />}
        </div>
        <div className="relative h-3 text-[10px] mono mt-1.5" style={{ color: c.textTertiary }}><span className="absolute left-0">0 h</span><span className="absolute -translate-x-1/2" style={{ left: '37.5%' }}>36 h</span><span className="absolute -translate-x-1/2" style={{ left: '75%' }}>72 h</span><span className="absolute right-0">96 h+</span></div>
      </div>
      <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
        <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>RMAN runs · last 14 days</span><span className="text-[11px]" style={{ color: c.textTertiary }}>one block per job, coloured by result</span></div>
        <div className="flex items-end gap-[3px] mt-3" style={{ height: 64 }}>{days.map((x) => (
          <div key={x.k} className="flex-1 min-w-0 flex flex-col-reverse gap-[2px] h-full" data-tip={`${fmtDate(x.d)} · ${x.runs.length} job${x.runs.length === 1 ? '' : 's'}`}>
            {x.runs.length === 0 ? <span className="rounded-sm" style={{ height: 3, backgroundColor: c.raised }} /> : x.runs.slice(0, 8).map((r, i) => <span key={i} className="rounded-sm" data-tip={`${r.type || ''} ${r.status || ''} · ${r.start || ''}`} style={{ height: Math.max(5, 56 / Math.min(8, maxRuns) - 2), backgroundColor: bkTone(c, r.status) }} />)}
          </div>))}</div>
        <div className="flex justify-between text-[10px] mono mt-1.5" style={{ color: c.textTertiary }}><span>{fmtDate(days[0].d).slice(0, 5)}</span><span>today</span></div>
      </div>
    </div>
  );
}
export const BK_KINDS = ['backup_failed', 'no_backup', 'backup_stale', 'archbackup_stale'];
export const bkTone = (c, st) => (/^FAILED/.test(st || '') || st === 'COMPLETED WITH ERRORS' ? c.crit : /WARNINGS|^RUNNING/.test(st || '') ? c.warn : st === 'COMPLETED' ? c.ok : c.textSecondary);
export function BackupTrend({ c, dbId, refreshKey }) {
  const [days, setDays] = useState(30); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setErr('');
    api('/api/cur/backup-history?database_id=' + dbId + '&days=' + days).then((r) => { if (live) setRes(r); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [dbId, days, refreshKey]);
  const jobs = ((res && res.jobs) || []).filter((j) => j.start).map((j) => ({ label: fmtDateTime(j.start), full: j.start, min: Math.round((j.elapsed_s || 0) / 6) / 10, gb: j.output_gb || 0, status: j.status, type: j.type }));
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  const bars = (key, name, unit) => (
    <div style={{ height: 160 }} {...chartData(null, jobs)}><ResponsiveContainer width="100%" height="100%"><BarChart data={jobs} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
      <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 7)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
      <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' ' + unit, name + ' · ' + (p.payload.type || '') + ' · ' + (p.payload.status || '')]} />
      <Bar dataKey={key} radius={[3, 3, 0, 0]} isAnimationActive={false}>{jobs.map((j, k) => <Cell key={k} fill={bkTone(c, j.status)} />)}</Bar></BarChart></ResponsiveContainer></div>);
  return (
    <SectionCard c={c} title="Job history (every job the collector has seen)" action={<Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="History range"><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days (6 months)</option><option value={365}>Last 365 days</option></Select>}>
      {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p>
        : !res ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p>
        : res.missing ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>History is not available yet — it needs migration 030 on the hub database and agent 1.10.0 on this server.</p>
        : jobs.length < 2 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Collecting… jobs are stored as the collector sees them (it looks at the last 3 days each cycle), so the history builds up from now on.</p>
        : (<div className="grid grid-cols-2 gap-4 p-4">
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Duration per job, minutes · red = failed, amber = warnings/running</p>{bars('min', 'duration', 'min')}</div>
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Backup output per job, GB</p>{bars('gb', 'output', 'GB')}</div>
          </div>)}
    </SectionCard>
  );
}
export const LB_OVERDUE_H = 24;     // the logical backup runs daily: nothing successful for a day is "overdue" (display rule; collector alert comes later)
export const lbTone = (c, st) => (st === 'Successful' ? c.ok : st === 'Failed/Warning' ? c.warn : st === 'Failed' ? c.crit : c.textSecondary);
export const mbBytes = (mb) => (mb == null ? null : Number(mb) * 1048576);
// Smart SI unit for byte-ish chart axes: values are in MB; pick MB/GB/TB so ticks stay readable (1000-based, like fmtB's spirit but for axes).
export function autoUnit(mbs) {
  const v = (mbs || []).filter((x) => x != null).map(Number);
  const mx = v.length ? Math.max(...v) : 0;
  if (mx <= 0) return { unit: 'MB', f: (x) => (x == null ? '—' : String(Math.round(x))) };
  if (mx < 1000) return { unit: 'MB', f: (x) => (x == null ? '—' : String(Math.round(x))) };
  if (mx < 1000 * 1000) return { unit: 'GB', f: (x) => (x == null ? '—' : (x / 1000).toFixed(x / 1000 >= 100 ? 0 : 1)) };
  return { unit: 'TB', f: (x) => (x == null ? '—' : (x / 1000 / 1000).toFixed(1)) };
}
export function LogicalBackups({ c, data, loading, error, onRefresh, dbId, pdbId, canRun }) {
  const [dbf, setDbf] = useState(''); const [open, setOpen] = useState(null);
  // Windowed data: one dataset per selected timeline, fetched from the API with a since= window.
  const [winRows, setWinRows] = useState(null); const [winTotal, setWinTotal] = useState(null); const [winLoading, setWinLoading] = useState(false); const [winErr, setWinErr] = useState('');
  const [extra, setExtra] = useState([]); const [loadingMore, setLoadingMore] = useState(false); const [errorsOnly, setErrorsOnly] = useState(false);
  const [cls, setCls] = useState('Full'); const [days, setDays] = useState(30); const [sinceMode, setSinceMode] = useState(false); const [sinceP, setSinceP] = useState({ y: '', m: '', d: '' }); const [rangeMode, setRangeMode] = useState('recent'); const [sinceDraft, setSinceDraft] = useState(false); const [loadingAll, setLoadingAll] = useState(false); const [calY, setCalY] = useState(new Date().getFullYear()); const [calM, setCalM] = useState(new Date().getMonth()); const [calOpen, setCalOpen] = useState(false);
  const [dbfKey, setDbfKey] = useState(dbId + ':' + (pdbId || ''));
  // ISO start-date for the selected timeline (null = no bound = all history)
  const isoDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const windowSince = (() => { if (rangeMode === 'all') return null; if (sinceMode && sinceP.y && sinceP.m && sinceP.d) return sinceP.y + '-' + sinceP.m + '-' + sinceP.d; const t = new Date(Date.now() - days * 86400000); return isoDay(t); })();
  const winKey = dbId + ':' + (pdbId || '') + ':' + (windowSince || 'all') + ':' + (sinceMode ? 's' : 'p');
  const fetchPage = useCallback(async (since, limit, offset) => {
    const q = '/api/cur/live/logicalbackups?database_id=' + dbId + (pdbId ? '&pdb_id=' + pdbId : '') + (since ? '&since=' + since : '') + '&fresh=0&limit=' + limit + '&offset=' + offset;
    const d = await api(q); return ((d && d.logicalbackups) || {});
  }, [dbId, pdbId]);
  const loadWindow = useCallback(async (since) => {
    setWinLoading(true); setWinErr('');
    try {
      const first = await fetchPage(since, 500, 0);
      const total = (first && first.total_rows) || 0;
      const acc = (first.history) || [];
      let off = acc.length;
      while (off < total) {
        const r = await fetchPage(since, 500, off);
        const more = (r.history) || [];
        if (!more.length) break;
        acc.push(...more); off += more.length;
      }
      if (winKeyRef.current !== winKey) return;   // a newer window request superseded this one
      setWinRows(acc); setWinTotal(total); setExtra([]);
    } catch (e) { if (winKeyRef.current === winKey) setWinErr(e.message); }
    finally { if (winKeyRef.current === winKey) setWinLoading(false); }
  }, [dbId, pdbId, fetchPage, winKey]);
  const winKeyRef = useRef(winKey); winKeyRef.current = winKey;
  useEffect(() => { loadWindow(windowSince); }, [winKey]);   // one fetch per timeline — the chart and table always match the dropdown
  useEffect(() => { setWinRows(null); setWinTotal(null); setWinErr(''); setRangeMode('recent'); setSinceMode(false); }, [dbfKey]);   // reset on db change
  useEffect(() => { if (dbfKey !== dbId + ':' + (pdbId || '')) { setExtra([]); setErrorsOnly(false); setDbfKey(dbId + ':' + (pdbId || '')); } }, [dbId, pdbId]);
  // Source of truth: the windowed dataset once loaded; until then fall back to the parent's first page so the tab never blanks.
  const allRuns = winRows != null ? winRows : ((data && data.history) || []);
  const totalRuns = winRows != null ? (winTotal != null ? winTotal : winRows.length) : (data && data.total_rows != null ? data.total_rows : allRuns.length);
  const hasMore = allRuns.length + extra.length < totalRuns;
  const loadMore = async () => {
    if (loadingMore || !hasMore || winLoading) return;
    setLoadingMore(true);
    try {
      const offset = allRuns.length + extra.length;
      const r = await fetchPage(windowSince, 60, offset);
      const page = (r.history) || [];
      if (page.length) setExtra((cur) => { const seen = new Set([...allRuns, ...cur].map((x) => x.srno)); return cur.concat(page.filter((x) => !seen.has(x.srno))); });
    } catch (e) { /* keep current rows */ }
    setLoadingMore(false);
  };
  const loadAll = async () => {
    if (loadingMore || !hasMore || winLoading) return;
    setLoadingMore(true);
    try {
      const seen = new Set(allRuns.map((x) => x.srno)); const acc = [...allRuns]; let off = acc.length;
      while (off < totalRuns) {
        const r = await fetchPage(windowSince, 500, off);
        const more = (r.history) || [];
        if (!more.length) break;
        const add = more.filter((x) => !seen.has(x.srno)); if (!add.length) break;
        add.forEach((x) => seen.add(x.srno)); acc.push(...add); off += more.length;
      }
      setWinRows(acc);
    } catch (e) { /* keep current rows */ }
    setLoadingMore(false);
  };
  
  if (loading && !data) return <LiveSpinner c={c} label="Reading the backups…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No logical backup data" subtitle="Nothing returned by the agent yet." />;
  const note = <LogTableNote c={c} lt={data.logtable} tables={data.logtables} dbId={dbId} pdbId={pdbId} canRun={canRun} onDone={onRefresh} />;
  if (data.resolved === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="No logical backup log table found" subtitle="BACKUP_DETAILS was not found under any application schema on this database. If the daily logical backup script logs here, use Re-detect after its first run; otherwise this database simply has no logical backup history." /></SectionCard></div>);
  if (data.found === false || data.usable === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="Log table is not usable" subtitle={data.message || 'The table could not be read.'} /></SectionCard></div>);
  const all = allRuns;   // the fetch already applied the selected timeline's window
  let hist = dbf ? all.filter((h) => h.db_name === dbf) : all;
  if (errorsOnly) hist = hist.filter((h) => h.backup_status && h.backup_status !== 'Successful');   // R6b: non-successful only
  const latestBy = {}; hist.forEach((h) => { if (!latestBy[h.backup_class]) latestBy[h.backup_class] = h; });   // history is newest-first
  const classes = (data.classes && data.classes.length ? data.classes : Object.keys(latestBy)).slice(0, 3);
  const okAges = Object.values(data.last_ok || {}).map((x) => x.age_h).filter((x) => x != null);
  const lastOkH = okAges.length ? Math.min(...okAges) : null;
  const overdue = lastOkH == null || lastOkH > LB_OVERDUE_H;
  const newest = hist[0];
  const findings = [];
  if (newest && newest.backup_status === 'Failed') findings.push({ level: 'crit', msg: `The latest ${newest.backup_class} logical backup FAILED ${fmtAgeH(newest.age_h)}${newest.errors && newest.errors[0] ? ' — ' + newest.errors[0] : ''}.` });
  else if (newest && newest.backup_status === 'Failed/Warning') findings.push({ level: 'warn', msg: `The latest ${newest.backup_class} logical backup finished with warnings ${fmtAgeH(newest.age_h)}${newest.errors && newest.errors[0] ? ' — ' + newest.errors[0] : ''}.` });
  if (overdue) findings.push({ level: lastOkH == null || lastOkH > 2 * LB_OVERDUE_H ? 'crit' : 'warn', msg: lastOkH == null ? 'No successful logical backup is recorded in this table.' : `No successful logical backup for ${fmtAgeH(lastOkH).replace(' ago', '')} (expected at least every ${LB_OVERDUE_H} h).` });

  // ---- redesigned cards + charts (ported from the test_Backups view) ----
  const ok = (r) => r.backup_status === 'Successful';
  const tone = (st) => (st === 'Successful' ? c.ok : st === 'Failed/Warning' ? c.warn : st === 'Failed' ? c.crit : c.textSecondary);
  const axis = { fill: c.textTertiary, fontSize: 10 };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  const selStyle = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const hmsToS = (v) => { if (v == null || v === '') return null; const m = String(v).match(/^\s*(\d+):(\d{1,2}):(\d{1,2})\s*$/); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null; };
  const MONTHS = { JAN:1, FEB:2, MAR:3, APR:4, MAY:5, JUN:6, JUL:7, AUG:8, SEP:9, OCT:10, NOV:11, DEC:12 };
  const isoOf = (v) => { const s = (v instanceof Date) ? (v.getFullYear() + '-' + String(v.getMonth()+1).padStart(2,'0') + '-' + String(v.getDate()).padStart(2,'0')) : String(v || '');
    let m = s.match(/^\d{4}-\d{2}-\d{2}/); if (m) return m[0];
    m = s.match(/^\s*(\d{1,2})-([A-Za-z]{3})-(\d{2,4})/);
    if (m) { const dd = m[1].padStart(2,'0'); const mon = MONTHS[m[2].toUpperCase()]; const yy = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
      if (!mon) return ''; return yy + '-' + String(mon).padStart(2,'0') + '-' + dd; }
    return ''; };
  const dLabel = (s) => (s == null || s === '' ? '—' : fmtDateTime(s));   // full: DD-MM-YYYY HH:MI:SS AM
  const tOf = (s) => { const v = String(s || '').trim(); if (!v) return null; // new agent format: YYYY-MM-DD HH24:MI:SS (fixed format, NLS-proof)
    let m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/); if (m) { return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] != null ? Number(m[4]) : 0, m[5] != null ? Number(m[5]) : 0, m[6] != null ? Number(m[6]) : 0).getTime(); } // legacy DD-MON-RR / DD-MON-YYYY (pre-fix rows): fall back to month-name parse
    m = v.match(/^\s*(\d{1,2})-([A-Za-z]{3})-(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/); if (m) { const MON = { JAN:0, FEB:1, MAR:2, APR:3, MAY:4, JUN:5, JUL:6, AUG:7, SEP:8, OCT:9, NOV:10, DEC:11 }; const mon = MON[m[2].toUpperCase()]; if (mon == null) return null; const yy = Number(m[3].length === 2 ? '20' + m[3] : m[3]); return new Date(yy, mon, Number(m[1]), m[4] != null ? Number(m[4]) : 0, m[5] != null ? Number(m[5]) : 0, m[6] != null ? Number(m[6]) : 0).getTime(); } const d = new Date(v.replace(' ', 'T')); return isNaN(d.getTime()) ? null : d.getTime(); };
  const tFmt = (ms) => fmtDateTime(ms);   // full: DD-MM-YYYY HH:MI:SS AM (ticks + tooltip)
  const todayISO = isoOf(new Date());
  
  const allHist = hist;
  const spanDates = allRuns.map((h) => isoOf(h.bkp_date)).filter(Boolean).sort();
  const dataOldest = isoOf((data && data.oldest) || '') || spanDates[0] || '';
  const histC = cls === 'all' ? allHist : allHist.filter((h) => h.backup_class === cls);
  const asc = [...histC].reverse();
  const lastFullFor = (clsKey) => {
    const rows = allRuns.filter((h) => h.backup_class === clsKey);   // newest-first (history is BKP_DATE DESC)
    const lf = rows[0];   // the MOST RECENT full/structure backup — show its TRUE status (not the last successful one)
    const okRows = rows.filter(ok);
    const avgS = okRows.length ? okRows.reduce((a, r) => a + (r.bkp_took_s || 0), 0) / okRows.length : null;
    const deltaS = lf && lf.bkp_took_s != null && avgS != null ? lf.bkp_took_s - avgS : null;
    return { lf, deltaS, avgS, ageH: lf ? lf.age_h : null };
  };
  const tot = allHist.length, okN = allHist.filter(ok).length, rate = tot ? Math.round((okN / tot) * 100) : null;
  const lastOkRow = allHist.find(ok);
  const rpoH = lastOkRow ? lastOkRow.age_h : null;
  const RPO_TARGET_H = 24;
  const sla = rpoH == null ? 'unknown' : rpoH <= RPO_TARGET_H ? 'On Track' : 'At Risk';
  const slaTone = sla === 'On Track' ? 'ok' : sla === 'At Risk' ? 'warn' : undefined;
  const sizeChart = asc.map((h) => ({ t: tOf(h.bkp_date), label: fmtAxis(h.bkp_date, days <= 7), db: h.total_db_size_mb != null ? h.total_db_size_mb : 0, raw: h.size_mb != null ? h.size_mb : 0, comp: h.size_gzip_mb != null ? h.size_gzip_mb : 0 })).filter((d) => d.t != null);   // zero/null sizes plot as 0 -> visible drops
  const sizeMax = sizeChart.length ? Math.max(...sizeChart.flatMap((d) => [d.db, d.raw, d.comp])) : 0;
  const sizeDom = sizeMax > 0 ? [0, sizeMax * 1.08] : [0, 1];   // single honest scale: 0 baseline, headroom above the max
  const gb = (v) => (v == null ? '—' : (v / 1024).toFixed(1) + ' GB');
  const durChart = asc.map((h) => { const e = h.bkp_took_s || 0, z = hmsToS(h.zip_time_taken) || 0, cp = hmsToS(h.scp_time_taken) || 0; return { t: tOf(h.bkp_date), label: fmtAxis(h.bkp_date, days <= 7), export: e, zip: z, copy: cp, total: e + z + cp, status: h.backup_status }; }).filter((d) => d.t != null);
  const hasDur = durChart.some((d) => d.export || d.zip || d.copy);
  const mkTicks = (rows, n) => { if (!rows.length) return []; const ts = rows.map((r) => r.t); const lo = Math.min(...ts), hi = Math.max(...ts);
    if (lo === hi) return [fmtAxis(lo)]; const step = (hi - lo) / (n - 1); return Array.from({ length: n }, (_, i) => fmtAxis(lo + step * i)); };
  const sizeTicks = mkTicks(sizeChart, 7); const durTicks = mkTicks(durChart, 7);
  const sizeDomain = sizeChart.length ? (() => { const lo = Math.min(...sizeChart.map((d) => d.t)), hi = Math.max(...sizeChart.map((d) => d.t)); const pad = (hi - lo) * 0.02 || 86400000; return [lo - pad, hi + pad]; })() : undefined;
  const durGap = durChart.length > 1 ? Math.min(...durChart.slice(1).map((d, i) => d.t - durChart[i].t)) : 0;
  const durHalf = (durGap > 0 ? durGap : 86400000) * 0.4;
  const statusBands = durChart.filter((d) => d.status && d.status !== 'Successful').map((d) => ({ t: d.t, st: d.status }));
  const durDomain = durChart.length ? (() => { const lo = Math.min(...durChart.map((d) => d.t)), hi = Math.max(...durChart.map((d) => d.t)); const pad = (hi - lo) * 0.03 || 86400000; return [lo - pad, hi + pad]; })() : undefined;
  const lastBackupCard = (clsKey) => {
    const { lf, deltaS, avgS, ageH } = lastFullFor(clsKey);
    return (
      <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5"><p className="text-xs" style={{ color: c.textTertiary }}>Last {clsKey} Backup</p></div>
          {deltaS != null && Math.abs(deltaS) > 60 && <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: deltaS > 0 ? hexToRgba(c.warn, 0.14) : hexToRgba(c.ok, 0.14), color: deltaS > 0 ? c.warn : c.ok }}>{deltaS > 0 ? '+' : ''}{fmtDur(deltaS)} vs. avg</span>}
        </div>
        <p className="text-3xl mono mt-1.5" style={{ color: lf ? tone(lf.backup_status) : c.textTertiary }}>{lf ? lf.backup_status : '—'}</p>
        <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{lf ? `${fmtAgeH(ageH)} · ${fmtB(mbBytes(lf.size_gzip_mb != null ? lf.size_gzip_mb : lf.size_mb))} compressed · ${fmtDur(lf.bkp_took_s)}${avgS != null ? ' · avg ' + fmtDur(avgS) : ''}` : `no ${clsKey} runs recorded in this log table`}</p>
      </div>
    );
  };
  const pill = (key, label) => (<button onClick={() => setCls(key)} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={{ backgroundColor: cls === key ? c.signal : c.raised, color: cls === key ? c.onSignal : c.textSecondary, border: `1px solid ${cls === key ? c.signal : c.hairline}` }}>{label}</button>);

  const chip = (st) => <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(lbTone(c, st), 0.14), color: lbTone(c, st) }}>{st || '—'}</span>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
      {note}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs" style={{ color: c.textTertiary }}>Data Pump (expdp) backups logged by the daily logical backup script · status is the script's own: Successful / Failed/Warning / Failed</span>
        {(data.db_names || []).length > 1 && <Select value={dbf} onChange={(e) => setDbf(e.target.value)} aria-label="Database name" className="focusable text-xs px-2 py-1 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><option value="">All names</option>{data.db_names.map((n) => <option key={n} value={n}>{n}</option>)}</Select>}
        <button onClick={onRefresh} className={'focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md' + ((data.db_names || []).length > 1 ? '' : ' ml-auto')} style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
        <Check c={c} checked={errorsOnly} onChange={(v) => setErrorsOnly(v)} tone="crit" label={"Errors only"} />
      </div>
      </div>
      <FindingList c={c} list={findings} />
      <div className="grid grid-cols-3 gap-4">
        {(['Full', 'Structure'].filter((k) => classes.includes(k))).map((k) => <div key={k}>{lastBackupCard(k)}</div>)}
        <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          <div className="flex items-start justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>30-Day SLA &amp; RPO</p><span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: slaTone ? hexToRgba(c[slaTone], 0.14) : c.raised, color: slaTone ? c[slaTone] : c.textTertiary }}>SLA {sla}</span></div>
          <p className="text-3xl mono mt-1.5" style={{ color: rate != null && rate < 100 ? (rate < 90 ? c.crit : c.warn) : c.ok }}>{rate != null ? rate + '% Success' : '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{okN} ok, {tot - okN} failed/warnings · RPO {rpoH != null ? fmtAgeH(rpoH) : '—'} (target {RPO_TARGET_H}h)</p>
        </div>
      </div>
      <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <p className="text-sm font-medium" style={{ color: c.textPrimary }}>Backup history</p>
          <div className="flex items-center gap-2 flex-wrap">
              <Select value={rangeMode === 'all' ? 'all' : ((sinceMode || sinceDraft) ? 'since' : String(days))} onChange={(e) => { const v = e.target.value; if (v === 'all') { setRangeMode('all'); setSinceMode(false); setSinceDraft(false); } else if (v === 'since') { setSinceDraft(true);
                const t = new Date(); setSinceP({ y: String(t.getFullYear()), m: String(t.getMonth()+1).padStart(2,'0'), d: String(t.getDate()).padStart(2,'0') }); setCalY(t.getFullYear()); setCalM(t.getMonth()); setCalOpen(true); } else { setRangeMode('recent'); setDays(Number(v)); setSinceMode(false); setSinceDraft(false); } }} className="focusable text-xs px-2 py-1 rounded-md" style={selStyle} aria-label="History range">
                <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="180">Last 180 days (6 months)</option><option value="365">Last 365 days</option><option value="all">{loadingAll ? 'Loading all…' : 'All recorded history'}</option><option value="since">Since…</option>
              </Select>
              {(sinceMode || sinceDraft) && <div className="relative flex items-center gap-2">
                {/* trigger button shows the selected since-date */}
                <button onClick={() => setCalOpen((o) => !o)} className="focusable text-xs px-2.5 py-1.5 rounded-md flex items-center gap-1.5" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
                  <Calendar size={13} style={{ color: c.signal }} />
                  <span className="mono">{sinceP.y && sinceP.m && sinceP.d ? sinceP.d + '-' + sinceP.m + '-' + sinceP.y : 'Pick date'}</span>
                  <ChevronDown size={12} style={{ color: c.textTertiary }} />
                </button>
                {/* popover */}
                {calOpen && <div className="absolute left-0 top-full mt-1 z-50 rounded-lg overflow-hidden select-none w-[268px]" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.surface, boxShadow: '0 8px 28px rgba(0,0,0,0.22)' }}>
                  {/* header: month + year jump selects + nav */}
                  <div className="flex items-center gap-1.5 px-2.5 py-2" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: c.raised }}>
                    <button onClick={() => { setCalM((m) => { if (m === 0) { setCalY((y) => y-1); return 11; } return m-1; }); }} className="focusable w-6 h-6 rounded flex items-center justify-center" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: 'none' }} aria-label="Previous month"><ChevronLeft size={14} /></button>
                    <Select value={calM} onChange={(e) => setCalM(Number(e.target.value))} className="focusable text-xs px-1 py-1 rounded outline-none cursor-pointer" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, flex: 1 }} aria-label="Month">
                      {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((mn, idx) => <option key={mn} value={idx}>{mn}</option>)}
                    </Select>
                    <Select value={calY} onChange={(e) => setCalY(Number(e.target.value))} className="focusable text-xs px-1 py-1 rounded outline-none cursor-pointer mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, width: 70 }} aria-label="Year">
                      {(() => { const lo = Number((dataOldest || '2000').slice(0,4)); const hi = Number(isoOf(new Date()).slice(0,4)); return Array.from({length: hi-lo+1}, (_,x)=> lo+x).map((yy) => <option key={yy} value={yy}>{yy}</option>); })()}
                    </Select>
                    <button onClick={() => { setCalM((m) => { if (m === 11) { setCalY((y) => y+1); return 0; } return m+1; }); }} className="focusable w-6 h-6 rounded flex items-center justify-center" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: 'none' }} aria-label="Next month"><ChevronRight size={14} /></button>
                  </div>
                  {/* weekday headers */}
                  <div className="grid grid-cols-7 px-2 pt-2">
                    {['Su','Mo','Tu','We','Th','Fr','Sa'].map((d) => (<div key={d} className="text-[10px] text-center py-1" style={{ color: c.textTertiary }}>{d}</div>))}
                  </div>
                  {/* day grid */}
                  <div className="grid grid-cols-7 px-2 pb-2 pt-0.5">
                    {(() => {
                      const firstDow = new Date(calY, calM, 1).getDay();
                      const daysInMonth = new Date(calY, calM+1, 0).getDate();
                      const todayISO = isoOf(new Date());
                      const minISO = dataOldest || '';
                      const cells = [];
                      for (let b = 0; b < firstDow; b++) cells.push(<div key={'b'+b} />);
                      for (let d = 1; d <= daysInMonth; d++) {
                        const iso = calY + '-' + String(calM+1).padStart(2,'0') + '-' + String(d).padStart(2,'0');
                        const disabled = (minISO && iso < minISO) || iso > todayISO;
                        const selected = sinceP.y === String(calY) && sinceP.m === String(calM+1).padStart(2,'0') && sinceP.d === String(d).padStart(2,'0');
                        const isToday = iso === todayISO;
                        cells.push(
                          <button key={d} disabled={disabled} onClick={() => { setSinceP({ y: String(calY), m: String(calM+1).padStart(2,'0'), d: String(d).padStart(2,'0') }); setSinceMode(true); setSinceDraft(false); setCalOpen(false); }}
                            className="focusable text-[11px] h-7 rounded-md flex items-center justify-center"
                            style={{
                              backgroundColor: selected ? c.signal : (isToday ? hexToRgba(c.signal, 0.12) : 'transparent'),
                              color: disabled ? c.textTertiary : (selected ? c.onSignal : (isToday ? c.signal : c.textPrimary)),
                              border: isToday && !selected ? `1px solid ${c.signal}` : '1px solid transparent',
                              fontWeight: selected ? 600 : 400,
                              cursor: disabled ? 'not-allowed' : 'pointer'
                            }}
                            aria-label={iso}
                          >{d}</button>
                        );
                      }
                      return cells;
                    })()}
                  </div>
                  {/* footer: Today + Done */}
                  <div className="flex items-center justify-between px-2.5 py-2" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: c.raised }}>
                    <button onClick={() => { const t = new Date(); setCalY(t.getFullYear()); setCalM(t.getMonth()); setSinceP({ y: String(t.getFullYear()), m: String(t.getMonth()+1).padStart(2,'0'), d: String(t.getDate()).padStart(2,'0') }); setSinceMode(true); setSinceDraft(false); setCalOpen(false); }} className="focusable text-[11px] px-2 py-1 rounded" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: `1px solid ${c.hairline}` }}>Today</button>
                    <button onClick={() => { setSinceMode(true); setSinceDraft(false); setCalOpen(false); }} className="focusable text-[11px] px-2.5 py-1 rounded" style={{ color: c.onSignal, backgroundColor: c.signal, border: 'none' }}>Done</button>
                  </div>
                </div>}
                <button onClick={() => { setSinceMode(false); setSinceDraft(false); setCalOpen(false); setDays(365); }} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}>Clear</button>
              </div>}
              <div className="flex gap-1 ml-auto">{pill('all', 'All Run Types')}{classes.map((k) => pill(k, k.toLowerCase() === 'full' ? 'Full Only' : k + ' Only'))}</div>
            </div>
        </div>
        {winErr && <p className="text-xs mb-2" style={{ color: c.warn }}>History load failed ({winErr}) — showing what loaded so far.</p>}{histC.length < 2 ? <p className="text-xs" style={{ color: c.textTertiary }}>Not enough runs in this filter to chart.</p> : (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Database size vs. backup size (GB) · area = total DB, lines = raw &amp; compressed dump · a drop to the floor = a failed/empty backup</p>
              <div style={{ height: 220 }} {...chartData(null, sizeChart)}><ResponsiveContainer width="100%" height="100%"><ComposedChart data={sizeChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <XAxis type="number" dataKey="t" domain={sizeDomain} ticks={sizeTicks} tickFormatter={(v) => fmtAxis(v)} tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => (v / 1024).toFixed(0) + ' GB'} domain={sizeDom} />
                <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.06) }} formatter={(v, n) => [v != null ? gb(v) : '—', n]} labelFormatter={(l) => (l != null ? fmtDateTime(l) : '')} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="db" name="Total DB Size" fill={hexToRgba(c.signal, 0.25)} stroke={c.signal} strokeWidth={2} isAnimationActive={false} connectNulls />
                <Line type="monotone" dataKey="raw" name="Raw Dump" stroke={c.warn} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                <Line type="monotone" dataKey="comp" name="Compressed" stroke={c.ok} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
              </ComposedChart></ResponsiveContainer></div>
            </div>
            <div>
              <p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Stacked duration (minutes) · <span style={{ color: c.signal }}>■</span> export (DB I/O), <span style={{ color: c.warn }}>■</span> zip (CPU/disk), <span style={{ color: c.ok }}>■</span> copy (network) · <span style={{ color: c.warn }}>▨</span> warning / <span style={{ color: c.crit }}>▨</span> failed</p>
              <div style={{ height: 220 }} {...chartData(null, durChart)}><ResponsiveContainer width="100%" height="100%"><BarChart data={durChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <XAxis type="number" dataKey="t" domain={durDomain} ticks={durTicks} tickFormatter={(v) => fmtAxis(v)} tick={axis} axisLine={false} tickLine={false} /><YAxis tick={axis} axisLine={false} tickLine={false} width={62} tickFormatter={(v) => fmtDur(v)} />
                {statusBands.map((b, i) => (
                <ReferenceArea key={'band'+i} x1={b.t - durHalf} x2={b.t + durHalf} yAxisId={0} 
                  fill={b.st === 'Failed' ? c.crit : c.warn} fillOpacity={0.13} stroke={b.st === 'Failed' ? c.crit : c.warn} strokeOpacity={0.35} strokeDasharray="2 3" strokeWidth={1} />
              ))}
                <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.06) }} formatter={(v, n) => [fmtDur(v), n]} labelFormatter={(l) => (l != null ? fmtDateTime(l) : '')} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="export" name="Export" stackId="a" isAnimationActive={false} fill={c.signal} />
                <Bar dataKey="zip" name="Zip" stackId="a" fill={c.warn} isAnimationActive={false} />
                <Bar dataKey="copy" name="Copy" stackId="a" fill={c.ok} isAnimationActive={false} radius={[3, 3, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
              {!hasDur && <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>No duration data in this window (export time not recorded).</p>}
            </div>
          </div>)}
      </div>
      <SectionCard c={c} title="Runs (click one for its errors and notes)">
        <div className="tbl-scroll"><DataTable c={c} rows={hist} rowKey={(r) => r.srno} empty="No logical backups recorded." thClass="px-4 py-2" sr={false} cols={[
          { key: 'bkp_date', label: 'When' }, { key: 'backup_class', label: 'Class' }, { key: 'backup_status', label: 'Status' }, { key: 'size_mb', label: 'Size', type: 'num' }, { key: 'size_gzip_mb', label: 'Compressed', type: 'num' },
          { key: 'bkp_took_s', label: 'Export took', type: 'num' }, { key: 'zip_status', label: 'Zip' }, { key: 'scp_status', label: 'Copy' }, { key: 'db_name', label: 'Database' }]}
          renderRow={(r) => {
            const isOpen = open === r.srno;
            return (<Fragment>
              <tr className="row-hover cursor-pointer" onClick={() => setOpen(isOpen ? null : r.srno)} style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: isOpen ? c.raised : 'transparent' }}>
                <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }}>{dLabel(r.bkp_date)}</td><td className="px-4 py-2">{r.backup_class}</td><td className="px-4 py-2">{chip(r.backup_status)}</td>
                <td className="px-4 py-2 mono text-right text-xs">{fmtB(mbBytes(r.size_mb))}</td><td className="px-4 py-2 mono text-right text-xs">{fmtB(mbBytes(r.size_gzip_mb))}</td><td className="px-4 py-2 mono text-right text-xs">{r.bkp_took_s != null ? fmtDur(r.bkp_took_s) : (r.bkp_time_taken || '—')}</td>
                <td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.zip_status || '—'}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.scp_status || '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textTertiary }}>{r.db_name || '—'}</td>
              </tr>
              {isOpen && (
                <tr style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: hexToRgba(c.signal, 0.04) }}>
                  <td colSpan={9} className="px-5 py-3">
                    <div className="flex flex-col gap-3 text-xs">
                      <div className="grid grid-cols-4 gap-4">{[['Started', r.bkp_start_time], ['Ended', r.bkp_end_time], ['Export took', r.bkp_time_taken], ['Whole script took', r.script_total_time], ['Zip took', r.zip_time_taken], ['Copy took', r.scp_time_taken], ['Database size', r.total_db_size_mb != null ? fmtB(mbBytes(r.total_db_size_mb)) : null], ['Host', r.ip_address]].map(([l, v]) => (<div key={l}><p style={{ color: c.textTertiary }}>{l}</p><p className="mono mt-0.5">{v || '—'}</p></div>))}</div>
                      {r.errors && r.errors.length > 0 ? (<div><p style={{ color: c.textTertiary }}>Errors recorded by the script</p><pre className="mono p-2.5 rounded-md mt-1" style={{ backgroundColor: c.void, color: c.crit, border: `1px solid ${c.hairline}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.errors.join('\n')}</pre></div>) : <p style={{ color: c.textTertiary }}>No errors recorded for this run.</p>}
                      {r.actions_taken && <div><p style={{ color: c.textTertiary }}>Notes from the DBA (ACTIONS_TAKEN)</p><p className="mt-1">{r.actions_taken}</p></div>}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>);
          }} /></div>
        <div className="flex items-center justify-between px-4 py-2.5" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span className="text-[11px]">Showing {hist.length} of {totalRuns} runs{errorsOnly ? ' · non-successful only' : ''}</span>
          {hasMore && !errorsOnly && <div className="flex items-center gap-2">{loadingMore ? <span className="text-[11px]">Loading…</span> : (<>
            <button onClick={loadMore} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Load more</button>
            <button onClick={loadAll} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Load all ({totalRuns - allRuns.length} remaining)</button>
          </>)}</div>}
        </div>
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Ages are computed on the database server. The "overdue" marker is a display rule (no success within {LB_OVERDUE_H} h); a stored alert for it comes with the collector step.</p>
    </div>
  );
}
export function BackupsTab(props) {
  const { c, live, dbId, pdbId, isPdb, canRun, isAtp = false } = props;
  const [mode, setMode] = useState(() => (isPdb ? 'logical' : (localStorage.getItem('dbops_backup_mode') || 'logical')));
  const kind = isPdb ? 'logical' : mode;
  useEffect(() => { if (kind === 'logical' && live && live.loadKind) live.loadKind('logicalbackups'); }, [kind, dbId, pdbId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (m) => { setMode(m); try { localStorage.setItem('dbops_backup_mode', m); } catch (_e) {} };
  const seg = (id, label) => (<button key={id} onClick={() => pick(id)} className="focusable text-sm px-5 py-1.5 rounded-md" style={{ backgroundColor: kind === id ? c.raised : 'transparent', color: kind === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  return (
    <div className="flex flex-col gap-4">
      {!isPdb && <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('logical', 'Logical')}{seg('physical', 'Physical')}</div>}
      {kind === 'logical' && isAtp && live && live.lbk.unavailable && <AtpNote c={c} text={live.lbk.unavailable.message || 'The backup log table is not available on this ATP database.'} />}
      {kind === 'logical' && isAtp && <AtpBucketCheck c={c} dbId={dbId} history={live && live.lbk.data ? live.lbk.data.history : null} />}
      {kind === 'logical'
        ? <LogicalBackups c={c} dbId={dbId} pdbId={pdbId} canRun={canRun} data={live ? live.lbk.data : null} loading={live ? live.lbk.loading : true} error={live ? live.lbk.error : null} onRefresh={() => live && live.loadKind('logicalbackups', true)} />
        : isAtp
          ? <>
              <AtpOracleBackupsCard c={c} />
              {live && live.backups.data && <PhysicalBackups c={c} dbId={dbId} onRefresh={props.onRefresh} data={live.backups.data} loading={live.backups.loading} error={live.backups.error} />}
            </>
          : <PhysicalBackups c={c} dbId={dbId} onRefresh={props.onRefresh} data={live ? live.backups.data : null} loading={live ? live.backups.loading : true} error={live ? live.backups.error : null} />}
    </div>
  );
}
// ---------------------------------------------------------------------------------------------------------------------------------
// Batch 66 — ATP database, Backups tab.
//  Physical: Oracle Cloud makes and keeps the automatic backups; they are not in your bucket and the database shows little about them.
//  Logical:  your backup log table, plus a check that each recent run's dump files are really in the bucket (names only, SELECT-only).
// ---------------------------------------------------------------------------------------------------------------------------------
function AtpNote({ c, text }) {
  return <div className="text-xs px-4 py-3 rounded-lg" style={{ backgroundColor: hexToRgba(c.info || c.signal, 0.07), border: `1px solid ${hexToRgba(c.info || c.signal, 0.25)}`, color: c.textSecondary }}>{text}</div>;
}
export function AtpOracleBackupsCard({ c }) {
  return (
    <SectionCard c={c} title="Automatic backups (managed by Oracle Cloud)">
      <div className="px-5 py-4 text-sm flex flex-col gap-2" style={{ color: c.textSecondary }}>
        <p>An ATP database backs itself up automatically, every day, and keeps the backups for the retention set in Oracle Cloud (1–60 days). These backups are <b>not in your bucket</b> and the database itself shows almost nothing about them; point-in-time restore is done from the OCI console.</p>
        <p className="text-xs" style={{ color: c.textTertiary }}>If the RMAN history view is readable on this database, its runs are listed below. Your own exports and copies are under <b>Logical</b> and in the <b>Bucket</b> tab.</p>
      </div>
    </SectionCard>
  );
}
const _bkKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const _bkType = (cls) => (/full/i.test(cls || '') ? 'full_dump' : /struct|no.?row|nodata/i.test(cls || '') ? 'nodata' : null);
const _dayDiff = (a, b) => Math.abs((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
export function AtpBucketCheck({ c, dbId, history }) {
  const [sets, setSets] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setBusy(true); setErr('');
    api('/api/atp/bucket-objects/all?database_id=' + encodeURIComponent(dbId))
      .then((r) => { const objs = []; for (const b of (r && r.buckets) || []) { if (b.ok === false) continue; for (const o of b.objects || []) objs.push({ ...o, bucket: b.label || b.name }); } setSets(groupIntoSets(objs)); })
      .catch((e) => setErr(e.message)).finally(() => setBusy(false));
  }, [dbId]);
  useEffect(() => { load(); }, [load]);
  const rows = (history || []).slice(0, 10);
  if (!rows.length) return null;
  const find = (h) => {
    if (!sets) return null;
    const db = _bkKey(h.db_name); const day = String(h.bkp_date || '').slice(0, 10); const t = _bkType(h.backup_class);
    if (!db || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    return sets.find((s) => s.db === db && s.date && _dayDiff(s.date, day) <= 1 && (!t || s.type === t)) || false;
  };
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <SectionCard c={c} title="Are the latest runs in the bucket?" action={<button onClick={load} disabled={busy} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ color: c.textSecondary, border: `1px solid ${c.hairline}` }}><RefreshMark size={12} />{busy ? 'Checking…' : 'Check again'}</button>}>
      {err && <div className="px-5 py-2 text-xs" style={{ color: c.warn }}>The bucket could not be listed: {err}</div>}
      <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Database', 'Type', 'Run date', 'Log status', 'In the bucket'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((h, i) => { const m = find(h); return (
          <tr key={(h.srno || i) + ':' + i} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2 mono">{h.db_name || '—'}</td><td className="px-4 py-2">{h.backup_class || '—'}</td>
            <td className="px-4 py-2 mono text-xs">{h.bkp_date ? fmtDateTime(h.bkp_date) : '—'}</td>
            <td className="px-4 py-2 text-xs" style={{ color: /^success/i.test(h.backup_status || '') ? c.ok : c.warn }}>{h.backup_status || '—'}</td>
            <td className="px-4 py-2 text-xs" style={{ color: m == null ? c.textTertiary : m === false ? c.warn : m.status === 'complete' ? c.ok : c.crit }}>
              {m == null ? (busy ? 'checking…' : '—') : m === false ? 'not found' : m.status === 'complete' ? '✓ complete (' + m.present + '/' + m.expected + ')' : (m.issues && m.issues[0]) || m.status}</td>
          </tr>); })}</tbody></table>
      <div className="px-5 py-2 text-[11px]" style={{ color: c.textTertiary }}>Matched by database name, date (± 1 day) and type in the bucket folder names. Names only; nothing is downloaded.</div>
    </SectionCard>
  );
}
export function PhysicalBackups({ c, data, loading, error, onRefresh, dbId }) {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => { let live = true; api('/api/alerts').then((d) => { if (live) setAlerts((d.alerts || []).filter((a) => Number(a.db_id) === Number(dbId) && BK_KINDS.includes(a.kind))); }).catch(() => {}); return () => { live = false; }; }, [dbId, data]);
  if (loading && !data) return <LiveSpinner c={c} label="Reading the backups…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No backup data" subtitle="Nothing returned by the agent yet." />;
  const sm = data.summary || {}; const last = sm.last || {};
  const worst = (kinds) => { const l = alerts.filter((a) => kinds.includes(a.kind)); return l.some((a) => a.sev === 'crit') ? 'crit' : l.length ? 'warn' : undefined; };
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const findings = alerts.map((a) => ({ level: a.sev === 'crit' ? 'crit' : a.sev === 'warn' ? 'warn' : 'info', msg: a.msg }));
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex items-center gap-2">
        <span className="text-xs" style={{ color: c.textTertiary }}>RMAN history of the last 90 days · alert thresholds: DB backup warn 36 h / crit 72 h, archivelog backup warn 6 h / crit 24 h, a failed latest job within 48 h</span>
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
      </div>
      <FindingList c={c} list={findings} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Last database backup" value={fmtAgeH(sm.db_ok_h)} sub={`FULL ${fmtAgeH(sm.full_ok_h)} · INCR ${fmtAgeH(sm.incr_ok_h)}`} tone={worst(['backup_stale', 'no_backup'])} />
        <KpiTile c={c} label="Last archivelog backup" value={fmtAgeH(sm.arch_ok_h)} sub={sm.arch_ok_h == null ? 'none in 90 days' : ''} tone={worst(['archbackup_stale'])} />
        <KpiTile c={c} label="Latest job" value={last.status || '—'} sub={last.type ? `${last.type} · ${fmtAgeH(last.age_h)}` : 'no jobs'} tone={worst(['backup_failed'])} />
        <KpiTile c={c} label="Failed / warnings (7 d)" value={`${fmtNum(sm.failed_7d, 0)} / ${fmtNum(sm.warned_7d, 0)}`} sub={sm.running ? `${sm.running} running now` : `${fmtNum(sm.jobs_90d, 0)} jobs in 90 days`} tone={sm.failed_7d > 0 ? 'warn' : undefined} />
      </div>
      <BackupRpo c={c} sm={sm} jobs={data.jobs || []} />
      <BackupTrend c={c} dbId={dbId} refreshKey={data} />
      <SectionCard c={c} title="Recent RMAN jobs">
        <div className="tbl-scroll"><DataTable c={c} rows={data.jobs || []} rowKey={(r) => r.session_key} empty="No RMAN backup jobs recorded in this database." thClass="px-4 py-2" cols={[
          { key: 'session_key', label: 'Session', type: 'num' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }, { key: 'start', label: 'Started' }, { key: 'elapsed_s', label: 'Elapsed', type: 'num' },
          { key: 'input_gb', label: 'Input GB', type: 'num' }, { key: 'output_gb', label: 'Output GB', type: 'num' }, { key: 'device', label: 'Device' }, { key: 'compression', label: 'Compr.', type: 'num' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-right">{r.session_key}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{r.type}</td>
            <td className="px-4 py-2"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(bkTone(c, r.status), 0.14), color: bkTone(c, r.status) }}>{r.status}</span></td>
            <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.start}</td><td className="px-4 py-2 mono text-right">{fmtSecs(r.elapsed_s)}</td><td className="px-4 py-2 mono text-right">{fmtNum(r.input_gb, 2)}</td>
            <td className="px-4 py-2 mono text-right">{fmtNum(r.output_gb, 2)}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{r.device || '—'}</td><td className="px-4 py-2 mono text-right">{r.compression ? r.compression + '×' : '—'}</td></tr>)} /></div>
      </SectionCard>
      {(data.by_type || []).length > 0 && (
        <SectionCard c={c} title="Last 30 days by type and result">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Type', 'Result', 'Jobs', 'Output GB', 'Avg elapsed'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.by_type.map((r) => (<tr key={r.type + r.status} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2">{r.type}</td><td className="px-4 py-2"><span className="text-xs mono" style={{ color: bkTone(c, r.status) }}>{r.status}</span></td><td className="px-4 py-2 mono">{r.jobs}</td><td className="px-4 py-2 mono">{fmtNum(r.output_gb, 2)}</td><td className="px-4 py-2 mono">{fmtSecs(r.avg_elapsed_s)}</td></tr>))}</tbody></table></div>
        </SectionCard>)}
      {data.fra && <p className="text-[11px]" style={{ color: c.textTertiary }}>Fast Recovery Area: {fmtNum(data.fra.used_gb, 1)} of {fmtNum(data.fra.limit_gb, 1)} GB used ({data.fra.pct_used == null ? '—' : data.fra.pct_used + '%'}) — details and purge on the Archivelog tab.</p>}
    </div>
  );
}
