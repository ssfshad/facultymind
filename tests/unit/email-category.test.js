'use strict';
/**
 * EMAIL-CAT (Shad, 2026-12-11 night): "not every Google email is an OTP — have it see the content".
 *  - the instant rule calls an email OTP only when it names a code AND shows one;
 *  - the model reads the body (fetched for the messages being categorised), capped per email;
 *  - the prompt says: decide from the content, not the sender; sign-in alerts are not OTP.
 */
const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const email = (id, extra = {}) => ({ id, subject: `Subject ${id}`, from_name: 'Someone', from_email: 'someone@example.com', snippet: '', labels: [], ...extra });

describe('instant category rule', () => {
  const N = h.src('modules/email/notifications');
  const q = (extra) => N.quickCategory(email('x', extra));

  test('a real code email is OTP at once', () => {
    assert.equal(q({ subject: 'Your Google verification code', snippet: 'Your verification code is 482910. Do not share it.', from_email: 'noreply@google.com' }), 'OTP');
    assert.equal(q({ subject: '482910 is your OTP for bKash', snippet: 'Use this OTP to log in.' }), 'OTP');
    assert.equal(q({ subject: 'Sign-in code', snippet: 'Your sign-in code: 294 812' }), 'OTP');
  });

  test('Google account notices are not OTP: no instant category, the model decides from the body', () => {
    assert.equal(q({ subject: 'Security alert', snippet: 'A new sign-in on Windows. We noticed a new sign-in to your Google Account.', from_email: 'no-reply@accounts.google.com' }), null);
    assert.equal(q({ subject: '2-Step Verification turned on', snippet: 'Your Google Account is now protected with 2-Step Verification.', from_email: 'no-reply@accounts.google.com' }), null);
    assert.equal(q({ subject: 'Your storage is almost full', snippet: 'You have used 14.9 GB of 15 GB.', from_email: 'no-reply@google.com' }), null);
    assert.equal(q({ subject: 'Password changed', snippet: 'The password for your account was changed.', from_email: 'account-security-noreply@accountprotection.microsoft.com' }), null);
  });

  test('the word "code" alone, with no digits, is not enough', () => {
    assert.equal(q({ subject: 'Verification code policy update', snippet: 'We are changing how verification codes are delivered next month.' }), null);
  });

  test('other instant rules are unchanged', () => {
    assert.equal(q({ subject: 'bKash transaction successful', snippet: 'You have sent Tk 500.' }), 'Payments');
    assert.equal(q({ subject: 'Re-sit request', snippet: 'Sir', from_email: 'rahim15-1234@s.diu.edu.bd' }), 'Students');
    assert.equal(q({ subject: 'Faculty meeting', snippet: 'Thursday', from_email: 'dean@daffodilvarsity.edu.bd' }), 'Work');
    assert.equal(q({ subject: 'Weekend sale', snippet: '50% off. Unsubscribe here.' }), 'Advertisement');
  });
});

describe('the model sees the body', () => {
  const C = h.src('modules/email/email-classifier');

  test('the prompt carries the body text, capped, and the triage rules about senders and sign-in alerts', async () => {
    const router = h.fakeAiRouter({ active: 'ollama', reply: JSON.stringify([{ id: 'a1', category: 'Personal', priority: 'LOW', summary: 'New sign-in notice' }]) });
    const long = 'We noticed a new sign-in to your Google Account on a Windows device. '.repeat(40);   // > 900 chars
    const out = await C.classifyBatch(router, [email('a1', { subject: 'Security alert', body: long, snippet: 'short' })], null, 'ollama');
    assert.equal(out[0].ai_category, 'Personal');
    const { message, options } = router.calls[0];
    assert.match(message, /Body: We noticed a new sign-in/);
    const body = message.split('Body: ')[1];
    assert.ok(body.length <= 900, `body capped (${body.length})`);
    assert.doesNotMatch(message, /Body: short/);
    assert.equal(options.localOnly, true, 'bodies go to the local model only');
    assert.match(options.systemPrompt, /never from the sender alone/);
    assert.match(options.systemPrompt, /NOT security alerts, new sign-in notices/);
  });

  test('without a body the snippet is still used', async () => {
    const router = h.fakeAiRouter({ active: 'ollama', reply: '[]' });
    await C.classifyBatch(router, [email('a2', { snippet: 'Meeting at 10' })], null, 'ollama');
    assert.match(router.calls[0].message, /Body: Meeting at 10/);
  });
});

describe('background categorising fetches the bodies through the backend', () => {
  let n, router, fetched;
  before(() => {
    const backendPath = require.resolve(path.join(h.ROOT, 'src/modules/email/email-backend'));
    const notifPath   = require.resolve(path.join(h.ROOT, 'src/modules/email/notifications'));
    const saved = require.cache[backendPath];
    require.cache[backendPath] = { id: backendPath, filename: backendPath, loaded: true, exports: {
      fetchEmails: async () => [],
      fetchBodyTexts: async (_k, ids) => { fetched = ids; return new Map(ids.map(id => [id, `BODY OF ${id}: your verification code is 118822`])); },
      getEmail: async () => ({ attachments: [] }), authenticate: async () => true, fetchProfile: async () => null, signOut: async () => {},
    } };
    delete require.cache[notifPath];
    n = require(notifPath);
    delete require.cache[notifPath];
    if (saved) require.cache[backendPath] = saved; else delete require.cache[backendPath];
  });
  beforeEach(() => { h.sentToRenderer.length = 0; fetched = null; new (require('electron').BrowserWindow)({}); });

  test('the ids without a body are fetched, the model gets the text, the inbox is re-pushed with the category', async () => {
    router = h.fakeAiRouter({ active: 'ollama', reply: (message) => {
      const ids = [...message.matchAll(/ID: (\w+)/g)].map(m => m[1]);
      return JSON.stringify(ids.map(id => ({ id, category: message.includes(`BODY OF ${id}`) ? 'OTP' : 'Personal', priority: 'LOW', summary: '' })));
    } });
    n.setContext({ getKey: async () => 'k' }, router);
    const list = [email('g1', { subject: 'Verify', from_email: 'noreply@google.com' }), email('g2', { subject: 'Hello', body: 'already here' })];
    n.classifyInBackground(list);
    for (let i = 0; i < 50 && !h.sentToRenderer.some(m => m.channel === 'email:inbox-update'); i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(fetched, ['g1'], 'only the message with no body is fetched');
    assert.match(router.calls[0].message, /BODY OF g1: your verification code is 118822/);
    assert.match(router.calls[0].message, /Body: already here/);
    const push = h.sentToRenderer.find(m => m.channel === 'email:inbox-update');
    assert.ok(push, 'inbox re-pushed');
    const byId = Object.fromEntries(push.payload.emails.map(e => [e.id, e]));
    assert.equal(byId.g1.ai_category, 'OTP');
    assert.equal(byId.g2.ai_category, 'Personal');
    assert.equal(byId.g1.body, undefined, 'the fetched body is not kept in the inbox cache');
  });
});
