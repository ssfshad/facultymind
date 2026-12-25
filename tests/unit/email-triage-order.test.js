'use strict';
/**
 * EMAIL-TRIAGE-ORDER (audit D8 and the email agents' notes, 2026-12-25):
 *  - background categorising asks the classifier (shouldClassify) BEFORE downloading message bodies: while it
 *    backs off (no local model) no body is fetched at all;
 *  - only entries the model classified (ai_classified) are cached for good; an instant category handed back
 *    untouched is tried again on a later sync;
 *  - the instant "Students" category uses the one student-address rule (student-mail.js isStudentAddress);
 *  - main.js summarizeEmail uses isStudentMail, so a student's Reply-To / Cc address keeps the summary local.
 * Gmail is a fake; every person, address and message here is invented.
 */
const h = require('../helpers/harness');
const { test, describe, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const email = (id, extra = {}) => ({ id, subject: `Subject ${id}`, from_name: 'Someone', from_email: 'someone@example.com', snippet: '', labels: [], ...extra });
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

// notifications.js with a fake email backend that records which bodies were downloaded
function loadNotifications(backend) {
  const backendPath = require.resolve(path.join(h.ROOT, 'src/modules/email/email-backend'));
  const notifPath   = require.resolve(path.join(h.ROOT, 'src/modules/email/notifications'));
  const saved = require.cache[backendPath];
  require.cache[backendPath] = { id: backendPath, filename: backendPath, loaded: true, exports: {
    fetchEmails: async () => [], getEmail: async () => ({ attachments: [] }), authenticate: async () => true,
    fetchProfile: async () => null, signOut: async () => {}, ...backend,
  } };
  delete require.cache[notifPath];
  const n = require(notifPath);
  delete require.cache[notifPath];
  if (saved) require.cache[backendPath] = saved; else delete require.cache[backendPath];
  return n;
}

describe('EMAIL-TRIAGE-ORDER: background categorising', () => {
  const C = h.src('modules/email/email-classifier');
  let n, fetched;
  before(() => {
    n = loadNotifications({ fetchBodyTexts: async (_k, ids) => { fetched.push(...ids); return new Map(ids.map(id => [id, `body of ${id}`])); } });
    new (require('electron').BrowserWindow)({});
  });
  beforeEach(() => { fetched = []; h.sentToRenderer.length = 0; C.resetBackoff(); });
  after(() => C.resetBackoff());

  test('while the classifier backs off (local model down), no message body is downloaded and no model is asked', async () => {
    // a failed call with the local model unavailable puts the classifier into its back-off
    const down = h.fakeAiRouter({ active: 'ollama', reply: () => { const e = new Error('local model is not running'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; } });
    await C.classifyBatch(down, [email('warm1')], null, 'ollama');
    assert.ok(C.backoffState().until > Date.now(), 'backing off');

    const router = h.fakeAiRouter({ active: 'ollama', reply: '[]' });
    let pinged = 0;
    router.isOllamaAvailable = async () => { pinged++; return false; };
    n.setContext({ getKey: async () => 'k' }, router);
    n.classifyInBackground([email('b1'), email('b2')]);
    for (let i = 0; i < 50 && !pinged; i++) await tick();
    await tick(60);
    assert.equal(pinged, 1, 'the classifier was asked whether it would try');
    assert.deepEqual(fetched, [], 'no body was downloaded');
    assert.equal(router.calls.length, 0, 'no model call');
  });

  test('when the classifier would try, the bodies are fetched as before', async () => {
    const router = h.fakeAiRouter({ active: 'ollama', reply: (message) => JSON.stringify([...message.matchAll(/ID: (\w+)/g)].map(m => ({ id: m[1], category: 'Work', priority: 'LOW', summary: '' }))) });
    n.setContext({ getKey: async () => 'k' }, router);
    n.classifyInBackground([email('f1')]);
    for (let i = 0; i < 50 && !h.sentToRenderer.some(m => m.channel === 'email:inbox-update'); i++) await tick();
    assert.deepEqual(fetched, ['f1']);
    assert.match(router.calls[0].message, /body of f1/);
  });

  test('only model-classified entries are cached: an instant category the model did not confirm is tried again', async () => {
    // the model answers for m1 only; p1 keeps its instant "Payments" category, untouched
    const router = h.fakeAiRouter({ active: 'ollama', reply: () => JSON.stringify([{ id: 'm1', category: 'Personal', priority: 'LOW', summary: 'hello' }]) });
    n.setContext({ getKey: async () => 'k' }, router);
    const list = [email('m1'), email('p1', { subject: 'bKash payment received', ai_category: 'Payments', ai_priority: 'NORMAL', ai_summary: '' })];
    const idsAsked = (call) => [...call.message.matchAll(/ID: (\w+)/g)].map(m => m[1]);

    n.classifyInBackground(list);
    for (let i = 0; i < 50 && router.calls.length < 1; i++) await tick();
    await tick(60);   // let the first run finish
    assert.deepEqual(idsAsked(router.calls[0]).sort(), ['m1', 'p1']);

    n.classifyInBackground(list);
    for (let i = 0; i < 50 && router.calls.length < 2; i++) await tick();
    assert.equal(router.calls.length, 2, 'a second run happened');
    assert.deepEqual(idsAsked(router.calls[1]), ['p1'], 'p1 is asked again; m1 (decided by the model) is not');
    const shown = n.applyCategories(list);
    assert.equal(shown.find(e => e.id === 'p1').ai_category, 'Payments', 'the instant category is still shown');
    assert.equal(shown.find(e => e.id === 'm1').ai_category, 'Personal');
  });
});

describe('EMAIL-TRIAGE-ORDER: the instant Students category uses isStudentAddress', () => {
  const N = h.src('modules/email/notifications');
  const q = (extra) => N.quickCategory(email('x', extra));

  test('a @diu.edu.bd address with a digit in the name part is a student; a staff name there is not', () => {
    assert.equal(q({ subject: 'Leave request', snippet: 'Sir, I was ill.', from_email: 'rahim15-1234@diu.edu.bd' }), 'Students');
    assert.equal(q({ subject: 'Leave request', snippet: 'Sir, I was ill.', from_email: 'karim.hasan@diu.edu.bd' }), null);
  });

  test('the student domains still count, for the sender and for an address written in the text', () => {
    assert.equal(q({ subject: 'Re-sit request', snippet: 'Sir', from_email: 'rahim15-1234@s.diu.edu.bd' }), 'Students');
    assert.equal(q({ subject: 'Forwarded', snippet: 'Please write to nadia22-0042@std.diu.edu.bd.', from_email: 'office@example.com' }), 'Students');
  });

  test('the other instant rules are unchanged', () => {
    assert.equal(q({ subject: 'Faculty meeting', snippet: 'Thursday', from_email: 'dean@daffodilvarsity.edu.bd' }), 'Work');
    assert.equal(q({ subject: 'bKash transaction successful', snippet: 'You have sent Tk 500.' }), 'Payments');
  });
});

describe('EMAIL-TRIAGE-ORDER: summarizeEmail uses isStudentMail (main.js, booted on the fake Electron)', () => {
  let aiRouter, backend, realSend, realGetEmail, realActive, calls;
  before(async () => {
    await h.bootMain();
    aiRouter = h.src('modules/ai/model-router');
    backend = h.src('modules/email/email-backend');
    realSend = aiRouter.send; realGetEmail = backend.getEmail; realActive = aiRouter.getActiveModel;
    aiRouter.getActiveModel = () => 'claude-login';
    aiRouter.send = async (message, context, options) => { calls.push({ message, options }); return { text: 'A short summary.', model: options.localOnly ? 'ollama' : 'claude-login' }; };
  });
  beforeEach(() => { calls = []; });
  after(() => { aiRouter.send = realSend; backend.getEmail = realGetEmail; aiRouter.getActiveModel = realActive; });

  // the sender's name is invented and not in the seeded student table (isStudentMail also checks the name)
  const MAIL = { subject: 'Meeting request', from_name: 'Quillon Varnsworth', from_email: 'qv.private@gmail.com', to: 'teacher@daffodilvarsity.edu.bd',
    cc: '', reply_to: '', text: 'Sir, could we meet on Sunday at 11 to talk about the lab equipment? Thanks.', attachments: [] };

  test('a student\'s Reply-To address keeps the summary on the local model', async () => {
    backend.getEmail = async (_k, id) => ({ ...MAIL, id, reply_to: 'Q. Varnsworth <qvarn22-0042@s.diu.edu.bd>' });
    const r = await h.invoke('email:summarize', 'msgTriage001');
    assert.equal(r.ok, true, r.error);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.localOnly, true, 'student mail: local model only');
  });

  test('a student in Cc keeps it local too', async () => {
    backend.getEmail = async (_k, id) => ({ ...MAIL, id, cc: 'nadia22-0042@std.diu.edu.bd' });
    await h.invoke('email:summarize', 'msgTriage002');
    assert.equal(calls[0].options.localOnly, true);
  });

  test('ordinary mail with no student address or identifier may use the chosen model', async () => {
    backend.getEmail = async (_k, id) => ({ ...MAIL, id });
    await h.invoke('email:summarize', 'msgTriage003');
    assert.equal(calls[0].options.localOnly, false);
  });
});
