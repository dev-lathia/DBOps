// features/registry/RegistryPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Admin → Registry: add / remove servers and databases, agent install.
import { useToast } from '../../design/components/toast';
import { useEffect, useRef, useState } from 'react';
import { api, runAction } from '../../lib/api';
import { EmptyState, Field, LiveSpinner, Modal, ProdAck, StatusDot } from '../../design/components/core';
import { hexToRgba } from '../../design/tokens';
import { ENV_OPTIONS } from '../../lib/constants';
import { copyText } from '../../lib/exportTables';
import { CheckCircle2, CloudUpload, Copy, Plus, Trash2 } from 'lucide-react';
import { SectionCard } from '../../design/components/card';
import { RedoStepList, StepList, fromBackend } from '../../design/components/StepList';
import { useCountdown } from '../../hooks/useCountdown';
import { Check, Select } from '../../design/components/forms';

export function AddDatabaseForm({ c, servers, onDone, onErr, onClose }) {
  const toast = useToast();
  const first = servers[0] || null;
  const [serverId, setServerId] = useState(first ? first.id : '');
  const [environment, setEnvironment] = useState(first ? first.environment : 'RND'); const [prodAck, setProdAck] = useState(false);
  const [list, setList] = useState(null); const [listErr, setListErr] = useState(''); const [listing, setListing] = useState(false);
  const [det, setDet] = useState(null); const [detErr, setDetErr] = useState(''); const [detecting, setDetecting] = useState(null);
  const [service, setService] = useState(''); const [monitorOnly, setMonitorOnly] = useState(false);
  const [test, setTest] = useState(null); const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState('form'); const [steps, setSteps] = useState([]); const [outcome, setOutcome] = useState(null);
  const server = servers.find((x) => x.id === Number(serverId));
  const noAgent = server && !(server.agent && server.agent.status === 'VERIFIED');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const standby = det && (det.role !== 'Primary' || det.open_mode !== 'READ WRITE');

  function pickServer(id) { const sv = servers.find((x) => x.id === Number(id)); setServerId(Number(id)); if (sv) setEnvironment(sv.environment); setList(null); setListErr(''); setDet(null); setDetErr(''); setTest(null); }
  async function discover() {
    setListing(true); setListErr(''); setList(null); setDet(null); setDetErr('');
    try { setList(await api('/api/registry/servers/' + serverId + '/oratab')); } catch (e) { setListErr(e.message); }
    setListing(false);
  }
  async function pick(entry) {
    setDetecting(entry.sid); setDet(null); setDetErr('');
    try { const d = await api('/api/registry/servers/' + serverId + '/detect-database', { method: 'POST', body: JSON.stringify({ sid: entry.sid }) }); setDet(d); setService(d.sid); }
    catch (e) { setDetErr(e.message); }
    setDetecting(null);
  }
  async function runTest(svc) {
    const s = (svc !== undefined ? svc : (service || (det && det.sid)));
    if (!s) { setTest({ ok: false, kind: 'no_service', error: 'Enter a service name first.' }); return; }
    setTesting(true); setTest(null);
    try { setTest(await api('/api/registry/servers/' + serverId + '/test-connection', { method: 'POST', body: JSON.stringify({ service: s }) })); }
    catch (e) { setTest({ ok: false, kind: 'error', error: e.message }); }
    setTesting(false);
  }
  const connString = det ? (det.connectable ? det.connect_string : det.box_ip + ':1521/' + (service || det.sid)) : '';

  const upd = (key, patch) => setSteps((st) => st.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  async function run() {
    const initial = [{ key: 'connect', status: 'ok', detail: det.cdb_mode + ', ' + det.role + ', ' + det.open_mode + ' — ' + det.version },
      { key: 'read_user', status: 'pending' }, { key: 'write_user', status: 'pending' }, { key: 'register', status: 'pending' }, { key: 'telemetry', status: 'pending' }];
    setSteps(initial); setPhase('run'); setOutcome(null);
    const fail = (key, detail) => { upd(key, { status: 'error', detail }); setOutcome('error'); };
    // 1) accounts on the database (agent, local sysdba) — passwords are generated and kept ON THE SERVER only
    upd('read_user', { status: 'running', detail: 'creating the read-only account…' }); upd('write_user', { status: 'running' });
    let prov;
    try { prov = await api('/api/registry/servers/' + serverId + '/provision-database', { method: 'POST', body: JSON.stringify({ sid: det.sid, with_write: !monitorOnly }) }); }
    catch (e) { fail('read_user', e.message); upd('write_user', { status: 'pending' }); return; }
    const by = {}; (prov.steps || []).forEach((x) => { by[x.name] = x; });
    const merged = (...ks) => ks.map((k) => by[k]).filter(Boolean);
    const fold = (main, extras) => { const m = by[main] || { status: 'skipped', detail: '' }; const ex = merged(...extras).filter((x) => x.status === 'warn' || x.status === 'error'); return { status: ex.length && m.status === 'ok' ? 'warn' : m.status, detail: [m.detail, ...ex.map((x) => x.detail)].filter(Boolean).join(' · ') }; };
    upd('read_user', fold('read_user', ['profile', 'grants', 'pdb_grants'])); upd('write_user', fold('write_user', []));
    if (!prov.ok) { setOutcome('error'); return; }
    // 2) register (+ PDBs)
    upd('register', { status: 'running' });
    let created;
    try {
      created = await api('/api/registry/databases', { method: 'POST', body: JSON.stringify({ serverId: Number(serverId), name: det.db_name, version: det.version, cdbMode: det.cdb_mode, role: det.role, environment, connectionRef: connString, sid: det.sid, credManaged: !!prov.managed, roUser: prov.ro_user || null, wrUser: prov.wr_user || null }) });
    } catch (e) { fail('register', e.message + ' — the accounts exist; run Add again to finish (it is safe to repeat)'); return; }
    let extra = '';
    if (det.cdb_mode === 'CDB') { try { const r = await api('/api/registry/databases/' + created.id + '/sync-pdbs', { method: 'POST' }); extra = r.added && r.added.length ? ' + ' + r.added.length + ' PDB' + (r.added.length > 1 ? 's' : '') + ' (' + r.added.join(', ') + ')' : ''; } catch (_e) { extra = ' (PDBs can be added from the CDB page)'; } }
    upd('register', { status: 'ok', detail: det.db_name + ' registered' + extra });
    // 3) first telemetry
    if (standby) { upd('telemetry', { status: 'skipped', detail: det.role + ' / ' + det.open_mode + ': nothing to read remotely — provision the accounts on the primary' }); setOutcome('warn'); await onDone(); return; }
    upd('telemetry', { status: 'running', detail: 'connecting with the new read-only account…' });
    try { const v = await api('/api/registry/databases/' + created.id + '/verify', { method: 'POST' }); upd('telemetry', { status: 'ok', detail: 'connected as ' + v.user + ' · ' + v.version + ' · instance ' + v.instance_status }); setOutcome((prov.steps || []).some((x) => x.status === 'warn') ? 'warn' : 'ok'); }
    catch (e) { upd('telemetry', { status: 'warn', detail: 'registered, but the first read failed: ' + e.message }); setOutcome('warn'); }
    await onDone();
  }

  if (servers.length === 0) return <div className="p-5"><p className="text-sm" style={{ color: c.textTertiary }}>Add a server first, then add its databases here.</p></div>;
  if (phase === 'run') {
    return (
      <div className="flex flex-col gap-4 p-5">
        <StepList c={c} steps={[...steps, { key: 'done', status: outcome === 'ok' ? 'ok' : outcome === 'warn' ? 'warn' : outcome === 'error' ? 'error' : 'pending', detail: outcome === 'ok' ? 'Database added.' : outcome === 'warn' ? 'Added, with notes above.' : outcome === 'error' ? 'Stopped — nothing further was done.' : '' }]} />
        <div className="flex justify-end gap-2">
          {outcome === 'error' && <button onClick={() => { setPhase('form'); setOutcome(null); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Back</button>}
          <button onClick={onClose} disabled={!outcome} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: outcome ? 1 : 0.5 }}>{outcome ? 'Close' : 'Working…'}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 p-5">
      <Field c={c} label="Server *" hint="Databases are discovered on the server itself — through its agent."><Select value={serverId} onChange={(e) => pickServer(e.target.value)} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{servers.map((x) => <option key={x.id} value={x.id}>{x.hostname}</option>)}</Select></Field>
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium" style={{ color: c.textSecondary }}>Databases on this server (from oratab)</span>
          <button onClick={discover} disabled={listing || noAgent} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: listing || noAgent ? 0.5 : 1 }}>{listing ? 'Reading…' : list ? 'Refresh list' : 'Discover databases'}</button>
        </div>
        {noAgent && <p className="text-[11px]" style={{ color: c.warn }}>This server has no live agent yet — install one from the Registry first.</p>}
        {listErr && <p className="text-[11px]" style={{ color: c.crit }}>{listErr}</p>}
        {list && (list.entries || []).length === 0 && <p className="text-[11px]" style={{ color: c.textTertiary }}>oratab has no database entries.</p>}
        {list && (list.entries || []).length > 0 && (() => {
          // Batch 17: mark databases already in the registry so the operator can't double-add.
          const reg = new Set(((server && server.databases) || []).map((d) => String(d.sid || '').toLowerCase()).filter(Boolean));
          return (
          <div className="rounded-md overflow-hidden" style={{ border: `1px solid ${c.hairline}` }}>
            {list.entries.map((e) => { const sel = det && det.sid === e.sid; const added = reg.has(String(e.sid).toLowerCase()); return (
              <button key={e.sid} disabled={!!detecting || e.is_asm || added} onClick={() => pick(e)} className="focusable row-hover w-full text-left flex items-center gap-3 px-3 py-2 text-sm" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: sel ? hexToRgba(c.signal, 0.12) : 'transparent', opacity: (e.is_asm || added) ? 0.45 : 1 }}>
                <span className="mono w-28 shrink-0">{e.sid}</span><span className="mono text-[11px] flex-1 truncate" style={{ color: c.textTertiary }}>{e.oracle_home}</span>
                {e.is_asm ? <span className="text-[10px]" style={{ color: c.textTertiary }}>ASM</span>
                  : added ? <span className="text-[10px] mono px-1.5 rounded" data-tip="Already in the registry" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}>already added</span>
                  : !e.home_exists ? <span className="text-[10px] mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}>home missing</span>
                  : <span className="text-[10px] mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(e.running ? c.ok : c.warn, 0.14), color: e.running ? c.ok : c.warn }}>{e.running ? 'running' : 'not running'}</span>}
                {detecting === e.sid && <span className="text-[10px]" style={{ color: c.textTertiary }}>reading…</span>}
              </button>); })}
          </div>); })()}
        {list && <p className="text-[10px] mt-1.5" style={{ color: c.textTertiary }}>oratab can be stale — picking a database makes the agent read it directly (as sysdba) before anything is added.</p>}
        {detErr && <p className="text-[11px] mt-2 p-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit, wordBreak: 'break-word' }}>{detErr}</p>}
        {det && (
          <div className="mt-3 grid grid-cols-3 gap-x-4 gap-y-2 p-3 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
            {[['Database', det.db_name], ['Version', det.version + (det.version_full ? ' (' + det.version_full + ')' : '')], ['Mode', det.cdb_mode], ['Role', det.role], ['Open mode', det.open_mode], ['Log mode', det.log_mode], ['Connection', connString], ['Environment from', det.env_source], ['PDBs', (det.pdbs || []).length ? det.pdbs.join(', ') : '—']].map(([l, v]) => (<div key={l}><p className="text-[10px]" style={{ color: c.textTertiary }}>{l}</p><p className="text-xs mono mt-0.5" style={{ wordBreak: 'break-word' }}>{v || '—'}</p></div>))}
          </div>)}
        {det && !det.connectable && (
          <div className="mt-2 p-3 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.1), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
            <p className="text-[11px]" style={{ color: c.warn }}>The listener does not serve <span className="mono">{det.tried}</span> — common for a Data Guard standby, whose service is not named after its SID. Enter the service name the listener does serve:</p>
            <input value={service} onChange={(e) => { setService(e.target.value.replace(/[^A-Za-z0-9_.$#-]/g, '')); setTest(null); }} className="text-sm px-3 py-1.5 rounded-md w-full mono mt-2" style={inp} />
          </div>)}
        {det && standby && <p className="text-[11px] mt-2" style={{ color: c.textTertiary }}>This is a {det.role} ({det.open_mode}): it is registered, but no accounts can be created on a read-only database — they exist once created on the primary.</p>}
      </div>
      {det && (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <button onClick={() => runTest()} disabled={testing || noAgent} className="focusable text-xs px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textPrimary, opacity: testing || noAgent ? 0.5 : 1 }}>{testing ? 'Testing…' : 'Test connection'}</button>
            <span className="text-[11px]" style={{ color: c.textTertiary }}>Probes the listener with the current service — required before Add.</span>
          </div>
          {test && test.ok && (
            <div className="rounded-md px-3 py-2.5" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: '1px solid ' + hexToRgba(c.ok, 0.3) }}>
              <p className="text-xs font-medium" style={{ color: c.ok }}>Connected — this is the real database</p>
              {test.identity && <p className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>{test.identity.name || test.service} · {test.identity.type || '—'} · {test.identity.version || '—'} · {test.identity.open_mode || '—'}{test.identity.role ? ' · ' + test.identity.role : ''}</p>}
              {!test.identity && <p className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>listener serves <span className="mono">{test.service}</span> at {test.dsn}</p>}
            </div>
          )}
          {test && !test.ok && (
            <div className="rounded-md px-3 py-2.5" style={{ backgroundColor: hexToRgba(c.crit, 0.1), border: '1px solid ' + hexToRgba(c.crit, 0.3) }}>
              <p className="text-xs font-medium" style={{ color: c.crit }}>{test.kind === 'no_service' ? 'Enter a service name first' : 'Connection test failed'}</p>
              <p className="text-[11px] mt-1" style={{ color: c.textSecondary }}>{test.error || (test.kind === 'not_served' ? 'The listener does not serve this service — check the name (a standby is often served as a different service, e.g. its <span className="mono">…pri</span> name).' : 'Could not reach the listener.')}</p>
              {test.tried && <p className="text-[10px] mono mt-1" style={{ color: c.textTertiary }}>tried {test.tried}</p>}
            </div>
          )}
        </div>
      )}
      {det && !standby && <Check c={c} checked={monitorOnly} onChange={(v) => setMonitorOnly(v)} label={"Monitoring only — don't create the write account (kill session, scripts…)"} />}
      <Field c={c} label="Environment" hint="Defaults to the server's environment."><Select value={environment} onChange={(e) => setEnvironment(e.target.value)} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Adding creates a read-only {det && !standby ? '' : ''}account{!monitorOnly ? ' and a write account' : ''} on the database. Their passwords are generated on the server and never leave it.</p>
      {environment === 'PROD' && <ProdAck c={c} checked={prodAck} onChange={setProdAck} what={'creating accounts on this database' + (monitorOnly ? '' : ' (read-only and write)')} />}
      <div className="flex justify-end gap-2 pt-1"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={run} disabled={(environment === 'PROD' && !prodAck) || !det || (!det.connectable && !service) || !test || !test.ok} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: (environment === 'PROD' && !prodAck) || !det || (!det.connectable && !service) || !test || !test.ok ? 0.5 : 1 }}>Add database</button></div>
    </div>
  );
}
export function RemoveDatabaseModal({ c, target, onClose, onDone }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState(''); const [steps, setSteps] = useState(null); const [outcome, setOutcome] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { setAck(false); setTyped(''); setSteps(null); setOutcome(null); setErr(''); }, [target && target.id]);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  async function go() {
    setErr(''); setOutcome(null);
    setSteps([{ key: 'connect', status: 'running', detail: 'asking the agent to drop the platform accounts…' }, { key: 'registry', status: 'pending' }]);
    try {
      const r = await api('/api/registry/databases/' + target.id, { method: 'DELETE' });
      setSteps(fromBackend(r.steps)); setOutcome(r.ok ? (r.steps.some((x) => x.status === 'warn') ? 'warn' : 'ok') : 'error');
      if (r.ok) await onDone();
    } catch (e) { setSteps(null); setErr(e.message); }
  }
  return (
    <Modal open={!!target} onClose={steps && !outcome ? () => {} : onClose} title={target ? 'Remove database — ' + target.name : ''} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {!steps ? (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>This {target && target.credManaged ? 'drops the read-only and write accounts DBOps created on the database, ' : ''}removes it from the registry together with its telemetry history and PDBs. The database itself is not touched.</p>
          {target && !target.credManaged && <p className="text-[11px]" style={{ color: c.textTertiary }}>DBOps did not create accounts on this database, so none will be dropped.</p>}
          {target && target.environment === 'PROD' && <ProdAck c={c} checked={ack} onChange={setAck} what="dropping the platform accounts and removing this database from DBOps" />}
          <Field c={c} label={'Type ' + (target ? target.name : '') + ' to confirm'}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} /></Field>
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={go} disabled={!target || typed !== target.name || (target.environment === 'PROD' && !ack)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: target && typed === target.name && (target.environment !== 'PROD' || ack) ? 1 : 0.5 }}>Remove</button></div>
        </>) : (<>
          <StepList c={c} steps={[...steps, { key: 'done', status: outcome === 'ok' ? 'ok' : outcome === 'warn' ? 'warn' : outcome === 'error' ? 'error' : 'pending', detail: outcome === 'ok' ? 'Removed.' : outcome === 'warn' ? 'Removed from the registry — see the notes above.' : outcome === 'error' ? 'Not removed.' : '' }]} />
          <div className="flex justify-end"><button onClick={onClose} disabled={!outcome} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: outcome ? 1 : 0.5 }}>{outcome ? 'Close' : 'Working…'}</button></div>
        </>)}
      </div>
    </Modal>
  );
}
// Remove a SERVER from the registry. Rule: only when it has no databases — the operator removes those first.
export function RemoveServerModal({ c, target, onClose, onDone }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState(''); const [steps, setSteps] = useState(null); const [outcome, setOutcome] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setAck(false); setTyped(''); setSteps(null); setOutcome(null); setErr(''); setBusy(false); }, [target && target.id]);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const dbs = (target && target.databases) || []; const isProd = !!target && target.environment === 'PROD';
  const ready = !!target && typed.trim() === target.hostname && (!isProd || ack) && !busy;
  async function go() {
    setErr(''); setBusy(true);
    try {
      const r = await api('/api/registry/servers/' + target.id, { method: 'DELETE' });
      setSteps(r.steps || []); setOutcome(r.ok ? 'ok' : 'error'); if (r.ok) await onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <Modal open={!!target} onClose={busy ? () => {} : onClose} title={target ? 'Remove server — ' + target.hostname : ''} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {target && dbs.length > 0 && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>{target.hostname} still has {dbs.length} database{dbs.length === 1 ? '' : 's'} registered. Remove {dbs.length === 1 ? 'it' : 'them'} first, then remove the server.</p>
          <div className="flex flex-wrap gap-1.5">{dbs.map((n) => <span key={n} className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textPrimary }}>{n}</span>)}</div>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Use the trash icon on each database under “Registered databases” below. Removing a database drops the accounts DBOps created on it and deletes its history; the server can be removed afterwards.</p>
          <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>OK</button></div>
        </>)}
        {target && dbs.length === 0 && !steps && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>This removes {target.hostname} from the registry together with its agent credential, any install tokens, and its current-state, filesystem, telemetry and cron-inventory rows. The audit log and past notifications are kept. The server itself is not touched.</p>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>The agent installed on the host keeps running until you stop it there (DBOps never connects into a server); the hub will refuse it from now on. The result tells you how to stop it.</p>
          {isProd && <ProdAck c={c} checked={ack} onChange={setAck} what="removing this server from DBOps" />}
          <Field c={c} label={`Type ${target.hostname} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} /></Field>
          {err && <p className="text-xs" style={{ color: c.crit, wordBreak: 'break-word' }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={go} disabled={!ready} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: ready ? 1 : 0.5 }}>{busy ? 'Removing…' : 'Remove server'}</button></div>
        </>)}
        {target && steps && (<>
          <RedoStepList c={c} steps={steps} />
          <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Close</button></div>
        </>)}
      </div>
    </Modal>
  );
}
export function InstallAgentModal({ c, target, onClose }) {
  const toast = useToast();
  const [res, setRes] = useState(null); const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  const [updating, setUpdating] = useState(false); const [updResult, setUpdResult] = useState(null);
  useEffect(() => { setRes(null); setErr(''); setCopied(false); setUpdating(false); setUpdResult(null); }, [target && target.id]);
  async function gen() { setErr(''); try { setRes(await api('/api/registry/servers/' + target.id + '/generate-install', { method: 'POST' })); } catch (e) { setErr(e.message); } }
  async function copy() { if (await copyText(res.install_cmd)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }
  // One-click self-update: the RUNNING agent pulls the new package (auth by its own credential),
  // replaces its code, and restarts itself via its supervisor. No command to copy.
  async function oneClickUpdate() {
    setUpdating(true); setErr(''); setUpdResult(null);
    try {
      const j = await runAction({ server_id: target.id, action_name: 'update_agent', parameters: {} }, 90000);
      setUpdResult(j);
      if (j.status === 'COMPLETED') { toast.ok('Update applied — ' + target.hostname + ' is restarting with the new version.'); await onClose(); }
      else toast.err('Update ' + (j.status || 'failed') + ' — use the manual command below as a fallback.');
    } catch (e) { setErr(e.message); }
    setUpdating(false);
  }
  return (
    <Modal open={!!target} onClose={onClose} title={target ? (target.update ? 'Update agent — ' : 'Install agent — ') + target.hostname : ''} c={c} width={680}>
      <div className="p-5 flex flex-col gap-3">
        {target && target.update ? (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>One click: the agent on this server pulls the current build from the hub (authenticated with its own credential), replaces its code, and restarts itself. Its persistence setup and credentials are kept. The default install path is <span className="mono">{res ? res.install_path : '/backup/dbops_agent'}</span>.</p>
          {updResult && updResult.status === 'COMPLETED' && (
            <div className="rounded-md px-3 py-2 text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: `1px solid ${hexToRgba(c.ok, 0.3)}`, color: c.ok }}>Update applied — the agent is restarting with the new version.</div>
          )}
          {updResult && updResult.status !== 'COMPLETED' && (
            <div className="rounded-md px-3 py-2 text-xs" style={{ backgroundColor: hexToRgba(c.crit, 0.1), border: `1px solid ${hexToRgba(c.crit, 0.3)}`, color: c.crit }}>Update {updResult.status} — use the manual command below. <details style={{ color: c.textTertiary }}><summary className="cursor-pointer">detail</summary><pre className="mono mt-1 whitespace-pre-wrap">{updResult.output || updResult.error || ''}</pre></details></div>
          )}
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex items-center gap-2">
            <button onClick={oneClickUpdate} disabled={updating} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: updating ? 0.6 : 1 }}>{updating ? 'Updating…' : 'Update now (one click)'}</button>
            <button onClick={gen} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}>Manual command (fallback)</button>
          </div>
        </>) : (<p className="text-sm" style={{ color: c.textSecondary }}>First install: generates a single-use token (valid 30 minutes) and a one-line command. Run it on the server as the database OS user (oracle) — the server reaches out to the hub; nothing connects in. Default install path is <span className="mono">/backup/dbops_agent</span> (the <span className="mono">/backup</span> directory is created automatically).</p>)}
        {res && (<>
          <p className="text-[11px]" style={{ color: c.warn }}>{res.note}</p>
          <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md break-all" style={{ backgroundColor: c.raised, color: c.textPrimary }}>{res.install_cmd}</pre>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Install path: <span className="mono">{res.install_path || '/backup/dbops_agent'}</span> · Token expires {res.token_expires_at}.</p>
          <div className="flex justify-end"><button onClick={copy} className="focusable flex items-center gap-1 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={12} />{copied ? 'Copied' : 'Copy command'}</button></div>
        </>)}
      </div>
    </Modal>
  );
}
// ===========================================================================
// Batch 14 — minimal Add Server, install card with live status, post-connect form, agent info
// ===========================================================================
export const SERVER_STATE = {
  WAITING: ['Waiting for agent', 'warn'], EXPIRED: ['Link expired', 'crit'], ONLINE: ['Online', 'ok'], OFFLINE: ['Offline', 'crit'],
  REVOKED: ['Revoked', 'crit'], CONNECTING: ['Connecting', 'warn'],
};
export function StateChip({ c, state }) {
  const [label, tone] = SERVER_STATE[state] || [state || '—', 'unknown'];
  const col = tone === 'ok' ? c.ok : tone === 'warn' ? c.warn : tone === 'crit' ? c.crit : c.textTertiary;
  return <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(col, 0.13), color: col }}><StatusDot status={tone} c={c} size={6} />{label}</span>;
}
export function CopyBlock({ c, title, text, note }) {
  const toast = useToast();
  return (
    <div>
      <div className="flex items-center justify-between mb-1"><p className="text-xs font-medium" style={{ color: c.textSecondary }}>{title}</p>
        <button onClick={async () => { if (await copyText(text)) toast.ok('Copied'); else toast.err('Copy was blocked by the browser — select the text and copy it manually.'); }} className="focusable flex items-center gap-1 text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={11} />Copy</button></div>
      <pre className="text-xs mono whitespace-pre-wrap break-all p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>{text}</pre>
      {note && <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{note}</p>}
    </div>
  );
}
// The post-connect decision point: label (pre-filled from what the agent reported), environment, owner, tags.
export function PostConnectForm({ c, serverId, onDone }) {
  const toast = useToast(); const [st, setSt] = useState(null); const [f, setF] = useState({ label: '', environment: 'RND', owner: '', tags: '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  useEffect(() => {
    api(`/api/registry/servers/${serverId}/setup-state`).then((s) => {
      setSt(s);
      const placeholder = /^new-server-/.test(s.label || '');
      setF({ label: placeholder ? (s.agent.hostname || s.label) : s.label, environment: s.environment || 'RND', owner: s.owner || '', tags: s.tags || '' });
    }).catch((e) => setErr(e.message));
  }, [serverId]);
  async function save() {
    setBusy(true); setErr('');
    try { await api(`/api/registry/servers/${serverId}/setup`, { method: 'POST', body: JSON.stringify(f) }); toast.ok(`Server “${f.label}” is set up`); if (onDone) await onDone(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  if (!st && !err) return <LiveSpinner c={c} label="Reading the registry…" />;
  return (
    <div className="flex flex-col gap-4">
      {st && (<div className="flex flex-wrap gap-2 text-xs">{[['Hostname', st.agent.hostname], ['IP', st.agent.ip], ['OS', st.agent.os], ['Agent', st.agent.version], ['Install path', st.agent.install_dir]].map(([k, v]) => (<span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v || '—'}</span></span>))}</div>)}
      <div className="grid grid-cols-2 gap-3">
        <Field c={c} label="Label *" hint="How this server is named everywhere. Pre-filled with the hostname the agent reported."><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Environment *" hint="Decides who can see and act on it."><Select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
        <Field c={c} label="Owner / contact" hint="Who to page if something is wrong here."><input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Tags" hint="Comma-separated."><input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
      </div>
      {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      <div className="flex justify-end"><button onClick={save} disabled={busy || !f.label.trim()} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !f.label.trim() ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Confirm server'}</button></div>
    </div>
  );
}
// existing = { id, hostname } for a server that already exists (regenerate / re-key); null = create a new one.
export function AddServerFlow({ c, open, existing, rekey, onClose, onChanged }) {
  const toast = useToast();
  const [stage, setStage] = useState('form'); const [f, setF] = useState({ label: '', environment: 'RND' });
  const [created, setCreated] = useState(null); const [cmds, setCmds] = useState(null); const [st, setSt] = useState(null);
  const [path, setPath] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const serverId = existing ? existing.id : created && created.id;
  const cd = useCountdown(cmds && cmds.token_expires_at);

  useEffect(() => {          // reset whenever it is (re)opened
    if (!open) return;
    setErr(''); setCmds(null); setSt(null); setPath(''); setCreated(null); setF({ label: '', environment: 'RND' });
    setStage(existing ? 'install' : 'form');
  }, [open, existing && existing.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {          // live status: poll the setup-state every 3 s while the card is open
    if (!open || !serverId || stage === 'form') return undefined;
    let dead = false;
    const tick = () => api(`/api/registry/servers/${serverId}/setup-state`).then((s) => { if (!dead) setSt(s); }).catch(() => {});
    tick(); const t = setInterval(tick, 3000);
    return () => { dead = true; clearInterval(t); };
  }, [open, serverId, stage]);
  useEffect(() => { if (st && st.setup_needed && stage === 'install') { setStage('setup'); if (onChanged) onChanged(); } }, [st && st.setup_needed]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setBusy(true); setErr('');
    try { const r = await api('/api/registry/servers/quick', { method: 'POST', body: JSON.stringify(f) }); setCreated(r.server); setCmds(r); setStage('install'); if (onChanged) await onChanged(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function regenerate() {
    setBusy(true); setErr('');
    try {
      if (rekey) await api(`/api/registry/servers/${serverId}/revoke`, { method: 'POST' });
      setCmds(await api(`/api/registry/servers/${serverId}/regenerate`, { method: 'POST' })); toast.ok('New package generated — the previous link no longer works');
      if (onChanged) await onChanged();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const okPath = !path || /^\/[A-Za-z0-9_./+-]+$/.test(path);
  const overrideCmd = cmds ? cmds.override_cmd.replace('/your/path', path && okPath ? path : '/your/path') : '';
  const expired = st && (st.state === 'EXPIRED' || st.state === 'REVOKED') || (cmds && cd && cd.secs === 0 && st && st.state === 'WAITING');
  const title = stage === 'form' ? 'Add a server' : stage === 'setup' ? 'Server connected — confirm its details' : (existing ? (rekey ? 'Re-key — ' : 'Install agent — ') + existing.hostname : 'Install the agent');

  return (
    <Modal open={open} onClose={onClose} title={title} c={c} width={720}>
      <div className="p-5 flex flex-col gap-4">
        {stage === 'form' && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>Nothing is required. DBOps creates the server, gives you a one-line install command, and learns everything else (hostname, IP, OS, install path) from the agent itself once it connects.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field c={c} label="Label (optional)" hint="A name for you. Leave empty — it is pre-filled from the agent’s hostname later."><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
            <Field c={c} label="Environment" hint="Defaults to RND. You can change it in the next step."><Select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
          </div>
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={create} disabled={busy} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Creating…' : 'Create & get install command'}</button></div>
        </>)}

        {stage === 'install' && (<>
          <div className="flex items-center justify-between gap-3 rounded-lg px-4 py-3" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-3"><StateChip c={c} state={st ? st.state : 'WAITING'} />
              <span className="text-xs" style={{ color: c.textSecondary }}>{st && st.state === 'ONLINE' ? 'The agent is connected.' : expired ? 'This link can no longer be used.' : 'Run the command on the server — this updates by itself.'}</span></div>
            {cmds && st && st.state === 'WAITING' && cd && <span className="text-xs mono" style={{ color: cd.secs < 120 ? c.warn : c.textSecondary }}>expires in {cd.text}</span>}
          </div>
          {!cmds ? (<>
            <p className="text-sm" style={{ color: c.textSecondary }}>{existing && existing.hostname} has no active install link. Generate a fresh one-time package (valid 30 minutes; any older unused link stops working).</p>
            {rekey && <p className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>Re-key revokes the current agent credential first: the running agent stops being accepted until the new package is run.</p>}
            {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
            <div className="flex justify-end"><button onClick={regenerate} disabled={busy} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Working…' : rekey ? 'Revoke & generate package' : 'Generate install command'}</button></div>
          </>) : (<>
            <CopyBlock c={c} title={`Install (default path ${cmds.default_dir})`} text={cmds.default_cmd} note="Run as the OS user that owns the databases (usually oracle). The server reaches out to the hub; nothing connects in." />
            <div>
              <div className="flex items-center gap-2 mb-2"><p className="text-xs font-medium" style={{ color: c.textSecondary }}>Different install path?</p>
                <input value={path} onChange={(e) => setPath(e.target.value.trim())} placeholder="/your/path" className="text-xs mono px-2.5 py-1 rounded-md" style={{ ...inp, width: 240, borderColor: okPath ? c.hairline : c.crit }} /></div>
              <CopyBlock c={c} title="Install into a custom directory" text={overrideCmd} note="Note the “bash -s --”: that is how arguments are passed to a script that is piped into bash." />
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs" style={{ color: c.textTertiary }}>Server can’t curl the hub? Download the script, copy it over, and run <span className="mono">bash dbops-install-{serverId}.sh</span>.</p>
              <a href={cmds.download_url} download className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Download package</a>
            </div>
            {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
            {expired && (<div className="flex items-center justify-between gap-3 rounded-lg px-4 py-3" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.35)}` }}><p className="text-xs" style={{ color: c.textSecondary }}>The one-time link expired before the agent connected. The server is kept — generate a new package.</p><button onClick={() => { regenerate(); }} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Regenerate package</button></div>)}
            <p className="text-[11px]" style={{ color: c.textTertiary }}>You can close this window: the server keeps waiting in the registry and appears as soon as its agent connects. If it is never finished, the abandoned entry (server row + token) is removed automatically after the link window.</p>
          </>)}
          {st && st.state === 'ONLINE' && st.setup_done && <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button></div>}
        </>)}

        {stage === 'setup' && <PostConnectForm c={c} serverId={serverId} onDone={async () => { if (onChanged) await onChanged(); onClose(); }} />}
      </div>
    </Modal>
  );
}
export function SetupBanner({ c, servers, onOpen }) {
  const need = servers.filter((s) => s.setupDone === false && s.agentStatus === 'VERIFIED');
  if (!need.length) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl fade-up" style={{ backgroundColor: hexToRgba(c.signal, 0.1), border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
      <div className="flex items-center gap-3"><span style={{ color: c.signal }}><CheckCircle2 size={18} /></span><p className="text-sm">{need.length === 1 ? <>An agent just connected: <span className="mono">{need[0].agentHostname || need[0].hostname}</span>. Confirm its label and environment.</> : <>{need.length} newly connected servers need their label and environment confirmed.</>}</p></div>
      <button onClick={() => onOpen(need[0])} className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Set up</button>
    </div>
  );
}
// ===========================================================================
// Batch 15 — Oracle ATP (wallet): upload, pick service, credentials, test, add. The hub connects; no agent, no OS.
// ===========================================================================
export const ATP_HINT = {
  unreachable: 'The hub cannot reach the ATP endpoint — usually a network / VPC route, firewall or DNS issue. You can still add it: DBOps shows it as Unreachable until the route works.',
  auth: 'The database user cannot log in. Check the user and password (and that the account is unlocked).',
  wallet: 'The wallet could not be opened. Thin mode needs the wallet password for mTLS wallets (ewallet.pem) — enter the password you chose when downloading the wallet.',
  alias: 'That service was not found — pick another from the list.',
  other: 'The connection test failed.',
};
// Batch 17 — modern drag-and-drop wallet upload (replaces the bare file input).
export function WalletDropZone({ c, onFile, busy }) {
  const [drag, setDrag] = useState(false);
  const [name, setName] = useState('');
  const inputRef = useRef(null);
  function handleFiles(files) {
    const f = files && (files[0] || files.item && files.item(0));
    if (f && f.name) { setName(f.name); onFile(f); }
  }
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
      onClick={() => { if (!busy && inputRef.current) inputRef.current.click(); }}
      className="flex flex-col items-center justify-center gap-1.5 py-6 px-4 rounded-lg cursor-pointer transition-colors duration-150"
      style={{
        border: `2px dashed ${drag ? c.signal : c.hairline}`,
        backgroundColor: drag ? hexToRgba(c.signal, 0.08) : c.raised,
      }}
    >
      <input ref={inputRef} type="file" accept=".zip" className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} />
      <CloudUpload size={22} style={{ color: drag ? c.signal : c.textTertiary }} />
      <p className="text-sm" style={{ color: c.textSecondary }}>{drag ? 'Drop the wallet here' : (name ? <span className="mono">{name}</span> : 'Drop the wallet zip here, or click to browse')}</p>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Wallet_&lt;name&gt;.zip from the OCI console · .zip only</p>
    </div>
  );
}
export function AddAtpForm({ c, onDone, onClose }) {
  const toast = useToast();
  const [stage, setStage] = useState(null); const [upBusy, setUpBusy] = useState(false);
  const [f, setF] = useState({ alias: '', user: 'ADMIN', password: '', wallet_password: '', name: '', environment: 'RND' });
  const [test, setTest] = useState(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const stageRef = useRef(null); const doneRef = useRef(false);
  useEffect(() => { stageRef.current = stage && stage.stage_id; }, [stage]);
  useEffect(() => () => {      // leaving without adding: the uploaded wallet is deleted at once (the hub also sweeps after an hour)
    if (stageRef.current && !doneRef.current) fetch('/api/atp/stage/' + stageRef.current, { method: 'DELETE', credentials: 'include' }).catch(() => {});
  }, []);

  async function upload(file) {
    if (!file) return;
    setUpBusy(true); setErr(''); setTest(null);
    try {
      const r = await fetch('/api/atp/wallet', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': file.name }, body: file });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setStage(d);
      const pick = d.services.find((s) => /_low$/i.test(s.alias)) || d.services[0];   // Batch 85: monitoring belongs on LOW
      setF((p) => ({ ...p, alias: pick ? pick.alias : '' }));
    } catch (e) { setErr(e.message); setStage(null); }
    setUpBusy(false);
  }
  const body = () => ({ stage_id: stage.stage_id, alias: f.alias, user: f.user, password: f.password, wallet_password: f.wallet_password });
  async function runTest() {
    setBusy('test'); setErr(''); setTest(null);
    try { setTest(await api('/api/atp/test', { method: 'POST', body: JSON.stringify(body()) })); } catch (e) { setErr(e.message); }
    setBusy('');
  }
  async function add() {
    setBusy('add'); setErr('');
    try {
      const r = await api('/api/atp/databases', { method: 'POST', body: JSON.stringify({ ...body(), name: f.name.trim() || undefined, environment: f.environment }) });
      doneRef.current = true;
      toast.ok(r.verified ? `ATP database “${r.database.name}” added — first telemetry is on its way` : `ATP database “${r.database.name}” added, but it is not reachable yet (${(r.test && r.test.kind) || 'unverified'}).`);
      setF((p) => ({ ...p, password: '', wallet_password: '' }));
      await onDone(); onClose();
    } catch (e) { setErr(e.message); }
    setBusy('');
  }
  const ready = stage && f.alias && f.user && f.password;
  return (
    <div className="flex flex-col gap-4 p-5">
      <p className="text-sm" style={{ color: c.textSecondary }}>An Autonomous Database has no server and no agent: the DBOps hub connects to it directly with the wallet. Everything else (tabs, alerts, size, tablespaces) behaves like any other database.</p>
      <Field c={c} label="1 · Wallet (Wallet_&lt;name&gt;.zip)" hint="Download it from the OCI console (Database connection). It is stored on the hub only, never shown again.">
        <WalletDropZone c={c} onFile={upload} busy={upBusy} />
      </Field>
      {upBusy && <p className="text-xs" style={{ color: c.textTertiary }}>Reading the wallet…</p>}
      {stage && (<>
        <div className="flex flex-wrap gap-2 text-xs">{[['File', stage.filename], ['Services found', String(stage.services.length)], ['ewallet.pem', stage.wallet.ewallet_pem ? 'yes' : 'no'], ['cwallet.sso', stage.wallet.cwallet_sso ? 'yes' : 'no']].map(([k, v]) => (<span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v}</span></span>))}</div>
        <div className="grid grid-cols-2 gap-3">
          <Field c={c} label="2 · Service *" hint="_low is meant for monitoring (it never takes CPU from your applications). Listed from the wallet itself."><Select value={f.alias} onChange={(e) => { setF({ ...f, alias: e.target.value }); setTest(null); }} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{stage.services.map((s) => <option key={s.alias} value={s.alias}>{s.alias} — {s.host}:{s.port}</option>)}</Select></Field>
          <Field c={c} label="Environment" hint="Decides who can see and act on it."><Select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
          <Field c={c} label="3 · Database user *" hint="Best: DBOps' own read-only account (after adding: ATP node › the card's key line › Show me the script). Avoid ADMIN."><input value={f.user} onChange={(e) => { setF({ ...f, user: e.target.value }); setTest(null); }} autoComplete="off" className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
          <Field c={c} label="Password *" hint="Stored on the hub only; never returned to the browser."><input type="password" value={f.password} onChange={(e) => { setF({ ...f, password: e.target.value }); setTest(null); }} autoComplete="new-password" className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
          <Field c={c} label="Display name" hint="Optional — taken from the database when the test succeeds."><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        </div>
        {test && (test.ok ? (
          <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: `1px solid ${hexToRgba(c.ok, 0.35)}` }}>
            <p className="font-semibold" style={{ color: c.ok }}>Connected — this is the real database</p>
            <p className="mt-1 mono" style={{ color: c.textSecondary }}>{test.identity.name} · {test.identity.type} · {test.identity.version} · {test.identity.open_mode} · {test.identity.role}</p></div>
        ) : (
          <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(test.kind === 'unreachable' ? c.warn : c.crit, 0.1), border: `1px solid ${hexToRgba(test.kind === 'unreachable' ? c.warn : c.crit, 0.35)}` }}>
            <p className="font-semibold" style={{ color: test.kind === 'unreachable' ? c.warn : c.crit }}>{test.kind === 'unreachable' ? 'Not reachable from the hub' : 'Test failed'}</p>
            <p className="mt-1" style={{ color: c.textSecondary }}>{ATP_HINT[test.kind] || ATP_HINT.other}</p>
            <details className="mt-1.5" style={{ color: c.textTertiary }}><summary className="cursor-pointer">technical detail</summary><p className="mono mt-1" style={{ wordBreak: 'break-word' }}>{test.message}</p></details></div>))}
      </>)}
      {err && <p className="text-xs" style={{ color: c.crit, wordBreak: 'break-word' }}>{err}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button>
        <button onClick={runTest} disabled={!ready || !!busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, opacity: !ready || busy ? 0.55 : 1 }}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
        <button onClick={add} disabled={!ready || !!busy || !(test && test.ok)} className="focusable text-xs px-4 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !ready || busy || !(test && test.ok) ? 0.55 : 1 }}>{busy === 'add' ? 'Adding…' : 'Add database'}</button>
      </div>
      {stage && !(test && test.ok) && <p className="text-[11px] text-right" style={{ color: c.textTertiary }}>Test the connection successfully to enable Add.</p>}
    </div>
  );
}
export function AddDatabaseChooser({ c, servers, onDone, onErr, onClose }) {
  const [kind, setKind] = useState('local');
  return (
    <div>
      <div className="flex gap-1 mx-5 mt-4 p-1 rounded-lg w-fit" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        {[['local', 'On a server (agent)'], ['atp', 'Oracle ATP (wallet)']].map(([k, l]) => (<button key={k} onClick={() => setKind(k)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: kind === k ? c.surface : 'transparent', color: kind === k ? c.textPrimary : c.textSecondary }}>{l}</button>))}
      </div>
      {kind === 'local' ? <AddDatabaseForm c={c} servers={servers} onDone={onDone} onErr={onErr} onClose={onClose} /> : <AddAtpForm c={c} onDone={onDone} onClose={onClose} />}
    </div>
  );
}
export function RegistryPage({ c, servers, reload, canAdmin = false, onOpenSetup }) {
  const realServers = servers.filter((s) => s.connectionMethod !== 'hub_direct');   // ATP (hub-direct) is a database, not a server
  const [err, setErr] = useState(''); const [modal, setModal] = useState(null); const [install, setInstall] = useState(null); const [rmDb, setRmDb] = useState(null); const [rmSrv, setRmSrv] = useState(null); const [flow, setFlow] = useState(null); const [pstates, setPstates] = useState({});
  const pendingIds = servers.filter((x) => x.agentStatus === 'PENDING').map((x) => x.id).join(',');
  useEffect(() => {     // WAITING vs EXPIRED for servers whose agent has not connected yet (derived on the hub from tokens + credentials)
    (pendingIds ? pendingIds.split(',') : []).forEach((id) => api(`/api/registry/servers/${id}/setup-state`).then((r) => setPstates((m) => ({ ...m, [id]: r.state }))).catch(() => {}));
  }, [pendingIds, flow]);
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SetupBanner c={c} servers={servers} onOpen={(x) => onOpenSetup && onOpenSetup(x)} />
      <InstallAgentModal c={c} target={install} onClose={() => { setInstall(null); reload(); }} />
      <SectionCard c={c} title={`Registered servers (${realServers.length})`} action={<div className="flex gap-2"><button onClick={() => setFlow({ existing: null })} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add server</button><button onClick={() => setModal('database')} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add database</button></div>}>
        {realServers.length === 0 ? <EmptyState c={c} title="No servers registered yet" subtitle="Use 'Add server' to register the first one." /> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Server', 'State', 'IP', 'OS', 'Env', 'Databases', 'Install path', 'Agent', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{realServers.map((s) => { const st = s.agentStatus === 'PENDING' ? (pstates[s.id] || 'WAITING') : s.agentStatus === 'OFFLINE' ? 'OFFLINE' : s.agentStatus === 'VERIFIED' ? 'ONLINE' : null; return (
              <tr key={s.id} className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-3 mono">{s.hostname}{s.setupDone === false && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>needs setup</span>}{s.setupDone === false && s.agentHostname && <span className="block text-[11px]" style={{ color: c.textTertiary }}>agent says: {s.agentHostname}</span>}</td>
                <td className="px-5 py-3">{s.connectionMethod === 'hub_direct' ? <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.13), color: c.signal }}>Cloud · hub-direct</span> : st ? <StateChip c={c} state={st} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
                <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s.ip || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{s.os || '—'}</td>
                <td className="px-5 py-3"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{s.environment}</span></td>
                <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{(s.databases || []).map((d) => d.name).join(', ') || '—'}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: c.textSecondary }} data-tip={s.persistenceTier || ''}>{s.installPath || <span style={{ color: c.textTertiary }}>—</span>}{s.persistenceTier && <span className="block text-[10px]" style={{ color: c.textTertiary }}>{s.persistenceTier.replace('_', ' ')}</span>}</td>
                <td className="px-5 py-3"><AgentBadge c={c} agent={s.agent} /></td>
                <td className="px-5 py-3 text-right"><div className="flex gap-1.5 justify-end">
                  {s.connectionMethod === 'hub_direct' ? <span className="text-[11px]" style={{ color: c.textTertiary }}>no agent needed</span> : s.agentStatus === 'PENDING' ? (canAdmin && <button onClick={() => setFlow({ existing: { id: s.id, hostname: s.hostname }, rekey: false })} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}>Install command</button>)
                    : (<><button onClick={() => setInstall({ id: s.id, hostname: s.hostname, update: !!(s.agent && s.agent.version) })} data-tip={s.agent && s.agent.update_available ? `Agent is ${s.agent.version} — the hub has ${s.agent.latest}` : `Agent is at the hub's latest version${s.agent.version ? ' (' + s.agent.version + ')' : ''}`} className="focusable text-[11px] px-2 py-1 rounded-md transition-colors duration-150" style={{ backgroundColor: s.agent && s.agent.update_available ? hexToRgba(c.warn, 0.16) : c.raised, color: s.agent && s.agent.update_available ? c.warn : c.textSecondary }}>{!s.agent || !s.agent.version ? 'Install agent' : (s.agent.update_available ? 'Update agent' : 'Reinstall agent')}</button>
                      {canAdmin && <button onClick={() => setFlow({ existing: { id: s.id, hostname: s.hostname }, rekey: true })} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }} data-tip="Revoke the agent credential and issue a new install package">Re-key</button>}</>)}
                  {canAdmin && s.connectionMethod !== 'hub_direct' && <button onClick={() => setRmSrv({ id: s.id, hostname: s.hostname, environment: s.environment, databases: (s.databases || []).map((d) => d.name) })} data-tip="Remove server" aria-label="Remove server" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={13} /></button>}
                </div></td>
              </tr>); })}</tbody>
          </table>
        )}
      </SectionCard>
      <SectionCard c={c} title={`Registered databases (${servers.reduce((n, x) => n + (x.databases || []).length, 0)})`}>
        {servers.every((x) => !(x.databases || []).length) ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered yet — use "Add database".</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Database', 'Server', 'Version', 'Mode', 'Role', 'Connection', 'Accounts', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{servers.flatMap((x) => (x.databases || []).map((d) => (
              <tr key={d.id} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-3 mono">{d.name}{d.dbType === 'ATP' && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>ATP</span>}</td><td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{x.hostname}</td>
                <td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.version || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.cdbMode || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.role || '—'}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: c.textTertiary }}>{d.dbType === 'ATP' ? `${d.atpAlias || ''} · ${d.atpUser || ''}` : (d.connectionRef || '—')}</td>
                <td className="px-5 py-3 text-xs" style={{ color: d.credManaged || d.dbType === 'ATP' ? c.ok : c.textTertiary }}>{d.dbType === 'ATP' ? 'wallet on the hub' : d.credManaged ? 'managed by DBOps' : 'external'}</td>
                <td className="px-5 py-3 text-right"><button onClick={() => setRmDb({ id: d.id, name: d.name, credManaged: d.credManaged })} data-tip="Remove database" aria-label="Remove database" className="focusable flex items-center p-1.5 rounded-md ml-auto" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={13} /></button></td>
              </tr>)))}</tbody></table>)}
      </SectionCard>
      <RemoveDatabaseModal c={c} target={rmDb} onClose={() => setRmDb(null)} onDone={reload} />
      <RemoveServerModal c={c} target={rmSrv} onClose={() => setRmSrv(null)} onDone={reload} />
      <AddServerFlow c={c} open={!!flow} existing={flow && flow.existing} rekey={flow && flow.rekey} onClose={() => { setFlow(null); reload(); }} onChanged={reload} />
      <Modal open={modal === 'database'} onClose={() => setModal(null)} title="Add a database" c={c} width={720}><AddDatabaseChooser c={c} servers={servers.filter((x) => x.connectionMethod !== 'hub_direct')} onDone={reload} onErr={setErr} onClose={() => setModal(null)} /></Modal>
    </div>
  );
}
export function AgentBadge({ c, agent }) {
  if (!agent) return <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>no agent</span>;
  const col = agent.status === 'VERIFIED' ? c.ok : agent.status === 'OFFLINE' ? c.crit : c.warn;
  return (<span className="inline-flex items-center gap-1.5 flex-wrap">
    <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(col, 0.14), color: col }}>{agent.status || '—'}</span>
    {agent.version && <span className="text-[10px] mono" style={{ color: c.textTertiary }}>v{agent.version}</span>}
    {agent.update_available && <span className="text-[10px] mono px-1.5 py-0.5 rounded" data-tip={'latest: ' + agent.latest} style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}>update available</span>}
  </span>);
}
