'use strict';
// EMAIL-REPLY: main.js wiring. The [Send] button's IPC (email:send-reply) refuses a forged or stale
// draft id and sends nothing with no draft pending; a typed "send it" mid-chat (ai:send with history)
// approves only the pending draft. Gmail is a fake (email-draft.configure after boot).

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');

const EMAIL = { id: 'msgA1234567', threadId: 'thrA1234567', subject: 'Lab booking', from_name: 'Karim Ahmed',
  from_email: 'karim@daffodilvarsity.edu.bd', message_id: '<k1@mail.gmail.com>', text: 'Can I book the lab on Monday?' };

describe('EMAIL-REPLY: IPC + ai:send', () => {
  let draft;
  const sent = [];
  before(async () => {
    await h.bootMain();
    draft = h.src('modules/email/email-draft');
    draft.configure({ sendReply: async (p) => { sent.push(p); return { id: 'x' }; }, loadEmail: async () => EMAIL });
  });

  test('preload exposes the reply IPCs', () => {
    const pre = require('fs').readFileSync(require('path').join(h.ROOT, 'src/main/preload.js'), 'utf8');
    assert.match(pre, /sendReply:\s*\(draftId\) => ipcRenderer\.invoke\('email:send-reply', draftId\)/);
    assert.match(pre, /discardReply:\s*\(draftId\) => ipcRenderer\.invoke\('email:discard-reply', draftId\)/);
  });

  test('no pending draft: the Send IPC sends nothing', async () => {
    const r = await h.invoke('email:send-reply', 'anything');
    assert.equal(r.ok, false);
    assert.equal(sent.length, 0);
  });

  test('forged id refused, current id sends once', async () => {
    const first = draft.startDraft(EMAIL).draftId;
    draft.setBody('Dear Karim,\n\nYes, Monday is fine.\n\nBest regards,');
    const id = draft.pending().draftId;
    assert.equal((await h.invoke('email:send-reply', first)).ok, false, 'the id before the last change is stale');
    assert.equal((await h.invoke('email:send-reply', 'forged0000')).ok, false);
    assert.equal((await h.invoke('email:send-reply', { draftId: id })).ok, false, 'only a string id');
    assert.equal(sent.length, 0);
    const r = await h.invoke('email:send-reply', id);
    assert.equal(r.ok, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'Karim Ahmed <karim@daffodilvarsity.edu.bd>');
    assert.equal(sent[0].subject, 'Re: Lab booking');
    assert.equal((await h.invoke('email:send-reply', id)).ok, false);
    assert.equal(sent.length, 1);
  });

  test('typed "send it" mid-chat approves the pending draft; with none pending it never sends', async () => {
    sent.length = 0;
    draft.startDraft(EMAIL);
    draft.setBody('Dear Karim,\n\nYes.\n\nBest regards,');
    const r = await h.invoke('ai:send', { message: 'send it', context: {}, options: { model: 'ollama', history: [{ role: 'assistant', content: 'draft' }] } });
    assert.equal(r.ok, true);
    assert.equal(r.intent, 'EMAIL_REPLY_FOLLOWUP');
    assert.match(r.text, /Sent your reply/);
    assert.equal(sent.length, 1);
    assert.equal(draft.followUpIntent('send it'), null);
  });

  test('discard IPC drops the draft', async () => {
    draft.startDraft(EMAIL);
    const id = draft.setBody('x').draftId;
    assert.equal((await h.invoke('email:discard-reply', 'nope')).ok, false);
    assert.equal((await h.invoke('email:discard-reply', id)).ok, true);
    assert.equal(draft.pending(), null);
  });
});
