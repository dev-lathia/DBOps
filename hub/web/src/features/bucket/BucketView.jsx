// features/bucket/BucketView.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { AlertTriangle, Calendar, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock, Download, List, Search } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { BK_KIND_ORDER, BK_SCHED, BK_TYPES, bucketCoverage, bucketSetsCsv, groupIntoSets } from '../../lib/bucketParser';
import { _pad2, fmtBytes, fmtDate, fmtDateTime, fmtNum } from '../../lib/format';
import { LiveSpinner, Modal, WarnNote } from '../../design/components/core';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { SectionCard } from '../../design/components/card';
import { DataTable, selStyle } from '../../design/components/DataTable';
import { Check, Select } from '../../design/components/forms';

// ===========================================================================
// ATP OBJECT-STORAGE BUCKET BROWSER (Batch 30 → rebuilt as a set-aware browser in Batch 31b / F-2c).
// The backups of the ATP-hosted databases live in OCI Object Storage buckets. The hub lists EVERY active bucket in one read
// (GET /api/atp/bucket-objects/all → DBMS_CLOUD.LIST_OBJECTS, metadata only, a SELECT). This view parses the object NAMES into backup
// SETS — one run = one 2nd-level folder, the files inside are its pieces — and shows cards, filters, an accordion table (set row →
// its pieces) and a selection bar. Nothing here can write, download, delete or restore an object; "Export CSV" only saves the listed
// metadata of the selected rows. Auto-refreshes every BUCKET_REFRESH_MS while the browser tab is visible, never two reads at once.
// An empty / "pending grants" answer is a valid state, not an error. The browser sends IDs only.
// Naming model (ATP-BUCKET-PATTERNS.md):  <SCHEDULE>_<DB>_<DD_MM_YYYY>/<DB>_<TYPE>_<MonDDYYYY>/<file>
// ===========================================================================
export const BUCKET_KIND_NOTE = {
  privilege: 'Pending grants — the ATP user cannot run DBMS_CLOUD.LIST_OBJECTS yet. This view fills in by itself once EXECUTE on DBMS_CLOUD is granted.',
  credential: 'Object Storage rejected the credential used for this bucket.',
  not_found: 'The bucket (or its location) was not found.',
  network: 'The database could not reach Object Storage.',
};
export const BUCKET_REFRESH_MS = 15000;     // the batch-30 cadence (like the other live views); paused while the browser tab is hidden
export const bkStatusMeta = (c) => ({
  complete: { label: 'Complete', color: c.ok, Icon: CheckCircle2 },
  incomplete: { label: 'Incomplete', color: c.crit, Icon: AlertTriangle },
  empty_log: { label: '0-byte log', color: c.warn, Icon: AlertTriangle },
  no_log: { label: 'No log', color: c.warn, Icon: AlertTriangle },
  stale: { label: 'Stale', color: c.warn, Icon: Clock },
  other: { label: 'Other', color: c.textTertiary, Icon: Circle },
});
export const BK_STATUS_LABEL = { complete: 'Complete', incomplete: 'Incomplete', empty_log: '0-byte log', no_log: 'No log', stale: 'Stale', other: 'Other' };
export const BK_TONE = (c, t) => (t === 'ok' ? c.ok : t === 'warn' ? c.warn : t === 'crit' ? c.crit : c.textTertiary);
export function BkStatus({ c, s }) {
  const m = bkStatusMeta(c)[s.status] || bkStatusMeta(c).other; const I = m.Icon;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap" data-tip={s.issues.join(' · ') || m.label} style={{ backgroundColor: hexToRgba(m.color, 0.12), color: m.color }}>
      <I size={11} />{m.label}{s.stale && s.status !== 'stale' && <Clock size={11} style={{ marginLeft: 2 }} />}
    </span>
  );
}
export function BkPieces({ c, s }) {
  const rows = [...s.files];
  for (const n of s.missing) rows.push({ name: 'missing-' + n, file: `piece ${n} of ${s.expected} — not in the bucket`, missing: true, set: n, kind: 'piece', bytes: null });
  rows.sort((a, b) => (BK_KIND_ORDER[a.kind] ?? 9) - (BK_KIND_ORDER[b.kind] ?? 9) || (a.set ?? 999) - (b.set ?? 999));
  return (
    <div className="px-5 py-3 flex flex-col gap-2" style={{ backgroundColor: c.raised }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: c.textTertiary }}>
        <span className="mono" style={{ wordBreak: 'break-all' }}>{s.bucket} / {s.folder}</span>
        <span>{s.files.length} file{s.files.length === 1 ? '' : 's'} · {fmtBytes(s.size)}</span>
      </div>
      {s.issues.length > 0 && <div className="text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: hexToRgba(s.status === 'incomplete' ? c.crit : c.warn, 0.1), color: s.status === 'incomplete' ? c.crit : c.warn }}>{s.issues.join(' · ')}</div>}
      <table className="w-full text-xs">
        <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal py-1 pr-3">File</th><th className="text-left font-normal py-1 pr-3">Kind</th><th className="text-right font-normal py-1 pr-3">Size</th><th className="text-left font-normal py-1">Created (IST)</th></tr></thead>
        <tbody>{rows.map((f) => {
          const bad = f.missing || (f.kind === 'log' && f.bytes === 0) || (f.kind === 'piece' && f.bytes === 0);
          const col = f.missing ? c.crit : bad ? c.warn : c.textPrimary;
          return (<tr key={f.name} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="py-1.5 pr-3 mono" style={{ color: col, wordBreak: 'break-all' }}>{bad && <AlertTriangle size={11} className="inline mr-1" style={{ verticalAlign: '-1px' }} />}{f.file}</td>
            <td className="py-1.5 pr-3" style={{ color: c.textSecondary }}>{f.missing ? 'missing' : f.kind === 'piece' ? (f.set != null ? `piece ${f.set}` : 'piece') : f.kind === 'extra' ? 'RMAN file' : f.kind}</td>
            <td className="py-1.5 pr-3 text-right mono" data-tip={f.bytes != null ? fmtNum(f.bytes, 0) + ' bytes' : ''}>{f.missing ? '—' : fmtBytes(f.bytes)}</td>
            <td className="py-1.5 mono" style={{ color: c.textSecondary }}>{f.missing ? '—' : fmtDateTime(f.created)}</td></tr>);
        })}</tbody>
      </table>
    </div>
  );
}
export function BkCompare({ c, a, b, onClose }) {
  const diff = (b.size || 0) - (a.size || 0); const pct = a.size ? (diff / a.size) * 100 : null;
  const line = (label, fa, fb) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1.5 pr-3 text-xs" style={{ color: c.textTertiary }}>{label}</td><td className="py-1.5 pr-3 text-xs mono">{fa}</td><td className="py-1.5 text-xs mono">{fb}</td></tr>);
  const pieceList = (s) => (<div className="flex flex-col gap-0.5">{s.files.map((f) => <div key={f.name} className="flex justify-between gap-2 text-[11px] mono"><span className="truncate" data-tip={f.file} data-tip-cut="1">{f.file}</span><span style={{ color: c.textSecondary }}>{fmtBytes(f.bytes)}</span></div>)}</div>);
  return (
    <Modal open onClose={onClose} title="Compare two backup sets" width={860} c={c}>
      <div className="p-5 flex flex-col gap-4">
        <table className="w-full"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal text-xs pb-1" /><th className="text-left font-normal text-xs pb-1">A</th><th className="text-left font-normal text-xs pb-1">B</th></tr></thead>
          <tbody>
            {line('Bucket / DB', `${a.bucket} · ${a.db || '—'}`, `${b.bucket} · ${b.db || '—'}`)}
            {line('Type', BK_TYPES[a.type], BK_TYPES[b.type])}
            {line('Schedule', a.schedule || '—', b.schedule || '—')}
            {line('Date', fmtDate(a.date), fmtDate(b.date))}
            {line('Pieces', a.expected ? `${a.present}/${a.expected}` : a.files.length + ' files', b.expected ? `${b.present}/${b.expected}` : b.files.length + ' files')}
            {line('Size', fmtBytes(a.size), fmtBytes(b.size))}
            {line('Latest piece (IST)', fmtDateTime(a.latest), fmtDateTime(b.latest))}
            {line('Status', BK_STATUS_LABEL[a.status], BK_STATUS_LABEL[b.status])}
          </tbody></table>
        <p className="text-xs" style={{ color: c.textSecondary }}>B is <span className="mono" style={{ color: c.textPrimary }}>{diff >= 0 ? '+' : '−'}{fmtBytes(Math.abs(diff))}</span>{pct != null && <> ({diff >= 0 ? '+' : '−'}{fmtNum(Math.abs(pct), 1)}%)</>} compared with A.</p>
        <div className="grid grid-cols-2 gap-4"><div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>A — files</p>{pieceList(a)}</div><div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>B — files</p>{pieceList(b)}</div></div>
      </div>
    </Modal>
  );
}
export function BkBar({ c, label, value, total, color }) {
  const w = total > 0 ? Math.max(2, (value / total) * 100) : 0;
  return (<div className="flex flex-col gap-1"><div className="flex justify-between text-[11px]"><span style={{ color: c.textSecondary }}>{label}</span><span className="mono" style={{ color: c.textPrimary }}>{fmtBytes(value)}</span></div><div className="h-1.5 rounded" style={{ backgroundColor: c.raised }}><div className="h-1.5 rounded" style={{ width: w + '%', backgroundColor: color || c.signal }} /></div></div>);
}
// Batch 66: onlyDb = show only this database's sets (the Bucket tab inside an ATP database); the Bucket under the ATP server shows all.
export function BucketView({ c, dbId = null, embedded = false, onlyDb = null }) {
  const [cfg, setCfg] = useState(null); const [cfgErr, setCfgErr] = useState('');
  const [dbSel, setDbSel] = useState(dbId);
  const [res, setRes] = useState(null); const [loading, setLoading] = useState(false); const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(''); const [autoNote, setAutoNote] = useState('');
  const [f, setF] = useState({ bucket: '', db: '', type: '', schedule: '', status: '', from: '', to: '', q: '' });
  const [open, setOpen] = useState(null); const [sel, setSel] = useState(() => new Set()); const [cmp, setCmp] = useState(false);
  const reqSeq = useRef(0); const inFlight = useRef(false);
  const dId = dbId != null ? dbId : dbSel;
  useEffect(() => {
    let live = true;
    api('/api/atp/buckets').then((d) => { if (!live) return; setCfg(d); if (dbId == null && d.databases.length) setDbSel((cur) => cur || d.databases[0].id); })
      .catch((e) => { if (live) setCfgErr(e.message); });
    return () => { live = false; };
  }, [dbId]);
  const load = useCallback(async (auto = false) => {
    if (!dId || inFlight.current) return;             // never two reads at once (the hub would 429 the second anyway)
    inFlight.current = true; const seq = ++reqSeq.current; setBusy(true); if (!auto) { setLoading(true); setErr(''); }
    try {
      const r = await api(`/api/atp/bucket-objects/all?database_id=${encodeURIComponent(dId)}`);
      if (seq === reqSeq.current) { setRes(r); setErr(''); setAutoNote(''); }
    } catch (e) {
      if (seq === reqSeq.current) { if (auto) setAutoNote('Last auto-refresh did not run: ' + e.message); else { setErr(e.message); } }
    } finally {
      inFlight.current = false;
      if (seq === reqSeq.current) { setBusy(false); setLoading(false); }
    }
  }, [dId]);
  useEffect(() => { if (!dId) return; setRes(null); setOpen(null); setSel(new Set()); load(false); }, [dId, load]);
  useEffect(() => {
    if (!dId) return;
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(true); }, BUCKET_REFRESH_MS);
    return () => clearInterval(t);
  }, [dId, load]);

  const buckets = (res && res.buckets) || [];
  const okBuckets = buckets.filter((b) => b.ok);
  const failed = buckets.filter((b) => !b.ok);
  const allPending = buckets.length > 0 && failed.length === buckets.length && failed.every((b) => b.kind === 'privilege');
  const truncated = okBuckets.filter((b) => b.truncated);
  const objects = useMemo(() => { const out = []; for (const b of okBuckets) for (const o of b.objects || []) out.push({ ...o, bucket: b.label || b.name }); return out; }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const onlyKey = onlyDb ? String(onlyDb).toLowerCase().replace(/[^a-z0-9]/g, '') : null;   // folder names carry the DB name in lower case
  const allSets = useMemo(() => groupIntoSets(objects), [objects]);
  const sets = useMemo(() => (onlyKey ? allSets.filter((s) => s.db === onlyKey) : allSets), [allSets, onlyKey]);
  const cov = useMemo(() => bucketCoverage(sets), [sets]);
  const scheduled = useMemo(() => sets.filter((s) => s.status !== 'other'), [sets]);
  const dbs = cov.dbs;
  // newest FULL backup per DB (DataPump full or RMAN full) — what a DBA restores from; falls back to the newest run of any type
  const latestByDb = useMemo(() => dbs.map((db) => ({ db, s: scheduled.find((x) => x.db === db && (x.type === 'full_dump' || x.type === 'rman_full')) || scheduled.find((x) => x.db === db) || null })), [dbs, scheduled]);
  const storage = useMemo(() => {
    const byDb = new Map(), byType = new Map(); let total = 0;
    for (const s of sets) { total += s.size; const kd = s.db || 'other (loose files)'; byDb.set(kd, (byDb.get(kd) || 0) + s.size); const kt = s.status === 'other' ? 'other' : s.type; byType.set(kt, (byType.get(kt) || 0) + s.size); }
    const srt = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
    return { total, byDb: srt(byDb), byType: srt(byType) };
  }, [sets]);
  const health = useMemo(() => ({
    incomplete: sets.filter((s) => s.status === 'incomplete').length,
    log: sets.filter((s) => s.status === 'empty_log' || s.status === 'no_log' || ((s.emptyLog || s.noLog) && s.status !== 'other')).length,
    stale: sets.filter((s) => s.stale).length,
    other: sets.filter((s) => s.status === 'other').length,
  }), [sets]);
  const qq = f.q.trim().toLowerCase();
  const statusOk = (s) => !f.status || (f.status === 'log' ? (s.emptyLog || s.noLog) && s.status !== 'other' : f.status === 'stale' ? s.stale : s.status === f.status);
  const shown = useMemo(() => sets.filter((s) =>
    (!f.bucket || s.bucket === f.bucket) && (!f.db || s.db === f.db) && (!f.type || (f.type === 'other' ? s.status === 'other' : s.type === f.type && s.status !== 'other')) &&
    (!f.schedule || s.schedule === f.schedule) && statusOk(s) && (!f.from || (s.date && s.date >= f.from)) && (!f.to || (s.date && s.date <= f.to)) &&
    (!qq || String(s.folder || '').toLowerCase().includes(qq) || s.files.some((x) => x.file.toLowerCase().includes(qq)))), [sets, f, qq]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFv = (k, v) => setF((cur) => ({ ...cur, [k]: v }));
  const anyFilter = Object.values(f).some(Boolean);
  const selected = sets.filter((s) => sel.has(s.key));
  const selSize = selected.reduce((t, s) => t + s.size, 0);
  const toggleSel = (k) => setSel((cur) => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allShownSel = shown.length > 0 && shown.every((s) => sel.has(s.key));
  const toggleAll = () => setSel((cur) => { const n = new Set(cur); if (allShownSel) shown.forEach((s) => n.delete(s.key)); else shown.forEach((s) => n.add(s.key)); return n; });
  function exportCsv() {
    if (!selected.length) return;
    const d = new Date(); const stamp = d.getFullYear() + _pad2(d.getMonth() + 1) + _pad2(d.getDate()) + '_' + _pad2(d.getHours()) + _pad2(d.getMinutes());
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bucketSetsCsv(selected)], { type: 'text/csv;charset=utf-8' }));
    a.download = `atp_backup_sets_${stamp}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const noDb = cfg && dbId == null && cfg.databases.length === 0;
  const ss = selStyle(c);
  const bucketNames = [...new Set(okBuckets.map((b) => b.label || b.name))];
  const cols = [
    { key: '_sel', plain: true, label: <Check c={c} size={14} checked={allShownSel} onChange={() => toggleAll()} ariaLabel="Select all shown sets" /> },
    { key: '_n', plain: true, label: '#' },
    { key: 'db', label: 'DB', get: (s) => s.db || '(other)' },
    { key: 'type', label: 'Type', get: (s) => BK_TYPES[s.type] || s.type },
    { key: 'schedule', label: 'Schedule', get: (s) => s.schedule || '' },
    { key: 'date', label: 'Date' },
    { key: 'present', label: 'Pieces', type: 'num' },
    { key: 'size', label: 'Size', type: 'num' },
    { key: 'latest', label: 'Latest piece (IST)' },
    { key: 'status', label: 'Status', get: (s) => BK_STATUS_LABEL[s.status] },
  ];
  const td = 'px-3 py-2';
  return (
    <div className="flex flex-col gap-5">
      {onlyKey && <div className="text-xs" style={{ color: c.textTertiary }}>Only the backup sets of <span className="mono" style={{ color: c.textSecondary }}>{onlyKey}</span> (matched by the database name in the folder name).{objects && objects.length > 0 && sets.length === 0 ? ' None found in the buckets — the Bucket under the ATP server shows every database.' : ''}</div>}
      {!embedded && !onlyKey && <div className="text-xs" style={{ color: c.textTertiary }}>Backups in OCI Object Storage, read through the ATP database (metadata only, SELECT-only), grouped into backup sets — one row per run, expand for its pieces. Auto-refreshes; use Refresh to reload now.</div>}
      <SectionCard c={c} title="Object Storage backups" action={<button onClick={() => load(false)} disabled={!dId || busy} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: !dId || busy ? 0.5 : 1 }}><RefreshMark size={13} busy={busy} />Refresh</button>}>
        <div className="px-5 py-3 flex flex-wrap items-center gap-3">
          {cfgErr && <span className="text-xs" style={{ color: c.crit }}>{cfgErr}</span>}
          {!cfg && !cfgErr && <span className="text-xs" style={{ color: c.textTertiary }}>Loading…</span>}
          {noDb && <span className="text-xs" style={{ color: c.textSecondary }}>No ATP database is registered (or none in your environments).</span>}
          {cfg && !noDb && dbId == null && cfg.databases.length > 1 && <Select value={dbSel || ''} onChange={(e) => setDbSel(Number(e.target.value))} className="focusable text-sm px-3 py-1.5 rounded-md" style={ss} data-tip="ATP database to read through">{cfg.databases.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.environment}</option>)}</Select>}
          {cfg && !noDb && <span className="text-xs" style={{ color: c.textSecondary }}>{buckets.length ? `${okBuckets.length} of ${buckets.length} bucket${buckets.length === 1 ? '' : 's'} listed · ${fmtNum(objects.length, 0)} objects · ${fmtNum(sets.length, 0)} sets` : `${(cfg.buckets || []).length} bucket${(cfg.buckets || []).length === 1 ? '' : 's'} configured`}</span>}
          {res && res.queried_at && <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>Listed {fmtDateTime(res.queried_at)}</span>}
        </div>
        {autoNote && <div className="px-5 pb-3 text-[11px]" style={{ color: c.textTertiary }}>{autoNote}</div>}
      </SectionCard>

      {loading && !res && <LiveSpinner c={c} label="Listing the bucket…" variant="mixed" />}
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      {allPending && (
        <div className="rounded-lg p-4 text-sm" style={{ backgroundColor: hexToRgba(c.info, 0.08), border: `1px solid ${hexToRgba(c.info, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: c.info }}>No data yet — pending grants</p>
          <p className="mt-1" style={{ color: c.textSecondary }}>{BUCKET_KIND_NOTE.privilege}</p>
        </div>
      )}
      {!allPending && failed.length > 0 && (
        <div className="flex flex-col gap-1.5">{failed.map((b) => (
          <div key={b.id} className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(b.kind === 'privilege' ? c.info : c.warn, 0.08), color: b.kind === 'privilege' ? c.info : c.warn }}>
            <span className="font-medium">{b.label || b.name}:</span> {b.kind === 'privilege' ? 'pending grants' : 'could not list'} — {BUCKET_KIND_NOTE[b.kind] || 'the listing failed.'}{b.message && <span className="mono" style={{ color: c.textTertiary }}> {String(b.message).slice(0, 200)}</span>}
          </div>))}
        </div>
      )}
      {truncated.length > 0 && <WarnNote c={c} list={truncated.map((b) => `${b.label || b.name}: ${fmtNum(b.total, 0)} objects, showing the newest ${fmtNum(b.returned, 0)} — older sets may look incomplete`)} />}

      {res && okBuckets.length > 0 && sets.length === 0 && <p className="text-sm text-center py-8" style={{ color: c.textTertiary }}>The buckets have no objects.</p>}
      {res && sets.length > 0 && (<>
        {latestByDb.length > 0 && (
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(latestByDb.length, 3)}, minmax(0, 1fr))` }}>
            {latestByDb.map(({ db, s }) => (
              <button key={db} onClick={() => setFv('db', f.db === db ? '' : db)} className="focusable text-left rounded-xl p-4 fade-up transition-colors duration-150 row-hover" style={{ backgroundColor: c.surface, border: `1px solid ${f.db === db ? c.signal : s && s.status === 'incomplete' ? hexToRgba(c.crit, 0.5) : c.hairline}` }}>
                <div className="flex items-center justify-between gap-2"><p className="text-xs" style={{ color: c.textTertiary }}>Latest full · <span className="mono" style={{ color: c.textSecondary }}>{db}</span></p>{s && <BkStatus c={c} s={s} />}</div>
                <p className="text-2xl mono mt-1.5" style={{ color: c.textPrimary }}>{s ? fmtDate(s.date) : '—'}</p>
                <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{s ? `${BK_TYPES[s.type]} · ${s.schedule} · ${fmtBytes(s.size)} · ${s.expected ? s.present + '/' + s.expected + ' pieces' : s.files.length + ' files'}` : 'no scheduled run found'}</p>
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <SectionCard c={c} title="Coverage — newest run per schedule">
            {dbs.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No scheduled runs found.</p> : (
              <div className="p-4 overflow-x-auto"><table className="w-full text-xs">
                <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal pb-1.5" />{dbs.map((db) => <th key={db} className="text-left font-normal pb-1.5 mono">{db}</th>)}</tr></thead>
                <tbody>{BK_SCHED.map((sc) => (<tr key={sc} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="py-1.5 pr-2" style={{ color: c.textSecondary }}>{sc}</td>
                  {dbs.map((db) => { const cell = cov.cells[sc][db]; const col = BK_TONE(c, cell.tone); return (
                    <td key={db} className="py-1.5 pr-2"><button onClick={() => setF((cur) => ({ ...cur, db, schedule: sc }))} className="focusable inline-flex items-center gap-1.5 rounded px-1 -mx-1 row-hover" data-tip={cell.set ? `${BK_TYPES[cell.set.type]} · ${fmtDateTime(cell.set.latest)} · ${Math.floor(cell.ageDays || 0)} days ago` : 'no run of this schedule'}>
                      <span className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: cell.tone === 'none' ? 'transparent' : col, border: cell.tone === 'none' ? `1px solid ${c.textTertiary}` : 'none' }} />
                      <span className="mono" style={{ color: cell.set ? c.textPrimary : c.textTertiary }}>{cell.set ? fmtDate(cell.set.date) : 'none'}</span></button></td>); })}
                </tr>))}</tbody></table>
                <p className="text-[10px] mt-2" style={{ color: c.textTertiary }}>green = on time · amber = late · red = overdue (twice the schedule) · hollow = never</p>
              </div>)}
          </SectionCard>
          <SectionCard c={c} title={`Storage — ${fmtBytes(storage.total)}`}>
            <div className="p-4 flex flex-col gap-2.5">
              {storage.byDb.map(([k, v]) => <BkBar key={'d' + k} c={c} label={k} value={v} total={storage.total} />)}
              <div style={{ borderTop: `1px solid ${c.hairline}` }} className="my-0.5" />
              {storage.byType.map(([k, v]) => <BkBar key={'t' + k} c={c} label={BK_TYPES[k] || k} value={v} total={storage.total} color={hexToRgba(c.signal, 0.55)} />)}
            </div>
          </SectionCard>
          <SectionCard c={c} title="Health">
            <div className="p-4 grid grid-cols-2 gap-3">
              {[['incomplete', 'Incomplete sets', health.incomplete, 'crit'], ['log', 'Log problems', health.log, 'warn'], ['stale', 'Stale (overdue)', health.stale, 'warn'], ['other', 'Other / loose', health.other, null]].map(([k, label, n, tone]) => (
                <button key={k} onClick={() => setFv('status', f.status === k ? '' : k)} className="focusable text-left rounded-lg p-3 row-hover" style={{ backgroundColor: c.raised, border: `1px solid ${f.status === k ? c.signal : 'transparent'}` }}>
                  <p className="text-[11px]" style={{ color: c.textTertiary }}>{label}</p>
                  <p className="text-xl mono mt-0.5" style={{ color: n && tone ? BK_TONE(c, tone) : c.textPrimary }}>{fmtNum(n, 0)}</p>
                </button>))}
            </div>
          </SectionCard>
        </div>

        <SectionCard c={c} title={`Backup sets (${fmtNum(shown.length, 0)}${shown.length !== sets.length ? ' of ' + fmtNum(sets.length, 0) : ''})`} action={anyFilter ? <button onClick={() => setF({ bucket: '', db: '', type: '', schedule: '', status: '', from: '', to: '', q: '' })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Clear filters</button> : null}>
          <div className="px-5 py-3 flex flex-wrap items-center gap-2" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            {bucketNames.length > 1 && <Select value={f.bucket} onChange={(e) => setFv('bucket', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Bucket"><option value="">All buckets</option>{bucketNames.map((b) => <option key={b} value={b}>{b}</option>)}</Select>}
            <Select value={f.db} onChange={(e) => setFv('db', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Database"><option value="">All DBs</option>{dbs.map((d) => <option key={d} value={d}>{d}</option>)}</Select>
            <Select value={f.type} onChange={(e) => setFv('type', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Type"><option value="">All types</option>{['full_dump', 'nodata', 'additional', 'rman_full', 'rman_incr', 'other'].map((t) => <option key={t} value={t}>{BK_TYPES[t]}</option>)}</Select>
            <Select value={f.schedule} onChange={(e) => setFv('schedule', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Schedule"><option value="">All schedules</option>{BK_SCHED.map((s) => <option key={s} value={s}>{s}</option>)}</Select>
            <Select value={f.status} onChange={(e) => setFv('status', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Status"><option value="">All statuses</option><option value="complete">Complete</option><option value="incomplete">Incomplete</option><option value="log">Log problems</option><option value="stale">Stale</option><option value="other">Other</option></Select>
            <span className="inline-flex items-center gap-1 text-xs" style={{ color: c.textTertiary }}><Calendar size={12} /><input type="date" value={f.from} onChange={(e) => setFv('from', e.target.value)} className="focusable text-xs px-2 py-1 rounded-md" style={ss} aria-label="From date" />–<input type="date" value={f.to} onChange={(e) => setFv('to', e.target.value)} className="focusable text-xs px-2 py-1 rounded-md" style={ss} aria-label="To date" /></span>
            <span className="relative"><Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2" style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setFv('q', e.target.value)} placeholder="Search folders / files…" className="focusable text-xs pl-6 pr-2.5 py-1.5 rounded-md" style={{ ...ss, minWidth: 200 }} /></span>
          </div>
          {sel.size > 0 && (
            <div className="px-5 py-2 flex flex-wrap items-center gap-3 text-xs" style={{ backgroundColor: hexToRgba(c.signal, 0.08), borderBottom: `1px solid ${c.hairline}` }}>
              <span style={{ color: c.textPrimary }}><span className="mono">{selected.length}</span> set{selected.length === 1 ? '' : 's'} · <span className="mono">{fmtBytes(selSize)}</span></span>
              <button onClick={exportCsv} className="focusable inline-flex items-center gap-1 px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Download size={12} />Export CSV</button>
              <button onClick={() => setCmp(true)} disabled={selected.length !== 2} className="focusable inline-flex items-center gap-1 px-2.5 py-1 rounded-md" data-tip={selected.length === 2 ? 'Compare the two selected sets' : 'Select exactly two sets to compare'} style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: selected.length === 2 ? 1 : 0.5 }}><List size={12} />Compare</button>
              <button onClick={() => setSel(new Set())} className="focusable px-2 py-1 rounded-md ml-auto" style={{ color: c.textSecondary }}>Clear selection</button>
            </div>
          )}
          <DataTable c={c} rows={shown} sr={false} thClass="px-3 py-2" rowKey={(s) => s.key} empty="No backup sets match these filters." cols={cols}
            renderRow={(s, i) => { const isOpen = open === s.key; return (
              <Fragment key={s.key}>
                <tr onClick={() => setOpen(isOpen ? null : s.key)} className="cursor-pointer row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: sel.has(s.key) ? hexToRgba(c.signal, 0.06) : isOpen ? c.raised : undefined }}>
                  <td className="pl-3 pr-1 py-2" onClick={(e) => e.stopPropagation()}><Check c={c} size={14} checked={sel.has(s.key)} onChange={() => toggleSel(s.key)} ariaLabel="Select this set" /></td>
                  <td className="mono text-[11px] text-right" style={{ color: c.textTertiary, width: 28, paddingLeft: 2, paddingRight: 6 }}>{i + 1}</td>
                  <td className={td}><span className="inline-flex items-center gap-1.5">{isOpen ? <ChevronDown size={13} style={{ color: c.textTertiary }} /> : <ChevronRight size={13} style={{ color: c.textTertiary }} />}<span className="mono">{s.db || <span style={{ color: c.textTertiary }}>{s.folder}</span>}</span></span></td>
                  <td className={td + ' text-xs whitespace-nowrap'}>{BK_TYPES[s.type] || s.type}</td>
                  <td className={td + ' text-xs'} style={{ color: c.textSecondary }}>{s.schedule || '—'}</td>
                  <td className={td + ' mono text-xs whitespace-nowrap'}>{fmtDate(s.date)}</td>
                  <td className={td + ' mono text-xs text-right'} style={{ color: s.missing.length ? c.crit : c.textPrimary }}>{s.expected ? `${s.present}/${s.expected}` : `${s.files.length} file${s.files.length === 1 ? '' : 's'}`}</td>
                  <td className={td + ' mono text-xs text-right whitespace-nowrap'} data-tip={fmtNum(s.size, 0) + ' bytes'}>{fmtBytes(s.size)}</td>
                  <td className={td + ' mono text-xs whitespace-nowrap'} style={{ color: c.textSecondary }}>{fmtDateTime(s.latest)}</td>
                  <td className={td}><BkStatus c={c} s={s} /></td>
                </tr>
                {isOpen && <tr><td colSpan={cols.length} style={{ padding: 0, borderTop: `1px solid ${c.hairline}` }}><BkPieces c={c} s={s} /></td></tr>}
              </Fragment>); }} />
        </SectionCard>
      </>)}
      {cmp && selected.length === 2 && <BkCompare c={c} a={selected[0]} b={selected[1]} onClose={() => setCmp(false)} />}
    </div>
  );
}
