// Unit tests for lib/runbooks.js and the runbook in outside messages (Batch 79). Run: node --test test/alerts/runbooks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNBOOK_KINDS, STARTERS, kindsByCategory, kindLabel, looksSecret, validateRunbook, validateFix, runbookBlocks, runbookSteps, pickRunbook, draftFromFix } from '../../lib/runbooks.js';
import { KIND_FAMILY } from '../../lib/alertPlan.js';
import { categoryOf, emailFor, chatFor, webhookFor, sampleEvent, runbookOf } from '../../lib/notifyMessage.js';

const ENVS = ['RND', 'DEV', 'TEST', 'PROD'];

test('every alert kind DBOps raises can have a runbook, grouped by category', () => {
  const kinds = new Set(RUNBOOK_KINDS.map(([k]) => k));
  for (const k of Object.keys(KIND_FAMILY)) assert.ok(kinds.has(k), 'missing runbook kind ' + k);
  for (const k of ['outage_review', 'ora_error', 'two_primaries', 'unregistered']) assert.ok(kinds.has(k), k);
  const groups = kindsByCategory();
  assert.equal(groups.reduce((n, g) => n + g.kinds.length, 0), RUNBOOK_KINDS.length);
  for (const g of groups) for (const k of g.kinds) assert.equal(categoryOf(k.kind), g.category);
  assert.equal(kindLabel('forecast'), 'Will fill up soon (forecast)'); assert.equal(kindLabel('made_up'), 'made up');
});

test('starters: known kinds, readable steps, nothing that looks secret', () => {
  for (const [k, s] of Object.entries(STARTERS)) {
    assert.ok(RUNBOOK_KINDS.some(([x]) => x === k), k);
    assert.equal(looksSecret(s.body), false, k);
    const steps = runbookBlocks(s.body).filter((b) => b.type === 'step');
    assert.ok(steps.length >= 2, k + ' has steps');
    assert.match(steps[steps.length - 1].text, /What fixed it\?/, k + ' ends by asking for the fix');
    assert.equal(validateRunbook({ kind: k, title: s.title, body: s.body }, ENVS).ok, true, k);
  }
});

test('the four marks: heading, steps with commands, caution, paragraph', () => {
  const b = runbookBlocks('# Disk full\nFirst look around.\n1. Find the big files\n$ du -xh /u01 | sort -h | tail\n  (as oracle)\n2) Clean up\n! Never rm in $ORACLE_HOME\n$ df -h\n- Tell the team');
  assert.deepEqual(b.map((x) => x.type), ['heading', 'text', 'step', 'step', 'caution', 'code', 'step']);
  assert.deepEqual(b[2], { type: 'step', n: 1, text: 'Find the big files (as oracle)', code: ['du -xh /u01 | sort -h | tail'] });
  assert.equal(b[3].n, 2); assert.equal(b[6].n, 3); assert.deepEqual(b[5].lines, ['df -h']);
  assert.deepEqual(runbookSteps('1. a\n2. b\n3. c', 2), ['1. a', '2. b']);
  assert.deepEqual(runbookBlocks(''), []);
});

test('saving a runbook: kind, environment, length, and no secrets (placeholders are fine)', () => {
  const ok = validateRunbook({ kind: 'tablespace', environment: 'prod', title: '', body: ' 1. Add a datafile \r\n' }, ENVS);
  assert.deepEqual(ok.value, { kind: 'tablespace', environment: 'PROD', title: 'Tablespace full', body: '1. Add a datafile' });
  assert.equal(validateRunbook({ kind: 'tablespace', environment: '', body: 'x' }, ENVS).value.environment, null);
  assert.match(validateRunbook({ kind: 'nope', body: 'x' }, ENVS).errors[0], /choose an alert kind/);
  assert.match(validateRunbook({ kind: 'fra', environment: 'QA', body: 'x' }, ENVS).errors[0], /unknown environment: QA/);
  assert.match(validateRunbook({ kind: 'fra', body: '' }, ENVS).errors[0], /at least one step/);
  assert.match(validateRunbook({ kind: 'fra', body: 'x'.repeat(8001) }, ENVS).errors[0], /too long/);
  for (const bad of ['1. connect password=Tiger123', '$ sqlplus system/manager@db01:1521/ORCL', '$ ALTER USER app IDENTIFIED BY Secret1;',
    'post to https://chat.googleapis.com/v1/spaces/AAA/messages?key=abc&token=def', 'token: abcdef123']) {
    assert.match(validateRunbook({ kind: 'fra', body: bad }, ENVS).errors[0], /looks like a password/, bad);
  }
  assert.equal(validateRunbook({ kind: 'db_account', body: '1. Reset it\n$ ALTER USER dbops_mon IDENTIFIED BY <new password>;' }, ENVS).ok, true);
});

test('what fixed it: words required, script optional, no secrets', () => {
  assert.deepEqual(validateFix({ text: '  added  a 10G datafile ', script: '$ ALTER TABLESPACE users ADD DATAFILE SIZE 10G;\r\n' }),
    { ok: true, text: 'added a 10G datafile', script: '$ ALTER TABLESPACE users ADD DATAFILE SIZE 10G;' });
  assert.equal(validateFix({ text: 'restarted the agent' }).script, null);
  assert.match(validateFix({ text: 'ok' }).error, /a few words/);
  assert.match(validateFix({ text: 'x'.repeat(1001) }).error, /under 1000/);
  assert.match(validateFix({ text: 'fine', script: 'y'.repeat(4001) }).error, /too long/);
  assert.match(validateFix({ text: 'logged in with pwd=hunter22' }).error, /looks like a password/);
});

test('which runbook applies: its environment, else the general one, else the starter', () => {
  const rows = [{ kind: 'fra', environment: null, title: 'FRA (all)', body: '1. general' }, { kind: 'fra', environment: 'PROD', title: 'FRA (PROD)', body: '1. prod' }];
  assert.equal(pickRunbook(rows, 'fra', 'prod').title, 'FRA (PROD)'); assert.equal(pickRunbook(rows, 'fra', 'prod').for_env, 'PROD');
  assert.equal(pickRunbook(rows, 'fra', 'TEST').title, 'FRA (all)'); assert.equal(pickRunbook(rows, 'fra', null).starter, false);
  const st = pickRunbook(rows, 'tablespace', 'PROD'); assert.equal(st.starter, true); assert.equal(st.title, 'Tablespace full');
  assert.equal(pickRunbook(rows, 'two_primaries', 'PROD'), null);
  const d = draftFromFix({ text: 'Extended /u01 by 50 GB', script: 'lvextend -L+50G /dev/vg/u01\n$ xfs_growfs /u01' }, 'disk');
  assert.deepEqual(runbookBlocks(d).map((b) => b.type), ['heading', 'step', 'step']);
  assert.deepEqual(runbookBlocks(d)[1].code, ['lvextend -L+50G /dev/vg/u01', 'xfs_growfs /u01']);
});

test('outside messages carry the first steps (raise / worse / remind), never on a resolve or a group', () => {
  const rb = { title: 'Database down', starter: false, steps: ['1. Check the server answers', '2. Read the alert log', '3. Start it'] };
  const now = new Date('2026-12-05T10:00:00Z');
  const ctx = { base: 'https://dbops.example', now, runbook: rb };
  const raise = sampleEvent('raise', now);
  const m = emailFor(raise, ctx);
  assert.match(m.html, /First steps \(your team&#39;s runbook\)/); assert.match(m.html, />Read the alert log</); assert.match(m.html, /open it&nbsp;&#8594;/);
  assert.match(m.text, /First steps \(your team's runbook\):\n1\. Check the server answers\n2\. Read the alert log\n3\. Start it/);
  const chat = JSON.stringify(chatFor(raise, ctx)); assert.match(chat, /First steps/); assert.match(chat, /2\. Read the alert log/);
  assert.deepEqual(webhookFor(raise, ctx).runbook, { title: 'Database down', starter: false, steps: ['Check the server answers', 'Read the alert log', 'Start it'] });
  assert.match(emailFor(raise, { ...ctx, runbook: { ...rb, starter: true } }).text, /First steps \(DBOps starter\)/);
  for (const type of ['resolve', 'group', 'test']) {
    const ev = sampleEvent(type, now);
    assert.equal(runbookOf(ev, ctx), null, type);
    assert.doesNotMatch(emailFor(ev, ctx).html, /First steps/, type);
    assert.equal(webhookFor(ev, ctx).runbook, undefined, type);
  }
  assert.doesNotMatch(emailFor(raise, { base: 'https://dbops.example', now }).html, /First steps/, 'no runbook: as before');
  assert.equal(runbookOf(raise, { runbook: { steps: [] } }), null);
});
