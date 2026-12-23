// features/database/tabs/UsersTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useState } from 'react';
import { Chip, KpiTile, LiveEmpty, LiveErr, LiveSpinner, TabSearch, ToneChip, WarnNote } from '../../../design/components/core';
import { ChevronRight } from 'lucide-react';
import { SectionCard } from '../../../design/components/card';
import { hexToRgba } from '../../../design/tokens';
import { DataTable } from '../../../design/components/DataTable';
import { MapButton, REL_IDENT } from '../../maps/relations';

export function DbUsersTabLive({ c, data, profiles, loading, error, onRefresh, onMap }) {
  const [profOpen, setProfOpen] = useState(null);   // R8: which profile is expanded (null = all collapsed)
  const [st, setSt] = useState('ALL'); const [hideSys, setHideSys] = useState(true); const [q, setQ] = useState('');
  if (loading && !data) return <LiveSpinner c={c} label="Reading the users…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No user data" subtitle="Nothing returned by the agent yet." />;
  const all = data.users || []; const ql = q.toLowerCase(); const now = Date.now();
  const kind = (u) => (u.account_status || '').includes('LOCKED') ? 'LOCKED' : (u.account_status || '').includes('EXPIRED') ? 'EXPIRED' : 'OPEN';
  const rows = all.filter((u) => (!hideSys || u.oracle_maintained !== 'Y') && (st === 'ALL' || kind(u) === st) && (!ql || [u.username, u.profile, u.default_tablespace].some((v) => String(v || '').toLowerCase().includes(ql))));
  const counts = { OPEN: 0, LOCKED: 0, EXPIRED: 0 }; all.filter((u) => !hideSys || u.oracle_maintained !== 'Y').forEach((u) => { counts[kind(u)] += 1; });
  const soon = (d) => d && (new Date(d).getTime() - now) / 86400000 <= 14 && (new Date(d).getTime() - now) > 0;
  const daysTo = (d) => (d ? Math.ceil((new Date(d).getTime() - now) / 86400000) : null);
  const scoped = all.filter((u) => !hideSys || u.oracle_maintained !== 'Y'); const expiring = scoped.filter((u) => kind(u) === 'OPEN' && soon(u.expiry_date)).length;
  const stTone = (u) => { const a = String(u.account_status || ''); return /EXPIRED\(GRACE\)/.test(a) ? 'warn' : a.includes('EXPIRED') ? 'crit' : a.includes('LOCKED') ? 'warn' : 'ok'; };
  const rank = (u) => { const k = kind(u); return k === 'EXPIRED' ? 0 : k === 'LOCKED' ? 1 : soon(u.expiry_date) ? 2 : 3; };
  const sortedRows = [...rows].sort((x, y) => rank(x) - rank(y) || String(x.username).localeCompare(String(y.username)));   // problems first
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Open accounts" value={counts.OPEN} sub={st === 'OPEN' ? 'filtered — click to clear' : 'click to filter'} onClick={() => setSt(st === 'OPEN' ? 'ALL' : 'OPEN')} />
        <KpiTile c={c} label="Locked" value={counts.LOCKED} sub={st === 'LOCKED' ? 'filtered — click to clear' : 'click to filter'} tone={counts.LOCKED ? 'warn' : undefined} onClick={() => setSt(st === 'LOCKED' ? 'ALL' : 'LOCKED')} />
        <KpiTile c={c} label="Expired" value={counts.EXPIRED} sub={st === 'EXPIRED' ? 'filtered — click to clear' : 'click to filter'} tone={counts.EXPIRED ? 'crit' : undefined} onClick={() => setSt(st === 'EXPIRED' ? 'ALL' : 'EXPIRED')} />
        <KpiTile c={c} label="Password expires ≤ 14 days" value={expiring} sub="open accounts, soonest first in the list" tone={expiring ? 'warn' : undefined} />
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['ALL', 'All'], ['OPEN', 'Open (' + counts.OPEN + ')'], ['LOCKED', 'Locked (' + counts.LOCKED + ')'], ['EXPIRED', 'Expired (' + counts.EXPIRED + ')']].map(([v, l]) => <Chip key={v} c={c} active={st === v} onClick={() => setSt(v)}>{l}</Chip>)}</div>
        <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={hideSys} onChange={(e) => setHideSys(e.target.checked)} style={{ accentColor: c.signal }} />Hide Oracle-maintained</label>
        <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter users…" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>} />
        <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {all.length}</span>
      </div>
      <SectionCard c={c} title="Database users">
        <div className="tbl-scroll"><DataTable c={c} rows={sortedRows} rowKey={(u) => u.username} empty="No users match." thClass="px-4 py-2" cols={[
          { key: 'username', label: 'Username' }, { key: 'account_status', label: 'Status' }, { key: 'profile', label: 'Profile' }, { key: 'default_tablespace', label: 'Default TS' }, { key: 'temporary_tablespace', label: 'Temp TS' },
          { key: 'authentication_type', label: 'Auth' }, { key: 'created', label: 'Created' }, { key: 'last_login', label: 'Last login', get: (u) => u.last_login || 'never' }, { key: 'password_changed', label: 'Password changed' },
          { key: 'expiry_date', label: 'Expires' }, { key: 'lock_date', label: 'Locked on' }, { key: 'sessions', label: 'Sessions', type: 'num', get: (u) => u.sessions || 0 }]}
          renderRow={(u) => { const k = kind(u); const bad = k !== 'OPEN'; return (<tr key={u.username} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2.5 mono">{u.username}{onMap && <MapButton c={c} title="Show this user's relations" onClick={() => onMap(u)} disabled={!REL_IDENT.test(u.username || '')} />}{u.is_dba && <span className="ml-2 text-[10px] mono px-1 rounded" style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}>DBA</span>}</td>
            <td className="px-4 py-2.5"><ToneChip c={c} tone={stTone(u)}>{u.account_status}</ToneChip></td>
            <td className="px-4 py-2.5" style={{ color: c.textSecondary }}>{u.profile}</td><td className="px-4 py-2.5 mono" style={{ color: c.textSecondary }}>{u.default_tablespace}</td><td className="px-4 py-2.5 mono" style={{ color: c.textSecondary }}>{u.temporary_tablespace}</td>
            <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{u.authentication_type}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.created || '—'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: u.last_login ? c.textSecondary : c.textTertiary }}>{u.last_login || 'never'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.password_changed || '—'}</td>
            <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: soon(u.expiry_date) ? c.warn : c.textTertiary }}>{u.expiry_date ? (soon(u.expiry_date) ? <span title={u.expiry_date}>in {daysTo(u.expiry_date)} d</span> : u.expiry_date) : '—'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.lock_date || '—'}</td>
            <td className="px-4 py-2.5 mono text-right">{u.sessions || 0}</td></tr>); }} /></div>
      </SectionCard>
      {profiles && profiles.profiles && profiles.profiles.length > 0 && (
        <SectionCard c={c} title={'Profiles & resource limits (' + profiles.profiles.length + ' in use)' + (profiles.warnings && profiles.warnings.length ? '' : '')} action={<button onClick={onRefresh} className="focusable text-xs px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>}>
          <div className="p-4"><p className="text-[11px] mb-3" style={{ color: c.textTertiary }}>Each profile is a set of resource + password limits. Expand one to see its limits and the users that use it. Resource = per-session limits (sessions, idle, CPU); Password = password policy (life time, failed logins, complexity).</p>
          <div className="flex flex-col gap-2">
            {profiles.profiles.map((p) => { const open = profOpen === p.profile; const lim = (p.limits || []); const res = lim.filter((l) => l.type === 'RESOURCE' || l.type === 'KERNEL'); const pwd = lim.filter((l) => l.type === 'PASSWORD');
              const quick = ['SESSIONS_PER_USER', 'IDLE_TIME', 'CPU_PER_SESSION', 'PASSWORD_LIFE_TIME', 'FAILED_LOGIN_ATTEMPTS'].map((k) => { const it = lim.find((l) => l.resource === k); return it ? (k.replace(/_/g, ' ').toLowerCase() + ': ' + it.limit) : null; }).filter(Boolean);
              return (
                <div key={p.profile} className="rounded-md" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.surface }}>
                  <button onClick={() => setProfOpen(open ? null : p.profile)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left" style={{ color: c.textPrimary }}>
                    <ChevronRight size={14} style={{ color: c.textTertiary, transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms' }} />
                    <span className="mono text-sm">{p.profile}</span>
                    <span className="text-[11px]" style={{ color: c.textSecondary }}>{p.user_count} user{p.user_count === 1 ? '' : 's'}</span>
                    <span className="text-[11px] ml-auto" style={{ color: c.textTertiary }}>{quick.slice(0, 4).join(' · ')}</span>
                  </button>
                  {open && (
                    <div className="px-3 pb-3 flex flex-col gap-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Resource & session limits</p>
                          {res.length ? <table className="w-full text-xs"><tbody>{res.map((l, k) => <tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1 mono" style={{ color: c.textSecondary }}>{l.resource}</td><td className="py-1 mono text-right" style={{ color: l.limit === 'UNLIMITED' ? c.textTertiary : c.warn }}>{l.limit}</td><td className="py-1 text-right" style={{ color: c.textTertiary }}>{l.oracle_maintained ? 'oracle' : ''}</td></tr>)}</tbody></table> : <p className="text-[11px]" style={{ color: c.textTertiary }}>none</p>}</div>
                        <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Password policy</p>
                          {pwd.length ? <table className="w-full text-xs"><tbody>{pwd.map((l, k) => <tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1 mono" style={{ color: c.textSecondary }}>{l.resource}</td><td className="py-1 mono text-right" style={{ color: l.limit === 'UNLIMITED' || l.limit === 'NULL' ? c.textTertiary : c.warn }}>{l.limit}</td><td className="py-1 text-right" style={{ color: c.textTertiary }}>{l.oracle_maintained ? 'oracle' : ''}</td></tr>)}</tbody></table> : <p className="text-[11px]" style={{ color: c.textTertiary }}>none</p>}</div>
                      </div>
                      <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Users ({p.user_count})</p>
                        <div className="flex flex-wrap gap-1">{(p.users || []).map((u) => <span key={u} className="text-[11px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{u}</span>)}</div></div>
                    </div>
                  )}
                </div>
              ); })}
          </div>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
