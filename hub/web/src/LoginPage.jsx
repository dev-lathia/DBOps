import { useState } from 'react';
import { Lock, User } from 'lucide-react';

const colors = { void:'#0B0E13', surface:'#12161D', raised:'#171C24', hairline:'#232833',
  textPrimary:'#E8EAEE', textSecondary:'#8992A3', textTertiary:'#5B6472', signal:'#5B8CFF', crit:'#F1515F' };

export default function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await r.json();
      if (!r.ok) { setError(data.error || 'Login failed'); return; }
      onLogin({ username: data.username, roles: data.roles || [data.role].filter(Boolean), perms: data.perms || [], envs: data.envs || [] });
    } catch (err) {
      setError('Could not reach server');
    } finally { setBusy(false); }
  }

  return (
    <div className="w-full min-h-screen flex items-center justify-center"
         style={{ backgroundColor: colors.void, color: colors.textPrimary, fontFamily: "'Inter', sans-serif" }}>
      <div className="w-96 rounded-lg p-8" style={{ backgroundColor: colors.surface, border: `1px solid ${colors.hairline}` }}>
        <div className="flex items-center gap-2 mb-6">
          <div className="h-8 w-8 rounded flex items-center justify-center" style={{ backgroundColor: colors.signal }}>
            <span className="text-xs font-semibold text-white">OP</span>
          </div>
          <span className="text-base font-medium">Ops Console</span>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="relative">
            <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: colors.textTertiary }} />
            <input value={username} onChange={(e) => setUsername(e.target.value)} required
              placeholder="Username" autoComplete="username"
              className="w-full pl-9 pr-3 py-2.5 rounded-md text-sm outline-none"
              style={{ backgroundColor: colors.raised, border: `1px solid ${colors.hairline}`, color: colors.textPrimary }} />
          </div>
          <div className="relative">
            <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: colors.textTertiary }} />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
              placeholder="Password" autoComplete="current-password"
              className="w-full pl-9 pr-3 py-2.5 rounded-md text-sm outline-none"
              style={{ backgroundColor: colors.raised, border: `1px solid ${colors.hairline}`, color: colors.textPrimary }} />
          </div>
          {error && <p className="text-xs" style={{ color: colors.crit }}>{error}</p>}
          <button type="submit" disabled={busy}
            className="w-full py-2.5 rounded-md text-sm font-medium transition-opacity"
            style={{ backgroundColor: colors.signal, color: '#fff', opacity: busy ? 0.6 : 1 }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className="mt-6 pt-4" style={{ borderTop: `1px solid ${colors.hairline}` }}>
          <p className="text-xs mb-2" style={{ color: colors.textTertiary }}>Seed account — create more from Admin → Users</p>
          <div className="flex flex-col gap-1">
            {[
              { u: 'admin', p: 'Admin@2026x', role: 'admin', c: '#F1515F' },
            ].map((a) => (
              <div key={a.u} className="flex items-center justify-between">
                <span className="text-xs mono" style={{ color: colors.textSecondary }}>{a.u} / {a.p}</span>
                <span className="text-xs" style={{ color: a.c }}>{a.role}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
