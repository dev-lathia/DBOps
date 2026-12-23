// features/database/tabs/AlertLogTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KpiTile, LiveEmpty, LiveErr, LiveSpinner, Modal, StatusDot } from '../../../design/components/core';
import { SectionCard } from '../../../design/components/card';
import { hexToRgba } from '../../../design/tokens';
import { ArrowDown, ListFilter, Search, X } from 'lucide-react';
import { ago, fmtB, fmtNum, fmtSince } from '../../../lib/format';   // ago, fmtSince: Batch 78
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../../lib/api';
import { DataTable } from '../../../design/components/DataTable';
import { LogTableNote } from '../shared';
import { OraIgnoreDialog } from './OraIgnoreDialog';   // Batch 78b: the ORA ignore-list editor

// ---- Alert log tab (no live alert-log source -> real empty state) ----
// ================= batch 25: Alert log — HISTORICAL (the de-noised record the monitoring script logged) | LIVE (raw tail of alert_<db>.log) =================
export const ALERT_RANGES = [[1, 'Last 24 h'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']];
export const ALERT_CODE_RE = /(?:ORA|UDE|TNS|EXP)-[0-9]+/;
export const ALERT_TS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}|Time:\s)/;
// R3a: ORA-00000 (and its 'success'/'not an error' siblings) are NOT errors — e.g. a successful KILL SESSION.
export const isErrCode = (code) => !!code && !/^ORA-00000(\b|:|$)/i.test(code);
export const lineHasError = (l) => !l.sys && (isErrCode(l.c) || (ALERT_CODE_RE.test(l.t) && !/ORA-00000/i.test(l.t)));
export const LIVE_MAX_LINES = 5000;
export const LIVE_AUTOSTOP_MS = 10 * 60 * 1000;
export const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The monitoring script ignores a line when ANY active code is followed by a non-digit (or the line end): "(code1|code2)([^0-9]|$)".
// COMMON rules apply everywhere; PRIMARY / STANDBY rules only to a database in that role. Codes are matched literally (not as regexes).
export function alertIgnoreMatcher(rules, dbRole) {
  const role = /STANDBY/i.test(dbRole || '') ? 'STANDBY' : 'PRIMARY';
  const active = (rules || []).filter((r) => r.enabled && r.code && (r.role === 'COMMON' || r.role === role));
  if (!active.length) return () => null;
  const byCode = new Map(active.map((r) => [r.code, r]));
  const rx = new RegExp('(' + active.map((r) => escRe(r.code)).join('|') + ')([^0-9]|$)');
  return (line) => { const m = rx.exec(line); return m ? (byCode.get(m[1]) || { code: m[1] }) : null; };
}
export const fmtAgeHrs = (h) => (h == null ? '—' : h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' d ago');
export function AlertDetail({ c, open, onClose, read, row }) {
  const [st, setSt] = useState({ loading: false, data: null, error: null });
  useEffect(() => {
    if (!open || !row) return;
    let live = true; setSt({ loading: true, data: null, error: null });
    read({ mode: 'detail', srno: row.srno }).then((d) => live && setSt({ loading: false, data: d, error: null })).catch((e) => live && setSt({ loading: false, data: null, error: e.message }));
    return () => { live = false; };
  }, [open, row]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data && st.data.detail;
  const kv = (l, v) => (v == null || v === '' ? null : <div className="flex gap-3 py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs shrink-0" style={{ width: 110, color: c.textTertiary }}>{l}</span><span className="text-xs mono" style={{ wordBreak: 'break-word' }}>{v}</span></div>);
  return (
    <Modal open={open} onClose={onClose} title={row ? `${row.code} · entry ${row.srno}` : 'Entry'} c={c} width={760}>
      <div className="p-5 flex flex-col gap-3">
        {st.loading && <LiveSpinner c={c} label="Reading the alert log…" compact />}
        {st.error && <LiveErr c={c} msg={st.error} />}
        {st.data && !d && <p className="text-sm" style={{ color: c.textTertiary }}>This entry is no longer in the table.</p>}
        {d && (<>
          <div>{kv('When', d.at)}{kv('Database', d.db_name)}{kv('Role', d.db_role)}{kv('PDB', d.pdb_name)}{kv('Server', d.server_ip)}{kv('Occurrences', d.occurrences != null ? String(d.occurrences) : null)}{kv('Alert log', d.path)}</div>
          <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Error line</p><pre className="text-xs mono p-2.5 rounded-md" style={{ backgroundColor: c.void, color: c.crit, border: `1px solid ${c.hairline}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{d.line}</pre></div>
          {d.context && <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Context (the lines around it in the alert log)</p><pre className="text-xs mono p-2.5 rounded-md" style={{ backgroundColor: c.void, color: c.textSecondary, border: `1px solid ${c.hairline}`, maxHeight: 280, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{d.context}</pre></div>}
          {d.remarks && <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Remarks (DBA notes)</p><p className="text-sm">{d.remarks}</p></div>}
        </>)}
      </div>
    </Modal>
  );
}
export function AlertHistory({ c, st, days, setDays, scope, setScope, dbName, onReload, read, canRun, dbId }) {
  const [f, setF] = useState({ server: '', role: '', pdb: '', code: '', q: '' }); const [open, setOpen] = useState(null); const [showRules, setShowRules] = useState(false);
  if (st.loading && !st.data) return <LiveSpinner c={c} label="Reading the alert log…" />;
  if (st.error && !st.data) return <LiveErr c={c} msg={st.error} />;
  const d = st.data; if (!d) return <LiveEmpty c={c} title="No alert-log data" subtitle="Nothing returned by the agent yet." />;
  const note = <LogTableNote c={c} lt={d.logtable} tables={d.logtables} dbId={dbId} pdbId={null} canRun={canRun} onDone={onReload} />;
  if (d.resolved === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="No historical alert log on this database" subtitle="This database has no ORA_ALERT_LOG_DETAILS table — the monitoring script (which writes that table) is not installed or has not yet run here. Historical history lives on the database where the script runs; open the Alert log tab on that database, or press Re-detect after the script's first run. The Live tail below works without it." /></SectionCard></div>);
  if (d.found === false || d.usable === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="Alert-log table is not usable" subtitle={d.message || 'The table could not be read.'} /></SectionCard></div>);
  const s = f.q.trim().toLowerCase();
  const rows = (d.rows || []).filter((r) => (!f.server || r.server_ip === f.server) && (!f.role || r.db_role === f.role) && (!f.pdb || r.pdb_name === f.pdb) && (!f.code || r.code === f.code)
    && (!s || (r.line || '').toLowerCase().includes(s) || (r.remarks || '').toLowerCase().includes(s) || (r.code || '').toLowerCase().includes(s)));
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }; const pill = (on) => ({ backgroundColor: on ? hexToRgba(c.signal, 0.18) : c.raised, color: on ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` });
  const axis = { fill: c.textTertiary, fontSize: 10 }; const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 12, color: c.textPrimary };
  const days_ = (d.by_day || []).map((x) => ({ label: x.day.slice(5), occurrences: x.occurrences, rows: x.rows }));
  const tile = (l, v, sub, tone) => <KpiTile key={l} c={c} label={l} value={v} sub={sub} tone={tone} />;
  const recent = d.last_age_h != null && d.last_age_h < 1;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">{note}{d.ignoretable ? <span className="text-[11px]" style={{ color: c.textTertiary }}>De-noised with the ignore list <span className="mono">{d.ignoretable.owner}.{d.ignoretable.table}</span> (applied by the monitoring script when it logged).</span> : <span className="text-[11px]" style={{ color: c.textTertiary }}>No ignore list found on this database.</span>}</div>
      <SectionCard c={c}>
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex gap-1">{ALERT_RANGES.map(([n, l]) => <button key={n} onClick={() => setDays(n)} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(days === n)}>{l}</button>)}</div>
            <span style={{ width: 1, height: 18, backgroundColor: c.hairline }} />
            <div className="flex gap-1"><button onClick={() => setScope('this')} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(scope === 'this')} title={`Only entries whose database name is ${dbName}`}>This database</button><button onClick={() => setScope('all')} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(scope === 'all')} title="Every database that logs into this table (the monitoring script logs centrally)">All in this table</button></div>
            <button onClick={onReload} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search error text, code or remarks…" aria-label="Search alert log" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            {(d.servers || []).length > 1 && <select aria-label="Server" value={f.server} onChange={(e) => setF({ ...f, server: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any server</option>{d.servers.map((x) => <option key={x}>{x}</option>)}</select>}
            {(d.roles || []).length > 1 && <select aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any role</option>{d.roles.map((x) => <option key={x}>{x}</option>)}</select>}
            {(d.pdbs || []).length > 0 && <select aria-label="PDB" value={f.pdb} onChange={(e) => setF({ ...f, pdb: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any PDB</option>{d.pdbs.map((x) => <option key={x}>{x}</option>)}</select>}
            {f.code && <button onClick={() => setF({ ...f, code: '' })} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.textPrimary }}>{f.code}<X size={11} /></button>}
          </div>
        </div>
      </SectionCard>
      <div className="grid grid-cols-4 gap-4">
        {tile('Entries', fmtNum(d.range_rows, 0), `in the last ${d.days} day${d.days === 1 ? '' : 's'}`, d.range_rows ? 'warn' : 'ok')}
        {tile('Occurrences', fmtNum(d.range_occurrences, 0), 'repeats are counted once per run, with their count')}
        {tile('Distinct errors', fmtNum((d.by_code || []).length, 0), (d.by_code || []).length >= 40 ? 'top 40 shown' : 'codes seen')}
        {tile('Last error', d.last_age_h != null ? fmtAgeHrs(d.last_age_h) : 'none', d.last_at || 'nothing logged in this range', recent ? 'crit' : undefined)}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Occurrences per day">
          {days_.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Nothing logged in this range.</p> : (
            <div className="p-3" style={{ height: 190 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={days_} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
              <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={30} /><YAxis tick={axis} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' occurrences · ' + p.payload.rows + ' entries', p.payload.label]} />
              <Bar dataKey="occurrences" fill={c.crit} radius={[3, 3, 0, 0]} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>)}
        </SectionCard>
        <SectionCard c={c} title="Top errors (click to filter)">
          <div className="tbl-scroll" style={{ maxHeight: 190, overflowY: 'auto' }}><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Code', 'Entries', 'Occurrences', 'Last seen'].map((h) => <th key={h} className="text-left font-normal px-4 py-1.5 text-xs">{h}</th>)}</tr></thead>
            <tbody>{(d.by_code || []).map((k) => (<tr key={k.code} className="row-hover cursor-pointer" onClick={() => setF({ ...f, code: f.code === k.code ? '' : k.code })} style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: f.code === k.code ? c.raised : 'transparent' }}><td className="px-4 py-1.5 mono text-xs">{k.code}</td><td className="px-4 py-1.5 mono text-xs">{k.rows}</td><td className="px-4 py-1.5 mono text-xs">{k.occurrences}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textTertiary }}>{fmtAgeHrs(k.last_age_h)}</td></tr>))}</tbody></table></div>
        </SectionCard>
      </div>
      <SectionCard c={c} title={`Logged entries (${rows.length}${d.truncated ? ' of the newest ' + (d.rows || []).length + ' — narrow the range or filter' : ''})`}>
        <div className="tbl-scroll"><DataTable c={c} rows={rows} rowKey={(r) => r.srno} empty="No entries match." thClass="px-4 py-2" cols={[{ key: 'at', label: 'When' }, { key: 'db_name', label: 'Database' }, { key: 'db_role', label: 'Role' }, { key: 'pdb_name', label: 'PDB' }, { key: 'code', label: 'Error' }, { key: 'occurrences', label: 'Times', type: 'num' }, { key: 'line', label: 'Message' }, { key: 'remarks', label: 'Remarks' }]}
          renderRow={(r) => (
            <tr className="row-hover cursor-pointer" onClick={() => setOpen(r)} style={{ borderTop: `1px solid ${c.hairline}` }} title="Open this entry with its context">
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }}>{r.at || '—'}</td><td className="px-4 py-2 mono text-xs">{r.db_name || '—'}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.db_role || '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textTertiary }}>{r.pdb_name || '—'}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.crit, whiteSpace: 'nowrap' }}>{r.code}</td><td className="px-4 py-2 mono text-xs text-right">{r.occurrences != null ? r.occurrences : '—'}</td>
              <td className="px-4 py-2 text-xs" style={{ maxWidth: 380, color: c.textSecondary }} title={r.line}>{(r.line || '').length > 110 ? r.line.slice(0, 109) + '…' : r.line}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary, maxWidth: 160 }}>{r.remarks || ''}</td>
            </tr>)} /></div>
      </SectionCard>
      <SectionCard c={c} title={`Ignore rules (${(d.rules || []).length})`} action={<button onClick={() => setShowRules(!showRules)} className="focusable text-xs" style={{ color: c.signal }}>{showRules ? 'Hide' : 'Show'}</button>}>
        {showRules && ((d.rules || []).length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{d.rules_message || 'No ignore rules found.'}</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Code', 'Applies to', 'Active', 'Why'].map((h) => <th key={h} className="text-left font-normal px-4 py-1.5 text-xs">{h}</th>)}</tr></thead>
            <tbody>{d.rules.map((r, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.5 }}><td className="px-4 py-1.5 mono text-xs">{r.code}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textSecondary }}>{r.role}</td><td className="px-4 py-1.5 text-xs">{r.enabled ? 'yes' : 'no'}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textTertiary }}>{r.info || '—'}</td></tr>))}</tbody></table>))}
        {!showRules && <p className="px-5 pb-3 text-[11px]" style={{ color: c.textTertiary }}>Errors matching these codes were skipped when the monitoring script logged — a line is ignored when a listed code is followed by a non-digit. COMMON applies everywhere, PRIMARY / STANDBY by role.</p>}
      </SectionCard>
      <AlertDetail c={c} open={!!open} row={open} onClose={() => setOpen(null)} read={read} />
    </div>
  );
}
export function AlertLive({ c, read, rules, dbRole }) {
  const [running, setRunning] = useState(false); const [lines, setLines] = useState([]); const [meta, setMeta] = useState(null); const [err, setErr] = useState('');
  const [f, setF] = useState({ errors: false, hideIgnored: false, q: '', pdb: '' }); const [auto, setAuto] = useState(true); const [note, setNote] = useState('');
  const pos = useRef(null); const busy = useRef(false); const fails = useRef(0); const startedAt = useRef(0); const seq = useRef(0); const pane = useRef(null);
  const firstEnd = useRef(Infinity); const seenLen = useRef(0); const [unseen, setUnseen] = useState(0);
  const matcher = useMemo(() => alertIgnoreMatcher(rules, dbRole), [rules, dbRole]);
  const poll = useCallback(async () => {
    if (busy.current) return; busy.current = true;
    try {
      const p = pos.current == null ? { kb: 64 } : { pos: pos.current };
      const d = await read(p, true);
      fails.current = 0; setErr(''); pos.current = d.pos; setMeta({ file: d.file, path: d.path, size: d.size, role: d.role, status: d.status, age_s: d.age_s, at: new Date() });
      const add = []; if (d.rotated) add.push({ k: ++seq.current, sys: 'the alert log was rotated — continuing from the new file' }); if (d.gap && pos.current != null && d.lines.length) add.push({ k: ++seq.current, sys: 'a lot was written at once — older lines were skipped' });
      for (const l of d.lines) add.push({ k: ++seq.current, t: l.t, c: l.c, p: l.p });
      if (firstEnd.current === Infinity) firstEnd.current = seq.current;      // the initial 64 KB arrives still; only lines after it slide in
      if (add.length) setLines((cur) => { const n = cur.concat(add); return n.length > LIVE_MAX_LINES ? n.slice(n.length - LIVE_MAX_LINES) : n; });
    } catch (e) { fails.current += 1; setErr(e.message); if (fails.current >= 3) { setRunning(false); setNote('Stopped after 3 failed reads.'); } }
    busy.current = false;
  }, [read]);
  useEffect(() => {
    if (!running) return undefined;
    startedAt.current = Date.now(); setNote(''); poll();
    const t = setInterval(() => { if (Date.now() - startedAt.current > LIVE_AUTOSTOP_MS) { setRunning(false); setNote('Paused after 10 minutes — press Start to continue.'); return; } poll(); }, 4000);
    return () => clearInterval(t);
  }, [running, poll]);
  useEffect(() => { if (auto && pane.current) pane.current.scrollTop = pane.current.scrollHeight; }, [lines, auto]);
  // follow: scrolling up pauses following and counts what arrives meanwhile; back at the bottom resumes
  useEffect(() => { const grown = Math.max(0, lines.length - seenLen.current); seenLen.current = lines.length; if (auto) setUnseen(0); else if (grown) setUnseen((u) => u + grown); }, [lines, auto]);
  const onPaneScroll = () => { const el = pane.current; if (!el) return; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28; if (!atBottom && auto) setAuto(false); else if (atBottom && !auto) setAuto(true); };
  const marked = useMemo(() => lines.map((l) => (l.sys ? l : { ...l, ign: lineHasError(l) ? matcher(l.t) : null })), [lines, matcher]);
  const q = f.q.trim().toLowerCase();
  const baseShown = marked.filter((l) => l.sys || ((!f.errors || (lineHasError(l) && !l.ign)) && (!f.hideIgnored || !l.ign) && (!f.pdb || l.p === f.pdb) && (!q || l.t.toLowerCase().includes(q))));
  // R3b: with "Errors only" on, keep the timestamp line that directly precedes each shown error so the
  // error keeps its context (the timestamp/detail line was otherwise dropped).
  const shown = f.errors ? (() => { const out = []; for (const l of baseShown) { if (!l.sys && lineHasError(l) && !l.ign) { const prev = marked[marked.indexOf(l) - 1]; if (prev && !prev.sys && ALERT_TS_RE.test(prev.t) && !out.some((x) => x.k === prev.k)) out.push(prev); } out.push(l); } return out; })() : baseShown;
  const nErr = marked.filter((l) => lineHasError(l) && !l.ign).length; const nIgn = marked.filter((l) => l.ign).length;
  const pdbs = [...new Set(lines.filter((l) => l.p).map((l) => l.p))].sort();
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs px-3 py-2 rounded-lg" style={{ backgroundColor: hexToRgba(c.info, 0.08), border: `1px solid ${hexToRgba(c.info, 0.3)}`, color: c.textPrimary }}><b style={{ color: c.info }}>LIVE</b> — the raw alert log, <b>not de-noised</b>. Lines your ignore list would skip are dimmed and tagged; the Historical view is the logged record.</div>
      <SectionCard c={c}>
        <div className="p-3 flex items-center gap-2 flex-wrap">
          <button onClick={() => setRunning(!running)} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: running ? hexToRgba(c.crit, 0.16) : c.signal, color: running ? c.crit : c.onSignal }}>{running ? 'Pause' : (lines.length ? 'Resume' : 'Start')}</button>
          <button onClick={() => { setLines([]); pos.current = null; }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Clear</button>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={f.errors} onChange={(e) => setF({ ...f, errors: e.target.checked })} style={{ accentColor: c.signal }} />Errors only</label>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={f.hideIgnored} onChange={(e) => setF({ ...f, hideIgnored: e.target.checked })} style={{ accentColor: c.signal }} />Hide ignored</label>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} style={{ accentColor: c.signal }} />Follow</label>
          {pdbs.length > 0 && <select aria-label="PDB" value={f.pdb} onChange={(e) => setF({ ...f, pdb: e.target.value })} className="focusable text-xs px-2 py-1.5 rounded-md" style={sel}><option value="">All PDBs</option>{pdbs.map((x) => <option key={x}>{x}</option>)}</select>}
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 160 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Filter lines…" aria-label="Filter lines" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
        </div>
        <div className="px-3 pb-2 flex items-center gap-3 text-[11px] flex-wrap" style={{ color: c.textTertiary }}>
          {running && <span className="flex items-center gap-1.5"><StatusDot status="ok" c={c} size={6} />live</span>}
          {meta ? <span>{meta.path} · {fmtB(meta.size)} · {meta.role || '—'} · last written {meta.age_s < 90 ? meta.age_s + ' s' : Math.round(meta.age_s / 60) + ' min'} ago</span> : <span>Press Start to begin reading the alert log (last 64 KB first, then new lines every 4 s).</span>}
          <span className="ml-auto">{lines.length} lines · <span style={{ color: nErr ? c.crit : undefined }}>{nErr} errors</span> · {nIgn} ignored</span>
        </div>
      </SectionCard>
      {err && <LiveErr c={c} msg={err} />}{note && <p className="text-xs" style={{ color: c.warn }}>{note}</p>}
      <div className="relative rounded-xl overflow-hidden" style={{ backgroundColor: CON.bg, border: `1px solid ${c.mode === 'light' ? '#1C2127' : c.hairline}`, boxShadow: c.mode === 'light' ? '0 12px 32px -16px rgba(0,0,0,0.45)' : 'none' }}>
        <div className="flex items-center gap-3 px-4 h-10 text-[11px]" style={{ backgroundColor: CON.bar, borderBottom: `1px solid ${CON.hair}`, color: CON.dim }}>
          <span className="inline-flex items-center gap-1.5 font-semibold tracking-wider" style={{ color: running ? CON.lime : CON.dim }}><span className={running ? 'breathe' : ''} style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: running ? CON.lime : CON.gutter }} />{running ? 'LIVE' : lines.length ? 'PAUSED' : 'IDLE'}</span>
          <span className="mono truncate" style={{ color: CON.ts }}>{meta ? (meta.file || meta.path) : 'alert log'}</span>
          <span className="ml-auto mono whitespace-nowrap">{lines.length} lines · <span style={{ color: nErr ? CON.err : CON.dim }}>{nErr} errors</span> · {nIgn} ignored</span>
        </div>
        <div ref={pane} onScroll={onPaneScroll} role="log" aria-live="polite" aria-label="Alert log lines" className="mono text-[12px] py-2" style={{ height: 500, overflow: 'auto', lineHeight: 1.55, color: CON.text }}>
          {shown.length === 0 ? <div className="px-4 py-3" style={{ color: CON.dim }}>{lines.length ? 'No lines match the filters.' : running ? 'Waiting for the first lines…' : 'Press Start to stream the alert log.'}</div> : shown.map((l, i) => {
            if (l.sys) return <div key={l.k} className="px-4 py-1 text-center" style={{ color: CON.warn }}>— {l.sys} —</div>;
            const err = lineHasError(l) && !l.ign; const ts = ALERT_TS_RE.test(l.t); const anim = l.k > firstEnd.current;
            return (
              <div key={l.k} className={'flex gap-3 pr-4' + (anim ? ' log-in' : '')} style={{ backgroundColor: err ? CON.errBg : 'transparent', borderLeft: `2px solid ${err ? CON.err : 'transparent'}`, opacity: l.ign ? 0.55 : 1, marginTop: ts && i ? 6 : 0, paddingTop: ts && i ? 4 : 0, borderTop: ts && i ? `1px solid ${CON.hair}` : 'none' }}>
                <span className="select-none text-right shrink-0" aria-hidden="true" style={{ width: 46, color: CON.gutter }}>{i + 1}</span>
                <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', flex: 1, color: l.ign ? CON.dim : err ? '#FFD1D5' : ts ? CON.ts : CON.text }}>{hiCodes(l.t)}{l.ign && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'rgba(148,163,184,0.14)', color: CON.dim }}>ignored · {l.ign.code}</span>}</span>
              </div>);
          })}
        </div>
        {!auto && unseen > 0 && <button onClick={() => { setAuto(true); setUnseen(0); if (pane.current) pane.current.scrollTop = pane.current.scrollHeight; }} className="pop-in focusable absolute left-1/2 -translate-x-1/2 bottom-4 inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 h-8 rounded-full" style={{ backgroundColor: CON.lime, color: '#0B0D10', boxShadow: '0 8px 24px -8px rgba(184,242,74,0.6)' }}><ArrowDown size={13} />{unseen} new line{unseen === 1 ? '' : 's'}</button>}
      </div>
    </div>
  );
}
// ---- Batch 78: does DBOps watch this log (agent 1.30.0 turns new errors into alerts after the ignore list), how the instance last
//      went down, block corruption. One quiet line above the views; nothing when the hub has no data yet (older agent / before 053).
const STOP_WORDS = { clean: 'clean shutdown', abort: 'SHUTDOWN ABORT', crash: 'crash', reboot: 'server restarted without a shutdown', unknown: 'not recorded in the log' };
export function watchSource(rf, copy) {
  const r = String(rf || '');
  if (r.startsWith('own:')) return { tone: 'ok', text: `its own ignore list (${r.slice(4)}${copy && copy.count != null ? ', ' + copy.count + ' rules' : ''})` };
  if (r.startsWith('hub:')) return { tone: 'ok', text: `the ignore list of ${r.slice(4)}` };
  return { tone: 'warn', text: 'no ignore list (every error is reported)' };
}
export function stopLine(s) {
  if (!s) return null;
  const how = s.kind === 'clean' && s.mode ? `SHUTDOWN ${String(s.mode).toUpperCase()}` : STOP_WORDS[s.kind] || s.kind;
  return `${how}${s.at ? ' · ' + fmtSince(s.at) : ''}${s.started ? ' · up again ' + fmtSince(s.started) : ' · not started since'}`;
}
export function AlertWatchStrip({ c, dbId }) {
  const [w, setW] = useState(null);
  useEffect(() => { let live = true; api('/api/databases/' + dbId + '/alert-watch').then((d) => live && setW(d)).catch(() => live && setW(null)); return () => { live = false; }; }, [dbId]);
  if (!w || w.ready === false || (w.watching == null && !w.stop && !w.corruption)) return null;
  const src = watchSource(w.rules_from, w.ignore_copy);
  const cor = w.corruption; const bad = cor && cor.blocks > 0;
  const item = (label, value, tone) => (<span className="inline-flex items-center gap-1.5"><span style={{ color: c.textTertiary }}>{label}</span><span style={{ color: tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.textPrimary }}>{value}</span></span>);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs px-4 py-2.5 rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <span className="inline-flex items-center gap-2 font-medium"><StatusDot c={c} status={w.watching ? 'ok' : w.error ? 'warn' : null} />{w.watching ? 'DBOps watches this log' : 'Not watched by DBOps'}</span>
      {w.watching && item('New errors become alerts, after', src.text, src.tone === 'warn' ? 'warn' : null)}
      {!w.watching && w.error && item('Why', w.error, 'warn')}
      {w.stop && item('Last stop', stopLine(w.stop), w.stop.kind === 'crash' ? 'crit' : w.stop.kind === 'clean' ? null : 'warn')}
      {cor && item('Block corruption', bad ? `${cor.blocks} corrupt block${cor.blocks === 1 ? '' : 's'} in ${cor.files} file${cor.files === 1 ? '' : 's'}` : 'none', bad ? 'crit' : null)}
      {w.at && <span className="ml-auto" style={{ color: c.textTertiary }}>reported {ago(w.at)}</span>}
    </div>);
}
export function AlertLogTab({ c, dbId, dbName, canRun }) {
  const [mode, setMode] = useState('history'); const [days, setDays] = useState(14); const [scope, setScope] = useState('this');
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const [ignoreOpen, setIgnoreOpen] = useState(false);   // Batch 78b
  const read = useCallback(async (params, fresh) => {
    const p = new URLSearchParams({ database_id: String(dbId), ...params }); if (fresh) p.set('fresh', '1');
    const kind = params.pos != null || params.kb != null ? 'alerttail' : 'alerthistory';
    return (await api('/api/cur/live/' + kind + '?' + p.toString()))[kind];
  }, [dbId]);
  const load = useCallback(async (fresh) => {
    setSt((s) => ({ ...s, loading: true, error: null }));
    try { const p = { mode: 'list', days }; if (scope === 'this' && dbName) p.dbname = dbName; setSt({ loading: false, data: await read(p, fresh), error: null }); } catch (e) { setSt({ loading: false, data: null, error: e.message }); }
  }, [read, days, scope, dbName]);
  useEffect(() => { load(false); }, [load]);
  const seg = (id, label) => (<button key={id} onClick={() => setMode(id)} className="focusable text-sm px-5 py-1.5 rounded-md" style={{ backgroundColor: mode === id ? c.raised : 'transparent', color: mode === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  return (
    <div className="flex flex-col gap-4">
      <AlertWatchStrip c={c} dbId={dbId} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('history', 'Historical')}{seg('live', 'Live')}</div>
        <button type="button" onClick={() => setIgnoreOpen(true)} title="Which ORA- errors are ignored on this database and the others; change them here"
          className="focusable ml-auto inline-flex items-center gap-2 text-xs font-medium px-3 py-2 rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
          <ListFilter size={14} style={{ color: c.signal }} />ORA ignore list</button>
      </div>
      <OraIgnoreDialog c={c} open={ignoreOpen} onClose={() => setIgnoreOpen(false)} dbId={dbId} dbName={dbName} canEdit={canRun} />
      {mode === 'history'
        ? <AlertHistory c={c} st={st} days={days} setDays={setDays} scope={scope} setScope={setScope} dbName={dbName} onReload={() => load(true)} read={read} canRun={canRun} dbId={dbId} />
        : <AlertLive c={c} read={read} rules={st.data && st.data.rules} dbRole={st.data && st.data.db_role} />}
    </div>
  );
}
// ---- Alert log console palette: always a dark inset (a terminal), in both themes ----
export const CON = { bg: '#07090B', bar: '#0D1013', hair: '#1C2127', text: '#C5CCD4', dim: '#5F6873', ts: '#7C8691', err: '#FF6B78', errBg: 'rgba(255,92,108,0.08)', warn: '#F5B53D', lime: '#B8F24A', gutter: '#3A424C' };
export function hiCodes(text) {
  const parts = String(text).split(/((?:ORA|UDE|TNS|EXP)-[0-9]+)/g);
  return parts.map((p, i) => (i % 2 === 1 && isErrCode(p) ? <span key={i} className="px-1 rounded font-semibold" style={{ backgroundColor: 'rgba(255,92,108,0.16)', color: CON.err }}>{p}</span> : p));
}
