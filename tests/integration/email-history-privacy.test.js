'use strict';
// PRIV-EMAIL-HISTORY (email audit D1 / EMAIL-P1): nothing that came out of an email reaches a cloud model as
// chat history. Through ai:send on the booted main.js: "summarise it", "open it", "reply to it", an
// email-memory answer and a DASH voice turn about mail are each followed by an ordinary message, with the
// history exactly as the renderer keeps it (the email text itself, no flag). The mocked Anthropic SDK must get
// no name, phone number, address or sentence from the mail; ordinary (non-email) history must still reach it.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const http = require('http');
const vm = require('vm');
const { EventEmitter } = require('events');

// ── Cloud SDK mock: records every request that would leave the computer ──────
const cloud = [];
const cloudReply = (p) => (JSON.stringify(p).includes('Original email from')
  ? 'Dear Rahim,\n\nYes, you may sit the CT2 retake on Sunday.\n\nBest regards,' : 'Glad it helped.');
const prevLoad = Module._load;
Module._load = function (request) {
  if (request === '@anthropic-ai/sdk') {
    return class { constructor() { this.messages = { create: async (p) => { cloud.push(JSON.stringify(p)); return { content: [{ text: cloudReply(p) }], usage: {} }; } }; } };
  }
  return prevLoad.apply(this, arguments);
};

// ── Ollama (localhost:11434): down unless a test turns it on; records what it is sent ──
let ollamaUp = false;
const local = [];
const realHttpGet = http.get, realHttpRequest = http.request;
http.get = function (url, opts, cb) {
  if (String(url).includes('11434')) {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => { if (ollamaUp) { const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('end'); } else req.emit('error', new Error('ECONNREFUSED')); });
    return req;
  }
  return realHttpGet.apply(this, arguments);
};
http.request = function (opts, cb) {
  if (opts && opts.port === 11434) {
    const req = new EventEmitter(); let body = '';
    req.write = (b) => { body += b; }; req.destroy = () => {};
    req.end = () => setImmediate(() => {
      if (!ollamaUp) return req.emit('error', new Error('ECONNREFUSED'));
      local.push(body);
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', JSON.stringify({ message: { content: 'The student asks for a CT2 retake.' } })); res.emit('end');
    });
    return req;
  }
  return realHttpRequest.apply(this, arguments);
};

// ── A student's email (synthetic) ─────────────────────────────────────────────
const MAIL = {
  subject: 'CT2 retake request', from_name: 'Rahim Uddin', from_email: 'rahim.uddin.cse@gmail.com', threadId: 'thrStu00001',
  text: 'Respected sir, I am Rahim Uddin from section B. I missed the CT2 because of fever. My phone is 01712345678. Please allow me a retake.',
  html: '', attachments: [], message_id: '<stu1@mail.gmail.com>',
};
// Anything from the mail that must never be in a cloud request made for the ordinary follow-up message
const FROM_MAIL = ['Rahim Uddin', 'Rahim', 'Uddin', '01712345678', 'rahim.uddin.cse@gmail.com', 'because of fever', 'section B'];
// Ordinary (non-email) history that must still reach the cloud model
const ORDINARY = [{ role: 'user', content: 'Plan my week around the ICE301 classes' },
                  { role: 'assistant', content: 'Here is a plan for your week: prepare the ICE301 quiz on Monday.' }];

function leaked(reqs = cloud) {
  const blob = reqs.join('\n');
  return FROM_MAIL.filter(v => blob.includes(v));
}

let aiRouter;
before(async () => {
  await h.bootMain();
  await h.invoke('keys:save', { service: 'claude', key: 'test-key-claude' });
  aiRouter = h.src('modules/ai/model-router');
  aiRouter.setActiveModel('claude');
  h.src('modules/email/email-backend').getEmail = async (_k, id) => ({ id, ...MAIL });
  assert.ok(!h.src('modules/security/pii-guard').knownIdentifiers().some(i => /rahim|uddin/i.test(i.value)),
    'the sender is not a known student: only the history rule can keep the name out');
});
beforeEach(() => {
  cloud.length = 0; local.length = 0; ollamaUp = false; aiRouter.resetOllamaCheck();
  h.src('modules/email/email-draft').discard();
});

/** An email turn, then an ordinary message with the history the renderer keeps (email text, no flag). */
async function emailTurnThenChat(ask) {
  const opened = await h.invoke('email:get', 'stuMail0001');   // the teacher opened the email: it is "it"
  assert.equal(opened.ok, true, opened.error);
  const r1 = await h.invoke('ai:send', { message: ask, context: {}, options: {} });
  assert.equal(r1.ok, true, r1.error);
  assert.ok(FROM_MAIL.some(v => String(r1.text).includes(v)), `the email turn shows the mail: ${r1.text}`);
  assert.equal(r1.keepLocal, 'email', 'the reply is flagged for the renderer');
  cloud.length = 0;
  const history = [...ORDINARY, { role: 'user', content: ask }, { role: 'assistant', content: r1.text }];
  const r2 = await h.invoke('ai:send', { message: 'thank you, that helps', context: {}, options: { history } });
  assert.equal(r2.ok, true, r2.error);
  return { r1, r2 };
}

function assertFollowUpClean() {
  assert.equal(cloud.length, 1, 'the ordinary message went to the cloud model');
  assert.deepEqual(leaked(), [], 'nothing from the mail in the cloud request');
  assert.ok(cloud[0].includes('Here is a plan for your week'), 'ordinary history still reaches the cloud model');
  assert.ok(cloud[0].includes('Email content was shown to the teacher here'), 'the email turn is a placeholder');
}

describe('PRIV-EMAIL-HISTORY: email turns never reach a cloud model as chat history', () => {
  test('"summarise it" (kept local: a student email, code summary), then an ordinary message', async () => {
    await emailTurnThenChat('summarise it');
    assertFollowUpClean();
  });

  test('"open it" (the whole email, with the address), then an ordinary message', async () => {
    const { r1 } = await emailTurnThenChat('open it');
    assert.match(r1.text, /rahim\.uddin\.cse@gmail\.com/);
    assertFollowUpClean();
  });

  test('"reply to it" (a reply draft card), then an ordinary message', async () => {
    const { r1 } = await emailTurnThenChat('reply to it');
    assert.match(r1.text, /Reply to Rahim Uddin/);
    assertFollowUpClean();
  });

  test('an email-memory answer, then an ordinary message', async () => {
    const db = h.src('database/db').getDb();
    const mem = h.src('modules/email/email-memory');
    mem.setEnabled(db, true);
    mem.upsert(db, { id: 'memStu0001', threadId: 'thrStu00001', direction: 'in', from_name: MAIL.from_name, from_email: MAIL.from_email,
      to: 'teacher@daffodilvarsity.edu.bd', subject: 'CT2 retake', date: new Date().toISOString(), labels: ['INBOX'],
      snippet: 'I am Rahim Uddin from section B. My phone is 01712345678.', text: MAIL.text, attachmentNames: [] });
    const ask = 'show emails I received about the retake';
    const r1 = await h.invoke('ai:send', { message: ask, context: {}, options: {} });
    assert.equal(r1.ok, true, r1.error);
    assert.equal(r1.intent, 'EMAIL_MEMORY');
    assert.match(r1.text, /Rahim Uddin/);
    cloud.length = 0;
    const history = [...ORDINARY, { role: 'user', content: ask }, { role: 'assistant', content: r1.text }];
    const r2 = await h.invoke('ai:send', { message: 'thank you, that helps', context: {}, options: { history } });
    assert.equal(r2.ok, true, r2.error);
    assertFollowUpClean();
  });

  test('a DASH voice turn about mail lands in the shared history; the next typed message carries none of it', async () => {
    await h.invoke('email:get', 'stuMail0001');
    // FacultyMind's window: applyTurn runs in a tiny fake page, so the turn lands in window.sharedHistory
    const window = {
      sharedHistory: [...ORDINARY],
      chatSync: { appendUserMsg() {}, appendAiMsg() {}, appendThinking: () => 'th', removeThinking() {} },
      DashActions: { showResult() {}, startSend: () => ({ done() {} }) },
    };
    const ctx = vm.createContext({ window, document: { getElementById: () => null, querySelector: () => null }, setTimeout, Date, Event: class {} });
    const win = require('electron').BrowserWindow.getAllWindows()[0];
    win.webContents.executeJavaScript = async (s) => vm.runInContext(s, ctx);
    const route = h.src('main/dash2-host')._test.getAppRouter();
    assert.equal(await route('summarise it', { source: 'voice' }), true, 'FacultyMind took the voice ask');
    await route.idle();
    const last = window.sharedHistory[window.sharedHistory.length - 1];
    assert.equal(last.role, 'assistant');
    assert.match(last.content, /Rahim Uddin/, 'the voice reply is in the shared history');

    // a renderer that dropped the flag: main must still recognise the email text
    const history = JSON.parse(JSON.stringify(window.sharedHistory)).map(({ role, content }) => ({ role, content }));
    cloud.length = 0;
    const r2 = await h.invoke('ai:send', { message: 'thank you, that helps', context: {}, options: { history } });
    assert.equal(r2.ok, true, r2.error);
    assertFollowUpClean();
  });

  test('a copy that was re-wrapped or cut short is still recognised', async () => {
    await h.invoke('email:get', 'stuMail0001');
    const r1 = await h.invoke('ai:send', { message: 'open it', context: {}, options: {} });
    const lines = String(r1.text).split('\n');
    const cut = lines.slice(0, 3).join('\n');                      // first lines only
    const rewrapped = String(r1.text).replace(/\n+/g, '  ');      // one line, other spacing
    for (const content of [cut, rewrapped]) {
      cloud.length = 0;
      const history = [...ORDINARY, { role: 'user', content: 'open it' }, { role: 'assistant', content }];
      const r2 = await h.invoke('ai:send', { message: 'thank you, that helps', context: {}, options: { history } });
      assert.equal(r2.ok, true, r2.error);
      assert.deepEqual(leaked(), []);
    }
  });

  test('the local model still sees the email turn; its answer is kept out of later cloud requests', async () => {
    ollamaUp = true;
    aiRouter.setActiveModel('ollama');
    try {
      await h.invoke('email:get', 'stuMail0001');
      const r1 = await h.invoke('ai:send', { message: 'open it', context: {}, options: {} });
      const history = [{ role: 'user', content: 'open it' }, { role: 'assistant', content: r1.text }];
      const r2 = await h.invoke('ai:send', { message: 'what does the student want?', context: {}, options: { history } });
      assert.equal(r2.ok, true, r2.error);
      assert.ok(local.some(b => b.includes('rahim.uddin.cse@gmail.com')), 'local model received the email turn');
      assert.equal(r2.keepLocal, 'email', 'an answer that read the email is kept too');
      // switch to the cloud: neither the email nor the local answer about it goes
      aiRouter.setActiveModel('claude');
      cloud.length = 0;
      const later = [...history, { role: 'user', content: 'what does the student want?' }, { role: 'assistant', content: r2.text }];
      const r3 = await h.invoke('ai:send', { message: 'ok, plan my day', context: {}, options: { history: later } });
      assert.equal(r3.ok, true, r3.error);
      assert.equal(cloud.length, 1);
      assert.deepEqual(leaked(), []);
      assert.ok(!cloud[0].includes('The student asks for a CT2 retake'), 'the local answer about the email stayed local');
    } finally { aiRouter.setActiveModel('claude'); }
  });
});
