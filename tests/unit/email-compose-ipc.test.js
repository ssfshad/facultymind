'use strict';
// EMAIL-P4/P5 through main.js (booted on the fake Electron): the drafting phrases reach a draft card through
// ai:send, also mid-conversation (the email branch takes EMAIL_SEND / EMAIL_REPLY before the chat model).
// Gmail is a fake (email-draft.configure after boot); the model is a stub on model-router.send.
// Every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const DEAN = { id: 'msgDean0001', threadId: 'thrDean0001', subject: 'Lab budget for spring', from_name: 'Dean, Faculty of Engineering',
  from_email: 'dean.fe@daffodilvarsity.edu.bd', message_id: '<dean1@mail.example>', references: '', reply_to: '', to: 'teacher@daffodilvarsity.edu.bd',
  text: 'Please send the lab budget by Thursday.', received_at: '2026-12-24T09:00:00Z' };
const REGISTRAR = { ...DEAN, id: 'msgRegi0001', threadId: 'thrRegi0001', subject: 'Transcript requests', from_name: 'Office of the Registrar',
  from_email: 'registrar@daffodilvarsity.edu.bd', message_id: '<reg1@mail.example>', text: 'Can you confirm the transcript list?' };
const HISTORY = [{ role: 'user', content: 'what is my schedule today' }, { role: 'assistant', content: 'You have ICE301 at 10:00.' }];

describe('EMAIL-P4: the drafting phrases through ai:send', () => {
  let draft, aiRouter, modelCalls, realSend;
  const sent = [];
  before(async () => {
    await h.bootMain();
    draft = h.src('modules/email/email-draft');
    aiRouter = h.src('modules/ai/model-router');
    realSend = aiRouter.send;
  });
  beforeEach(() => {
    draft.reset();
    sent.length = 0;
    modelCalls = [];
    draft.configure({
      loadEmail: async (id) => [DEAN, REGISTRAR].find(e => e.id === id) || null,
      sendReply: async (p) => { sent.push(p); return { id: 'x' }; },
      recentEmails: () => [DEAN, REGISTRAR],
    });
    aiRouter.send = async (message, context, options) => { modelCalls.push({ message, options }); return { text: 'Dear colleague,\n\nNoted, thank you.\n\nBest regards,' }; };
  });
  const send = (message, history) => h.invoke('ai:send', { message, context: {}, options: { model: 'ollama', ...(history ? { history } : {}) } });
  const cardOf = (r) => {
    assert.equal(r.ok, true, r.error);
    assert.doesNotMatch(r.text, /Email generator/);
    const b = (r.data && r.data.buttons || []).find(x => /^email:send:/.test(x.action));
    assert.ok(b, `no Send button in: ${r.text}`);
    assert.equal(b.action, `email:send:${draft.pending().draftId}`);
    return b;
  };

  test('mid-conversation "draft an email to the dean about the lab budget" -> a card, not the chat model', async () => {
    const r = await send('draft an email to the dean about the lab budget', HISTORY);
    assert.equal(r.intent, 'EMAIL_SEND');
    assert.equal(r.branch, 'email');
    cardOf(r);
    assert.match(r.text, /Not sent yet/);
    assert.equal(modelCalls.length, 1, 'only the writer ran (no chat turn)');
    assert.match(modelCalls[0].options.systemPrompt, /You write emails for a university teacher/);
    assert.equal(sent.length, 0);
  });

  test('mid-conversation "reply to the registrar saying yes" -> a reply card in the registrar\'s thread', async () => {
    const r = await send('reply to the registrar saying yes', HISTORY);
    assert.equal(r.intent, 'EMAIL_REPLY');
    cardOf(r);
    assert.equal(draft.pending().threadId, REGISTRAR.threadId);
    assert.match(modelCalls[0].message, /What the teacher wants to say: yes/);
  });

  test('first message too, and the Send button sends exactly that draft', async () => {
    const r = await send('compose a mail to the registrar asking for the transcript');
    const b = cardOf(r);
    const s = await h.invoke('email:send-reply', b.action.replace('email:send:', ''));
    assert.equal(s.ok, true, s.error);
    assert.equal(sent.length, 1);
    assert.match(sent[0].to, /registrar@daffodilvarsity\.edu\.bd/);
    assert.equal(sent[0].threadId, null, 'a new email, not a reply');
  });

  test('EMAIL-P5: the edit box through email:update-draft — the old id is refused, the new id sends the new text', async () => {
    const pre = require('fs').readFileSync(require('path').join(h.ROOT, 'src/main/preload.js'), 'utf8');
    assert.match(pre, /updateDraft:\s*\(draftId, text\) => ipcRenderer\.invoke\('email:update-draft', draftId, text\)/);
    const r = await send('reply to the registrar saying yes', HISTORY);
    const oldId = cardOf(r).action.replace('email:send:', '');
    const read = await h.invoke('email:update-draft', oldId);
    assert.equal(read.ok, true);
    assert.match(read.body, /Noted, thank you/);
    const upd = await h.invoke('email:update-draft', oldId, 'Dear Registrar,\n\nYes, the list is correct.\n\nBest regards,');
    assert.equal(upd.ok, true, upd.error);
    assert.notEqual(upd.draftId, oldId);
    assert.match(upd.text, /Yes, the list is correct/);
    assert.equal(upd.buttons[0].action, `email:send:${upd.draftId}`);
    const stale = await h.invoke('email:send-reply', oldId);
    assert.equal(stale.ok, false, 'the card shown before the edit can no longer send');
    assert.equal(sent.length, 0);
    assert.equal((await h.invoke('email:update-draft', oldId, 'again')).ok, false, 'nor be edited');
    assert.equal((await h.invoke('email:update-draft', 'forged0000', 'x')).ok, false);
    const ok = await h.invoke('email:send-reply', upd.draftId);
    assert.equal(ok.ok, true, ok.error);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, 'Dear Registrar,\n\nYes, the list is correct.\n\nBest regards,');
  });

  test('EMAIL-P9: rule sentences through ai:send call no model (the intent by rules, the rule by code)', async () => {
    const sources = [];
    const realClassify = aiRouter.classifyIntent;
    aiRouter.classifyIntent = async (m, o) => { const r = await realClassify(m, o); sources.push(r.source); return r; };
    try {
      for (const s of ['today only show me emails from Rahim', 'make the dean a VIP', 'what are my email rules', 'clear my email rules']) {
        const r = await send(s);
        assert.equal(r.ok, true, r.error);
        assert.equal(r.intent, 'EMAIL_RULE', s);
        assert.doesNotMatch(r.text, /couldn't understand|could not be read/, s);
      }
    } finally { aiRouter.classifyIntent = realClassify; }
    assert.deepEqual(sources, ['rule', 'rule', 'rule', 'rule'], 'classified by the rules, not by a model');
    assert.equal(modelCalls.length, 0, 'no model call at all');
  });

  test('cleanup: the model stub is removed', () => { aiRouter.send = realSend; assert.equal(aiRouter.send, realSend); });
});
