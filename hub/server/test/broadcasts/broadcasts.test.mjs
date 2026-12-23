// Unit tests for lib/broadcasts.js (Batch 80): mentions, who it reaches, checks, page access, the Chat card.
// Run: node --test test/broadcasts/broadcasts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatCardFor, cleanView, mentionsIn, resolveRecipients, slug, validateBroadcast, validateReply, validateTemplate, viewAccess, withoutMentions } from '../../lib/broadcasts.js';

const USERS = [{ name: 'axar', email: 'axar@example.test', status: 'ACTIVE' }, { name: 'ravi', email: 'Ravi@Example.test', status: 'ACTIVE' },
  { name: 'priya', email: 'priya@example.test', status: 'ACTIVE' }, { name: 'old', email: 'old@example.test', status: 'DISABLED' }, { name: 'ops', email: null, status: 'ACTIVE' }];
const GROUPS = [{ name: 'PROD DBAs', members: [{ member_type: 'EMAIL', email: 'ravi@example.test' }, { member_type: 'EMAIL', email: 'axar@example.test' },
  { member_type: 'EMAIL', email: 'outsider@example.test' }, { member_type: 'DEST', dest_id: 5 }] }, { name: 'ops', members: [{ member_type: 'EMAIL', email: 'priya@example.test' }] }];
const ctx = { users: USERS, groups: GROUPS, sender: 'axar', environments: ['DEV', 'PROD'] };

test('mentions: once each, lower case, not e-mail addresses, sentence ends trimmed', () => {
  assert.deepEqual(mentionsIn('@Ravi please check, cc @prod-dbas. Mail a@b.com or @ravi again @x-'), ['ravi', 'prod-dbas', 'x']);
  assert.deepEqual(mentionsIn(''), []); assert.deepEqual(mentionsIn(null), []);
  assert.equal(withoutMentions('@ravi  @all '), ''); assert.equal(withoutMentions('@ravi look'), 'look');
  assert.equal(slug('PROD DBAs'), 'prod-dbas'); assert.equal(slug('  Night / shift '), 'night-shift');
});

test('who it reaches: users by name, groups by e-mail, @all = active users; never the sender; a user beats a group of the same name', () => {
  const g = resolveRecipients(['prod-dbas'], USERS, GROUPS, 'axar');
  assert.deepEqual(g.people, ['ravi']); assert.deepEqual(g.chatDests, [5]); assert.equal(g.targets[0].count, 1); assert.equal(g.targets[0].chat, 1);
  assert.deepEqual(resolveRecipients(['all'], USERS, GROUPS, 'axar').people, ['ops', 'priya', 'ravi']);
  const ops = resolveRecipients(['ops'], USERS, GROUPS, 'axar'); assert.equal(ops.targets[0].type, 'user'); assert.deepEqual(ops.people, ['ops']);
  assert.deepEqual(resolveRecipients(['old', 'nobody'], USERS, GROUPS, 'axar').unknown, ['old', 'nobody']);   // disabled users are not offered
  assert.deepEqual(resolveRecipients(['axar'], USERS, GROUPS, 'axar').people, []);
});

test('checking a broadcast before it goes', () => {
  assert.match(validateBroadcast({ body: '@ravi' }, ctx).error, /Write the message/);
  assert.match(validateBroadcast({ body: 'hello' }, ctx).error, /Say who gets it/);
  assert.match(validateBroadcast({ body: 'hello @bob' }, ctx).error, /Nobody is called @bob/);
  assert.match(validateBroadcast({ body: 'hello @axar' }, ctx).error, /only you/);
  assert.match(validateBroadcast({ body: '@ravi password=Tiger123' }, ctx).error, /password/);
  assert.match(validateBroadcast({ body: '@ravi ' + 'x'.repeat(2001) }, ctx).error, /too long/);
  assert.match(validateBroadcast({ body: '@ravi hi', level: 'LOUD' }, ctx).error, /Info or Important/);
  const ok = validateBroadcast({ body: ' @prod-dbas @ravi  FRA on PRODCDB at 91% — please look\r\n', level: 'important', reply_needed: 1, gchat: true,
    view: { id: 'db-12', label: 'PRODCDB › Backups', entity_type: 'DATABASE', entity_id: '12', environment: 'PROD', path: '/db/12/backups', extra: 'dropped' } }, ctx);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.level, 'IMPORTANT'); assert.equal(ok.value.reply_needed, true); assert.equal(ok.value.gchat, true);
  assert.equal(ok.value.rcpt_spec, '@prod-dbas @ravi'); assert.deepEqual(ok.value.recipients.people, ['ravi']);
  assert.deepEqual(ok.value.view, { id: 'db-12', label: 'PRODCDB › Backups', entity_type: 'DATABASE', entity_id: 12, environment: 'PROD', path: '/db/12/backups' });
  assert.equal(validateBroadcast({ body: '@ravi hi', gchat: true }, ctx).value.gchat, false);   // no Chat space among the recipients
  assert.equal(validateBroadcast({ body: '@ravi hi', view: { id: 'x', path: 'javascript:alert(1)' } }, ctx).value.view.path, null);
});

test('replies and templates', () => {
  assert.equal(validateReply('  done, 50 GB added ').value, 'done, 50 GB added');
  assert.equal(validateReply('').ok, false); assert.equal(validateReply('x'.repeat(501)).ok, false);
  assert.equal(validateReply('password=hunter2').ok, false);
  const t = validateTemplate({ name: ' Change window ', body: 'Planned work on <what>.', rcpt_spec: 'tell @prod-dbas and @All', level: 'important', gchat: 1 });
  assert.deepEqual(t.value, { name: 'Change window', body: 'Planned work on <what>.', rcpt_spec: '@prod-dbas @all', level: 'IMPORTANT', reply_needed: false, gchat: true, sort_no: 100 });
  assert.equal(validateTemplate({ name: '', body: 'x' }).ok, false);
  assert.equal(validateTemplate({ name: 'x', body: '$ sqlplus system/manager@db01:1521/ORCL' }).ok, false);
});

test('the link says "no access" outside the person\'s environments; the page still checks for itself', () => {
  const v = cleanView({ id: 'db-1', entity_type: 'DATABASE', entity_id: 1, environment: 'PROD' }, ['PROD']);
  assert.equal(viewAccess(v, { envs: ['DEV'] }), false); assert.equal(viewAccess(v, { envs: ['ALL'] }), true); assert.equal(viewAccess(v, { envs: ['PROD'] }), true);
  assert.equal(viewAccess(cleanView({ id: 'alerts' }, []), { envs: [] }), true);
  assert.equal(cleanView({ id: 'db-1', entity_type: 'TABLE', environment: 'PROD' }, ['PROD']).environment, null);
  assert.equal(cleanView(null), null); assert.equal(cleanView({ label: 'no id' }), null);
});

test('the Chat card: escaped text, the page, a reply note, and only DBOps\' own link', () => {
  const card = chatCardFor({ body: 'Disk <90%> & rising\nplease look', level: 'IMPORTANT', reply_needed: true, view: { label: 'srv07 › Disks', path: '/servers/7' } }, 'axar', 'https://dbops.example.test:8443/');
  assert.equal(card.text, '[IMPORTANT] Message from axar');
  const w = card.cardsV2[0].card.sections[0].widgets;
  assert.equal(w[0].textParagraph.text, 'Disk &lt;90%&gt; &amp; rising<br>please look');
  assert.equal(w[1].decoratedText.text, 'srv07 › Disks'); assert.match(w[2].textParagraph.text, /reply is asked/);
  assert.equal(w[3].buttonList.buttons[0].onClick.openLink.url, 'https://dbops.example.test:8443/servers/7');
  assert.equal(chatCardFor({ body: 'hi', level: 'INFO' }, 'axar', null).cardsV2[0].card.sections[0].widgets.length, 1);
});
