import { useState, useEffect, useRef } from 'react';
import { Lock, User, ArrowRight, AlertTriangle, Eye, EyeOff, Check } from 'lucide-react';
import { Heartbeat } from './design/components/motion';
import { Lockup } from './brand.jsx';
import { isDemoEnabled } from './demo/mockFetch.js';

// Login — Brand 2: the entry moment. No header and no footer: the logo, one focused form and the admin hint, on the shared
// background (App.jsx draws it — cinematic or plain — so signing in flows straight into Power on without the picture changing).
// It is always the dark scene, whatever the app theme. Small conveniences kept: remembered username, show-password, Caps Lock
// warning. No credential is ever shown or stored. Bottom right: the background choice (Cinematic / Plain), remembered per browser.
const C = { textPrimary: '#ECEFF2', textSecondary: '#A3ABB4', textTertiary: '#6B747E', signal: '#B8F24A', onSignal: '#0B0D10', crit: '#FF5C6C', warn: '#F5B53D', ok: '#2DD4BF' };
const CSS = `
  @keyframes lp-rise { from { transform: translateY(8px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .lp-rise { animation: lp-rise 520ms cubic-bezier(.2,.8,.2,1) backwards; }
  .lp-input { background: rgba(8,16,11,.62); border: 1px solid rgba(120,255,120,.16); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); transition: border-color 120ms, box-shadow 120ms; }
  .lp-input:focus-within { border-color: rgba(184,242,74,.75); box-shadow: 0 0 0 3px rgba(184,242,74,.20); }
  .lp-input input::placeholder { color: #4E5761; }
  .lp-btn { transition: transform 120ms, filter 120ms, opacity 120ms; }
  .lp-btn:not(:disabled):hover { filter: brightness(1.06); }
  .lp-btn:not(:disabled):active { transform: translateY(1px); }
  .lp-btn:focus-visible, .lp-focus:focus-visible { outline: 2px solid #B8F24A; outline-offset: 3px; }
  .lp-seg { display: inline-flex; padding: 2px; border-radius: 9px; background: rgba(5,12,8,.55); border: 1px solid rgba(255,255,255,.08); backdrop-filter: blur(6px); }
  .lp-seg button { border: 0; background: transparent; color: #6B747E; font: 500 11.5px 'Geist', system-ui, sans-serif; padding: 4px 9px; border-radius: 7px; cursor: pointer; }
  .lp-seg button[aria-pressed=true] { background: rgba(255,255,255,.07); color: #ECEFF2; }
  .lp-seg button:focus-visible { outline: 2px solid #B8F24A; outline-offset: 1px; }
  @media (prefers-reduced-motion: reduce) { .lp-rise { animation: lp-fade 300ms both !important; } @keyframes lp-fade { from { opacity: 0; } } }
`;
const hexA = (hex, a) => { const h = hex.replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };

// onLogin(user) after a good sign-in; choice / onChoice = the background ('cine' | 'plain')
export default function LoginPage({ onLogin, choice = 'cine', onChoice }) {
  const [username, setUsername] = useState(() => { try { return localStorage.getItem('dbops_last_user') || ''; } catch (_e) { return ''; } });
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const pwRef = useRef(null);
  useEffect(() => { try { document.title = 'Sign in · DBOps'; } catch (_e) { /* ignore */ } }, []);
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
      setDone(true); setPassword('');
      onLogin({ username: data.username, roles: data.roles || [data.role].filter(Boolean), perms: data.perms || [], envs: data.envs || [] });
    } catch (err) {
      setError('Could not reach the DBOps hub. Check the network and try again.');
    } finally { setBusy(false); }
  }
  const capsCheck = (e) => { try { setCaps(!!(e.getModifierState && e.getModifierState('CapsLock'))); } catch (_e) { /* ignore */ } };
  const ready = username && password;

  return (
    <div className="relative z-10 w-full min-h-screen flex flex-col" style={{ color: C.textPrimary, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      <style>{CSS}</style>
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[380px]">
          <div className="lp-rise mb-10" style={{ animationDelay: '250ms' }}><Lockup height={46} textColor={C.textPrimary} /></div>
          <div className="lp-rise" style={{ animationDelay: '380ms' }}>
            <h1 className="text-[26px] font-semibold tracking-tight">{username ? 'Welcome back' : 'Sign in'}</h1>
            <p className="text-sm mt-1.5" style={{ color: C.textSecondary }}>{username ? <>Continue as <span className="mono" style={{ color: C.textPrimary }}>{username}</span>, or use another account.</> : 'Use your DBOps account to continue.'}</p>
          </div>
          <form onSubmit={submit} className="flex flex-col gap-4 mt-8 lp-rise" style={{ animationDelay: '480ms' }} noValidate>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: C.textSecondary }}>Username</span>
              <span className="lp-input flex items-center gap-2.5 h-11 px-3 rounded-xl">
                <User size={15} style={{ color: C.textTertiary }} aria-hidden="true" />
                <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={!username} autoComplete="username" spellCheck={false} className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: C.textPrimary }} />
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between text-xs font-medium" style={{ color: C.textSecondary }}>Password{caps && <span className="inline-flex items-center gap-1" style={{ color: C.warn }}><AlertTriangle size={12} />Caps Lock is on</span>}</span>
              <span className="lp-input flex items-center gap-2.5 h-11 pl-3 pr-1 rounded-xl">
                <Lock size={15} style={{ color: C.textTertiary }} aria-hidden="true" />
                <input ref={pwRef} type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} onKeyUp={capsCheck} onKeyDown={capsCheck} required autoComplete="current-password" className="flex-1 min-w-0 bg-transparent text-sm outline-none" style={{ color: C.textPrimary }} />
                <button type="button" onClick={() => setShow((v) => !v)} className="lp-focus h-9 w-9 flex items-center justify-center rounded-lg" aria-label={show ? 'Hide password' : 'Show password'} data-tip={show ? 'Hide password' : 'Show password'} style={{ color: C.textTertiary }}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              </span>
            </label>
            {error && <div role="alert" className="flex items-start gap-2 text-xs px-3 py-2.5 rounded-lg" style={{ backgroundColor: hexA(C.crit, 0.12), border: `1px solid ${hexA(C.crit, 0.35)}`, color: C.crit, backdropFilter: 'blur(6px)' }}><AlertTriangle size={14} className="shrink-0 mt-px" />{error}</div>}
            <button type="submit" disabled={busy || done || !ready} className="lp-btn mt-2 h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2" style={{ backgroundColor: done ? C.ok : C.signal, color: C.onSignal, opacity: ready || done ? (busy ? 0.75 : 1) : 0.5, cursor: ready ? 'pointer' : 'not-allowed' }}>
              {done ? <><Check size={16} />Signed in</> : busy ? <><Heartbeat size={14} mono label="Signing in" />Signing in…</> : <>Sign in<ArrowRight size={16} /></>}
            </button>
            {isDemoEnabled() && !done && (
              <button type="button" disabled={busy} onClick={async () => {
                setBusy(true); setError('');
                try {
                  const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'demo.dba', password: 'demo' }) });
                  const data = await r.json();
                  setDone(true);
                  onLogin({ username: data.username, roles: data.roles || ['DBA_ADMIN'], perms: data.perms || [], envs: data.envs || [] });
                } catch { setError('Demo mode failed to initialize.'); } finally { setBusy(false); }
              }} className="lp-btn h-10 rounded-xl text-xs font-medium flex items-center justify-center gap-2" style={{ backgroundColor: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.14)', color: C.textPrimary, cursor: 'pointer' }}>
                Launch Interactive Demo (No DB Required)<ArrowRight size={14} />
              </button>
            )}
          </form>
          <p className="text-xs mt-8 leading-relaxed lp-rise" style={{ color: C.textTertiary, animationDelay: '560ms' }}>No account, or forgot your password? Ask a DBOps administrator.</p>
        </div>
      </main>
      {onChoice && !isDemoEnabled() && (
        <div className="absolute right-4 bottom-4 flex items-center gap-2 lp-rise" style={{ animationDelay: '700ms' }}>
          <span className="text-[11px] hidden sm:inline" style={{ color: C.textTertiary }}>Background</span>
          <div className="lp-seg" role="group" aria-label="Background">
            {[['cine', 'Cinematic'], ['plain', 'Plain']].map(([v, l]) => <button key={v} type="button" aria-pressed={choice === v} onClick={() => onChoice(v)}>{l}</button>)}
          </div>
        </div>)}
    </div>
  );
}
