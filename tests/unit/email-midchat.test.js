'use strict';
// EMAIL-MIDCHAT through main.js (booted on the fake Electron): in the middle of a conversation an email rule
// sentence and a drafting ask with no recipient reach their handlers (main.js midChatCommand), not the chat model.
// A drafting ask about the conversation itself stays with the chat model, which has the history.
// Gmail is a fake (email-draft.configure after boot); the model is a stub on model-router.send.
// Every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

const HISTORY = [{ role: 'user', content: 'what is my schedule today' }, { role: 'assistant', content: 'You have ICE301 at 10:00.' }];

describe('EMAIL-MIDCHAT: email commands in the middle of a conversation', () => {
  let draft, aiRouter, realSend, modelCalls;
  before(async () => {
    await h.bootMain();
    draft = h.src('modules/email/email-draft');
    aiRouter = h.src('modules/ai/model-router');
    realSend = aiRouter.send;
  });
  after(() => { aiRouter.send = realSend; });
  beforeEach(() => {
    draft.reset();
    modelCalls = [];
    draft.configure({ loadEmail: async () => null, sendReply: async () => { throw new Error('nothing may be sent'); }, recentEmails: () => [] });
    aiRouter.send = async (message, context, options) => { modelCalls.push({ message, options }); return { text: 'CHAT MODEL ANSWER', model: 'claude-login' }; };
  });
  const send = (message) => h.invoke('ai:send', { message, context: {}, options: { model: 'ollama', history: HISTORY } });

  test('"only show me emails from Rahim" sets the rule, with no model call; "clear my email rules" too', async () => {
    const r = await send('only show me emails from Rahim');
    assert.equal(r.ok, true, r.error);
    assert.equal(r.intent, 'EMAIL_RULE');
    assert.doesNotMatch(r.text, /CHAT MODEL ANSWER|couldn't understand|could not be read/);
    assert.equal(modelCalls.length, 0, 'the chat model was not asked');
    const c = await send('clear my email rules');
    assert.equal(c.intent, 'EMAIL_RULE');
    assert.equal(modelCalls.length, 0);
  });

  test('"make the dean a VIP" and "what are my email rules" mid-chat reach the rule handler', async () => {
    for (const s of ['make the dean a VIP', 'what are my email rules']) {
      const r = await send(s);
      assert.equal(r.intent, 'EMAIL_RULE', s);
      assert.doesNotMatch(r.text, /CHAT MODEL ANSWER/, s);
    }
    assert.equal(modelCalls.length, 0);
    await send('clear my email rules');
  });

  test('"draft an email about the exam schedule" asks who it goes to (the draft handler, not the chat model)', async () => {
    const r = await send('draft an email about the exam schedule');
    assert.equal(r.ok, true, r.error);
    assert.equal(r.intent, 'EMAIL_DRAFT');
    assert.match(r.text, /^Who should the email about "the exam schedule" go to\?/);
    assert.equal(modelCalls.length, 0);
    const w = await send('help me write a mail');
    assert.equal(w.intent, 'EMAIL_DRAFT');
    assert.match(w.text, /^Who should the email go to/);
    assert.equal(modelCalls.length, 0);
  });

  test('"draft an email about this week\'s lab" is not a pointer back at the chat', async () => {
    const r = await send("draft an email about this week's lab");
    assert.equal(r.intent, 'EMAIL_DRAFT');
    assert.equal(modelCalls.length, 0);
  });

  test('a drafting ask about the conversation itself stays with the chat model', async () => {
    for (const s of ['draft an email about this', 'now write that as an email', 'can you draft an email summarising what we discussed']) {
      modelCalls.length = 0;
      const r = await send(s);
      assert.equal(r.intent, 'GENERAL_CHAT', s);
      assert.equal(r.text, 'CHAT MODEL ANSWER', s);
      assert.equal(modelCalls.length, 1, s);
      assert.equal(modelCalls[0].options.history.length, HISTORY.length, 'the chat model got the history');
    }
  });

  test('a sentence about email in passing stays chat ("I usually ignore emails from the library")', async () => {
    const r = await send('I usually ignore emails from the library');
    assert.equal(r.intent, 'GENERAL_CHAT');
    assert.equal(r.text, 'CHAT MODEL ANSWER');
  });

  test('ai:peek-intent shows the same branch mid-chat', async () => {
    const rule = await h.invoke('ai:peek-intent', 'only show me emails from Rahim', { midChat: true });
    assert.equal(rule.intent, 'EMAIL_RULE');
    const dr = await h.invoke('ai:peek-intent', 'draft an email about the exam schedule', { midChat: true });
    assert.equal(dr.intent, 'EMAIL_DRAFT');
    const back = await h.invoke('ai:peek-intent', 'draft an email about this', { midChat: true });
    assert.equal(back.intent, null);
  });
});
