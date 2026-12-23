// features/admin/NotificationsPage.jsx — Batch 76 (feature plan 1.4): Admin › External notifications (admins, manage.settings).
// Tabs: Channels (email sender + Google Chat / webhook destinations, each with "Send test") · Groups (people + their spaces) ·
// Rules (who gets what; a rule reads as a sentence and can send to several groups — rev 2) · Delivery log · Preview (what a message looks like, sample data, nothing sent).
// Webhook addresses are typed once and never shown again (the hub keeps them in a 0600 file; the page sees a masked form).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { fmtSince } from '../../lib/format';
import { useToast } from '../../design/components/toast';
import { SectionCard } from '../../design/components/card';
import { EmptyState, Field, Modal, ToneChip, Toggle } from '../../design/components/core';
import { AvatarStack, ChoiceChips, OptionTiles, NumberStepper, RecipientInput, Segmented, SeverityLadder, isEmail } from '../../design/components/forms';
import { envHue, hexToRgba } from '../../design/tokens';
import { Archive, Bell, BellRing, Check as CheckIcon, CircleCheck, Gauge, HardDrive, KeyRound, Layers, Mail, MessageSquare, Plus, Power, Radar, ShieldCheck, TrendingUp, Users, Webhook } from 'lucide-react';

const TABS = [['channels', 'Channels'], ['groups', 'Groups'], ['rules', 'Rules'], ['log', 'Delivery log'], ['preview', 'Preview']];
const VIA_LABEL = { EMAIL: 'Email', GCHAT: 'Google Chat', WEBHOOK: 'Webhook' };
const EVENT_LABEL = { raise: 'raised', worse: 'got worse', resolve: 'resolved', remind: 'reminder', group: 'grouped', test: 'test' };

function useStyles(c) {
  const input = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (primary, disabled) => ({ backgroundColor: primary ? c.signal : c.raised, color: primary ? c.onSignal : c.textSecondary, opacity: disabled ? 0.5 : 1 });
  return { input, btn, th: 'text-left font-normal px-4 py-2 text-xs whitespace-nowrap' };
}
function Btn({ c, primary, disabled, onClick, children, title }) {
  const s = useStyles(c);
  return <button type="button" title={title} disabled={disabled} onClick={onClick} className="focusable text-xs px-3 py-1.5 rounded-md whitespace-nowrap" style={s.btn(primary, disabled)}>{children}</button>;
}
const resultChip = (c, last) => (!last ? <ToneChip c={c} tone="none">not used yet</ToneChip>
  : last.status === 'SENT' ? <ToneChip c={c} tone="ok">OK · {fmtSince(last.sent_at)}</ToneChip>
  : <span title={last.error || ''}><ToneChip c={c} tone="crit">FAILED · {fmtSince(last.sent_at)}</ToneChip></span>);

export function NotificationsPage({ c }) {
  const toast = useToast();
  const [tab, setTab] = useState('channels'); const [d, setD] = useState(null); const [err, setErr] = useState('');
  const load = useCallback(() => api('/api/admin/notify').then((x) => { setD(x); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const call = async (path, method, body, okMsg) => {
    try { const x = await api(path, { method, body: body ? JSON.stringify(body) : undefined }); if (okMsg) toast.ok(okMsg); await load(); return x; }
    catch (e) { toast.err(e.message); return null; }
  };
  if (err && !d) return <SectionCard c={c} title="External notifications"><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>;
  if (!d) return <SectionCard c={c} title="External notifications"><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p></SectionCard>;
  if (!d.ready) return <SectionCard c={c} title="External notifications"><EmptyState c={c} icon={Bell} title="Apply migration 052 first" subtitle="External notifications (email, Google Chat, webhooks) need the tables from migration 052." /></SectionCard>;
  const failing = d.destinations.filter((x) => x.last && x.last.status === 'FAILED').length + (d.email_last && d.email_last.status === 'FAILED' ? 1 : 0);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-xs" style={{ color: c.textTertiary }}>What goes <b>out</b> of DBOps when an alert is raised, gets worse, is resolved, or stays open with nobody on it. The bell inside the app is not changed by this page. Inside a confirmed maintenance window nothing is sent.</p>
        {!d.rules.some((r) => r.active) && <p className="text-xs mt-1" style={{ color: c.warn }}>No active rule yet: nothing is sent. Add a channel, a group, then a rule.</p>}
        {d.last_run && d.last_run.at && <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>Last check {fmtSince(d.last_run.at)}{d.last_run.ok === false ? ' — ' + d.last_run.error : d.last_run.counts ? ` — ${d.last_run.counts.sent} sent, ${d.last_run.counts.failed} failed` : ''}</p>}
      </div>
      <div className="overflow-x-auto noscrollbar"><Segmented c={c} ariaLabel="Section" value={tab} onChange={setTab} options={TABS.map(([k, label]) => [k, <span key={k} className="inline-flex items-center gap-1.5">{label}
        {k === 'channels' && failing ? <span className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: c.crit }} title={failing + ' failing'} /> : null}
        {k === 'rules' || k === 'groups' ? <span className="mono text-[10px] px-1.5 rounded-full" style={{ backgroundColor: c.void, color: c.textTertiary }}>{k === 'rules' ? d.rules.length : d.groups.length}</span> : null}</span>])} /></div>
      {tab === 'channels' && <Channels c={c} d={d} call={call} />}
      {tab === 'groups' && <Groups c={c} d={d} call={call} />}
      {tab === 'rules' && <Rules c={c} d={d} call={call} />}
      {tab === 'log' && <DeliveryLog c={c} d={d} />}
      {tab === 'preview' && <Preview c={c} />}
    </div>
  );
}

// ---- Channels: email sender + Chat / webhook destinations
function Channels({ c, d, call }) {
  const s = useStyles(c); const toast = useToast();
  const [f, setF] = useState(d.settings); const [testTo, setTestTo] = useState(''); const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);   // null | {} (new) | destination
  useEffect(() => { setF(d.settings); }, [d.settings]);
  const changed = ['email_from', 'email_name', 'reply_to', 'link_base', 'group_min'].some((k) => String(f[k] ?? '') !== String(d.settings[k] ?? ''));
  async function test(path, body) {   // the answer is { ok, error }: the message was handed over (or why not)
    setBusy(true); const r = await call(path, 'POST', body); setBusy(false);
    if (r) (r.ok ? toast.ok('Test sent — check the inbox / space') : toast.err('Test failed: ' + r.error));
  }
  return (<>
    <SectionCard c={c} title="Email" action={<div className="flex items-center gap-2">{resultChip(c, d.email_last)}<Btn c={c} primary disabled={!changed} onClick={() => call('/api/admin/notify/settings', 'PUT', f, 'Email settings saved')}>Save</Btn></div>}>
      <div className="p-5 grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <Field c={c} label="Sender address" hint="Used for every DBOps email (alerts, reports, invites). Sent through the hub server's own mail system."><input value={f.email_from || ''} onChange={(e) => setF({ ...f, email_from: e.target.value })} className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
        <Field c={c} label="Sender name (alerts)" hint={'Shows as "' + (f.email_name || 'DBOps Alerts') + ' <' + (f.email_from || '') + '>". Invites keep "DBOps".'}><input value={f.email_name || ''} onChange={(e) => setF({ ...f, email_name: e.target.value })} className="w-full text-xs px-2.5 py-1.5 rounded-md" style={s.input} /></Field>
        <Field c={c} label="Reply-to (optional)" hint="Where a reply goes, e.g. the DBA team mailbox."><input value={f.reply_to || ''} onChange={(e) => setF({ ...f, reply_to: e.target.value })} placeholder="dba-team@…" className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
        <Field c={c} label="Link to DBOps in messages" hint={'"Open in DBOps" buttons use this. Empty = ' + d.default_link_base}><input value={f.link_base || ''} onChange={(e) => setF({ ...f, link_base: e.target.value })} placeholder={d.default_link_base} className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
        <Field c={c} label="Group alerts from one server" hint="This many new alerts on one server in the same minute become ONE message (0 = never group).">
          <input value={String(f.group_min ?? '')} onChange={(e) => setF({ ...f, group_min: e.target.value.replace(/[^0-9]/g, '') })} className="text-xs px-2.5 py-1.5 rounded-md mono text-right" style={{ ...s.input, width: 70 }} /></Field>
      </div>
      <div className="px-5 pb-4 flex items-center gap-2 flex-wrap">
        <input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="your.name@company.com" aria-label="Test email address" className="text-xs px-2.5 py-1.5 rounded-md mono" style={{ ...s.input, width: 260 }} />
        <Btn c={c} disabled={busy || !testTo.includes('@') || changed} title={changed ? 'Save the settings first' : ''} onClick={() => test('/api/admin/notify/test-email', { to: testTo })}>Send test email</Btn>
        <span className="text-[11px]" style={{ color: c.textTertiary }}>The result appears in the Delivery log (sending can take a few seconds).</span>
      </div>
    </SectionCard>
    <SectionCard c={c} title="Google Chat spaces and webhooks" action={<Btn c={c} primary onClick={() => setEdit({})}>Add</Btn>}>
      {!d.destinations.length ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>None yet. In Google Chat: open the space › Apps &amp; integrations › Webhooks › Add webhook, copy the URL, and add it here.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Name', 'Type', 'Address', 'Last result', 'On', ''].map((h) => <th key={h} className={s.th}>{h}</th>)}</tr></thead>
          <tbody>{d.destinations.map((x) => (
            <tr key={x.id} style={{ borderTop: `1px solid ${c.hairline}`, opacity: x.active ? 1 : 0.55 }}>
              <td className="px-4 py-2 text-xs font-medium">{x.name}</td>
              <td className="px-4 py-2 text-xs">{VIA_LABEL[x.dtype]}</td>
              <td className="px-4 py-2 mono text-[11px]" style={{ color: c.textSecondary }}>{x.masked}{!x.has_address && <span style={{ color: c.crit }}> · address missing on the hub</span>}</td>
              <td className="px-4 py-2">{resultChip(c, x.last)}</td>
              <td className="px-4 py-2"><Toggle c={c} on={x.active} onClick={() => call('/api/admin/notify/destinations/' + x.id, 'PUT', { active: !x.active }, x.active ? 'Switched off' : 'Switched on')} /></td>
              <td className="px-4 py-2 whitespace-nowrap text-right"><span className="inline-flex gap-1.5">
                <Btn c={c} disabled={busy} onClick={() => test('/api/admin/notify/destinations/' + x.id + '/test')}>Send test</Btn>
                <Btn c={c} onClick={() => setEdit(x)}>Edit</Btn>
                <Btn c={c} onClick={() => window.confirm(`Delete "${x.name}"? It is removed from every group too.`) && call('/api/admin/notify/destinations/' + x.id, 'DELETE', null, 'Deleted')}>Delete</Btn></span></td>
            </tr>))}</tbody></table></div>)}
    </SectionCard>
    <DestForm c={c} open={!!edit} dest={edit} onClose={() => setEdit(null)} call={call} />
  </>);
}
function DestForm({ c, open, dest, onClose, call }) {
  const s = useStyles(c); const isNew = !(dest && dest.id);
  const [f, setF] = useState({}); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF(isNew ? { dtype: 'GCHAT', name: '', url: '', header_name: '', header_value: '' } : { dtype: dest.dtype, name: dest.name, url: '', header_name: dest.header_name || '', header_value: undefined }); }, [open, dest, isNew]);
  async function save() {
    setBusy(true);
    const body = { name: f.name, header_name: f.header_name, ...(isNew ? { dtype: f.dtype } : {}), ...(f.url ? { url: f.url } : {}), ...(f.header_value !== undefined ? { header_value: f.header_value } : {}) };
    const r = await call(isNew ? '/api/admin/notify/destinations' : '/api/admin/notify/destinations/' + dest.id, isNew ? 'POST' : 'PUT', body, isNew ? 'Added — use "Send test" to check it' : 'Saved');
    setBusy(false); if (r) onClose();
  }
  return (<Modal c={c} open={open} onClose={onClose} title={isNew ? 'Add a Google Chat space or webhook' : 'Edit ' + (dest && dest.name)}>
    <div className="p-5 flex flex-col gap-4">
      {isNew && <Field c={c} label="Type"><Segmented c={c} ariaLabel="Type" value={f.dtype} onChange={(dtype) => setF({ ...f, dtype })} options={[['GCHAT', 'Google Chat space', { icon: MessageSquare }], ['WEBHOOK', 'Webhook (JSON POST)', { icon: Webhook }]]} /></Field>}
      <Field c={c} label="Name" hint="e.g. DBA alerts space"><input value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} className="w-full text-xs px-2.5 py-1.5 rounded-md" style={s.input} /></Field>
      <Field c={c} label={isNew ? 'Webhook URL' : 'Webhook URL (only to replace it)'} hint={(f.dtype === 'GCHAT' ? 'Starts with https://chat.googleapis.com/v1/spaces/…' : 'http(s) address that accepts a JSON POST.') + ' Kept on the hub only; it is never shown again (it contains the key).'}>
        <input value={f.url || ''} onChange={(e) => setF({ ...f, url: e.target.value })} type="password" autoComplete="off" placeholder={isNew ? '' : (dest && dest.masked) || ''} className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
      {f.dtype === 'WEBHOOK' && <div className="grid grid-cols-2 gap-3">
        <Field c={c} label="Header name (optional)" hint="e.g. Authorization"><input value={f.header_name || ''} onChange={(e) => setF({ ...f, header_name: e.target.value })} className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
        <Field c={c} label="Header value" hint={isNew ? 'Kept on the hub only.' : 'Leave empty to keep the current one.'}><input value={f.header_value || ''} onChange={(e) => setF({ ...f, header_value: e.target.value })} type="password" autoComplete="off" className="w-full text-xs px-2.5 py-1.5 rounded-md mono" style={s.input} /></Field>
      </div>}
      <div className="flex justify-end gap-2"><Btn c={c} onClick={onClose}>Cancel</Btn><Btn c={c} primary disabled={busy || !f.name || (isNew && !f.url)} onClick={save}>{busy ? 'Saving…' : 'Save'}</Btn></div>
    </div>
  </Modal>);
}

// ---- Groups: people (email) + the Chat spaces / webhooks that belong to the team
const CAT_ICON = { availability: Power, space: HardDrive, backup: Archive, performance: Gauge, dataguard: Layers, accounts: KeyRound, security: ShieldCheck, dbops: Radar };
const shortCat = (label) => label.replace(/ \(.*$/, '');
const peopleOf = (d, emails) => emails.map((e) => (d.people || []).find((p) => p.email === e) || { email: e });
function SpaceTag({ c, x }) {
  const Icon = x.dtype === 'GCHAT' ? MessageSquare : Webhook;
  return <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md whitespace-nowrap" style={{ backgroundColor: c.raised, color: x.active ? c.textSecondary : c.textTertiary }} title={x.active ? '' : 'switched off'}>
    <Icon size={11} /> {x.name}{!x.active && ' (off)'}</span>;
}
function Groups({ c, d, call }) {
  const s = useStyles(c); const [edit, setEdit] = useState(null);
  const dest = (id) => d.destinations.find((x) => x.id === id);
  return (<>
    <SectionCard c={c} title="Recipient groups" action={<Btn c={c} primary onClick={() => setEdit({})}><Plus size={12} className="inline -mt-0.5 mr-1" />Add group</Btn>}>
      {!d.groups.length ? <EmptyState c={c} icon={Users} title="No groups yet" subtitle={'A group is a team: its people (email) and its Google Chat spaces. For example "PROD DBAs" with the on-call space, or "Managers" with email only. Rules send to one or more groups.'} /> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Group', 'People', 'Chat spaces / webhooks', 'Used by', ''].map((h) => <th key={h} className={s.th}>{h}</th>)}</tr></thead>
          <tbody>{d.groups.map((g) => (
            <tr key={g.id} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-4 py-2.5" style={{ minWidth: 170 }}><p className="text-[13px] font-medium whitespace-nowrap">{g.name}</p>{g.note && <p className="text-[11px]" style={{ color: c.textTertiary }}>{g.note}</p>}</td>
              <td className="px-4 py-2.5">{g.emails.length ? <span className="inline-flex items-center gap-2"><AvatarStack c={c} people={peopleOf(d, g.emails)} /><span className="text-xs" style={{ color: c.textSecondary }}>{g.emails.length}</span></span> : <span className="text-xs" style={{ color: c.textTertiary }}>—</span>}</td>
              <td className="px-4 py-2.5"><span className="flex flex-wrap gap-1">{g.dest_ids.length ? g.dest_ids.map(dest).filter(Boolean).map((x) => <SpaceTag key={x.id} c={c} x={x} />) : <span className="text-xs" style={{ color: c.textTertiary }}>—</span>}</span></td>
              <td className="px-4 py-2.5 text-xs">{g.used_by ? g.used_by + ' rule' + (g.used_by === 1 ? '' : 's') : <span style={{ color: c.textTertiary }}>no rule</span>}</td>
              <td className="px-4 py-2.5 text-right whitespace-nowrap"><span className="inline-flex gap-1.5"><Btn c={c} onClick={() => setEdit(g)}>Edit</Btn>
                <Btn c={c} disabled={!!g.used_by} title={g.used_by ? 'Used by a rule — remove it there first' : ''} onClick={() => window.confirm(`Delete group "${g.name}"?`) && call('/api/admin/notify/groups/' + g.id, 'DELETE', null, 'Deleted')}>Delete</Btn></span></td>
            </tr>))}</tbody></table></div>)}
    </SectionCard>
    <GroupForm c={c} open={!!edit} g={edit} d={d} onClose={() => setEdit(null)} call={call} />
  </>);
}
function GroupForm({ c, open, g, d, onClose, call }) {
  const s = useStyles(c); const isNew = !(g && g.id);
  const [f, setF] = useState({ name: '', note: '', emails: [], dest_ids: [] });
  useEffect(() => { if (open) setF(isNew ? { name: '', note: '', emails: [], dest_ids: [] } : { name: g.name, note: g.note || '', emails: g.emails, dest_ids: g.dest_ids }); }, [open, g, isNew]);
  const bad = f.emails.filter((e) => !isEmail(e)).length;
  async function save() { const r = await call(isNew ? '/api/admin/notify/groups' : '/api/admin/notify/groups/' + g.id, isNew ? 'POST' : 'PUT', f, 'Group saved'); if (r) onClose(); }
  return (<Modal c={c} open={open} onClose={onClose} width={620} title={isNew ? 'New recipient group' : 'Edit ' + (g && g.name)}>
    <div className="p-5 flex flex-col gap-5">
      <div className="grid gap-3" style={{ gridTemplateColumns: '1fr 1.3fr' }}>
        <Field c={c} label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="PROD DBAs" className="w-full text-[13px] px-3 py-2 rounded-lg" style={s.input} /></Field>
        <Field c={c} label="Note (optional)"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="who they are, when they are on call" className="w-full text-[13px] px-3 py-2 rounded-lg" style={s.input} /></Field>
      </div>
      <Field c={c} label="People" hint="They get one email together. Start typing a name to pick a DBOps user, or paste addresses from anywhere.">
        <RecipientInput c={c} value={f.emails} onChange={(emails) => setF({ ...f, emails })} people={d.people || []} /></Field>
      <Field c={c} label="Google Chat spaces and webhooks of this group" hint={d.destinations.length ? 'A rule that sends "through Google Chat" posts in every space ticked here.' : ''}>
        {d.destinations.length ? <ChoiceChips c={c} ariaLabel="Spaces" value={f.dest_ids} onChange={(dest_ids) => setF({ ...f, dest_ids })}
          options={d.destinations.map((x) => [x.id, x.name + (x.active ? '' : ' (off)'), { icon: x.dtype === 'GCHAT' ? MessageSquare : Webhook, hint: VIA_LABEL[x.dtype] + ' · ' + x.masked }])} />
          : <p className="text-xs" style={{ color: c.textTertiary }}>None yet — add the spaces on the Channels tab first.</p>}</Field>
      <div className="flex items-center justify-between gap-2 pt-1" style={{ borderTop: `1px solid ${c.hairline}` }}>
        <span className="text-[11px] pt-3" style={{ color: bad ? c.crit : c.textTertiary }}>{bad ? `Fix ${bad} address${bad === 1 ? '' : 'es'} (click the rose chip) to save.` : `${f.emails.length} ${f.emails.length === 1 ? 'person' : 'people'} · ${f.dest_ids.length} space${f.dest_ids.length === 1 ? '' : 's'}`}</span>
        <span className="inline-flex gap-2 pt-3"><Btn c={c} onClick={onClose}>Cancel</Btn><Btn c={c} primary disabled={!f.name.trim() || bad > 0 || (!f.emails.length && !f.dest_ids.length)} onClick={save}>Save group</Btn></span>
      </div>
    </div>
  </Modal>);
}

// ---- Rules: each rule reads as a sentence
function reach(d, groupIds) {   // who a rule reaches: people merged (no duplicates), spaces once
  const gs = d.groups.filter((g) => groupIds.includes(g.id));
  const emails = [...new Set(gs.flatMap((g) => g.emails))];
  const dests = [...new Set(gs.flatMap((g) => g.dest_ids))].map((id) => d.destinations.find((x) => x.id === id)).filter(Boolean);
  return { gs, emails, chat: dests.filter((x) => x.dtype === 'GCHAT' && x.active), hooks: dests.filter((x) => x.dtype === 'WEBHOOK' && x.active) };
}
const joinWords = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
function RuleSentence({ c, d, r, onPick }) {
  // in the list: plain emphasis; in the editor: each part is clickable (jumps to its step) with a lime dotted underline
  const T = ({ k, children }) => (!onPick ? <span className="font-medium" style={{ color: c.textPrimary }}>{children}</span>
    : <button type="button" onClick={() => onPick(k)} className="focusable font-medium rounded-sm hover:opacity-80"
      style={{ display: 'inline', padding: 0, color: c.textPrimary, textDecoration: 'underline', textDecorationStyle: 'dotted', textDecorationColor: c.signal, textDecorationThickness: 2, textUnderlineOffset: 4 }}>{children}</button>);
  const sev = { crit: 'critical', warn: 'warning or critical', info: 'any' }[r.min_sev];
  const envs = r.environments.length ? joinWords(r.environments) : 'any environment';
  const cats = r.categories.length ? joinWords(r.categories.map((k) => shortCat((d.categories.find(([x]) => x === k) || [k, k])[1]).toLowerCase())) : null;
  const when = [r.on_raise && 'raised', r.on_worse && 'gets worse', r.on_resolve && 'is resolved'].filter(Boolean);
  const gs = d.groups.filter((g) => r.group_ids.includes(g.id)).map((g) => g.name);
  const via = r.via.map((v) => VIA_LABEL[v]);
  return (<p className={onPick ? "text-[14px] leading-7" : "text-[13px] leading-6"} style={{ color: c.textSecondary }}>
    When a <T k="sev">{sev}</T> alert on <T k="env">{envs}</T>{cats ? <> about <T k="cat">{cats}</T></> : null} is <T k="when">{when.length ? joinWords(when) : 'never sent'}</T>,
    tell <T k="who">{gs.length ? joinWords(gs) : 'nobody yet'}</T> by <T k="via">{via.length ? joinWords(via) : '—'}</T>.
    {r.remind_min > 0 && r.remind_max > 0 ? <> If nobody takes it, remind <T k="remind">every {r.remind_min} min, up to {r.remind_max}×</T>.</> : null}
  </p>);
}
const ruleForm = (r) => ({ ...r, environments: r.environments === 'ANY' ? [] : r.environments.split(','), categories: r.categories === 'ANY' ? [] : r.categories.split(','), via: r.via.split(','), group_ids: r.group_ids || [] });
function Rules({ c, d, call }) {
  const [edit, setEdit] = useState(null);
  return (<>
    <SectionCard c={c} title="Routing rules" action={<Btn c={c} primary disabled={!d.groups.length} title={d.groups.length ? '' : 'Add a group first'} onClick={() => setEdit({})}><Plus size={12} className="inline -mt-0.5 mr-1" />Add rule</Btn>}>
      <p className="px-5 pt-4 text-[11px]" style={{ color: c.textTertiary }}>Every rule that matches sends (several can match); a person or a space still gets only one message per change. Messages go out when it happens — no quiet hours.</p>
      {!d.rules.length ? <EmptyState c={c} icon={BellRing} title="No rules yet — nothing is sent" subtitle="A typical start: critical PROD alerts to PROD DBAs by email and Chat with reminders; PROD space and backup warnings to the Chat space only." /> : (
        <ul className="p-3 flex flex-col gap-2">{d.rules.map((r) => { const f = ruleForm(r); const rc = reach(d, f.group_ids); return (
          <li key={r.id} className="rounded-xl px-4 py-3 flex items-start gap-4 lift" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.surface, opacity: r.active ? 1 : 0.55 }}>
            <span className="mono text-[11px] pt-1 w-6 shrink-0 text-right" style={{ color: c.textTertiary }} title="Order">{r.position}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold mb-0.5" style={{ color: c.textPrimary }}>{r.name}</p>
              <RuleSentence c={c} d={d} r={f} />
              <p className="text-[11px] mt-1 flex items-center gap-2" style={{ color: c.textTertiary }}><AvatarStack c={c} people={peopleOf(d, rc.emails)} size={18} /> reaches {rc.emails.length} {rc.emails.length === 1 ? 'person' : 'people'}{rc.chat.length ? ` · ${rc.chat.length} Chat space${rc.chat.length === 1 ? '' : 's'}` : ''}{rc.hooks.length ? ` · ${rc.hooks.length} webhook${rc.hooks.length === 1 ? '' : 's'}` : ''}</p>
            </div>
            <span className="flex items-center gap-2 shrink-0 pt-0.5">
              <Toggle c={c} on={r.active} onClick={() => call('/api/admin/notify/rules/' + r.id, 'PUT', { ...r, active: !r.active }, r.active ? 'Rule switched off' : 'Rule switched on')} />
              <Btn c={c} onClick={() => setEdit(r)}>Edit</Btn>
              <Btn c={c} onClick={() => window.confirm(`Delete rule "${r.name}"?`) && call('/api/admin/notify/rules/' + r.id, 'DELETE', null, 'Deleted')}>Delete</Btn></span>
          </li>); })}</ul>)}
    </SectionCard>
    <RuleForm c={c} open={!!edit} r={edit} d={d} onClose={() => setEdit(null)} call={call} />
  </>);
}
function Step({ c, n, title, children, id }) {
  return (<section id={id} className="flex gap-3.5" style={{ scrollMarginTop: 120 }}>
    <span className="mono text-[11px] inline-flex items-center justify-center rounded-full shrink-0" style={{ width: 22, height: 22, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{n}</span>
    <div className="flex-1 min-w-0 flex flex-col gap-3.5"><p className="eyebrow pt-1" style={{ color: c.textTertiary }}>{title}</p>{children}</div>
  </section>);
}
function RuleForm({ c, open, r, d, onClose, call }) {
  const s = useStyles(c); const isNew = !(r && r.id);
  const blank = { name: '', position: 100, active: true, environments: ['PROD'], min_sev: 'crit', categories: [], group_ids: d.groups[0] ? [d.groups[0].id] : [], via: ['EMAIL', 'GCHAT'], on_raise: true, on_worse: true, on_resolve: true, remind_min: 30, remind_max: 4 };
  const [f, setF] = useState(blank);
  useEffect(() => { if (open) setF(isNew ? blank : ruleForm(r)); }, [open, r]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rc = reach(d, f.group_ids);
  const when = [f.on_raise && 'raise', f.on_worse && 'worse', f.on_resolve && 'resolve'].filter(Boolean);
  const pick = (k) => { const el = document.getElementById('rf-' + ({ sev: 'which', env: 'which', cat: 'which', who: 'who', via: 'who', when: 'when', remind: 'when' }[k])); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  async function save() { const x = await call(isNew ? '/api/admin/notify/rules' : '/api/admin/notify/rules/' + r.id, isNew ? 'POST' : 'PUT', { ...f, remind_min: Number(f.remind_min) || 0, remind_max: Number(f.remind_max) || 0 }, 'Rule saved'); if (x) onClose(); }
  const remindAt = Number(f.remind_min) > 0 ? Array.from({ length: Math.min(Number(f.remind_max) || 0, 8) }, (_, i) => (i + 1) * Number(f.remind_min)) : [];
  const fmtM = (m) => (m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : ''));
  const viaLine = { EMAIL: rc.emails.length ? `${rc.emails.length} ${rc.emails.length === 1 ? 'person' : 'people'}, one email together` : 'nobody in these groups has an email address',
    GCHAT: rc.chat.length ? rc.chat.map((x) => x.name).join(', ') : 'these groups have no Chat space', WEBHOOK: rc.hooks.length ? rc.hooks.map((x) => x.name).join(', ') : 'these groups have no webhook' };
  const empty = { EMAIL: !rc.emails.length, GCHAT: !rc.chat.length, WEBHOOK: !rc.hooks.length };
  return (<Modal c={c} open={open} onClose={onClose} width={760} title={isNew ? 'New routing rule' : 'Edit rule'}>
    <div className="sticky top-[57px] z-[1] px-5 py-3.5" style={{ backgroundColor: c.surface, borderBottom: `1px solid ${c.hairline}` }}>
      <div className="flex items-center gap-3">
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name this rule, e.g. PROD critical" aria-label="Rule name" className="bare flex-1 bg-transparent text-[16px] font-semibold outline-none" style={{ color: c.textPrimary }} />
        <label className="text-[11px] inline-flex items-center gap-1.5" style={{ color: c.textTertiary }}>order <input value={String(f.position)} onChange={(e) => setF({ ...f, position: e.target.value.replace(/[^0-9]/g, '') })} className="text-xs px-2 py-1 rounded-md mono text-right" style={{ ...s.input, width: 56 }} /></label>
      </div>
      <div className="mt-1.5 rounded-lg px-3 py-2" style={{ backgroundColor: c.raised }}><RuleSentence c={c} d={d} r={f} onPick={pick} /></div>
    </div>
    <div className="p-5 flex flex-col gap-7">
      <Step c={c} n={1} title="Which alerts" id="rf-which">
        <Field c={c} label="Environments"><ChoiceChips c={c} ariaLabel="Environments" anyLabel="Any environment" value={f.environments} onChange={(environments) => setF({ ...f, environments })} options={d.environments.map((e) => [e, e, { dot: envHue(c, e) }])} /></Field>
        <Field c={c} label="Lowest severity"><SeverityLadder c={c} value={f.min_sev} onChange={(min_sev) => setF({ ...f, min_sev })} /></Field>
        <Field c={c} label="About"><ChoiceChips c={c} ariaLabel="Categories" anyLabel="Anything" value={f.categories} onChange={(categories) => setF({ ...f, categories })} options={d.categories.map(([k, label]) => [k, shortCat(label), { icon: CAT_ICON[k], hint: label }])} /></Field>
      </Step>
      <Step c={c} n={2} title="Who hears about it" id="rf-who">
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>{d.groups.map((g) => { const on = f.group_ids.includes(g.id); return (
          <button key={g.id} type="button" role="checkbox" aria-checked={on} onClick={() => setF({ ...f, group_ids: on ? f.group_ids.filter((x) => x !== g.id) : [...f.group_ids, g.id] })}
            className="focusable text-left rounded-xl p-3 flex flex-col gap-2" style={{ backgroundColor: on ? hexToRgba(c.signal, 0.07) : c.surface, border: `1px solid ${on ? hexToRgba(c.signal, 0.6) : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }}>
            <span className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium truncate" style={{ color: c.textPrimary }}>{g.name}</span>
              <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full shrink-0" style={{ width: 16, height: 16, border: `1.5px solid ${on ? c.signal : c.hairline}`, backgroundColor: on ? c.signal : 'transparent', color: c.onSignal }}>{on && <CheckIcon size={10} strokeWidth={3.2} />}</span></span>
            <span className="flex items-center gap-2 text-[11px]" style={{ color: c.textTertiary }}>{g.emails.length ? <AvatarStack c={c} people={peopleOf(d, g.emails)} size={18} max={3} /> : null}{g.emails.length} people · {g.dest_ids.length} space{g.dest_ids.length === 1 ? '' : 's'}</span>
          </button>); })}</div>
        <Field c={c} label="Through"><OptionTiles c={c} ariaLabel="Channels" value={f.via} onChange={(via) => setF({ ...f, via })}
          options={[['EMAIL', 'Email', { icon: Mail, line: viaLine.EMAIL, warn: empty.EMAIL }], ['GCHAT', 'Google Chat', { icon: MessageSquare, line: viaLine.GCHAT, warn: empty.GCHAT }], ['WEBHOOK', 'Webhook', { icon: Webhook, line: viaLine.WEBHOOK, warn: empty.WEBHOOK }]]} /></Field>
      </Step>
      <Step c={c} n={3} title="When" id="rf-when">
        <Field c={c} label="Send when the alert"><ChoiceChips c={c} ariaLabel="Changes" value={when} onChange={(w) => setF({ ...f, on_raise: w.includes('raise'), on_worse: w.includes('worse'), on_resolve: w.includes('resolve') })}
          options={[['raise', 'is raised', { icon: BellRing, hint: 'new, or back again' }], ['worse', 'gets worse', { icon: TrendingUp }], ['resolve', 'is resolved', { icon: CircleCheck }]]} /></Field>
        <Field c={c} label="Reminders while nobody is on it" hint={'They stop as soon as someone presses "I\'m on it" or snoozes the alert.'}>
          <div className="flex flex-col gap-3">
            <span className="flex items-center gap-x-4 gap-y-2 flex-wrap">
              <span className="inline-flex items-center gap-2 text-xs" style={{ color: c.textSecondary }}>every <NumberStepper c={c} ariaLabel="Minutes between reminders" value={f.remind_min} onChange={(v) => setF({ ...f, remind_min: v })} step={5} max={1440} unit="min" presets={[0, 15, 30, 60]} /></span>
              <span className="inline-flex items-center gap-2 text-xs" style={{ color: c.textSecondary }}>at most <NumberStepper c={c} ariaLabel="How many reminders" value={f.remind_max} onChange={(v) => setF({ ...f, remind_max: v })} max={20} width={32} unit="times" /></span>
            </span>
            {remindAt.length > 0 && (<div className="relative pt-1 pb-0.5" aria-label="Reminder timeline">
              <div className="absolute left-2 right-2 top-[9px] h-px" style={{ backgroundColor: c.hairline }} />
              <div className="relative flex justify-between">
                {[0, ...remindAt].map((m, i) => (<span key={m} className="flex flex-col items-center gap-1 fade-up" style={{ animationDelay: i * 30 + 'ms' }}>
                  <span className="rounded-full" style={{ width: i ? 9 : 11, height: i ? 9 : 11, marginTop: i ? 1 : 0, backgroundColor: i ? c.surface : c.crit, border: `2px solid ${i ? c.warn : c.crit}` }} />
                  <span className="mono text-[10px]" style={{ color: c.textTertiary }}>{i ? '+' + fmtM(m) : 'raised'}</span></span>))}
              </div></div>)}
          </div>
        </Field>
      </Step>
    </div>
    <div className="sticky bottom-0 px-5 py-3 flex justify-between items-center gap-2" style={{ backgroundColor: c.surface, borderTop: `1px solid ${c.hairline}` }}>
      <label className="text-xs inline-flex items-center gap-2" style={{ color: c.textSecondary }}><Toggle c={c} on={f.active} onClick={() => setF({ ...f, active: !f.active })} /> {f.active ? 'Active' : 'Off — saved but sends nothing'}</label>
      <span className="inline-flex gap-2"><Btn c={c} onClick={onClose}>Cancel</Btn><Btn c={c} primary disabled={!f.name.trim() || !f.via.length || !f.group_ids.length || !when.length && !Number(f.remind_min)} onClick={save}>Save rule</Btn></span>
    </div>
  </Modal>);
}

// ---- Delivery log
function DeliveryLog({ c, d }) {
  const [days, setDays] = useState(7); const [status, setStatus] = useState(''); const [rows, setRows] = useState(null); const [err, setErr] = useState('');
  const s = useStyles(c);
  const load = useCallback(() => { setRows(null); api(`/api/admin/notify/log?days=${days}${status ? '&status=' + status : ''}`).then((x) => { setRows(x.items); setErr(''); }).catch((e) => setErr(e.message)); }, [days, status]);
  useEffect(() => { load(); }, [load]);
  const ruleName = useMemo(() => Object.fromEntries(d.rules.map((r) => [r.id, r.name])), [d.rules]);
  return (<SectionCard c={c} title="Delivery log" action={<div className="flex gap-2 items-center flex-wrap">
    <Segmented c={c} size="sm" ariaLabel="Period" value={days} onChange={setDays} options={[[1, '24 h'], [7, '7 days'], [30, '30 days'], [90, '90 days']]} />
    <Segmented c={c} size="sm" ariaLabel="Result" value={status} onChange={setStatus} options={[['', 'All'], ['FAILED', 'Failed'], ['SENT', 'Sent']]} />
    <Btn c={c} onClick={load}>Refresh</Btn></div>}>
    {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p> : !rows ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p> : !rows.length ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Nothing in this period.</p> : (
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'Result', 'Change', 'Message', 'Channel', 'To', 'Rule'].map((h) => <th key={h} className={s.th}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.id} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2 text-[11px] whitespace-nowrap" style={{ color: c.textSecondary }}>{fmtSince(x.sent_at)}</td>
            <td className="px-4 py-2">{x.status === 'SENT' ? <ToneChip c={c} tone="ok">SENT</ToneChip> : <span title={x.error || ''}><ToneChip c={c} tone="crit">FAILED</ToneChip></span>}{x.error && <p className="text-[11px] max-w-xs" style={{ color: c.crit }}>{x.error}</p>}</td>
            <td className="px-4 py-2 text-xs">{EVENT_LABEL[x.event] || x.event}</td>
            <td className="px-4 py-2 text-xs max-w-md">{x.title}</td>
            <td className="px-4 py-2 text-xs">{VIA_LABEL[x.channel] || x.channel}</td>
            <td className="px-4 py-2 text-[11px] max-w-xs" style={{ color: c.textSecondary }}>{x.target}</td>
            <td className="px-4 py-2 text-[11px]" style={{ color: c.textTertiary }}>{x.rule_id ? ruleName[x.rule_id] || '#' + x.rule_id : '—'}</td>
          </tr>))}</tbody></table></div>)}
  </SectionCard>);
}

// ---- Preview (sample data; nothing is sent)
function Preview({ c }) {
  const [type, setType] = useState('raise'); const [format, setFormat] = useState('email'); const [p, setP] = useState(null); const [err, setErr] = useState(''); const [phone, setPhone] = useState(false);
  useEffect(() => { setP(null); api(`/api/admin/notify/preview?type=${type}&format=${format}`).then((x) => { setP(x); setErr(''); }).catch((e) => setErr(e.message)); }, [type, format]);
  const types = [['raise', 'New alert'], ['worse', 'Got worse'], ['remind', 'Reminder'], ['resolve', 'Resolved'], ['review', 'Outage review'], ['group', 'Grouped'], ['test', 'Test']];
  return (<SectionCard c={c} title="Preview" action={<Segmented c={c} size="sm" ariaLabel="Format" value={format} onChange={setFormat} options={[['email', 'Email', { icon: Mail }], ['chat', 'Google Chat', { icon: MessageSquare }], ['webhook', 'Webhook', { icon: Webhook }]]} />}>
    <div className="px-5 pt-4 flex items-center justify-between gap-3 flex-wrap">
      <div className="overflow-x-auto noscrollbar"><Segmented c={c} size="sm" ariaLabel="Message" value={type} onChange={setType} options={types} /></div>
      {format === 'email' && <Segmented c={c} size="sm" ariaLabel="Width" value={phone} onChange={setPhone} options={[[false, 'Desktop'], [true, 'Phone']]} />}
    </div>
    <p className="px-5 pt-2 text-[11px]" style={{ color: c.textTertiary }}>Sample data — nothing is sent. Every DBOps email (alerts, reports, invites, password resets) uses this one layout.</p>
    {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p> : !p ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p> : p.format === 'email' ? (
      <div className="p-5 flex flex-col gap-3">
        <div className="rounded-xl px-4 py-3 flex flex-col gap-1" style={{ backgroundColor: c.raised }}>
          <p className="text-xs"><span className="inline-block w-16" style={{ color: c.textTertiary }}>From</span>{p.from}</p>
          <p className="text-xs"><span className="inline-block w-16" style={{ color: c.textTertiary }}>Subject</span><b>{p.subject}</b></p>
        </div>
        <div className="flex justify-center rounded-xl" style={{ backgroundColor: '#EEF0EB', border: `1px solid ${c.hairline}` }}>
          <iframe title="Email preview" sandbox="" srcDoc={p.html} style={{ width: phone ? 390 : '100%', height: 760, border: 0, transition: 'width var(--dur-3) var(--ease-out)' }} /></div>
      </div>) : <pre className="m-5 p-4 rounded-lg text-[11px] overflow-auto mono" style={{ backgroundColor: c.raised, maxHeight: 600 }}>{JSON.stringify(p.body, null, 2)}</pre>}
  </SectionCard>);
}
