// features/admin/AdminUsersPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useToast } from '../../design/components/toast';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { copyText } from '../../lib/exportTables';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { Field, Modal } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { Select } from '../../design/components/forms';

export const USER_TEMPLATES = [{ label: 'Viewer — all environments', role: 'readonly', env: 'ALL' }, { label: 'RnD Operator', role: 'user', env: 'RND' }, { label: 'Production Admin', role: 'admin', env: 'PROD' }, { label: 'Custom', role: '', env: '' }];
export function AddUserForm({ c, onDone, onErr, onClose }) {
  const toast = useToast();
  const [template, setTemplate] = useState(USER_TEMPLATES[0]);
  const [form, setForm] = useState({ name: '', email: '', role: USER_TEMPLATES[0].role, env: USER_TEMPLATES[0].env });
  const [busy, setBusy] = useState(false); const [invite, setInvite] = useState(null);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  function pickTemplate(t) { setTemplate(t); if (t.role) setForm((f) => ({ ...f, role: t.role, env: t.env })); }
  async function submit() { if (!form.name || !form.email) { onErr('Name and email are required'); return; } setBusy(true); onErr(''); try { const d = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: form.name, email: form.email, roles: [form.role], envs: [form.env] }) }); if (d.emailed) { toast.ok('Invitation emailed to ' + form.email); await onDone(); onClose(); } else if (d.inviteLink) { await onDone(); setInvite({ link: d.inviteLink, reason: d.reason }); } else { await onDone(); onClose(); } } catch (e) { onErr(e.message); } setBusy(false); }
  if (invite) return (<div className="flex flex-col gap-3 p-5"><p className="text-sm" style={{ color: c.textSecondary }}>User created, but the invitation email could not be sent{invite.reason ? ' (' + invite.reason + ')' : ''}. Share this one-time link with them yourself — it works once and expires in 72 hours.</p><div className="flex items-center gap-2 px-3 py-2 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span className="text-xs mono flex-1 truncate" style={{ color: c.textSecondary }}>{invite.link}</span><button onClick={() => copyText(invite.link)} className="focusable p-1 rounded-md" style={{ color: c.signal }}><Copy size={14} /></button></div><div className="flex justify-end"><button onClick={async () => { await onDone(); onClose(); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button></div></div>);
  return (
    <div className="flex flex-col gap-4 p-5">
      <div><p className="text-[11px] font-medium tracking-wide mb-1" style={{ color: c.textTertiary }}>START FROM A TEMPLATE</p><div className="flex flex-wrap gap-2">{USER_TEMPLATES.map((t) => (<button key={t.label} onClick={() => pickTemplate(t)} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: template.label === t.label ? hexToRgba(c.signal, 0.16) : c.raised, color: template.label === t.label ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` }}>{t.label}</button>))}</div></div>
      <div className="grid grid-cols-2 gap-3">
        <Field c={c} label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Email"><input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Role" hint="What actions they can trigger."><Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{roleCols.map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>
        <Field c={c} label="Scope" hint="Which servers/databases those actions apply to."><Select value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_CHIPS.map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>
      </div>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>No password is set here. The user gets an email with a one-time link to choose their own, so nobody else ever sees it.</p>
      <div className="flex justify-end gap-2 pt-1"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={submit} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Sending…' : 'Create & send invite'}</button></div>
    </div>
  );
}
export const roleCols = ['admin', 'user', 'readonly']; export const ENV_CHIPS = ['RND', 'DEV', 'TEST', 'PROD', 'ALL'];
export function AdminUsersPage({ c }) {
  const toast = useToast();
  const [users, setUsers] = useState([]); const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [modalOpen, setModalOpen] = useState(false);
  async function load() { setLoading(true); setErr(''); try { const d = await api('/api/admin/users'); setUsers(d.users || []); } catch (e) { setErr(e.message); } setLoading(false); }
  useEffect(() => { load(); }, []);
  async function setRole(u, role) { setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ roles: [role] }) }); await load(); } catch (e) { setErr(e.message); } }
  async function toggleEnv(u, env) { setErr(''); const next = (u.envs || []).includes(env) ? (u.envs || []).filter((e) => e !== env) : [...(u.envs || []), env]; try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ envs: next }) }); await load(); } catch (e) { setErr(e.message); } }
  async function setStatus(u, status) { setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ status }) }); await load(); } catch (e) { setErr(e.message); } }
  async function removeUser(u) { if (!confirm(`Delete user ${u.name}?`)) return; setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); await load(); } catch (e) { setErr(e.message); } }
  async function sendResetLink(u) {
    setErr('');
    try {
      const d = await api(`/api/admin/users/${u.id}/reset-link`, { method: 'POST' });
      const what = d.purpose === 'INVITE' ? 'Invitation' : 'Password reset link';
      if (d.emailed) toast.ok(`${what} emailed to ${u.email}`);
      else if (d.inviteLink) { try { if (!(await copyText(d.inviteLink))) throw new Error('copy blocked'); toast.info(`Email not sent (${d.reason || 'unknown reason'}). The one-time link was copied to your clipboard.`); } catch (_e) { setErr(`Email not sent (${d.reason}). Link: ${d.inviteLink}`); } }
      else toast.err('Nothing was sent.');
    } catch (e) { setErr(e.message); }
  }
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title="Users" action={<button onClick={() => setModalOpen(true)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add user</button>}>
        {loading ? <div className="px-5 py-4 text-xs" style={{ color: c.textTertiary }}>Loading…</div> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Name', 'Email', 'Role', 'Scope', 'Status', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{users.map((u) => (<tr key={u.id} className="transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-3">{u.name}</td><td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{u.email || '—'}</td><td className="px-5 py-3"><Select value={(u.roles || [])[0] || ''} onChange={(e) => setRole(u, e.target.value)} className="focusable text-xs px-2 py-1 rounded transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>{roleCols.map((r) => <option key={r} value={r}>{r}</option>)}</Select></td><td className="px-5 py-3"><div className="flex flex-wrap gap-1">{ENV_CHIPS.map((env) => (<button key={env} onClick={() => toggleEnv(u, env)} className="focusable text-[10px] mono px-1.5 py-0.5 rounded transition-colors duration-150" style={{ backgroundColor: (u.envs || []).includes(env) ? hexToRgba(c.signal, 0.18) : c.raised, border: `1px solid ${c.hairline}`, color: (u.envs || []).includes(env) ? c.textPrimary : c.textTertiary }}>{env}</button>))}</div></td><td className="px-5 py-3">{u.status === 'INVITED' ? <span className="text-xs mono px-2 py-0.5 rounded" data-tip="Has not set a password yet" style={{ backgroundColor: hexToRgba(c.warn, 0.14), color: c.warn }}>invited</span> : <button onClick={() => setStatus(u, u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')} className="focusable text-xs mono px-2 py-0.5 rounded transition-colors duration-150" style={{ backgroundColor: hexToRgba(u.status === 'ACTIVE' ? c.ok : c.textTertiary, 0.12), color: u.status === 'ACTIVE' ? c.ok : c.textTertiary }}>{u.status}</button>}</td><td className="px-5 py-3 text-right"><button onClick={() => sendResetLink(u)} className="focusable text-[10px] px-1.5 py-0.5 rounded mr-1 transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{u.status === 'INVITED' ? 'resend invite' : 'reset link'}</button><button onClick={() => removeUser(u)} data-tip="Delete user" aria-label="Delete user" className="focusable inline-flex items-center align-middle p-1 rounded transition-colors duration-150" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={12} /></button></td></tr>))}
              {users.length === 0 && <tr><td colSpan={6} className="px-5 py-4 text-xs" style={{ color: c.textTertiary }}>No users.</td></tr>}
            </tbody>
          </table>
        )}
      </SectionCard>
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add a user" c={c} width={560}><AddUserForm c={c} onDone={load} onErr={setErr} onClose={() => setModalOpen(false)} /></Modal>
    </div>
  );
}
