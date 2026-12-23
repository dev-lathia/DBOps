// features/atp/AtpNodePage.jsx — Batch 84 (feature plan §14.5): the ATP node's own page, like a server page.
// The node ("Oracle ATP (cloud)" in the sidebar) holds the ATP databases the hub reaches through their wallets, and the Bucket.
// This page: every ATP database as a card (state, environment, version, size, last collected; one click opens its Overview or a tab),
// the buckets the hub can list, and how DBOps reaches them. Stored data only (no live read runs here, so opening it costs the ATPs nothing).
import { useEffect, useState } from 'react';
import { ArrowUpRight, Cloud, Database, FolderArchive, KeyRound } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtNum } from '../../lib/format';
import { dbHealth } from '../../lib/health';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { EnvChip, StatusDot } from '../../design/components/core';
import { AccessDialog, AccessStrip } from './AtpAccess';   // Batch 85: the DBOps account and the wallet
import { CardSpark } from './AtpHistory';   // Batch 86: 24 hours of CPUs in use on each card
import { useHandoff } from '../../hooks/useHandoff';

const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : c.textTertiary);
const STATE_WORD = { ok: 'Fine', warn: 'Needs a look', crit: 'Needs action', unknown: 'Not read yet' };

function DbCard({ c, db, f, onNavigate, access, onAccess, hist }) {
  const h = dbHealth(f); const col = toneCol(c, h);
  const open = (tab) => onNavigate && onNavigate('db-' + db.id, tab);
  const facts = [['Version', (f && f.version) || db.version || '—'], ['Size', f && f.size_gb != null ? fmtNum(f.size_gb, 1) + ' GB' : '—'], ['Service', db.atpAlias || '—'], ['Up', (f && f.uptime) || '—']];
  return (
    <div data-cm={'db-' + db.id} className="rounded-xl flex flex-col fade-up min-w-0" style={{ backgroundColor: c.surface, border: `1px solid ${h === 'crit' ? hexToRgba(c.crit, 0.45) : h === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <button type="button" onClick={() => open('overview')} className="focusable text-left px-5 pt-4 pb-3 flex items-start gap-3 rounded-t-xl lift" data-tip={'Open ' + db.name}>
        <span className="mt-1"><StatusDot status={h} c={c} size={10} /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 min-w-0"><span className="text-[15px] font-medium mono truncate" data-tip={db.name} data-tip-cut="">{db.name}</span><EnvChip c={c} env={db.environment} /></span>
          <span className="block text-xs mt-0.5" style={{ color: col }}>{STATE_WORD[h] || STATE_WORD.unknown}{f && f.instance_status && !/^OPEN$/i.test(f.instance_status) ? ' · ' + String(f.instance_status).toLowerCase() : ''}</span>
        </span>
        <ArrowUpRight size={14} style={{ color: c.textTertiary }} />
      </button>
      <div className="px-5 pb-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {facts.map(([k, v]) => (<div key={k} className="min-w-0"><p className="text-[11px]" style={{ color: c.textTertiary }}>{k}</p><p className="text-xs mono truncate" data-tip={String(v)} data-tip-cut="">{v}</p></div>))}
      </div>
      <CardSpark c={c} h={hist} />
      <AccessStrip c={c} a={access} onOpen={() => onAccess(db.id)} />
      <div className="mt-auto px-3 py-2 flex gap-1 overflow-hidden" style={{ borderTop: `1px solid ${c.hairline}` }}>
        {[['overview', 'Overview'], ['compute', 'Compute'], ['storage', 'Storage'], ['bucket', 'Bucket']].map(([t, l]) => (
          <button key={t} type="button" onClick={() => open(t)} className="focusable row-hover text-[11px] px-2 py-1 rounded-md" style={{ color: c.textSecondary }}>{l}</button>))}
      </div>
    </div>
  );
}

export function AtpNodePage({ c, server, fleetDbs, onNavigate, canManage = false }) {
  const dbs = (server.databases || []).filter((d) => d.dbType === 'ATP' || !d.dbType);
  const byId = Object.fromEntries((fleetDbs || []).map((d) => [d.id, d]));
  const [buckets, setBuckets] = useState(null);
  const [access, setAccess] = useState({}); const [accessFor, setAccessFor] = useState(null);
  const loadAccess = () => api('/api/atp/access/all').then((r) => setAccess(Object.fromEntries(((r && r.databases) || []).map((x) => [x.database_id, x])))).catch(() => setAccess({}));
  useEffect(() => { loadAccess(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [hist, setHist] = useState({});
  useEffect(() => { let on = true; api('/api/atp/history/all').then((r) => { if (on) setHist(Object.fromEntries(((r && r.databases) || []).map((x) => [x.database_id, x]))); }).catch(() => { if (on) setHist({}); }); return () => { on = false; }; }, []);
  const ceil = Object.values(hist).filter((x) => x.state && x.state.key === 'ceiling').length;
  useHandoff('dbops.atpAccess', (id) => setAccessFor(Number(id)));
  useEffect(() => { let on = true; api('/api/atp/buckets').then((r) => { if (on) setBuckets((r && r.buckets) || []); }).catch(() => { if (on) setBuckets([]); }); return () => { on = false; }; }, []);
  const hs = dbs.map((d) => dbHealth(byId[d.id]));
  const n = { crit: hs.filter((x) => x === 'crit').length, warn: hs.filter((x) => x === 'warn').length };
  const envs = [...new Set(dbs.map((d) => String(d.environment || '').toUpperCase()).filter(Boolean))];
  const soon = Object.values(access).filter((x) => x.wallet && x.wallet.days != null && x.wallet.days <= 30).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl p-5 flex items-center gap-4 flex-wrap" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
        <span className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(c.signal, 0.12), color: c.signal }}><Cloud size={22} /></span>
        <div className="min-w-0" style={{ flex: '1 1 260px' }}>
          <h1 className="text-xl font-medium">{server.hostname}</h1>
          <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>Autonomous databases reached by the hub through their wallets — no agent, no operating system.</p>
        </div>
        <div className="flex items-center gap-5 flex-wrap">
          {[['Databases', dbs.length, null], ['Need action', n.crit, n.crit ? c.crit : null], ['To watch', n.warn, n.warn ? c.warn : null], ['At the ceiling', ceil, ceil ? c.warn : null], ['Wallets ≤ 30 d', soon, soon ? c.warn : null], ['Buckets', buckets ? buckets.length : '—', null]].map(([k, v, col]) => (
            <div key={k} className="text-right"><p className="text-[22px] leading-none mono font-medium" style={{ color: col || c.textPrimary }}>{v}</p><p className="eyebrow mt-1" style={{ color: c.textTertiary }}>{k}</p></div>))}
        </div>
      </div>

      {dbs.length === 0 ? (
        <SectionCard c={c} title="Databases"><p className="p-5 text-sm" style={{ color: c.textTertiary }}>No ATP database is registered yet. Admin › Registry › Add an ATP database (upload its wallet).</p></SectionCard>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
          {dbs.map((d) => <DbCard key={d.id} c={c} db={d} f={byId[d.id]} onNavigate={onNavigate} access={access[d.id]} onAccess={setAccessFor} hist={hist[d.id]} />)}
        </div>
      )}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <SectionCard c={c} title="Buckets" action={<button type="button" onClick={() => onNavigate && onNavigate('bucket-' + server.id)} className="focusable inline-flex items-center gap-1 text-xs" style={{ color: c.signal }}>Open Bucket <ArrowUpRight size={12} /></button>}>
          {buckets == null ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Reading the list…</p>
            : buckets.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No bucket is set up yet.</p>
              : (<div className="flex flex-col">{buckets.map((b) => (
                <div key={b.id} className="px-5 py-2.5 flex items-center gap-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <FolderArchive size={14} style={{ color: c.textTertiary }} /><span className="text-sm">{b.label}</span>{b.bucket && b.bucket !== b.label && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{b.bucket}</span>}
                </div>))}</div>)}
          <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Your team's offsite backup store: dump sets and RMAN pieces of every database, ATP and on-premises. Listed through an ATP database (SELECT-only), only when you open it.</p>
        </SectionCard>
        <SectionCard c={c} title="How DBOps reaches them">
          <div className="p-5 flex flex-col gap-3 text-xs" style={{ color: c.textSecondary }}>
            <p className="flex items-start gap-2.5"><Database size={14} style={{ color: c.textTertiary, marginTop: 1 }} />The hub connects to each database itself, through that database's wallet. Reads are SELECT-only; every live read is in the audit log.</p>
            <p className="flex items-start gap-2.5"><KeyRound size={14} style={{ color: c.textTertiary, marginTop: 1 }} />Wallets and passwords stay in the hub's private folder and never reach the browser. Each database's own read-only account and its wallet's expiry: the key line on its card.</p>
            <p className="flex items-start gap-2.5"><Cloud size={14} style={{ color: c.textTertiary, marginTop: 1 }} />Not visible from SQL: the base ECPU count, the auto-scaling switch and Oracle's own backup list (OCI console). DBOps samples each ATP every 5 minutes and reads its base and ceiling from the samples (the line on each card).</p>
            {envs.length > 1 && <p className="text-[11px]" style={{ color: c.textTertiary }}>Environments here: {envs.join(', ')}.</p>}
          </div>
        </SectionCard>
      </div>
      <AccessDialog c={c} dbId={accessFor} open={accessFor != null} onClose={() => { setAccessFor(null); loadAccess(); }} canManage={canManage} />
    </div>
  );
}
