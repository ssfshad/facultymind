'use strict';
// DASH-UI2 (2026-12-07): which brain branch lights up while DASH works.
// The demo phrases go through the real rules (classifyByRules), so a phrase that only the
// model can classify (null here) shows up as a failure instead of a wrong light at the demo.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const ib = h.src('modules/ai/intent-branch');
const rules = h.src('modules/ai/intent-rules');

function peek(msg) {
  const hit = rules.classifyByRules(msg);
  return ib.intentToBranch(hit && hit.intent, msg);
}

describe('intentToBranch: intent → branch', () => {
  for (const [intent, msg, want] of [
    ['VAULT_SEARCH', '', 'vault'], ['VAULT_SAVE', '', 'vault'], ['VAULT_DELETE', '', 'vault'],
    ['EMAIL_FETCH', '', 'email'], ['EMAIL_DRAFT', '', 'email'], ['EMAIL_RULE', '', 'email'],
    ['SHADSYNC_QUERY', '', 'shadsync'], ['SHADSYNC_UPDATE', '', 'shadsync'],
    ['BLOOM_GENERATE', '', 'blooms'], ['BLOOM_CLO_MAP', '', 'blooms'],
    ['SYLLABUS', '', 'syllabus'],
    ['REMINDER_SET', '', 'schedule'], ['REMINDER_LIST', '', 'schedule'], ['REMINDER_CANCEL', '', 'schedule'],
    ['SCHEDULE_QUERY', '', 'schedule'], ['LESSON_LOG', '', 'schedule'],
    ['DATA_ADD', 'add a class ICE301 on Sunday at 10am', 'schedule'],
    ['DATA_DELETE', 'delete my Monday class', 'schedule'],
    ['DATA_ADD', 'add student Rahim to ICE301', 'shadsync'],
    ['DATA_EDIT', 'rename course ICE301', 'shadsync'],
    ['GENERAL_CHAT', 'hello', 'chat'], ['GENERAL_CHAT', 'check my syllabus for ICE301', 'syllabus'],
    ['PORTAL_OPEN', '', 'chat'], ['MODEL_SWITCH', '', 'chat'],
    [null, '', 'chat'], [undefined, 'what is entropy', 'chat'], ['SOMETHING_NEW', '', 'chat'],
  ]) {
    test(`${intent} "${msg}" → ${want}`, () => assert.equal(ib.intentToBranch(intent, msg), want));
  }
});

describe('branchLabel', () => {
  test('per branch', () => {
    assert.equal(ib.branchLabel('vault'), 'Searching your vault…');
    assert.equal(ib.branchLabel('shadsync'), 'Checking ShadSync…');
    assert.equal(ib.branchLabel('chat'), 'Thinking…');
    assert.equal(ib.branchLabel('nonsense'), 'Thinking…');
    for (const b of ib.BRANCHES) assert.ok(ib.branchLabel(b), b);
  });
  test('exact labels for some intents', () => {
    assert.equal(ib.branchLabel('vault', 'VAULT_SAVE'), 'Saving to your vault…');
    assert.equal(ib.branchLabel('schedule', 'REMINDER_SET'), 'Setting your reminder…');
    assert.equal(ib.branchLabel('chat', 'VAULT_SAVE'), 'Thinking…');   // label never contradicts the branch
  });
});

describe('demo phrases light the right branch from the rules alone (no model)', () => {
  for (const [msg, want] of [
    ['find todo.txt in my vault', 'vault'],
    ['open todo.txt from the vault', 'vault'],
    ['save a note called Exam duty: room 405 at 9am', 'vault'],
    ['which CLO is weakest in ICE301', 'shadsync'],
    ['remind me to submit CT marks tomorrow at 5pm', 'schedule'],
    ['what are my reminders', 'schedule'],
    ['covered sampling theorem in ICE301 today', 'schedule'],
    ['check my email', 'email'],
    ['hi', 'chat'],
  ]) {
    test(`"${msg}" → ${want}`, () => assert.equal(peek(msg), want));
  }
});

describe('ai:peek-intent IPC', () => {
  test('first message: rules decide the branch, with a label', async () => {
    await h.bootMain();
    const r = await h.invoke('ai:peek-intent', 'open todo.txt from the vault', {});
    assert.deepEqual(r, { branch: 'vault', label: 'Searching your vault…', intent: 'VAULT_SEARCH' });
  });
  test('mid-conversation: a rule hit ai:send would not route is plain chat', async () => {
    await h.bootMain();
    const first = await h.invoke('ai:peek-intent', 'map my CLOs to Bloom verbs for ICE301', {});
    assert.equal(first.branch, 'blooms');
    const r = await h.invoke('ai:peek-intent', 'map my CLOs to Bloom verbs for ICE301', { midChat: true });
    assert.equal(r.branch, 'chat');
    const v = await h.invoke('ai:peek-intent', 'what are my reminders', { midChat: true });
    assert.equal(v.branch, 'schedule');
  });
  test('never throws on bad input', async () => {
    await h.bootMain();
    for (const m of [undefined, null, '', 42, 'x'.repeat(1000)]) {
      const r = await h.invoke('ai:peek-intent', m);
      assert.equal(r.branch, 'chat');
    }
  });
});
