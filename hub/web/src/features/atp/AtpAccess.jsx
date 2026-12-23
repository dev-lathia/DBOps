// features/atp/AtpAccess.jsx — Batch 85 (feature plan 14.5 AT-15, AT-16): "DBOps access" for one ATP database.
//   1 Account   who DBOps logs in as (never a password), the verdict, "Show me the script" (the CREATE USER + grants script, with a
//               password made in this browser) and "Use this account" (the hub tests the login through the wallet, then swaps it in)
//   2 Reads     "Check grants": which dictionary reads work, per tab; the GRANT lines still missing, ready to give to ADMIN;
//               anything the account can do beyond reading
//   3 Wallet    when it expires (README or certificate date) on a year track with the 60 / 30 / 7-day marks; "Replace wallet"
// AccessStrip is the two-chip line on the ATP node page's database cards. DBOps never asks for or uses the ADMIN password.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, FileCode2, KeyRound, ShieldCheck, Shuffle, Wallet } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';
import { Collapse, EnvChip, Field, Modal } from '../../design/components/core';
import { PickChips } from '../../design/components/forms';
import { useToast } from '../../design/components/toast';
import { ATP_HINT, WalletDropZone } from '../registry/RegistryPage';
import { accountChip, browserRand, fillScript, makePassword, passwordProblems, serviceOptions, walletChip, walletTrack } from '../../lib/atpAccess';

const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : t === 'info' ? c.info : c.textTertiary);
const codeBg = (c) => (c.mode === 'light' ? '#14181D' : '#07090B');
const inp = (c) => ({ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary });
const SOURCE = { readme: "from the wallet's README", certificate: "from the wallet's certificate" };

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (_) {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_e) { ok = false; } document.body.removeChild(ta); return ok;
  }
}
function CopyBtn({ c, get, label = 'Copy', dark }) {
  const [done, setDone] = useState(false); const t = useRef(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  return (
    <button type="button" onClick={async () => { await copyText(get()); setDone(true); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setDone(false), 1600); }}
      className="focusable inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium" aria-label={done ? 'Copied' : label}
      style={{ color: done ? (dark ? '#B8F24A' : c.ok) : dark ? '#9BA3AE' : c.textSecondary, backgroundColor: done ? hexToRgba(dark ? '#B8F24A' : c.ok, 0.12) : 'transparent' }}>
      {done ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} />}{done ? 'Copied' : label}</button>);
}
// a dark code box with line numbers; copyText may differ from what is shown (the real password vs the dots)
function CodeBox({ c, label, text, copyTextFn, maxH = 260 }) {
  const lines = String(text || '').split('\n');
  return (
    <div className="rounded-lg overflow-hidden" style={{ backgroundColor: codeBg(c), border: `1px solid ${hexToRgba('#FFFFFF', 0.06)}` }}>
      <div className="flex items-center justify-between px-3 pt-1.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[.08em]" style={{ color: '#7C8590' }}><FileCode2 size={11} />{label}</span>
        <CopyBtn c={c} dark get={copyTextFn || (() => text)} label="Copy" />
      </div>
      <pre className="mono text-[11.5px] leading-[18px] px-3 pb-3 pt-1 overflow-auto" style={{ color: '#DCE3EA', margin: 0, maxHeight: maxH }}>{lines.map((l, i) => (
        <div key={i} className="flex gap-3"><span aria-hidden="true" className="shrink-0 select-none text-right" style={{ color: '#4A525C', width: 22 }}>{i + 1}</span>
          <span className="min-w-0 whitespace-pre-wrap" style={{ overflowWrap: 'anywhere', color: /^\s*--/.test(l) ? '#7C8590' : undefined }}>{l || ' '}</span></div>))}</pre>
    </div>);
}
function Verdict({ c, v }) {
  if (!v) return null; const col = toneCol(c, v.tone);
  return (
    <div className="rounded-lg px-4 py-3 flex items-start gap-3" style={{ backgroundColor: hexToRgba(col, 0.08), border: `1px solid ${hexToRgba(col, 0.3)}` }}>
      <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: col }} />
      <span className="min-w-0"><span className="block text-sm font-medium">{v.headline}</span>{v.why && <span className="block text-xs mt-0.5" style={{ color: c.textSecondary }}>{v.why}</span>}</span>
    </div>);
}
function Step({ c, n, icon: Icon, title, right, children, id }) {
  return (
    <section id={id} className="px-5 py-5 flex flex-col gap-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-semibold mono shrink-0" style={{ backgroundColor: hexToRgba(c.signal, 0.14), color: c.signal }}>{n}</span>
        <h3 className="text-sm font-semibold flex items-center gap-2 flex-1 min-w-0"><Icon size={14} style={{ color: c.textTertiary }} />{title}</h3>
        {right}
      </div>
      {children}
    </section>);
}
const btn = (c, primary) => ({ backgroundColor: primary ? c.signal : c.raised, color: primary ? (c.onSignal || '#0B0D10') : c.textSecondary, border: primary ? 'none' : `1px solid ${c.hairline}` });

// ------------------------------------------------------------------------------------------------ 1 · the script
function ScriptPanel({ c, dbId, recommended, onUse }) {
  const [user, setUser] = useState(recommended || 'DBOPS_ATP_MON');
  const [pw, setPw] = useState(() => makePassword(browserRand));
  const [show, setShow] = useState(false);
  const [res, setRes] = useState(null); const [err, setErr] = useState('');
  useEffect(() => {
    let on = true; const t = setTimeout(() => {
      api('/api/atp/account-script?database_id=' + dbId + '&user=' + encodeURIComponent(user)).then((r) => { if (on) { setRes(r); setErr(''); } }).catch((e) => { if (on) { setRes(null); setErr(e.message); } });
    }, 250);
    return () => { on = false; clearTimeout(t); };
  }, [dbId, user]);
  return (
    <div className="flex flex-col gap-3 rounded-xl p-4" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <Field c={c} label="Account name" hint="DBOps' own account on this ATP.">
          <input value={user} onChange={(e) => setUser(e.target.value.toUpperCase().replace(/[^A-Z0-9_$#]/g, '').slice(0, 30))} className="mono text-sm px-3 py-1.5 rounded-md w-full" style={inp(c)} aria-label="Account name" />
        </Field>
        <Field c={c} label="Password" hint="Made in your browser. DBOps sees it only when you press Use this account.">
          <div className="flex items-center gap-1 rounded-md pl-3 pr-1 py-1" style={inp(c)}>
            <span className="mono text-sm flex-1 min-w-0 truncate">{show ? pw : '•'.repeat(16)}</span>
            <button type="button" onClick={() => setShow(!show)} className="focusable p-1 rounded" aria-label={show ? 'Hide the password' : 'Show the password'} data-tip={show ? 'Hide' : 'Show'} style={{ color: c.textTertiary }}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
            <button type="button" onClick={() => setPw(makePassword(browserRand))} className="focusable p-1 rounded" aria-label="Make a new password" data-tip="Make a new password" style={{ color: c.textTertiary }}><Shuffle size={14} /></button>
            <CopyBtn c={c} get={() => pw} label="Copy" />
          </div>
        </Field>
      </div>
      {err ? <p className="text-xs" style={{ color: c.crit }}>{err}</p>
        : res ? <CodeBox c={c} label={'script — run once as ADMIN'} text={fillScript(res.script, pw, true)} copyTextFn={() => fillScript(res.script, pw, false)} />
          : <p className="text-xs" style={{ color: c.textTertiary }}>Writing the script…</p>}
      <ol className="text-xs flex flex-col gap-1.5" style={{ color: c.textSecondary }}>
        {['Copy the script (the copy carries the real password; the screen shows dots).',
          'In the OCI console open the database › Database actions › SQL, sign in as ADMIN, paste and press Run Script (F5).',
          'Every line should say "ok". A "not" on SELECT ANY DICTIONARY is fine when the views after it say "ok".',
          'Back here: Use this account — the name and password are filled in for you.'].map((t, i) => (
          <li key={i} className="flex gap-2"><span className="mono shrink-0" style={{ color: c.signal }}>{i + 1}</span><span>{t}</span></li>))}
      </ol>
      <div className="flex justify-end"><button type="button" onClick={() => onUse(user, pw)} className="focusable text-xs px-3 py-1.5 rounded-md font-medium" style={btn(c, true)}>I ran it — use this account</button></div>
    </div>);
}

// ------------------------------------------------------------------------------------------------ 1 · use an account
function UseForm({ c, dbId, services, current, recommended, prefill, onDone }) {
  const opts = serviceOptions(services);
  const [f, setF] = useState({ user: (prefill && prefill.user) || recommended || '', password: (prefill && prefill.password) || '', alias: (opts.find((o) => o.recommended) || opts.find((o) => o.alias === current) || opts[0] || {}).alias || '' });
  const [show, setShow] = useState(false); const [busy, setBusy] = useState(false); const [fail, setFail] = useState(null);
  useEffect(() => { if (prefill) setF((p) => ({ ...p, user: prefill.user || p.user, password: prefill.password || p.password })); }, [prefill]);
  const probs = f.password ? passwordProblems(f.password, f.user) : [];
  const ready = f.user && f.password && !probs.length && f.alias && !busy;
  const toast = useToast();
  async function go() {
    setBusy(true); setFail(null);
    try {
      const r = await api('/api/atp/account', { method: 'POST', body: JSON.stringify({ database_id: dbId, user: f.user, password: f.password, alias: f.alias }) });
      if (!r.ok) setFail(r.test || { kind: 'other' });
      else { toast.ok(`DBOps now logs in to this ATP as ${r.user}.`); setF((p) => ({ ...p, password: '' })); onDone(r); }
    } catch (e) { setFail({ kind: 'other', message: e.message }); }
    setBusy(false);
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl p-4" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <Field c={c} label="User"><input value={f.user} onChange={(e) => { setF({ ...f, user: e.target.value.toUpperCase() }); setFail(null); }} autoComplete="off" className="mono text-sm px-3 py-1.5 rounded-md w-full" style={inp(c)} aria-label="User" /></Field>
        <Field c={c} label="Password" hint={probs.length ? 'Needs ' + probs.join(', ') + '.' : 'Sent once to the hub, sealed there, never shown again.'}>
          <div className="flex items-center gap-1 rounded-md pr-1" style={inp(c)}>
            <input type={show ? 'text' : 'password'} value={f.password} onChange={(e) => { setF({ ...f, password: e.target.value }); setFail(null); }} autoComplete="new-password" className="mono text-sm pl-3 py-1.5 flex-1 min-w-0 bg-transparent outline-none" aria-label="Password" />
            <button type="button" onClick={() => setShow(!show)} className="focusable p-1 rounded" aria-label={show ? 'Hide the password' : 'Show the password'} style={{ color: c.textTertiary }}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          </div>
        </Field>
      </div>
      <Field c={c} label="Service DBOps reads through" hint="From this database's wallet. LOW is meant for monitoring: its reads never take CPU or a slot from your applications.">
        <PickChips c={c} size="sm" value={f.alias} onChange={(v) => setF({ ...f, alias: v })} ariaLabel="Service"
          options={opts.map((o) => [o.alias, o.alias + (o.recommended ? ' · recommended' : ''), { dot: o.recommended ? c.ok : undefined }])} />
      </Field>
      {fail && (
        <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.3)}` }}>
          <p className="font-semibold" style={{ color: c.crit }}>The login did not work — nothing was changed</p>
          <p className="mt-1" style={{ color: c.textSecondary }}>{ATP_HINT[fail.kind] || ATP_HINT.other}</p>
          {fail.message && <p className="mt-1 mono" style={{ color: c.textTertiary, overflowWrap: 'anywhere' }}>{fail.message}</p>}
        </div>)}
      <div className="flex items-center justify-end gap-2">
        <span className="text-[11px] mr-auto" style={{ color: c.textTertiary }}>DBOps logs in once through the wallet. Only if that works does it replace the stored account.</span>
        <button type="button" disabled={!ready} onClick={go} className="focusable text-xs px-3 py-1.5 rounded-md font-medium" style={{ ...btn(c, true), opacity: ready ? 1 : 0.5 }}>{busy ? 'Testing…' : 'Test and use'}</button>
      </div>
    </div>);
}

// ------------------------------------------------------------------------------------------------ 2 · what it can read
function ReadsMeter({ c, check }) {
  const total = check.groups.reduce((a, g) => a + g.total, 0) || 1;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2"><span className="text-[28px] leading-none mono font-medium">{check.readsOk}</span><span className="text-sm" style={{ color: c.textTertiary }}>/ {check.readsTotal} reads work</span></div>
      <div className="flex gap-[3px] h-2 rounded-full overflow-hidden" role="img" aria-label={`${check.readsOk} of ${check.readsTotal} reads work`}>
        {check.groups.map((g) => (<span key={g.id} data-tip={`${g.label}: ${g.ok} / ${g.total}`} style={{ flex: g.total / total, backgroundColor: g.ok === g.total ? c.ok : g.ok === 0 ? c.crit : c.warn, opacity: 0.85 }} />))}
      </div>
    </div>);
}
function GroupRows({ c, groups }) {
  return (
    <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${c.hairline}` }}>
      {groups.map((g, i) => {
        const tone = g.ok === g.total ? 'ok' : g.ok === 0 ? 'crit' : 'warn';
        return (
          <div key={g.id} className="px-4 py-2.5 flex flex-col gap-1.5" style={{ borderTop: i ? `1px solid ${c.hairline}` : 'none' }}>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: toneCol(c, tone) }} />
              <span className="text-xs font-medium truncate flex-1 min-w-0" data-tip={g.label} data-tip-cut="">{g.label}</span>
              <span className="text-[11px] mono shrink-0" style={{ color: toneCol(c, tone) }}>{g.ok} / {g.total}</span>
            </div>
            {g.missing.length > 0 && (<div className="flex flex-wrap gap-1 pl-4">{g.missing.map((o) => (
              <span key={o} className="mono text-[10.5px] px-1.5 py-0.5 rounded" style={{ color: c.textSecondary, backgroundColor: hexToRgba(toneCol(c, tone), 0.1), border: `1px solid ${hexToRgba(toneCol(c, tone), 0.25)}` }}>{o}</span>))}</div>)}
          </div>);
      })}
    </div>);
}

// ------------------------------------------------------------------------------------------------ 3 · the wallet
function WalletTrack({ c, w }) {
  const tr = walletTrack(w.days); if (!tr) return null; const col = toneCol(c, w.tone);
  return (
    <div className="relative pt-5 pb-1" aria-hidden="true">
      <div className="h-2 rounded-full relative" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: tr.left + '%', background: `linear-gradient(90deg, ${hexToRgba(col, 0.35)}, ${col})` }} />
      </div>
      {tr.marks.map((m) => (
        <span key={m.d} className="absolute top-0 text-[10px] mono -translate-x-1/2" style={{ left: m.at + '%', color: c.textTertiary }}>{m.d} d
          <span className="block mx-auto mt-0.5" style={{ width: 1, height: 14, backgroundColor: c.hairline }} /></span>))}
      <div className="flex justify-between text-[10px] mt-1.5" style={{ color: c.textTertiary }}><span>today</span><span>{tr.over ? 'a year and more' : 'a year'}</span></div>
    </div>);
}
function ReplaceWallet({ c, dbId, onDone }) {
  const [stage, setStage] = useState(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [fail, setFail] = useState(null);
  const toast = useToast();
  async function upload(file) {
    setBusy('upload'); setErr(''); setFail(null);
    try {
      const r = await fetch('/api/atp/wallet', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': file.name }, body: file });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setStage(d);
    } catch (e) { setErr(e.message); setStage(null); }
    setBusy('');
  }
  async function swap() {
    setBusy('swap'); setFail(null);
    try {
      const r = await api('/api/atp/wallet/replace', { method: 'POST', body: JSON.stringify({ database_id: dbId, stage_id: stage.stage_id }) });
      if (!r.ok) setFail(r.test || { kind: 'other' }); else { toast.ok('The new wallet is in use.'); setStage(null); onDone(r); }
    } catch (e) { setFail({ kind: 'other', message: e.message }); }
    setBusy('');
  }
  const ex = stage && stage.expiry && stage.expiry.expires_at;
  return (
    <div className="flex flex-col gap-3">
      <WalletDropZone c={c} onFile={upload} busy={!!busy} />
      {busy === 'upload' && <p className="text-xs" style={{ color: c.textTertiary }}>Reading the wallet…</p>}
      {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      {stage && (
        <div className="rounded-lg px-4 py-3 flex items-center gap-3 flex-wrap" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
          <span className="text-xs min-w-0 flex-1"><span className="mono">{stage.filename}</span><span style={{ color: c.textTertiary }}> · {stage.services.length} services · {ex ? 'expires ' + fmtDateTime(ex.replace('T', ' ').slice(0, 16)) : 'expiry not readable'}</span></span>
          <button type="button" onClick={swap} disabled={!!busy} className="focusable text-xs px-3 py-1.5 rounded-md font-medium" style={btn(c, true)}>{busy === 'swap' ? 'Testing…' : 'Test and replace'}</button>
        </div>)}
      {fail && (
        <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.3)}` }}>
          <p className="font-semibold" style={{ color: c.crit }}>The login through the new wallet did not work — the old wallet stays</p>
          <p className="mt-1" style={{ color: c.textSecondary }}>{ATP_HINT[fail.kind] || ATP_HINT.other}</p>
          {fail.message && <p className="mt-1 mono" style={{ color: c.textTertiary, overflowWrap: 'anywhere' }}>{fail.message}</p>}
        </div>)}
    </div>);
}

// ------------------------------------------------------------------------------------------------ the dialog
export function AccessDialog({ c, dbId, open, onClose, canManage }) {
  const [a, setA] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState(''); const [prefill, setPrefill] = useState(null);
  const load = () => api('/api/atp/access?database_id=' + dbId).then((r) => { setA(r); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { if (open) { setA(null); setPanel(''); setPrefill(null); load(); } }, [open, dbId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toast = useToast();
  async function check() {
    setBusy(true);
    try { const r = await api('/api/atp/check-grants', { method: 'POST', body: JSON.stringify({ database_id: dbId }) }); setA((p) => ({ ...p, check: r, checked_at: r.checked_at, checked_by: 'you' })); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  const ck = a && a.check; const w = a && a.wallet;
  const pills = useMemo(() => {
    if (!a) return [];
    return [['Account', ck && ck.ok ? ck.verdict.tone : 'none', ck && ck.ok ? ck.user : a.account.user || '—', 'atp-acc-1'],
      ['Reads', ck && ck.ok ? (ck.readsOk === ck.readsTotal ? 'ok' : 'warn') : 'none', ck && ck.ok ? ck.readsOk + ' / ' + ck.readsTotal : 'not checked', 'atp-acc-2'],
      ['Wallet', w ? w.tone : 'none', w && w.days != null ? (w.days < 0 ? 'expired' : w.days + ' days') : 'not known', 'atp-acc-3']];
  }, [a, ck, w]);
  return (
    <Modal open={open} onClose={onClose} c={c} width={760} title={<span className="flex items-center gap-2"><KeyRound size={15} style={{ color: c.signal }} />DBOps access{a ? ' · ' + a.database.name : ''}</span>}>
      {err ? <p className="p-5 text-sm" style={{ color: c.crit }}>{err}</p> : !a ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Reading what DBOps knows…</p> : (
        <div className="flex flex-col">
          <div className="px-5 py-4 flex items-center gap-3 flex-wrap">
            <p className="text-xs flex-1" style={{ color: c.textSecondary, minWidth: 240 }}>How DBOps logs in to <b className="mono" style={{ color: c.textPrimary }}>{a.database.name}</b> <EnvChip c={c} env={a.database.environment} />, what it can read, and its wallet. DBOps never asks for the ADMIN password.</p>
            <div className="flex gap-2 flex-wrap">{pills.map(([k, t, v, id]) => (
              <a key={k} href={'#' + id} className="focusable rounded-lg px-3 py-1.5 flex flex-col" style={{ backgroundColor: c.raised, border: `1px solid ${t === 'none' ? c.hairline : hexToRgba(toneCol(c, t), 0.4)}` }}>
                <span className="text-[10px] uppercase tracking-[.08em]" style={{ color: c.textTertiary }}>{k}</span>
                <span className="text-xs mono flex items-center gap-1.5" style={{ color: toneCol(c, t) === c.textTertiary ? c.textSecondary : toneCol(c, t) }}><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: toneCol(c, t) }} />{v}</span>
              </a>))}</div>
          </div>

          <Step c={c} n={1} id="atp-acc-1" icon={KeyRound} title="Who DBOps logs in as">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-lg mono font-medium">{a.account.user || '—'}</span>
              <span className="text-xs" style={{ color: c.textTertiary }}>through <span className="mono">{a.account.alias || '—'}</span></span>
            </div>
            {ck && ck.ok ? <Verdict c={c} v={ck.verdict} /> : <Verdict c={c} v={{ tone: 'none', headline: 'Not checked yet', why: 'Check grants (below) logs in once and says what this account can read and do.' }} />}
            {a.account.hint && <p className="text-xs" style={{ color: c.textSecondary }}>{a.account.hint}</p>}
            {canManage ? (
              <div className="flex gap-2 flex-wrap">
                <button type="button" onClick={() => setPanel(panel === 'script' ? '' : 'script')} aria-expanded={panel === 'script'} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md font-medium" style={btn(c, !ck || !ck.ok || ck.isAdmin || ck.verdict.tone === 'warn')}><FileCode2 size={13} />Show me the script</button>
                <button type="button" onClick={() => setPanel(panel === 'use' ? '' : 'use')} aria-expanded={panel === 'use'} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={btn(c, false)}><KeyRound size={13} />Use this account</button>
              </div>) : <p className="text-[11px]" style={{ color: c.textTertiary }}>An admin (manage.settings) sets the account.</p>}
            <div style={{ marginTop: panel ? 0 : -12 }}>   {/* closed panels add no gap */}
            <Collapse open={panel === 'script'}>{panel === 'script' && <ScriptPanel c={c} dbId={dbId} recommended={a.account.recommended} onUse={(user, password) => { setPrefill({ user, password }); setPanel('use'); }} />}</Collapse>
            <Collapse open={panel === 'use'}>{panel === 'use' && <UseForm c={c} dbId={dbId} services={a.services} current={a.account.alias} recommended={a.account.recommended} prefill={prefill}
              onDone={(r) => { setPanel(''); setPrefill(null); setA((p) => ({ ...p, account: { ...p.account, user: r.user, alias: r.alias, hint: null }, check: r.check, checked_at: r.check && r.check.checked_at, checked_by: 'you' })); load(); }} />}</Collapse>
            </div>
          </Step>

          <Step c={c} n={2} id="atp-acc-2" icon={ShieldCheck} title="What it can read"
            right={<span className="flex items-center gap-2">
              {a.checked_at && <span className="text-[11px]" style={{ color: c.textTertiary }}>Checked {fmtDateTime(a.checked_at)}{a.checked_by ? ' · ' + a.checked_by : ''}</span>}
              <button type="button" onClick={check} disabled={busy} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md font-medium" style={{ ...btn(c, !ck), opacity: busy ? 0.6 : 1 }}><ShieldCheck size={13} />{busy ? 'Checking…' : 'Check grants'}</button>
            </span>}>
            {!ck ? <p className="text-xs" style={{ color: c.textTertiary }}>Not checked yet. The check logs in once and tries each view with SELECT … WHERE ROWNUM ≤ 1 — it reads no data and changes nothing.</p>
              : !ck.ok ? <Verdict c={c} v={{ tone: 'crit', headline: 'The check could not log in', why: ck.message }} />
                : (<>
                  <ReadsMeter c={c} check={ck} />
                  <GroupRows c={c} groups={ck.groups} />
                  {ck.grantLines.length > 0 && <CodeBox c={c} label={`give these ${ck.grantLines.length} line${ck.grantLines.length === 1 ? '' : 's'} to ADMIN`} text={ck.grantLines.map((l) => l + ';').join('\n')} maxH={160} />}
                  {(ck.extraPrivs.length > 0 || ck.extraRoles.length > 0) && (
                    <div className="rounded-lg px-4 py-3 flex flex-col gap-2" style={{ backgroundColor: hexToRgba(c.warn, 0.07), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
                      <p className="text-xs font-medium" style={{ color: c.warn }}>More than DBOps needs</p>
                      <div className="flex flex-wrap gap-1">{[...ck.extraPrivs, ...ck.extraRoles.map((r) => r + ' (role)')].slice(0, 24).map((p) => (
                        <span key={p} className="mono text-[10.5px] px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{p}</span>))}</div>
                      <p className="text-[11px]" style={{ color: c.textTertiary }}>DBOps only reads. Its own account (the script) has CREATE SESSION and SELECT on the views above, nothing else.</p>
                    </div>)}
                  {ck.bucket && ck.bucket.dbms_cloud != null && (
                    <p className="text-[11px]" style={{ color: c.textTertiary }}>Bucket: DBMS_CLOUD is {ck.bucket.dbms_cloud ? 'usable' : 'not usable'} by this account{(ck.bucket.credentials || []).length ? '; credentials ' + ck.bucket.credentials.map((x) => x.name + (x.owners && x.owners.length ? ' (' + x.owners.join(', ') + ')' : ' (not visible)')).join(', ') : ''}. The Bucket keeps listing through the account that has its credential.</p>)}
                </>)}
          </Step>

          <Step c={c} n={3} id="atp-acc-3" icon={Wallet} title="Wallet">
            <div className="flex items-end gap-4 flex-wrap">
              <div><span className="text-[28px] leading-none mono font-medium" style={{ color: toneCol(c, w.tone) === c.textTertiary ? c.textPrimary : toneCol(c, w.tone) }}>{w.days == null ? '—' : Math.max(0, w.days)}</span><span className="text-sm ml-1.5" style={{ color: c.textTertiary }}>{w.days != null && w.days < 0 ? 'expired' : 'days left'}</span></div>
              <div className="text-xs flex-1 min-w-[200px]" style={{ color: c.textSecondary }}>
                <p>{w.text}{w.expires_at ? ' · ' + fmtDateTime(String(w.expires_at).replace('T', ' ').slice(0, 16)) + ' UTC' : ''}</p>
                <p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{w.source ? SOURCE[w.source] : ''}{w.name ? (w.source ? ' · ' : '') + w.name : ''}. Alerts at 60, 30 and 7 days.</p>
              </div>
            </div>
            <WalletTrack c={c} w={w} />
            {canManage && <><p className="text-xs" style={{ color: c.textSecondary }}>Replace it: download a new instance wallet in the OCI console (Database connection) and drop it here. DBOps logs in through it first; the old wallet stays until that works.</p><ReplaceWallet c={c} dbId={dbId} onDone={() => load()} /></>}
          </Step>
        </div>)}
    </Modal>);
}

// ------------------------------------------------------------------------------------------------ the card line (ATP node page)
export function AccessStrip({ c, a, onOpen }) {
  const ac = accountChip(a); const wc = walletChip(a && a.wallet);
  return (
    <button type="button" onClick={onOpen} className="focusable row-hover mx-3 mb-3 px-2.5 py-2 rounded-lg flex items-center gap-2 text-left min-w-0" style={{ border: `1px solid ${c.hairline}` }} data-tip="DBOps access: account, grants, wallet">
      <KeyRound size={13} style={{ color: c.textTertiary }} className="shrink-0" />
      {[ac, wc].map((x, i) => (
        <span key={i} className={'text-[11px] mono flex items-center gap-1.5 min-w-0 ' + (i === 0 ? 'flex-1' : 'shrink-0')}>
          <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: toneCol(c, x.tone) }} />
          <span className="truncate" style={{ color: x.tone === 'none' ? c.textTertiary : x.tone === 'ok' ? c.textSecondary : toneCol(c, x.tone) }}>{x.label}</span>
        </span>))}
    </button>);
}
