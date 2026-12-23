// features/admin/AlertThresholdsCard.jsx — Admin > Settings: "Thresholds & limits" (Batch 54; per-environment values Batch 71).
// The hub owns the list, the defaults and the allowed ranges (GET /api/admin/alert-thresholds); this card edits values only.
// Scope picker: "All environments" edits the global values; PROD / TEST / DEV / RND edit that environment's overrides
// (empty = uses the global value). canEdit = manage.settings. Every save is in the Audit log. The alert checks and the
// colours read the same values.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useToast } from '../../design/components/toast';
import { SectionCard } from '../../design/components/card';
import { fmtSince } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';

const GLOBAL = '';

export function AlertThresholdsCard({ c, canEdit }) {
  const toast = useToast();
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [edit, setEdit] = useState({}); const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState(GLOBAL);
  const load = useCallback(() => { api('/api/admin/alert-thresholds').then((x) => { setD(x); setErr(''); setEdit({}); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEdit({}); }, [scope]);
  const title = 'Thresholds & limits';
  if (err && !d) return <SectionCard c={c} title={title}><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>;
  if (!d) return <SectionCard c={c} title={title}><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p></SectionCard>;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const envOv = scope ? ((d.env_overrides || {})[scope] || {}) : {};
  const rows = scope ? d.settings.filter((s) => s.env_allowed) : d.settings;
  // "value now" for the row in this scope, and whether it is overridden here
  const baseOf = (s) => (scope ? (envOv[s.key] ? envOv[s.key].value : null) : s.value);
  const isOver = (s) => (scope ? !!envOv[s.key] : s.overridden);
  const valOf = (s) => (Object.prototype.hasOwnProperty.call(edit, s.key) ? edit[s.key] : baseOf(s));
  const bad = (s) => { const v = valOf(s); if (v === null || (scope && v === '')) return false; const n = Number(v); return v === '' || !Number.isFinite(n) || n < s.min || n > s.max; };
  const changed = rows.filter((s) => Object.prototype.hasOwnProperty.call(edit, s.key) && (edit[s.key] === null || edit[s.key] === '' ? isOver(s) : Number(edit[s.key]) !== baseOf(s)));
  const envSummary = (key) => Object.entries(d.env_overrides || {}).filter(([, kv]) => kv[key]).map(([env, kv]) => env + ' ' + kv[key].value);
  async function save() {
    setBusy(true);
    try {
      const values = Object.fromEntries(changed.map((s) => [s.key, edit[s.key] === null || edit[s.key] === '' ? null : Number(edit[s.key])]));
      const x = scope
        ? await api('/api/admin/alert-thresholds/env', { method: 'PUT', body: JSON.stringify({ environment: scope, values }) })
        : await api('/api/admin/alert-thresholds', { method: 'PUT', body: JSON.stringify({ values }) });
      setD(x); setEdit({}); toast.ok((scope ? scope + ' values' : 'Thresholds') + ' saved — the next check (within a minute) uses them');
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  const groups = [...new Set(rows.map((s) => s.group))];
  const scopes = [GLOBAL, ...(d.environments || [])];
  const ready = scope ? d.env_ready : d.ready;
  return (
    <SectionCard c={c} title={title} action={canEdit && ready && (
      <div className="flex gap-2">
        <button disabled={!changed.length || busy} onClick={() => setEdit({})} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, opacity: changed.length ? 1 : 0.5 }}>Discard</button>
        <button disabled={!changed.length || busy || rows.some(bad)} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: changed.length && !rows.some(bad) ? 1 : 0.5 }}>{busy ? 'Saving…' : 'Save'}</button>
      </div>)}>
      <div className="px-5 pt-4 flex flex-wrap items-center gap-2">
        <span className="text-[11px]" style={{ color: c.textTertiary }}>Values for</span>
        {scopes.map((s) => (
          <button key={s || 'all'} onClick={() => setScope(s)} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: scope === s ? c.raised : 'transparent', color: scope === s ? c.textPrimary : c.textTertiary, border: `1px solid ${scope === s ? c.hairline : 'transparent'}` }}>
            {s || 'All environments'}{s && Object.keys((d.env_overrides || {})[s] || {}).length ? ' · ' + Object.keys(d.env_overrides[s]).length : ''}
          </button>))}
      </div>
      {!d.ready && !scope && <div className="mx-5 mt-4 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>The defaults below are in use. Apply migration 047 to change them.</div>}
      {scope && !d.env_ready && <div className="mx-5 mt-4 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>Per-environment values need migration 048. Until then every environment uses the global values.</div>}
      {scope && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>Empty = {scope} uses the global value (shown faded). Alert-lifecycle and telemetry settings apply to every environment and are not listed here.</p>}
      {groups.map((g) => (
        <div key={g}>
          <p className="eyebrow px-5 pt-4 pb-1 text-xs" style={{ color: c.textTertiary }}>{g}</p>
          {rows.filter((s) => s.group === g).map((s) => {
            const v = valOf(s); const isReset = v === null; const empty = scope && (v === null || v === '');
            const shown = scope ? (empty ? '' : String(v)) : (isReset ? String(s.default) : String(v));
            const sum = !scope ? envSummary(s.key) : [];
            return (
              <div key={s.key} className="flex items-center justify-between gap-3 px-5 py-2" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <div className="flex-1 min-w-0">
                  <p className="text-sm">{s.label}</p>
                  <p className="text-[11px]" style={{ color: c.textTertiary }}>
                    {scope ? `global ${s.value} ${s.unit}` : `default ${s.default} ${s.unit}`} · allowed {s.min}–{s.max}
                    {!scope && s.overridden && s.updated_by ? ` · changed by ${s.updated_by}${s.updated_at ? ' ' + fmtSince(s.updated_at) : ''}` : ''}
                    {scope && envOv[s.key] && envOv[s.key].updated_by ? ` · set by ${envOv[s.key].updated_by}${envOv[s.key].updated_at ? ' ' + fmtSince(envOv[s.key].updated_at) : ''}` : ''}
                    {sum.length ? ' · per environment: ' + sum.join(', ') : ''}
                  </p>
                  {canEdit && bad(s) && <p className="text-[11px] mt-0.5" style={{ color: c.crit }}>Enter a number from {s.min} to {s.max}{scope ? ', or leave it empty' : ''}.</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canEdit && ready ? (<>
                    <input value={shown} placeholder={scope ? String(s.value) : undefined} disabled={!scope && isReset}
                      onChange={(e) => setEdit((p) => ({ ...p, [s.key]: e.target.value.replace(/[^0-9.]/g, '') }))}
                      className="text-xs px-2 py-1.5 rounded-md mono text-right" style={{ ...sel, width: 72, borderColor: bad(s) ? c.crit : c.hairline, opacity: !scope && isReset ? 0.6 : 1 }} aria-label={s.label + (scope ? ' for ' + scope : '')} />
                    <span className="text-[11px] w-24" style={{ color: c.textTertiary }}>{s.unit}</span>
                    <span className="w-16 text-right">{(isOver(s) || (!scope && isReset)) && (
                      <button onClick={() => setEdit((p) => { const q = { ...p }; if (!scope && isReset) delete q[s.key]; else q[s.key] = null; return q; })} className="focusable text-[11px] underline" style={{ color: c.textTertiary }}>
                        {!scope && isReset ? 'undo' : scope ? 'use global' : 'default'}
                      </button>)}</span>
                  </>) : <span className="mono text-xs" style={{ color: isOver(s) ? c.textPrimary : c.textSecondary }}>{scope ? (envOv[s.key] ? envOv[s.key].value : 'global ' + s.value) : s.value} {s.unit}</span>}
                </div>
              </div>);
          })}
        </div>
      ))}
      <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Warning values must stay below critical ones. A database uses its environment's value where one is set, otherwise the global one. The password-expiry warning window is set under Admin › Database accounts.</p>
    </SectionCard>
  );
}
