// features/admin/AlertThresholdsCard.jsx — Admin > Settings: the alert thresholds (Batch 54, migration 047).
// The hub owns the list, the defaults and the allowed ranges (GET /api/admin/alert-thresholds); this card edits values only.
// canEdit = manage.settings. Changes are saved together (warning must stay below critical); every save is in the Audit log.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useToast } from '../../design/components/toast';
import { SectionCard } from '../../design/components/card';
import { fmtSince } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';

export function AlertThresholdsCard({ c, canEdit }) {
  const toast = useToast();
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [edit, setEdit] = useState({}); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api('/api/admin/alert-thresholds').then((x) => { setD(x); setErr(''); setEdit({}); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  if (err && !d) return <SectionCard c={c} title="Alert thresholds"><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>;
  if (!d) return <SectionCard c={c} title="Alert thresholds"><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p></SectionCard>;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const valOf = (s) => (Object.prototype.hasOwnProperty.call(edit, s.key) ? edit[s.key] : s.value);
  const bad = (s) => { const v = valOf(s); if (v === null) return false; const n = Number(v); return v === '' || !Number.isFinite(n) || n < s.min || n > s.max; };
  const changed = d.settings.filter((s) => Object.prototype.hasOwnProperty.call(edit, s.key) && (edit[s.key] === null ? s.overridden : Number(edit[s.key]) !== s.value));
  async function save() {
    setBusy(true);
    try {
      const values = Object.fromEntries(changed.map((s) => [s.key, edit[s.key] === null ? null : Number(edit[s.key])]));
      const x = await api('/api/admin/alert-thresholds', { method: 'PUT', body: JSON.stringify({ values }) });
      setD(x); setEdit({}); toast.ok('Alert thresholds saved — the next check (within a minute) uses them');
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  const groups = [...new Set(d.settings.map((s) => s.group))];
  return (
    <SectionCard c={c} title="Alert thresholds" action={canEdit && d.ready && (
      <div className="flex gap-2">
        <button disabled={!changed.length || busy} onClick={() => setEdit({})} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, opacity: changed.length ? 1 : 0.5 }}>Discard</button>
        <button disabled={!changed.length || busy || d.settings.some(bad)} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: changed.length && !d.settings.some(bad) ? 1 : 0.5 }}>{busy ? 'Saving…' : `Save${changed.length ? ' (' + changed.length + ')' : ''}`}</button>
      </div>)}>
      {!d.ready && <div className="mx-5 mt-4 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>The defaults below are in use. Apply migration 047 to change them.</div>}
      {groups.map((g) => (
        <div key={g}>
          <p className="eyebrow px-5 pt-4 pb-1 text-xs" style={{ color: c.textTertiary }}>{g}</p>
          {d.settings.filter((s) => s.group === g).map((s) => {
            const v = valOf(s); const isReset = v === null;
            return (
              <div key={s.key} className="flex items-center justify-between gap-3 px-5 py-2" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <div className="flex-1 min-w-0">
                  <p className="text-sm">{s.label}</p>
                  <p className="text-[11px]" style={{ color: c.textTertiary }}>default {s.default} {s.unit} · allowed {s.min}–{s.max}{s.overridden && s.updated_by ? ` · changed by ${s.updated_by}${s.updated_at ? ' on ' + fmtSince(s.updated_at) : ''}` : ''}</p>
                  {canEdit && bad(s) && <p className="text-[11px] mt-0.5" style={{ color: c.crit }}>Enter a number from {s.min} to {s.max}.</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canEdit && d.ready ? (<>
                    <input value={isReset ? String(s.default) : String(v)} disabled={isReset} onChange={(e) => setEdit((p) => ({ ...p, [s.key]: e.target.value.replace(/[^0-9.]/g, '') }))}
                      className="text-xs px-2 py-1.5 rounded-md mono text-right" style={{ ...sel, width: 72, borderColor: bad(s) ? c.crit : c.hairline, opacity: isReset ? 0.6 : 1 }} aria-label={s.label} />
                    <span className="text-[11px] w-24" style={{ color: c.textTertiary }}>{s.unit}</span>
                    <span className="w-12 text-right">{(s.overridden || isReset) && <button onClick={() => setEdit((p) => { const q = { ...p }; if (isReset) delete q[s.key]; else q[s.key] = null; return q; })} className="focusable text-[11px] px-2 py-1 rounded" style={{ color: c.textSecondary }} title={isReset ? 'Keep the current value' : 'Back to the default on save'}>{isReset ? 'undo' : 'reset'}</button>}</span>
                  </>) : <span className="mono text-xs" style={{ color: s.overridden ? c.textPrimary : c.textSecondary }}>{s.value} {s.unit}</span>}
                </div>
              </div>);
          })}
        </div>
      ))}
      <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Applies to every environment. Warning values must stay below critical ones. The password-expiry warning window is set under Admin → Database accounts. Every change is recorded in the Audit log.</p>
    </SectionCard>
  );
}
