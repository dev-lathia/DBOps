import { useState, useEffect, useRef } from 'react';
import { Lock, User, ArrowRight, Loader2, AlertTriangle, Eye, EyeOff, Check } from 'lucide-react';
import { LogoMark, Wordmark } from './brand.jsx';

// Login (Quiet Signal, references/DBOps-UI-UX-DESIGN.md §10) — sign-in only: an internal tool, so no marketing copy.
// Calm graphite canvas, two lime light-streaks from the logo artwork, one focused form. Follows the saved theme
// (dark / light / system). Small conveniences: remembered username, show-password, Caps Lock warning. No credential is ever shown.
const T = {
  dark: { void: '#0B0D10', surface: '#121519', raised: '#1A1E24', hairline: '#252A31', textPrimary: '#ECEFF2', textSecondary: '#9BA3AE', textTertiary: '#646D78', signal: '#B8F24A', onSignal: '#0B0D10', crit: '#FF5C6C', warn: '#F5B53D', ok: '#2DD4BF' },
  light: { void: '#F4F5F2', surface: '#FFFFFF', raised: '#EDEFEA', hairline: '#DFE2DB', textPrimary: '#15181B', textSecondary: '#535C66', textTertiary: '#8A929B', signal: '#4C8A0E', onSignal: '#FFFFFF', crit: '#D93445', warn: '#B7700A', ok: '#0E9384' },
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
  .lp-streak { position: absolute; height: 2px; border-radius: 2px; pointer-events: none; animation: lp-sweep 1600ms cubic-bezier(.2,.8,.2,1) both; }
  .lp-input { transition: border-color 120ms, box-shadow 120ms; }
  .lp-input:focus-within { border-color: var(--lp-signal) !important; box-shadow: 0 0 0 3px var(--lp-signal-a); }
  .lp-btn { transition: transform 120ms, filter 120ms, opacity 120ms; }
  .lp-btn:not(:disabled):hover { filter: brightness(1.06); }
  .lp-btn:not(:disabled):active { transform: translateY(1px); }
  .lp-btn:focus-visible, .lp-focus:focus-visible { outline: 2px solid var(--lp-signal); outline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) { .lp-rise { animation: none !important; } .lp-streak { animation: none !important; transform: rotate(-38deg); } }
`;
const hexA = (hex, a) => { const h = hex.replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_e) { return false; } };

export default function LoginPage({ onLogin }) {
  const [mode] = useState(pickMode);
  const c = T[mode];
  const [username, setUsername] = useState(() => { try { return localStorage.getItem('dbops_last_user') || ''; } catch (_e) { return ''; } });
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const pwRef = useRef(null);
  useEffect(() => { try { document.body.style.backgroundColor = c.void; document.title = 'Sign in · DBOps'; } catch (_e) { /* ignore */ } }, [c.void]);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { if (username && pwRef.current) pwRef.current.focus(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e) {
    e.preventDefault();
    if (busy || done) return;
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const data = await r.json();
      if (!r.ok) { setError(data.error || 'Sign-in failed'); return; }
      try { localStorage.setItem('dbops_last_user', username); } catch (_e) { /* ignore */ }
      setDone(true);
      setTimeout(() => onLogin({ username: data.username, roles: data.roles || [data.role].filter(Boolean), perms: data.perms || [], envs: data.envs || [] }), reduced() ? 0 : 350);
    } catch (err) {
      setError('Could not reach the DBOps hub. Check the network and try again.');
    } finally { setBusy(false); }
  }
  const capsCheck = (e) => { try { setCaps(!!(e.getModifierState && e.getModifierState('CapsLock'))); } catch (_e) { /* ignore */ } };
  const hh = now.getHours(), ap = hh < 12 ? 'AM' : 'PM', h12 = hh % 12 || 12, p2 = (n) => String(n).padStart(2, '0');
  const clock = `${p2(now.getDate())}-${p2(now.getMonth() + 1)}-${now.getFullYear()}  ${p2(h12)}:${p2(now.getMinutes())}:${p2(now.getSeconds())} ${ap}`;
  const field = { backgroundColor: c.raised, border: `1px solid ${c.hairline}` };
  const ready = username && password;

  return (
    <div className="relative w-full min-h-screen overflow-hidden flex flex-col" style={{ backgroundColor: c.void, color: c.textPrimary, fontFamily: "'Geist', 'Inter', system-ui, sans-serif", '--lp-signal': c.signal, '--lp-signal-a': hexA(c.signal, 0.28) }}>
      <style>{CSS}</style>
      {/* atmosphere: two soft glows + two lime light-streaks (static once they have swept in) */}
      <div aria-hidden="true" className="absolute inset-0 pointer-events-none" style={{ background: mode === 'dark'
        ? 'radial-gradient(70% 60% at 0% 0%, rgba(184,242,74,0.08), transparent 60%), radial-gradient(60% 60% at 100% 100%, rgba(37,176,74,0.10), transparent 60%)'
        : 'radial-gradient(70% 60% at 0% 0%, rgba(168,230,60,0.18), transparent 60%), radial-gradient(60% 60% at 100% 100%, rgba(37,176,74,0.10), transparent 60%)' }} />
      <span aria-hidden="true" className="lp-streak" style={{ width: '70%', left: '-22%', top: '16%', background: `linear-gradient(90deg, transparent, ${hexA(c.signal, mode === 'dark' ? 0.85 : 0.6)}, transparent)` }} />
      <span aria-hidden="true" className="lp-streak" style={{ width: '55%', right: '-20%', bottom: '18%', background: `linear-gradient(90deg, transparent, ${mode === 'dark' ? 'rgba(110,220,90,0.65)' : 'rgba(37,176,74,0.45)'}, transparent)`, animationDelay: '220ms' }} />

      <header className="relative z-10 flex items-center justify-between px-6 lg:px-12 pt-8 lp-rise">
        <div className="flex items-center gap-3"><LogoMark size={32} /><Wordmark color={c.textPrimary} accent={c.signal} size={16} /></div>
        <span className="hidden sm:inline-flex items-center gap-2 text-xs mono" style={{ color: c.textTertiary }}>{clock}</span>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-[380px] lp-rise" style={{ animationDelay: '80ms' }}>
          <h1 className="text-[26px] font-semibold tracking-tight">{username ? 'Welcome back' : 'Sign in'}</h1>
          <p className="text-sm mt-1.5" style={{ color: c.textSecondary }}>{username ? <>Continue as <span className="mono" style={{ color: c.textPrimary }}>{username}</span>, or use another account.</> : 'Use your DBOps account to continue.'}</p>
          <form onSubmit={submit} className="flex flex-col gap-4 mt-8" noValidate>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: c.textSecondary }}>Username</span>
              <span className="lp-input flex items-center gap-2.5 h-11 px-3 rounded-xl" style={field}>
                <User size={15} style={{ color: c.textTertiary }} />
                <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={!username} autoComplete="username" spellCheck={false} className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: c.textPrimary }} />
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between text-xs font-medium" style={{ color: c.textSecondary }}>Password{caps && <span className="inline-flex items-center gap-1" style={{ color: c.warn }}><AlertTriangle size={12} />Caps Lock is on</span>}</span>
              <span className="lp-input flex items-center gap-2.5 h-11 pl-3 pr-1 rounded-xl" style={field}>
                <Lock size={15} style={{ color: c.textTertiary }} />
                <input ref={pwRef} type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} onKeyUp={capsCheck} onKeyDown={capsCheck} required autoComplete="current-password" className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: c.textPrimary }} />
                <button type="button" onClick={() => setShow((v) => !v)} className="lp-focus h-9 w-9 flex items-center justify-center rounded-lg" aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'} style={{ color: c.textTertiary }}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              </span>
            </label>
            {error && <div role="alert" className="flex items-start gap-2 text-xs px-3 py-2.5 rounded-lg" style={{ backgroundColor: hexA(c.crit, 0.1), border: `1px solid ${hexA(c.crit, 0.3)}`, color: c.crit }}><AlertTriangle size={14} className="shrink-0 mt-px" />{error}</div>}
            <button type="submit" disabled={busy || done || !ready} className="lp-btn mt-2 h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2" style={{ backgroundColor: done ? c.ok : c.signal, color: c.onSignal, opacity: ready ? (busy ? 0.75 : 1) : 0.5, cursor: ready ? 'pointer' : 'not-allowed' }}>
              {done ? <><Check size={16} />Signed in</> : busy ? <><Loader2 size={16} style={{ animation: 'lp-spin 0.9s linear infinite' }} />Signing in…</> : <>Sign in<ArrowRight size={16} /></>}
            </button>
          </form>
          <p className="text-xs mt-8 leading-relaxed" style={{ color: c.textTertiary }}>No account, or forgot your password? Ask a DBOps administrator.</p>
        </div>
      </main>

      <footer className="relative z-10 flex items-center justify-between px-6 lg:px-12 pb-6 text-xs" style={{ color: c.textTertiary }}>
        <span>DBOps · Database Operations Platform</span>
        <span className="hidden sm:inline">Read-only by default · every action audited</span>
      </footer>
    </div>
  );
}
