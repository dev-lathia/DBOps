// lib/menuModel.js — Batch 83 (feature plan §15.2): the right-click menu's rules and item lists. Pure: no React, no DOM except
// what is passed in, so the web tests can check it (test/contextMenu.test.mjs). design/components/contextMenu.jsx draws it.
//
// A menu spec = { title, sub?, items: [item | '-'] }. An item = { id, label, icon?, keys?, run?, items? (submenu), disabled?,
// why? (shown as its tooltip when disabled), risky?, show? (false = left out) }. Icons are names (ICON in contextMenu.jsx).
// Rules kept here: the browser's own menu stays in fields, on selected text, links and code, and on Shift + right-click;
// risky items always go last, in their own group; an action the user may not do is left out (or greyed with the reason).

// where the browser's menu is kept (copy / paste / spell check / open link in a new tab keep working)
export const NATIVE_SEL = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], a[href], pre, code, [data-cm-native]';

// should this right-click get the browser's menu? t = { inNative, shift, keyboard, selected }
//   inNative: the target is inside NATIVE_SEL; selected: text is selected and the click is on it
export function wantsNative({ inNative, shift, keyboard, selected }) {
  if (shift && !keyboard) return true;           // Shift + right-click: always the browser's (Shift+F10 is the keyboard way to OUR menu)
  if (inNative || selected) return true;
  return false;
}

// tidy a spec: drop hidden items, empty submenus, doubled / leading / trailing separators; risky items last in their own group
export function normalize(spec) {
  if (!spec || !Array.isArray(spec.items)) return null;
  const clean = (list) => {
    const out = [];
    for (const it of list || []) {
      if (it === '-') { out.push('-'); continue; }
      if (!it || it.show === false) continue;
      if (it.items) { const sub = clean(it.items); if (!sub.some((x) => x !== '-')) continue; out.push({ ...it, items: sub }); continue; }
      out.push(it);
    }
    return trimSeps(out);
  };
  const all = clean(spec.items);
  const safe = trimSeps(all.filter((x) => x === '-' || !x.risky));
  const risky = all.filter((x) => x !== '-' && x.risky);
  const items = risky.length ? trimSeps([...safe, '-', ...risky]) : safe;
  if (!items.length) return null;
  return { ...spec, items };
}
function trimSeps(list) {
  const out = [];
  for (const x of list) { if (x === '-' && (!out.length || out[out.length - 1] === '-')) continue; out.push(x); }
  while (out.length && out[out.length - 1] === '-') out.pop();
  return out;
}

// keyboard: the next row to light up (skips separators and greyed rows; wraps). dir = 1 | -1; from = -1 means "none yet"
export function nextIndex(items, from, dir) {
  const n = items.length; if (!n) return -1;
  let i = from;
  for (let k = 0; k < n; k++) {
    i = (i + dir + n) % n;
    if (i < 0) i += n;
    const it = items[i];
    if (it !== '-' && !it.disabled) return i;
  }
  return -1;
}
export function firstIndex(items) { return nextIndex(items, -1, 1); }
export function lastIndex(items) { return nextIndex(items, 0, -1); }

// where the menu goes: at the pointer, kept 8 px inside the window (flips left / up when it would overflow)
export function placeMenu(at, box, win, edge = 8) {
  let left = at.x; let top = at.y;
  if (left + box.w > win.w - edge) left = Math.max(edge, at.x - box.w);
  if (top + box.h > win.h - edge) top = Math.max(edge, Math.min(at.y - box.h, win.h - edge - box.h));
  return { left: Math.max(edge, left), top: Math.max(edge, top) };
}
// a submenu: to the right of its row, or to the left when there is no room
export function placeSub(row, box, win, edge = 8) {
  const right = row.right + 2; const leftSide = row.left - box.w - 2;
  const side = right + box.w <= win.w - edge || leftSide < edge ? 'right' : 'left';
  const left = side === 'right' ? Math.min(right, win.w - edge - box.w) : leftSide;
  const top = Math.max(edge, Math.min(row.top - 5, win.h - edge - box.h));
  return { left: Math.max(edge, left), top, side };
}

// a database's connect address for a client tool: host:port/service only — never a user or a password
export function connectAddress(ref) {
  const s = String(ref || '').trim();
  if (!s || /\s/.test(s) || s.includes('@') || s.length > 200) return '';
  const m = /^([A-Za-z0-9._-]+):(\d{1,5})\/([A-Za-z0-9._$#-]+)$/.exec(s);
  return m ? s : '';
}

// ------------------------------------------------------------------------------------------------ what each place offers
// act = the app's functions (OpsDashboard): go(id, tab), newTab(id, tab), copy(text, what), copyLink(id, tab), tell(view, draft),
//       refresh(), keys(), plan(scope_type, scope_id), instance(db, op). can = { maint, run, admin, ack, username }.

export function pageItems(act) {
  return { title: 'This page', items: [
    { id: 'refresh', label: 'Refresh this view', icon: 'refresh', keys: ['R'], run: () => act.refresh() },
    { id: 'link', label: 'Copy link to this page', icon: 'link', run: () => act.copyLink(null) },
    { id: 'tell', label: 'Tell the team about this page', icon: 'share', keys: ['T'], run: () => act.tell(null) },
    '-',
    { id: 'keys', label: 'Keyboard shortcuts', icon: 'keyboard', keys: ['?'], run: () => act.keys() },
  ] };
}

// the tabs offered under "Open tab" (the page itself shows only those its database supports; an unknown one opens Health)
export function dbTabsFor(db) {
  if (db.isPdb) return [['health', 'Health'], ['tablespaces', 'Tablespaces'], ['sessions', 'Sessions'], ['objects', 'Objects'], ['users', 'Users'], ['backups', 'Backups']];
  if (db.atp) return [['overview', 'Overview'], ['compute', 'Compute'], ['workload', 'Workload'], ['storage', 'Storage'], ['autonomous', 'Autonomous'], ['checks', 'Checks'], ['sessions', 'Sessions'], ['backups', 'Backups'], ['bucket', 'Bucket']];   // Batch 84
  return [['health', 'Health'], ...(db.cdb ? [['pdbs', 'PDBs']] : []), ['tablespaces', 'Tablespaces'], ['sessions', 'Sessions'], ['users', 'Users'], ['backups', 'Backups'],
    ['alertlog', 'Alert log'], ['dataguard', 'Data Guard'], ['instance', 'Instance'], ['parameters', 'Parameters']];
}

// db = { id, name, env, host, isPdb, parentName?, atp, cdb, sid, connectionRef, down }
export function dbItems(db, act, can) {
  const id = (db.isPdb ? 'pdb-' : 'db-') + db.id;
  const addr = db.isPdb || db.atp ? '' : connectAddress(db.connectionRef);
  const stopWhy = !can.run ? 'Your role cannot run actions (run.actions)' : !db.sid ? 'No SID in the registry yet (Admin › Registry)' : '';
  const view = { id, label: (db.isPdb && db.parentName ? db.parentName + ' › ' : '') + db.name, entity_type: db.isPdb ? null : 'DATABASE', entity_id: db.isPdb ? null : db.id, environment: db.env || null };
  return {
    title: [db.name, db.isPdb ? 'PDB' : null, db.env, db.host].filter(Boolean).join(' · '),
    items: [
      { id: 'open', label: 'Open', icon: 'open', run: () => act.go(id) },
      { id: 'tab', label: 'Open tab', icon: 'tabs', items: dbTabsFor(db).map(([t, l]) => ({ id: 'tab-' + t, label: l, run: () => act.go(id, t) })) },
      { id: 'newtab', label: 'Open in a new browser tab', icon: 'external', run: () => act.newTab(id) },
      '-',
      { id: 'copy-name', label: 'Copy name', icon: 'copy', run: () => act.copy(db.name, 'Name') },
      { id: 'copy-addr', label: 'Copy connect address', icon: 'plug', show: !!addr, run: () => act.copy(addr, 'Connect address') },
      { id: 'copy-link', label: 'Copy link', icon: 'link', run: () => act.copyLink(id) },
      '-',
      { id: 'tell', label: 'Tell the team about it', icon: 'share', run: () => act.tell(view) },
      { id: 'plan', label: 'Planned downtime…', icon: 'calendar', show: !!can.maint && !db.isPdb, run: () => act.plan('DATABASE', db.id) },
      { id: 'access', label: 'DBOps access…', icon: 'key', show: !!db.atp, run: () => act.atpAccess(db.id) },   // Batch 85
      { id: 'instance', label: db.down ? 'Start…' : 'Start / stop…', icon: 'power', risky: true, show: !db.isPdb && !db.atp,
        disabled: !!stopWhy, why: stopWhy, run: () => act.instance(db, db.down ? 'start' : 'shutdown') },
    ],
  };
}

// srv = { id, host, env, cloud }
export function serverItems(srv, act, can) {
  const id = 'srv-' + srv.id;
  return {
    title: [srv.host, srv.env, 'server'].filter(Boolean).join(' · '),
    items: [
      { id: 'open', label: 'Open', icon: 'open', run: () => act.go(id) },
      srv.cloud ? { id: 'bucket', label: 'Bucket', icon: 'cloud', run: () => act.go('bucket-' + srv.id) }
        : { id: 'cron', label: 'Cron jobs', icon: 'clock', run: () => act.go('cron-' + srv.id) },
      { id: 'newtab', label: 'Open in a new browser tab', icon: 'external', run: () => act.newTab(id) },
      '-',
      { id: 'copy-host', label: 'Copy host name', icon: 'copy', run: () => act.copy(srv.host, 'Host name') },
      { id: 'copy-link', label: 'Copy link', icon: 'link', run: () => act.copyLink(id) },
      '-',
      { id: 'tell', label: 'Tell the team about it', icon: 'share', run: () => act.tell({ id, label: srv.host, entity_type: 'SERVER', entity_id: srv.id, environment: srv.env || null }) },
      { id: 'plan', label: 'Planned downtime…', icon: 'calendar', show: !!can.maint, run: () => act.plan('SERVER', srv.id) },
    ],
  };
}

// a = an alert row (Alerts page / Overview). alertAct = { open(a, tab?), post(a, action, body), target(a) }
export const SNOOZES = [['1h', '1 hour'], ['4h', '4 hours'], ['tomorrow', 'Until tomorrow 08:00']];   // the same choices as the alert panel
export function alertText(a) {
  return [a.sev ? '[' + String(a.sev).toUpperCase() + ']' : '', a.env, a.source ? a.source + (a.host ? ' @ ' + a.host : '') + ':' : '', a.msg].filter(Boolean).join(' ');
}
export function alertItems(a, act, alertAct, can) {
  const has = a.id != null;                                     // a remembered alert (history on); live-only rows can only be opened / copied
  const open = has && !a.resolved_at;
  const tgt = a.db_id != null ? 'db-' + a.db_id : a.server_id != null ? 'srv-' + a.server_id : a.entity_type === 'DATABASE' && a.entity_id != null ? 'db-' + a.entity_id : a.entity_type === 'SERVER' && a.entity_id != null ? 'srv-' + a.entity_id : null;
  const snoozed = a.snoozed_until && new Date(a.snoozed_until) > new Date();
  const actWhy = can.ack ? '' : 'Your role cannot act on alerts (ack.alerts)';
  return {
    title: [a.sev === 'crit' ? 'Critical' : a.sev === 'warn' ? 'Warning' : 'Alert', a.source, a.env].filter(Boolean).join(' · '),
    items: [
      { id: 'open', label: 'Open', icon: 'open', run: () => alertAct.open(a) },
      { id: 'ack', label: a.ack_by ? 'No longer on it' : "I'm on it (acknowledge)", icon: 'hand', show: open, disabled: !!actWhy, why: actWhy, run: () => alertAct.post(a, a.ack_by ? 'unack' : 'ack') },
      { id: 'assign', label: 'Assign to me', icon: 'user', show: open && !!can.username && a.assigned_to !== can.username, disabled: !!actWhy, why: actWhy, run: () => alertAct.post(a, 'assign', { to: can.username }) },
      snoozed ? { id: 'unsnooze', label: 'Un-snooze', icon: 'bell', show: open, disabled: !!actWhy, why: actWhy, run: () => alertAct.post(a, 'unsnooze') }
        : { id: 'snooze', label: 'Snooze', icon: 'snooze', show: open, disabled: !!actWhy, why: actWhy, items: SNOOZES.map(([v, l]) => ({ id: 'snooze-' + v, label: l, run: () => alertAct.post(a, 'snooze', { for: v }) })) },
      '-',
      { id: 'target', label: a.server_id != null && a.db_id == null || a.entity_type === 'SERVER' ? 'Open its server' : 'Open its database', icon: 'database', show: !!tgt, run: () => act.go(tgt) },
      { id: 'runbook', label: 'Runbook', icon: 'book', show: has, run: () => alertAct.open(a, 'runbook') },
      { id: 'fixed', label: 'What fixed it?', icon: 'bulb', show: has, run: () => alertAct.open(a, 'fixes') },
      '-',
      { id: 'copy', label: 'Copy alert text', icon: 'copy', run: () => act.copy(alertText(a), 'Alert text') },
      { id: 'tell', label: 'Tell the team about this alert', icon: 'share', run: () => act.tell({ id: 'alerts', label: 'Alerts › ' + (a.source || '') + ': ' + String(a.msg || '').slice(0, 120), environment: a.env || null }, alertText(a) + ' — ') },
    ],
  };
}

// one table row: t = { cell, row, colLabel, canFilter, canHide, filter(), hide(), copyTable(kind) }; extra = the page's own items
export function tableItems(t, act, extra) {
  return [
    ...(extra && extra.length ? [...extra, '-'] : []),
    { id: 'copy-cell', label: t.colLabel ? 'Copy ' + t.colLabel : 'Copy cell', icon: 'copy', show: t.cell != null && t.cell !== '', run: () => act.copy(t.cell, t.colLabel || 'Cell') },
    { id: 'copy-row', label: 'Copy row', icon: 'rows', run: () => act.copy(t.row, 'Row') },
    { id: 'copy-table', label: 'Copy the table', icon: 'table', items: [
      { id: 'csv', label: 'as CSV', run: () => t.copyTable('csv') }, { id: 'md', label: 'as Markdown', run: () => t.copyTable('md') }] },
    '-',
    { id: 'filter', label: t.cell != null && t.cell !== '' && String(t.cell).length <= 40 ? 'Only rows with "' + t.cell + '"' : 'Filter to this value', icon: 'filter', show: !!t.canFilter, run: () => t.filter() },
    { id: 'hide', label: t.colLabel ? 'Hide the ' + t.colLabel + ' column' : 'Hide this column', icon: 'eyeoff', show: !!t.canHide, run: () => t.hide() },
  ];
}

// a chart: ch = { copyImage(), downloadPng(), copyCsv() | null, canCopyImage, why }
export function chartItems(ch, act) {
  return { title: ch.title || 'Chart', items: [
    { id: 'img', label: 'Copy as image', icon: 'image', disabled: !ch.canCopyImage, why: ch.canCopyImage ? '' : 'The browser copies pictures only over https; use Download PNG', run: () => ch.copyImage() },
    { id: 'png', label: 'Download PNG', icon: 'download', run: () => ch.downloadPng() },
    { id: 'csv', label: 'Copy the data as CSV', icon: 'table', show: !!ch.copyCsv, run: () => ch.copyCsv && ch.copyCsv() },
    '-',
    { id: 'refresh', label: 'Refresh this view', icon: 'refresh', keys: ['R'], run: () => act.refresh() },
  ] };
}

// a broadcast card: b = the broadcast; bAct = { seen(), reply(), openView(), who() }
export function broadcastItems(b, act, bAct, mine) {
  return { title: (mine ? 'You' : b.sender) + (b.level === 'IMPORTANT' ? ' · Important' : ''), items: [
    { id: 'seen', label: 'Seen', icon: 'check', show: !mine && !b.seen_at && !b.replied_at, run: () => bAct.seen() },
    { id: 'reply', label: 'Reply', icon: 'reply', show: !mine && !!b.reply_needed && !b.replied_at, run: () => bAct.reply() },
    { id: 'view', label: 'Open the page it was sent from', icon: 'open', show: !!b.view && b.view_ok !== false, run: () => bAct.openView() },
    { id: 'copy', label: 'Copy text', icon: 'copy', run: () => act.copy(b.body, 'Message') },
    { id: 'who', label: 'Who saw it', icon: 'users', show: !!mine, run: () => bAct.who() },
  ] };
}

// a node on a map canvas: n = { label, canOpen, hasKids, isOpen }; m = { open(), toggle(), focus(), hide() }
export function mapNodeItems(n, act, m) {
  return { title: n.label, items: [
    { id: 'open', label: n.openLabel || 'Open', icon: 'open', show: !!n.canOpen, run: () => m.open() },
    { id: 'toggle', label: n.isOpen ? 'Fold this branch' : 'Expand', icon: 'branch', show: !!n.hasKids, run: () => m.toggle() },
    { id: 'focus', label: 'Focus on this', icon: 'focus', run: () => m.focus() },
    { id: 'hide', label: 'Hide', icon: 'eyeoff', show: !n.root, run: () => m.hide() },
    '-',
    { id: 'copy', label: 'Copy name', icon: 'copy', run: () => act.copy(n.label, 'Name') },
  ] };
}

// a bell item (an event): x = { title, message, databaseId, serverId }; open() = what a click does
export function bellItems(x, act, open) {
  const tgt = x.databaseId != null ? 'db-' + x.databaseId : x.serverId != null ? 'srv-' + x.serverId : null;
  return { title: x.title, items: [
    { id: 'open', label: 'Open', icon: 'open', show: !!tgt, run: () => open() },
    { id: 'newtab', label: 'Open in a new browser tab', icon: 'external', show: !!tgt, run: () => act.newTab(tgt) },
    { id: 'copy', label: 'Copy text', icon: 'copy', run: () => act.copy([x.title, x.message].filter(Boolean).join(' — '), 'Text') },
    { id: 'alerts', label: 'Open Alerts', icon: 'bell', run: () => act.go('alerts') },
  ] };
}
