// features/admin/RetentionCard.jsx — Batch 71 (E12): Admin > Settings > Data retention.
// How long each kind of history is kept (CFG_RETENTION, applied by the hourly DBOPS_MAINT job), the space each table uses, and
// what the last cleanups removed. Admins (manage.settings) change "keep days" and on / off; the audit trail and alert history
// have a minimum and can't be switched off. GET / PUT /api/admin/retention.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useToast } from '../../design/components/toast';
import { SectionCard } from '../../design/components/card';
import { fmtNum, fmtSince } from '../../lib/format';
import { Check } from '../../design/components/forms';

const ACTION_LABEL = { PURGE: 'delete rows older than', TRIM_READ_OUTPUT: 'clear read results older than' };
const fmtMb = (mb) => (mb == null ? '—' : mb >= 1024 ? fmtNum(mb / 1024, 1) + ' GB' : fmtNum(mb, mb < 10 ? 1 : 0) + ' MB');
const keyOf = (r) => r.table + '|' + r.action;

export function RetentionCard({ c, canEdit }) {
  const toast = useToast();
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [edit, setEdit] = useState({}); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api('/api/admin/retention').then((x) => { setD(x); setErr(''); setEdit({}); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  if (err && !d) return <SectionCard c={c} title="Data retention"><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>;
  if (!d) return <SectionCard c={c} title="Data retention"><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p></SectionCard>;
  const cur = (r) => ({ keep_days: r.keep_days, active: r.active, ...(edit[keyOf(r)] || {}) });
  const setF = (r, patch) => setEdit((p) => ({ ...p, [keyOf(r)]: { ...cur(r), ...patch } }));
  const bad = (r) => { const v = cur(r).keep_days; const n = Number(v); return v === '' || !Number.isInteger(n) || n < r.min_days || n > r.max_days; };
  const changed = d.rows.filter((r) => edit[keyOf(r)] && (Number(cur(r).keep_days) !== r.keep_days || cur(r).active !== r.active));
  const total = d.rows.reduce((a, r) => a + (r.action === 'PURGE' && r.size_mb ? r.size_mb : 0), 0);
  async function save() {
    setBusy(true);
    try {
      const changes = changed.map((r) => ({ table: r.table, action: r.action, keep_days: Number(cur(r).keep_days), active: cur(r).active }));
      const x = await api('/api/admin/retention', { method: 'PUT', body: JSON.stringify({ changes }) });
      setD(x); setEdit({}); toast.ok('Retention saved — the next hourly cleanup uses it');
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <SectionCard c={c} title="Data retention" action={canEdit && (
      <div className="flex gap-2">
        <button disabled={!changed.length || busy} onClick={() => setEdit({})} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, opacity: changed.length ? 1 : 0.5 }}>Discard</button>
        <button disabled={!changed.length || busy || changed.some(bad)} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: changed.length && !changed.some(bad) ? 1 : 0.5 }}>{busy ? 'Saving…' : 'Save'}</button>
      </div>)}>
      <p className="px-5 pt-4 text-[11px]" style={{ color: c.textTertiary }}>The hourly maintenance job rolls history up (raw → hourly → daily) and then removes what is older than these limits.{d.space_known ? ` History tables use ${fmtMb(total)} in total.` : ' Table sizes appear after migration 048.'}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm mt-2"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['History', 'Rule', 'Keep', 'On', 'Size', 'Rows', 'Last cleanup'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{d.rows.map((r) => { const v = cur(r); return (
            <tr key={keyOf(r)} style={{ borderTop: `1px solid ${c.hairline}`, opacity: v.active ? 1 : 0.55 }}>
              <td className="px-4 py-2"><p className="mono text-xs">{r.table}</p>{r.note && <p className="text-[11px] max-w-md" style={{ color: c.textTertiary }}>{r.note}</p>}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{ACTION_LABEL[r.action] || r.action}</td>
              <td className="px-4 py-2 whitespace-nowrap">{canEdit
                ? <><input value={String(v.keep_days)} onChange={(e) => setF(r, { keep_days: e.target.value.replace(/[^0-9]/g, '') })} aria-label={'Keep days for ' + r.table}
                    className="text-xs px-2 py-1 rounded-md mono text-right" style={{ ...sel, width: 70, borderColor: bad(r) ? c.crit : c.hairline }} /> <span className="text-[11px]" style={{ color: c.textTertiary }}>days</span>
                  {bad(r) && <p className="text-[11px]" style={{ color: c.crit }}>{r.min_days}–{r.max_days}</p>}</>
                : <span className="mono text-xs">{r.keep_days} days</span>}</td>
              <td className="px-4 py-2">{canEdit && r.can_disable
                ? <Check c={c} checked={!!v.active} onChange={(on) => setF(r, { active: on })} ariaLabel={'Cleanup on for ' + r.table} />
                : <span className="text-xs">{v.active ? 'on' : 'off'}</span>}</td>
              <td className="px-4 py-2 mono text-xs">{r.action === 'PURGE' ? fmtMb(r.size_mb) : '—'}</td>
              <td className="px-4 py-2 mono text-xs">{r.action === 'PURGE' && r.num_rows != null ? fmtNum(r.num_rows, 0) : '—'}</td>
              <td className="px-4 py-2 text-[11px]" style={{ color: c.textSecondary }}>{r.last_run_at ? fmtSince(r.last_run_at) : 'not yet'}{r.rows_7d ? ` · ${fmtNum(r.rows_7d, 0)} rows in 7 days` : ''}</td>
            </tr>); })}</tbody></table>
      </div>
      <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Row counts come from optimizer statistics (approximate). The audit trail keeps at least 365 days and alert history at least 30; both can't be switched off here.</p>
    </SectionCard>
  );
}
