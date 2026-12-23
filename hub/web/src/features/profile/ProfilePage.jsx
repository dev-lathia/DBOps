// features/profile/ProfilePage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useToast } from '../../design/components/toast';
import { useState } from 'react';
import { api } from '../../lib/api';
import { SectionCard } from '../../design/components/card';
import { Toggle } from '../../design/components/core';
import { Select } from '../../design/components/forms';

export function PrefRow({ c, label, hint, children }) {
  return (<div className="flex items-center justify-between gap-6 py-3" style={{ borderTop: `1px solid ${c.hairline}` }}><div><p className="text-sm">{label}</p>{hint && <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>{hint}</p>}</div><div className="shrink-0">{children}</div></div>);
}
export function ProfilePage({ c, user, theme, setTheme, prefs, setPrefs }) {
  const toast = useToast();
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [busy, setBusy] = useState(false);
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const inp = { ...sel, width: 260 };
  function applyTheme(v) { try { localStorage.setItem('dbops_theme_override', v); } catch (_e) {} setTheme(v); }
  async function changePw() {
    if (pw.length < 10) { toast.err('New password must be at least 10 characters.'); return; }
    if (pw !== pw2) { toast.err('The two new passwords do not match.'); return; }
    setBusy(true);
    try { await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: cur, next: pw }) }); toast.ok('Password changed. Your other sessions were signed out.'); setCur(''); setPw(''); setPw2(''); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  const seg = (opts, val, on) => (<div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{opts.map(([v, l]) => (<button key={v} onClick={() => on(v)} className="focusable text-[11px] px-2.5 py-1 rounded transition-colors duration-150" style={{ backgroundColor: val === v ? c.surface : 'transparent', color: val === v ? c.textPrimary : c.textTertiary }}>{l}</button>))}</div>);
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <SectionCard c={c} title="Account"><div className="p-5 grid grid-cols-3 gap-6">
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Name</p><p className="text-sm mono mt-1">{(user && user.username) || '—'}</p></div>
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Role</p><p className="text-sm mono mt-1">{(user && user.roles && user.roles[0]) || '—'}</p></div>
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Environments</p><p className="text-sm mono mt-1">{((user && user.envs) || []).join(', ') || '—'}</p></div>
      </div></SectionCard>
      <SectionCard c={c} title="Appearance"><div className="px-5 pb-2">
        <PrefRow c={c} label="Theme" hint="Your own choice on this device">{seg([['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], theme, applyTheme)}</PrefRow>
        <PrefRow c={c} label="Text size" hint="Scales all text in the dashboard">{seg([['sm', 'Small'], ['md', 'Default'], ['lg', 'Large']], prefs.fontSize, (v) => setPrefs({ fontSize: v }))}</PrefRow>
        <PrefRow c={c} label="Reduce motion" hint="Turns off animations and transitions"><Toggle on={!!prefs.reduceMotion} onClick={() => setPrefs({ reduceMotion: !prefs.reduceMotion })} c={c} /></PrefRow>
      </div></SectionCard>
      <SectionCard c={c} title="Defaults"><div className="px-5 pb-2">
        <PrefRow c={c} label="Auto-refresh on start" hint="Applied when the dashboard loads"><Select value={prefs.refresh} onChange={(e) => setPrefs({ refresh: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}>{[['off', 'Off'], ['5', '5 seconds'], ['10', '10 seconds'], ['30', '30 seconds'], ['60', '1 minute'], ['300', '5 minutes']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></PrefRow>
        <PrefRow c={c} label="Left panel on start" hint="Collapsed still expands over the page when you hover it">{seg([['open', 'Expanded'], ['collapsed', 'Collapsed']], prefs.sidebar, (v) => setPrefs({ sidebar: v }))}</PrefRow>
      </div><p className="px-5 pb-4 text-[11px]" style={{ color: c.textTertiary }}>Preferences are stored in this browser only.</p></SectionCard>
      <SectionCard c={c} title="Change password"><div className="p-5 flex flex-col gap-3">
        <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="Current password" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (10+ characters)" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Repeat new password" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <div><button onClick={changePw} disabled={busy || !cur || !pw} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !cur || !pw ? 0.5 : 1 }}>{busy ? 'Changing…' : 'Change password'}</button></div>
      </div></SectionCard>
    </div>
  );
}
