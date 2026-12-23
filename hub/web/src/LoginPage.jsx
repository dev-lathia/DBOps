import { useState, useEffect } from 'react';
import { Lock, User, ArrowRight, Loader2, AlertTriangle, Activity, Command, BellOff } from 'lucide-react';
import { LogoMark, Wordmark } from './brand.jsx';

// Login — the brand moment of Quiet Signal (references/DBOps-UI-UX-DESIGN.md §10). Follows the user's saved theme
// (dark / light / system). The seed account password is NOT printed here any more (it was a credential on a public page).
const T = {
  dark: { void: '#0B0D10', surface: '#121519', raised: '#1A1E24', hairline: '#252A31', textPrimary: '#ECEFF2', textSecondary: '#9BA3AE', textTertiary: '#646D78', signal: '#B8F24A', onSignal: '#0B0D10', crit: '#FF5C6C' },
  light: { void: '#F4F5F2', surface: '#FFFFFF', raised: '#EDEFEA', hairline: '#DFE2DB', textPrimary: '#15181B', textSecondary: '#535C66', textTertiary: '#8A929B', signal: '#4C8A0E', onSignal: '#FFFFFF', crit: '#D93445' },
};
function pickMode() {
  let pref = 'dark';
  try { pref = localStorage.getItem('dbops_theme_override') || 'dark'; } catch (_e) { /* ignore */ }
  if (pref === 'system') { try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch (_e) { return 'dark'; } }
  return pref === 'light' ? 'light' : 'dark';
}
const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap');
  @keyframes lp-rise { from { transform: translateY(8px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  @keyframes lp-sweep { 0% { transform: translateX(-30%) rotate(-38deg); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateX(10%) rotate(-38deg); opacity: 0.85; } }
  @keyframes lp-spin { to { transform: rotate(360deg); } }
  .lp-rise { animation: lp-rise 420ms cubic-bezier(.2,.8,.2,1) backwards; }
  .lp-streak { position: absolute; height: 2px; border-radius: 2px; filter: blur(0.3px); animation: lp-sweep 1600ms cubic-bezier(.2,.8,.2,1) both; }
  .lp-input { transition: border-color 120ms, box-shadow 120ms; }
  .lp-input:focus-within { border-color: var(--lp-signal) !important; box-shadow: 0 0 0 3px var(--lp-signal-a); }
  .lp-btn { transition: transform 120ms, filter 120ms, opacity 120ms; }
  .lp-btn:not(:disabled):hover { filter: brightness(1.06); }
  .lp-btn:not(:disabled):active { transform: translateY(1px); }
  .lp-btn:focus-visible { outline: 2px solid var(--lp-signal); outline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) { .lp-rise { animation: none !important; } .lp-streak { animation: none !important; transform: rotate(-38deg); } }
`;
const hexA = (hex, a) => { const h = hex.replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };

export default function LoginPage({ onLogin }) {
  const [mode] = useState(pickMode);
  const c = T[mode];
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { try { document.body.style.backgroundColor = c.void; document.title = 'Sign in · DBOps'; } catch (_e) { /* ignore */ } }, [c.void]);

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
      setError('Could not reach the DBOps hub. Check the network and try again.');
    } finally { setBusy(false); }
  }

  const field = { backgroundColor: c.raised, border: `1px solid ${c.hairline}` };
  return (
    <div className="w-full min-h-screen flex" style={{ backgroundColor: c.void, color: c.textPrimary, fontFamily: "'Geist', 'Inter', system-ui, sans-serif", '--lp-signal': c.signal, '--lp-signal-a': hexA(c.signal, 0.28) }}>
      <style>{CSS}</style>
      {/* brand panel */}
      <div className="hidden lg:flex relative flex-col justify-between w-[46%] max-w-[640px] overflow-hidden p-12" style={{ backgroundColor: '#07090B', color: '#ECEFF2' }}>
        <div aria-hidden="true" className="absolute inset-0" style={{ background: 'radial-gradient(120% 80% at 0% 0%, rgba(184,242,74,0.10), transparent 55%), radial-gradient(90% 70% at 100% 100%, rgba(37,176,74,0.12), transparent 60%)' }} />
        <span aria-hidden="true" className="lp-streak" style={{ width: '90%', left: '-20%', top: '18%', background: 'linear-gradient(90deg, transparent, rgba(184,242,74,0.9), transparent)' }} />
        <span aria-hidden="true" className="lp-streak" style={{ width: '70%', right: '-25%', bottom: '22%', background: 'linear-gradient(90deg, transparent, rgba(110,220,90,0.7), transparent)', animationDelay: '220ms' }} />
        <div className="relative flex items-center gap-3 lp-rise"><LogoMark size={40} /><Wordmark color="#ECEFF2" accent="#B8F24A" size={20} /></div>
        <div className="relative lp-rise" style={{ animationDelay: '120ms' }}>
          <p className="text-[38px] leading-[1.1] font-semibold tracking-tight">Every database.<br /><span style={{ color: '#B8F24A' }}>One quiet console.</span></p>
          <p className="mt-4 text-[15px] max-w-md" style={{ color: '#9BA3AE' }}>Live health for every CDB, PDB and ATP database across production, test, development and R&D — calm when things are fine, impossible to miss when they're not.</p>
          <ul className="mt-8 flex flex-col gap-3 text-sm" style={{ color: '#C9CFD6' }}>
            <li className="flex items-center gap-3"><Activity size={16} style={{ color: '#B8F24A' }} />One fleet strip shows the health of every database, on every page</li>
            <li className="flex items-center gap-3"><Command size={16} style={{ color: '#B8F24A' }} />Ctrl K jumps to any server, database or page</li>
            <li className="flex items-center gap-3"><BellOff size={16} style={{ color: '#B8F24A' }} />Colour only where something needs you</li>
          </ul>
        </div>
        <p className="relative text-xs" style={{ color: '#646D78' }}>DBOps · Database Operations Platform</p>
      </div>
      {/* form */}
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[380px] lp-rise" style={{ animationDelay: '80ms' }}>
          <div className="flex lg:hidden items-center gap-3 mb-10"><LogoMark size={34} /><Wordmark color={c.textPrimary} accent={c.signal} size={17} /></div>
          <h1 className="text-[26px] font-semibold tracking-tight">Sign in</h1>
          <p className="text-sm mt-1.5" style={{ color: c.textSecondary }}>Use your DBOps account to continue.</p>
          <form onSubmit={submit} className="flex flex-col gap-4 mt-8">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: c.textSecondary }}>Username</span>
              <span className="lp-input flex items-center gap-2.5 h-11 px-3 rounded-xl" style={field}>
                <User size={15} style={{ color: c.textTertiary }} />
                <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoComplete="username" className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: c.textPrimary }} />
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: c.textSecondary }}>Password</span>
              <span className="lp-input flex items-center gap-2.5 h-11 px-3 rounded-xl" style={field}>
                <Lock size={15} style={{ color: c.textTertiary }} />
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: c.textPrimary }} />
              </span>
            </label>
            {error && <div role="alert" className="flex items-start gap-2 text-xs px-3 py-2.5 rounded-lg" style={{ backgroundColor: hexA(c.crit, 0.1), border: `1px solid ${hexA(c.crit, 0.3)}`, color: c.crit }}><AlertTriangle size={14} className="shrink-0 mt-px" />{error}</div>}
            <button type="submit" disabled={busy} className="lp-btn mt-2 h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.75 : 1 }}>
              {busy ? <><Loader2 size={16} style={{ animation: 'lp-spin 0.9s linear infinite' }} />Signing in…</> : <>Sign in<ArrowRight size={16} /></>}
            </button>
          </form>
          <p className="text-xs mt-8 leading-relaxed" style={{ color: c.textTertiary }}>Accounts are created by an administrator in Admin → Users &amp; roles. Forgot your password? Ask an admin for a reset link.</p>
        </div>
      </div>
    </div>
  );
}
