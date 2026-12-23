// features/admin/AdminCredentialsPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { fmtDate } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';
import { ConfirmDialog, EnvChip, KpiTile, LiveErr, LiveSpinner, Modal, TabSearch, ToneChip } from '../../design/components/core';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { SectionCard } from '../../design/components/card';

// ===========================================================================
// ADMIN → DATABASE ACCOUNTS (Phase C2, batch 42). The DBOps accounts of every database: which ones the agent uses, when
// each password expires, when it was rotated and when it is due; rotations waiting for an approval (PROD); and the
// actions: Rotate now · Approve / Cancel · Move to the new names · Lock unused legacy accounts. Every action runs on the
// database's own server as an audited WRITE job; no password ever reaches the hub or this page.
// Source: GET /api/credentials (REG_DB_CREDENTIAL_META from the agent's hourly report, SEC_CRED_ROTATIONS, CFG_CREDENTIAL_POLICY).
// ===========================================================================
export const daysUntil = (iso) => (iso ? Math.round((new Date(iso).getTime() - Date.now()) / 86400000) : null);
export function AcctChip({ c, a }) {
  const st = String(a.status || '');
  const bad = /EXPIRED|LOCKED/.test(st); const d = daysUntil(a.expires);
  const tone = bad ? (a.in_use ? 'crit' : 'muted') : d != null && d <= 14 ? (d <= 3 ? 'crit' : 'warn') : a.legacy ? 'muted' : 'ok';
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textTertiary;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] mono px-2 py-0.5 rounded-md whitespace-nowrap" data-tip={`${a.username} · ${st}${a.profile ? ' · profile ' + a.profile : ''}${a.expires ? ' · expires ' + fmtDate(a.expires) : ' · no expiry'}${a.in_use ? ' · used by the agent' : ''}`}
      style={{ color: a.legacy && !a.in_use ? c.textTertiary : c.textPrimary, backgroundColor: c.raised, border: `1px solid ${a.in_use ? hexToRgba(c.signal, 0.45) : c.hairline}` }}>
      <span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: col }} />
      {a.username}
      <span style={{ color: c.textTertiary }}>{bad ? st.toLowerCase() : a.expires ? (d >= 0 ? d + ' d' : 'expired') : a.legacy ? 'legacy' : '—'}</span>
    </span>
  );
}
export function RotState({ c, db }) {
  const r = db.open_request; const last = (db.history || [])[0];
  if (r && r.status === 'AWAITING_APPROVAL') return <ToneChip c={c} tone="warn">NEEDS APPROVAL</ToneChip>;
  if (r && r.status === 'QUEUED') return <ToneChip c={c} tone="info">ROTATING…</ToneChip>;
  if (last && last.status === 'FAILED') return <span data-tip={last.result || ''}><ToneChip c={c} tone="crit">LAST ROTATION FAILED</ToneChip></span>;
  if (last && last.status === 'DONE') return <span className="text-[11px]" style={{ color: c.textTertiary }} data-tip={last.result || ''}>rotated {fmtDate(last.requested_at)}</span>;
  return <span className="text-[11px]" style={{ color: c.textTertiary }}>—</span>;
}
export function CredStepList({ c, steps }) {
  if (!steps || !steps.length) return null;
  return (<div className="flex flex-col gap-1.5">{steps.map((s, i) => { const col = s.status === 'error' ? c.crit : s.status === 'warn' ? c.warn : s.status === 'ok' ? c.ok : c.textTertiary; return (
    <div key={i} className="flex items-start gap-2 text-xs"><span className="mt-1 inline-block rounded-full shrink-0" style={{ width: 7, height: 7, backgroundColor: col }} />
      <span className="mono shrink-0" style={{ color: c.textSecondary, minWidth: 110 }}>{s.name}</span><span style={{ color: c.textPrimary, wordBreak: 'break-word' }}>{s.detail}</span></div>); })}</div>);
}
export const CRED_ACTIONS = {
  rotate: { label: 'Rotate now', title: (n) => `Rotate the DBOps passwords of ${n}?`, msg: 'Each DBOps account of this database gets a new password on its own server: staged, set with ALTER USER, stored (0600), then verified with a login. The agent switches to it at once. A standby follows through redo.', danger: false },
  migrate: { label: 'Move to new names', title: (n) => `Move ${n} to the new account names?`, msg: 'Creates the MON/OPS accounts on the 180-day profile, logs in with them, then switches the agent to them. The legacy RO/WR accounts are left as they are (lock them later). Run the dry run first if unsure.', danger: false },
  retire: { label: 'Lock legacy accounts', title: (n) => `Lock the unused legacy accounts of ${n}?`, msg: 'Locks C##DBOPS_RO/WR or DBOPS_RO/WR — only those nothing uses: no session now, no login in the last 24 hours, not in any credential file on the server. Reversible (ACCOUNT UNLOCK).', danger: true },
};
export function AdminCredentialsPage({ c, perms }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false); const [result, setResult] = useState(null);
  const canRun = (perms || []).includes('run.actions');
  const load = useCallback(() => { api('/api/credentials').then((d) => { setData(d); setErr(null); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  if (err && !data) return <LiveErr c={c} msg={err} />;
  if (!data) return <LiveSpinner c={c} label="Reading the database accounts…" />;
  const pol = data.policy || {};
  const dbs = (data.databases || []).filter((d) => d.type !== 'ATP');
  const rows = dbs.filter((d) => !q || (d.name + ' ' + d.host + ' ' + d.env + ' ' + d.accounts.map((a) => a.username).join(' ')).toLowerCase().includes(q.toLowerCase()));
  const inUse = dbs.flatMap((d) => d.accounts.filter((a) => a.in_use));
  const nextDue = (d) => { const xs = d.accounts.filter((a) => a.in_use && !a.legacy && a.next_due).map((a) => a.next_due).sort(); return xs[0] || null; };
  const dueSoon = dbs.filter((d) => { const n = daysUntil(nextDue(d)); return n != null && n <= 30; });
  const awaiting = dbs.filter((d) => d.open_request && d.open_request.status === 'AWAITING_APPROVAL');
  const legacyInUse = dbs.filter((d) => d.accounts.some((a) => a.legacy && a.in_use));
  const legacyOpen = dbs.filter((d) => d.accounts.some((a) => a.legacy && !a.in_use && !/LOCKED/.test(String(a.status))));
  const run = async () => {
    const { kind, db, dry, request } = confirm; setBusy(true);
    try {
      const r = request ? await api('/api/credentials/' + kind, { method: 'POST', body: JSON.stringify({ request_id: request.id }) })
                        : await api('/api/credentials/action', { method: 'POST', body: JSON.stringify({ db_id: db.id, kind, dry_run: !!dry }) });
      setResult({ title: `${db.name} — ${kind === 'approve' ? 'rotation approved' : kind === 'cancel' ? 'request cancelled' : CRED_ACTIONS[kind].label.toLowerCase()}${dry ? ' (dry run)' : ''}`, r });
    } catch (e) { setResult({ title: db.name, r: { ok: false, steps: [{ name: 'error', status: 'error', detail: e.message }] } }); }
    setBusy(false); setConfirm(null); load();
  };
  const btn = (label, onClick, tone, title) => (<button onClick={onClick} disabled={!canRun} data-tip={canRun ? title || '' : 'Needs the run.actions permission'} className="focusable text-[11px] px-2.5 py-1 rounded-md whitespace-nowrap"
    style={{ backgroundColor: tone === 'signal' ? c.signal : c.raised, color: tone === 'signal' ? c.onSignal : tone === 'crit' ? c.crit : c.textPrimary, border: `1px solid ${tone === 'signal' ? c.signal : c.hairline}`, opacity: canRun ? 1 : 0.5 }}>{label}</button>);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Accounts the agents use" value={inUse.length} sub={`${inUse.filter((a) => !a.legacy).length} on the new names · ${inUse.filter((a) => a.legacy).length} legacy`} />
        <KpiTile c={c} label="Rotation due ≤ 30 days" value={dueSoon.length} sub={dueSoon.length ? dueSoon.slice(0, 3).map((d) => d.name).join(', ') : `rotation at ${pol.rotate_after_days || 150} of ${pol.expiry_days || 180} days`} tone={dueSoon.some((d) => daysUntil(nextDue(d)) <= 0) ? 'warn' : undefined} />
        <KpiTile c={c} label="Waiting for approval" value={awaiting.length} sub={awaiting.length ? awaiting.map((d) => d.name).join(', ') : 'nothing waiting'} tone={awaiting.length ? 'warn' : undefined} />
        <KpiTile c={c} label="Still on legacy names" value={legacyInUse.length} sub={legacyInUse.length ? 'move them: their passwords never expire' : legacyOpen.length ? `${legacyOpen.length} database(s) with unused legacy accounts to lock` : 'all moved'} tone={legacyInUse.length ? 'warn' : undefined} />
      </div>
      <p className="text-[11px] px-1" style={{ color: c.textTertiary }}>
        Policy: passwords expire after {pol.expiry_days} days and are rotated at {pol.rotate_after_days}; alerts {pol.warn_days} days before expiry.
        Automatic rotation: {(pol.auto_envs || []).join(', ') || 'none'}{pol.prod_requires_approval ? '; PROD waits for an approval.' : '.'} Passwords live only on each database's own server (db_creds/, mode 0600) — never here.
      </p>
      <SectionCard c={c} title={`Database accounts (${rows.length}${rows.length !== dbs.length ? ' of ' + dbs.length : ''})`}
        source="GET /api/credentials: REG_DB_CREDENTIAL_META (agent report, hourly: DBA_USERS status / profile / expiry), SEC_CRED_ROTATIONS (requests and results), CFG_CREDENTIAL_POLICY. Next due = password set + rotate-after days."
        action={<TabSearch c={c} value={q} onChange={setQ} placeholder="Filter databases or accounts…" />}>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className={th}>Database</th><th className={th}>Accounts</th><th className={th}>Next rotation</th><th className={th}>State</th><th className={th + ' text-right'}>Actions</th></tr></thead>
          <tbody>{rows.map((d) => { const nd = nextDue(d); const n = daysUntil(nd); const r = d.open_request;
            const legacyUsed = d.accounts.some((a) => a.legacy && a.in_use); const legacyIdle = d.accounts.some((a) => a.legacy && !a.in_use && !/LOCKED/.test(String(a.status)));
            const rotatable = d.accounts.some((a) => a.in_use && !a.legacy);
            return (<tr key={d.id} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-4 py-3 align-top"><div className="flex items-center gap-2"><span className="mono text-[13px]">{d.name}</span><EnvChip c={c} env={d.env} /></div><p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{d.host}{d.sid ? ' · ' + d.sid : ''}{d.auto_rotates ? ' · rotates automatically' : ' · rotation needs approval'}</p></td>
              <td className="px-4 py-3 align-top"><div className="flex flex-wrap gap-1.5">{d.accounts.length ? d.accounts.map((a) => <AcctChip key={a.username} c={c} a={a} />) : <span className="text-[11px]" style={{ color: c.textTertiary }}>no report yet (agent 1.21.0+)</span>}</div></td>
              <td className="px-4 py-3 align-top mono text-xs whitespace-nowrap" style={{ color: n == null ? c.textTertiary : n <= 0 ? c.warn : c.textSecondary }}>{nd ? (n <= 0 ? 'due now' : 'in ' + n + ' d') : legacyUsed ? 'move first' : '—'}{nd && <p className="text-[10px]" style={{ color: c.textTertiary }}>{fmtDate(nd)}</p>}</td>
              <td className="px-4 py-3 align-top"><RotState c={c} db={d} /></td>
              <td className="px-4 py-3 align-top"><div className="flex flex-wrap justify-end gap-1.5">
                {r && r.status === 'AWAITING_APPROVAL' && <>{btn('Approve rotation', () => setConfirm({ kind: 'approve', db: d, request: r }), 'signal', 'Rotate now as the approver')}{btn('Cancel', () => setConfirm({ kind: 'cancel', db: d, request: r }), null)}</>}
                {rotatable && !(r && r.status === 'AWAITING_APPROVAL') && btn('Rotate now', () => setConfirm({ kind: 'rotate', db: d }), null)}
                {legacyUsed && <>{btn('Dry run', () => setConfirm({ kind: 'migrate', db: d, dry: true }), null, 'Move to the new names: show the plan only')}{btn('Move to new names', () => setConfirm({ kind: 'migrate', db: d }), 'signal')}</>}
                {!legacyUsed && legacyIdle && btn('Lock legacy', () => setConfirm({ kind: 'retire', db: d }), 'crit', 'Lock the legacy accounts nothing uses')}
              </div></td>
            </tr>); })}</tbody></table></div>
      </SectionCard>
      {confirm && (() => { const k = confirm.kind; const meta = CRED_ACTIONS[k] || { title: (nm) => k === 'approve' ? `Approve the password rotation of ${nm}?` : `Cancel the rotation request for ${nm}?`, msg: k === 'approve' ? 'You approve, and it runs now: new passwords on the database’s own server, verified with a login. Recorded with your name.' : 'The request is closed. A new one opens on the next hourly pass while the rotation is still due.', danger: k === 'cancel' };
        return <ConfirmDialog c={c} open busy={busy} danger={meta.danger} prod={!confirm.dry && confirm.db.env === 'PROD' && k !== 'cancel' ? confirm.db.name : null}
          title={meta.title(confirm.db.name) + (confirm.dry ? ' (dry run)' : '')} message={confirm.dry ? 'Shows what would happen. Nothing is created or changed.' : meta.msg}
          confirmLabel={confirm.dry ? 'Run the dry run' : k === 'approve' ? 'Approve and rotate' : k === 'cancel' ? 'Cancel the request' : meta.label} onCancel={() => setConfirm(null)} onConfirm={run} />; })()}
      {result && (<Modal open onClose={() => setResult(null)} title={result.title} c={c} width={640}><div className="p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">{result.r.ok === true ? <ToneChip c={c} tone="ok">DONE</ToneChip> : result.r.ok === null ? <ToneChip c={c} tone="info">STILL RUNNING</ToneChip> : <ToneChip c={c} tone="crit">FAILED</ToneChip>}
          {result.r.job_id && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>job {result.r.job_id}</span>}</div>
        {result.r.ok === null && <p className="text-xs" style={{ color: c.textSecondary }}>The agent is still working. This page refreshes on its own; the result also appears in the audit log.</p>}
        <CredStepList c={c} steps={result.r.steps} />
        <div className="flex justify-end"><button onClick={() => setResult(null)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>Close</button></div>
      </div></Modal>)}
    </div>
  );
}
