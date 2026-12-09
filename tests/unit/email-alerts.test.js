'use strict';
// DASH-5: new-email alerts with actions (summarise / whole email / attachment open or vault)
// and the email:summarize IPC (PII guard, student emails local-only).

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Module = require('module');
const http = require('http');
const { EventEmitter } = require('events');

const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };

// Cloud SDK mock: records every request that would leave the machine
const cloudSent = [];
Module._load = ((prev) => function (request) {
  if (request === '@anthropic-ai/sdk') {
    return class { constructor() { this.messages = { create: async (p) => {
      cloudSent.push(JSON.stringify(p));
      return { content: [{ text: 'Asks for a meeting on Monday. Action: reply.' }], usage: {} };
    } }; } };
  }
  return prev.apply(this, arguments);
})(Module._load);
// Ollama is down
const realHttpGet = http.get, realHttpRequest = http.request;
http.get = function (url, opts, cb) {
  if (String(url).includes('11434')) { const req = new EventEmitter(); req.destroy = () => {}; setImmediate(() => req.emit('error', new Error('ECONNREFUSED'))); return req; }
  return realHttpGet.apply(this, arguments);
};
http.request = function (opts) {
  if (opts && opts.port === 11434) { const req = new EventEmitter(); req.write = () => {}; req.destroy = () => {}; req.end = () => setImmediate(() => req.emit('error', new Error('ECONNREFUSED'))); return req; }
  return realHttpRequest.apply(this, arguments);
};

const email = (id, extra = {}) => ({ id, subject: `Subject ${id}`, from_name: 'Dean', from_email: 'dean@example.edu', snippet: 'x', labels: [], ...extra });

function loadNotificationsWith(fetchEmails, attachmentsById = {}) {
  const backendPath = require.resolve(path.join(h.ROOT, 'src/modules/email/email-backend'));
  const notifPath   = require.resolve(path.join(h.ROOT, 'src/modules/email/notifications'));
  require.cache[backendPath] = { id: backendPath, filename: backendPath, loaded: true,
    exports: { fetchEmails, getEmail: async (_k, id) => ({ id, attachments: attachmentsById[id] || [] }),
      authenticate: async () => true, fetchProfile: async () => null, signOut: async () => {} } };
  delete require.cache[notifPath];
  return require(notifPath);
}

const ks = { getKey: async (s) => (s === 'gmail_refresh' ? 'tok' : 'k') };
const proactive = () => h.sentToRenderer.filter(m => m.channel === 'ai:proactive');

describe('DASH-5: new-email alerts', () => {
  before(() => { new (require('electron').BrowserWindow)({}); });
  beforeEach(() => { h.sentToRenderer.length = 0; h.notifications.length = 0; });

  async function start(inboxRef, atts) {
    const n = loadNotificationsWith(async () => inboxRef.list, atts);
    n.setConnected(ks, h.fakeAiRouter({ active: 'ollama', reply: '[]' }));   // assistant switch off (default)
    await new Promise(r => setTimeout(r, 50));
    h.sentToRenderer.length = 0; h.notifications.length = 0;
    return n;
  }

  test('the inbox present at start is not announced; a new email is, with code-written text and buttons', async () => {
    const inbox = { list: [email('old0001'), email('old0002')] };
    const n = await start(inbox);
    assert.equal(proactive().length, 0);
    inbox.list = [email('new0001', { from_name: 'Prof. Rahman', subject: 'Exam committee' }), ...inbox.list];
    await n.syncEmails();
    const msgs = proactive();
    assert.equal(msgs.length, 1);
    assert.match(msgs[0].payload.text, /New email from Prof\. Rahman: Exam committee/);
    assert.doesNotMatch(msgs[0].payload.text, /📎/);
    assert.deepEqual(msgs[0].payload.buttons, [
      { label: 'Summarise', action: 'email:summary:new0001' },
      { label: 'Show whole email', action: 'email:full:new0001' },
    ]);
    assert.equal(h.notifications.length, 1, 'OS notification is kept');
  });

  test('attachment buttons appear only with attachments, indexed like getEmail().attachments', async () => {
    const inbox = { list: [email('old0001')] };
    const atts = { att0001: [{ filename: 'routine.pdf' }, { filename: 'marks.xlsx' }, { filename: 'third.docx' }] };
    const n = await start(inbox, atts);
    inbox.list = [email('att0001'), ...inbox.list];
    await n.syncEmails();
    const p = proactive()[0].payload;
    assert.match(p.text, /📎 3 attachments/);
    const acts = p.buttons.map(b => b.action);
    assert.deepEqual(acts, ['email:summary:att0001', 'email:full:att0001',
      'email:att:att0001:0:open', 'email:att:att0001:0:vault', 'email:att:att0001:0:pick', 'email:att:att0001:1:open', 'email:att:att0001:1:vault', 'email:att:att0001:1:pick']);
    assert.match(p.buttons[2].label, /routine\.pdf/);
  });

  test('two emails within 10 minutes are both announced; several in one poll make one message', async () => {
    const inbox = { list: [email('old0001')] };
    const n = await start(inbox);
    inbox.list = [email('aaa0001'), ...inbox.list];
    await n.syncEmails();
    inbox.list = [email('bbb0001'), ...inbox.list];
    await n.syncEmails();
    assert.equal(proactive().filter(m => m.payload.text.includes('Subject bbb0001')).length, 1);
    assert.equal(proactive().filter(m => m.payload.text.includes('Subject aaa0001')).length, 1);
    h.sentToRenderer.length = 0;
    inbox.list = [email('ccc0001'), email('ccc0002'), email('ccc0003'), ...inbox.list];
    await n.syncEmails();
    const msgs = proactive();
    assert.equal(msgs.length, 1);
    assert.match(msgs[0].payload.text, /3 new emails/);
    for (const id of ['ccc0001', 'ccc0002', 'ccc0003']) assert.ok(msgs[0].payload.text.includes(`Subject ${id}`));
    assert.equal(msgs[0].payload.buttons[0].action, 'email:summary:ccc0001', 'buttons are for the newest');
  });

  test('ads are skipped; an OTP email gets a short alert without Summarise', async () => {
    const inbox = { list: [email('old0001')] };
    const n = await start(inbox);
    inbox.list = [email('ad00001', { labels: ['CATEGORY_PROMOTIONS'] }), email('so00001', { labels: ['CATEGORY_SOCIAL'] }), ...inbox.list];
    await n.syncEmails();
    assert.equal(proactive().length, 0);
    inbox.list = [email('otp0001', { subject: 'Your verification code is 123456' }), ...inbox.list];
    await n.syncEmails();
    const p = proactive()[0].payload;
    assert.match(p.text, /Code email/);
    assert.equal(p.buttons.length, 0);
  });

  test('an email removed from the inbox does not make the whole inbox look new', async () => {
    const inbox = { list: [email('keep001'), email('gone001')] };
    const n = await start(inbox);
    inbox.list = [email('keep001')];
    await n.syncEmails();
    assert.equal(proactive().length, 0);
  });
});

describe('DASH-5: email:summarize IPC', () => {
  const STUDENT = { name: 'Nusrat Jahan Mim', studentId: '221-15-4821' };
  let aiRouter, backend, mail;

  before(async () => {
    await h.bootMain();
    const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));
    const db = new Database(path.join(h.tmpRoot, 'userData', 'facultymind.db'));
    const cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
    h.src('modules/shadsync/shadsync-queries').saveStudent(db, { courseId: cid, ...STUDENT });
    await h.invoke('keys:save', { service: 'claude', key: 'test-key-claude' });
    aiRouter = h.src('modules/ai/model-router');
    aiRouter.setActiveModel('claude');
    backend = h.src('modules/email/email-backend');
    backend.getEmail = async (_k, id) => ({ id, ...mail });
  });
  beforeEach(() => { cloudSent.length = 0; aiRouter.resetOllamaCheck?.(); });

  test('bad id is refused', async () => {
    const r = await h.invoke('email:summarize', '../x');
    assert.equal(r.ok, false);
  });

  test('summary comes from the cloud AI with buttons; only subject + body are sent', async () => {
    mail = { subject: 'Exam committee meeting', from_name: 'Dean Office', from_email: 'dean@daffodilvarsity.edu.bd',
      text: 'Dear sir, please join the exam committee meeting on Monday at 10 am in room 405.',
      attachments: [{ filename: 'agenda.pdf' }] };
    const r = await h.invoke('email:summarize', 'sum0001');
    assert.equal(r.ok, true, r.error);
    assert.match(r.text, /meeting on Monday/);
    assert.equal(cloudSent.length, 1);
    assert.match(cloudSent[0], /room 405/);
    assert.ok(!cloudSent[0].includes('dean@daffodilvarsity.edu.bd'), 'sender address is not sent');
    const acts = r.buttons.map(b => b.action);
    assert.deepEqual(acts, ['email:full:sum0001', 'email:open:sum0001', 'email:att:sum0001:0:open', 'email:att:sum0001:0:vault', 'email:att:sum0001:0:pick']);
  });

  test('a seeded student name in the body never reaches the cloud provider', async () => {
    mail = { subject: 'Exam committee meeting', from_name: 'Dean Office', from_email: 'dean@daffodilvarsity.edu.bd',
      text: `Dear sir, please join the meeting on Monday. We will also discuss the case of ${STUDENT.name}.`, attachments: [] };
    const r = await h.invoke('email:summarize', 'sum0002');
    assert.equal(r.ok, true, r.error);
    assert.ok(cloudSent.every(b => !b.includes(STUDENT.name) && !b.includes('Nusrat')), 'student name reached the cloud provider');
    assert.equal(cloudSent.length, 0, 'an email naming a student is summarised locally only');
  });

  test('the PII guard redacts a student name on the cloud path the summary uses', async () => {
    // Same call shape as email:summarize when the email is not flagged as student data
    await aiRouter.send(`Subject: x\n\nAbout ${STUDENT.name}`, {}, { model: 'claude', apiKey: 'test-key-claude', maxTokens: 50, systemPrompt: 'Summarise.' });
    assert.equal(cloudSent.length, 1);
    assert.ok(!cloudSent[0].includes(STUDENT.name));
  });

  test('a student sender is local-only: with Ollama down, a code-written summary and no cloud call', async () => {
    mail = { subject: 'Request for re-sit', from_name: 'A student', from_email: '221-15-9999@s.diu.edu.bd',
      text: 'Respected sir. I missed the CT because I was ill. Could I sit for it next week? Thank you.', attachments: [] };
    const r = await h.invoke('email:summarize', 'stu0001');
    assert.equal(r.ok, true, r.error);
    assert.equal(cloudSent.length, 0, 'student email went to the cloud');
    assert.match(r.text, /Request for re-sit/);
    assert.match(r.text, /missed the CT/);
    assert.match(r.text, /local AI/);
  });
});
