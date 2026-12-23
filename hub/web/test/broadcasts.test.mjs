// Batch 80 web tests: "Tell the team" reads @mentions exactly like the hub, shows the same reach the hub will deliver to, and the
// new screens use the kit (no native selects / confirm dialogs) and are wired into the shell (T, G B, palette, bell, banner). Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as web from '../src/lib/broadcastText.js';
import * as hub from '../../server/lib/broadcasts.js';
import { createSequence, GOTO } from '../src/lib/shortcuts.js';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(path.join(WEB, p), 'utf8');

const TEXTS = ['@all the patch window starts at 22:00', 'hi @Asha and @dba-team.', 'mail me at x@corp.example (not a mention)', '@@double @ok-', '',
  '@Ravi.K, @ravi.k twice', 'line1\n@oncall line2', '(@asha) [@nobody]', 'trailing @'];

test('the composer reads @mentions exactly like the hub', () => {
  for (const t of TEXTS) {
    assert.deepEqual(web.mentionsIn(t), hub.mentionsIn(t), t);
    assert.equal(web.withoutMentions(t), hub.withoutMentions(t), t);
  }
  for (const s of ['DBA Team', '  On-Call / Night ', 'ops.east', '---x---']) assert.equal(web.slug(s), hub.slug(s), s);
});

test('the reach line shows who the hub will deliver to', () => {
  const users = [{ name: 'asha', email: 'asha@x.test', status: 'ACTIVE' }, { name: 'ravi.k', email: 'ravi@x.test', status: 'ACTIVE' },
    { name: 'me', email: 'me@x.test', status: 'ACTIVE' }, { name: 'gone', email: 'gone@x.test', status: 'LOCKED' }];
  const groups = [{ name: 'DBA Team', members: [{ member_type: 'EMAIL', email: 'asha@x.test' }, { member_type: 'EMAIL', email: 'me@x.test' }, { member_type: 'DEST', dest_id: 1 }] },
    { name: 'oncall', members: [{ member_type: 'EMAIL', email: 'ravi@x.test' }, { member_type: 'EMAIL', email: 'gone@x.test' }] }];
  const me = 'me'; const active = users.filter((u) => u.status === 'ACTIVE');
  // the same shape GET /api/broadcasts/directory returns
  const dir = { me, people: active.filter((u) => u.name !== me).map((u) => ({ name: u.name })),
    groups: groups.map((g) => ({ token: hub.slug(g.name), name: g.name, people: hub.resolveRecipients([hub.slug(g.name)], users, [g], me).people, chat: g.name === 'DBA Team' ? 1 : 0 })) };
  for (const t of ['@all', '@asha', '@dba-team', '@oncall hi', '@me alone', '@nobody @asha', '@dba-team @oncall', '@gone']) {
    const w = web.reachOf(t, dir); const h = hub.resolveRecipients(hub.mentionsIn(t), users, groups, me);
    assert.deepEqual(w.people, h.people, t);
    assert.deepEqual(w.unknown, h.unknown, t);
    assert.deepEqual(w.targets.map((x) => [x.token, x.type, x.count]), h.targets.map((x) => [x.token, x.type, x.count]), t);
  }
});

test('typing @ suggests, and picking one puts the mention in place', () => {
  const dir = { people: [{ name: 'asha' }, { name: 'ravi.k' }], groups: [{ token: 'dba-team', name: 'DBA Team', people: ['asha'], chat: 1 }] };
  const at = web.mentionAt('please @db', 10); assert.deepEqual(at, { start: 7, query: 'db' });
  assert.equal(web.mentionAt('mail x@db', 9), null);
  assert.equal(web.suggestions('db', dir)[0].token, 'dba-team');
  assert.equal(web.suggestions('', dir).length, 4);
  assert.deepEqual(web.insertMention('please @db now', at, 'dba-team'), { text: 'please @dba-team now', caret: 17 });
  const parts = web.textParts('hi @asha, see @dba-team.');
  assert.equal(parts.map((p) => p.text).join(''), 'hi @asha, see @dba-team.');
  assert.deepEqual(parts.filter((p) => p.mention).map((p) => p.mention), ['asha', 'dba-team']);
});

test('T opens Tell the team, G B goes to Broadcasts', () => {
  assert.equal(GOTO.b, 'broadcasts');
  const feed = createSequence();
  assert.equal(feed('t', 0).type, 'tell');
  feed('g', 1000); const r = feed('b', 1100); assert.deepEqual([r.type, r.id], ['goto', 'broadcasts']);
});

test('the new screens use the kit: no native selects or confirm dialogs', () => {
  for (const f of ['features/team/Composer.jsx', 'features/team/TeamParts.jsx', 'features/team/TeamShell.jsx', 'features/team/BroadcastsPage.jsx']) {
    const s = src('src/' + f);
    assert.ok(!/<select\b/.test(s), f + ' has a <select>');
    assert.ok(!/window\.confirm|\bconfirm\(/.test(s), f + ' uses confirm()');
    assert.ok(!/<input[^>]*type="checkbox"/.test(s), f + ' has a native checkbox');
  }
  assert.match(src('src/features/team/Composer.jsx'), /className="p-5/, 'the composer body has padding inside the Modal');
});

test('broadcasts are wired into the shell', () => {
  const d = src('src/OpsDashboard.jsx'); const n = src('src/features/shell/navigation.jsx'); const r = src('src/lib/routes.js');
  for (const x of ['useTeam(toastApi)', '<TeamButton', '<ImportantBanner', '<Composer', "selectedId === 'broadcasts'", "r.type === 'tell'", "id: 'tell'"]) assert.ok(d.includes(x), x);
  assert.ok(n.includes("['broadcasts', 'Broadcasts") && n.includes("['team', 'Team'"), 'palette page + bell Team list');
  assert.ok(r.includes("broadcasts: '/broadcasts'"), 'route');
});

test('the top bar refresh is the plain round arrow (Batch 80 fix), not the logo', () => {
  const d = src('src/OpsDashboard.jsx');
  assert.match(d, /aria-label="Refresh now"[^\n]*<RefreshCw /);
  assert.ok(!/RefreshMark/.test(d));
});
