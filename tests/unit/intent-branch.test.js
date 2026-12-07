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
  test('mid-conversation: a rule hit ai:send answers as chat has no intent, its words pick the branch', async () => {
    await h.bootMain();
    const first = await h.invoke('ai:peek-intent', 'map my CLOs to Bloom verbs for ICE301', {});
    assert.deepEqual([first.branch, first.intent], ['blooms', 'BLOOM_CLO_MAP']);
    const r = await h.invoke('ai:peek-intent', 'map my CLOs to Bloom verbs for ICE301', { midChat: true });
    assert.deepEqual([r.branch, r.intent], ['blooms', null]);
    const e = await h.invoke('ai:peek-intent', 'any new emails?', { midChat: true });   // EMAIL_FETCH is not routed mid-chat
    assert.deepEqual([e.branch, e.intent], ['email', null]);
    const v = await h.invoke('ai:peek-intent', 'what are my reminders', { midChat: true });
    assert.deepEqual([v.branch, v.intent], ['schedule', 'REMINDER_LIST']);
    const c = await h.invoke('ai:peek-intent', 'tell me a joke', { midChat: true });
    assert.equal(c.branch, 'chat');
  });
  // DASH-UI4 (Shad, live): "which emails need a reply today" lit Chat & Voice. The rules have no intent
  // for most natural phrasings (the model classifies them later) and mid-chat most are answered as chat,
  // so the peek falls back to the message's words. Checked first message AND mid-chat.
  const PHRASES = {
    email: ['which emails need a reply today', 'any new emails?', 'show my emails', 'emails from today', 'check my email',
      'do I have any unread mail', 'what did the dean email me', 'summarise my inbox', 'any important emails',
      'draft a reply to the last email', 'did anyone email me about the exam', 'read my latest email'],
    vault: ['find todo.txt', 'open todo.txt from the vault', 'what notes do I have', 'show my saved links', 'search my vault for exam',
      'find my exam notes', 'save a note: buy chalk', 'what is my wifi password', 'list my vault files', 'delete the todo note from my vault'],
    schedule: ['remind me to call the dean at 5pm', 'what classes do I have today', 'my schedule tomorrow', 'what are my reminders',
      'cancel my 5pm reminder', 'when is my next class', 'any classes on Sunday', 'covered sampling theorem in ICE301 today',
      'set a reminder for the meeting tomorrow', 'what do I teach on Monday'],
    shadsync: ['which CLO is weakest', 'which CLO is weakest in ICE301', 'show CLO attainment for ICE301', 'how did students do in CT1',
      'PO attainment for ICE301', 'which students are failing', 'average marks in ICE301', 'attendance of ICE301 students',
      'is CLO2 attained', 'which students are at risk'],
    chat: ['hi', 'what is entropy', 'tell me a joke', 'explain photosynthesis', 'how are you', 'thanks', 'what is a PO box'],
  };
  for (const [want, list] of Object.entries(PHRASES)) {
    test(`${want}: ${list.length} natural phrasings, first message and mid-chat`, async () => {
      await h.bootMain();
      for (const m of list) {
        for (const midChat of [false, true]) {
          const r = await h.invoke('ai:peek-intent', m, { midChat });
          assert.equal(r.branch, want, `"${m}" (midChat ${midChat})`);
        }
      }
    });
  }
  test('reply fallback: a chat answer about email flashes Email', () => {
    assert.equal(ib.intentToBranch('GENERAL_CHAT', 'which emails need a reply today'), 'email');
    assert.equal(ib.intentToBranch('GENERAL_CHAT', 'hello'), 'chat');
  });
  test('never throws on bad input', async () => {
    await h.bootMain();
    for (const m of [undefined, null, '', 42, 'x'.repeat(1000)]) {
      const r = await h.invoke('ai:peek-intent', m);
      assert.equal(r.branch, 'chat');
    }
  });
});

describe('DASH-UI6: tips/advice asks light no screen', () => {
  test('tips and advice phrasings are general chat, not Schedule or ShadSync', () => {
    for (const m of ['tips for a good lecture', 'give me tips on teaching', 'any tips for my class?', 'advice on grading marks', 'Advice for a first lecture']) {
      assert.equal(ib.topicBranch(m), null, m);
    }
  });
  test('ordinary topic words still light their screen', () => {
    assert.equal(ib.topicBranch('what is my lecture schedule today'), 'schedule');
    assert.equal(ib.topicBranch('show CLO attainment'), 'shadsync');
  });
});
