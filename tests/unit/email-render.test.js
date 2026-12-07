'use strict';
// BUG-S4: email fields are attacker-controlled and must render as text.
// Runs the real src/renderer/js/email.js against a minimal fake DOM and
// pushes an inbox update the way the main process does.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadEmailModule() {
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, {
      id, innerHTML: '', textContent: '', style: {}, disabled: false,
      classList: { add() {}, remove() {}, contains: () => false },
      addEventListener(type, fn) { (this.listeners ||= {})[type] = fn; },
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    return elements.get(id);
  };
  let pushInbox = null;
  const opened = {};
  const window = {
    api: { email: {
      onInboxUpdate: (cb) => { pushInbox = cb; }, onNewCount() {},
      profile: async () => ({ ok: false }),
      get: async (id) => ({ ok: true, data: opened[id] }),
    } },
  };
  const ctx = {
    window, console, setTimeout, Date,
    document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    confirm: () => false,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/email.js'), 'utf8'), ctx);
  ctx.window.EmailModule.init();
  const list = el('email-inbox-list');
  // Click on a row: the list's delegated click handler gets a target whose closest() is the row
  const clickRow = async (id) => {
    list.listeners.click({ target: { closest: () => ({ dataset: { id } }) } });
    await new Promise(r => setTimeout(r, 20));
  };
  return { push: (emails) => pushInbox({ emails }), list: () => list.innerHTML, opened, clickRow,
    body: () => el('email-reader-body').innerHTML };
}

test('BUG-S4: HTML in sender, subject, category, summary and snippet is rendered as text', () => {
  const m = loadEmailModule();
  const evil = `<img src=x onerror="document.title='PWNED'">`;
  m.push([
    { from_name: `Exam Office ${evil}`, subject: `Result notice ${evil}`, snippet: `Please ${evil}`, ai_category: `Work${evil}` },
    { from_name: '<b>X</b>', subject: 's', ai_summary: `Summary ${evil}`, ai_category: 'Personal' },
  ]);
  const html = m.list();
  assert.ok(!/<img|<b>/i.test(html), 'raw tags must not reach innerHTML');
  assert.match(html, /&lt;img src=x onerror=&quot;document\.title=&#39;PWNED&#39;&quot;&gt;/);
  assert.match(html, /Result notice/);
  assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
});

test('BUG-EM1: clicking an email opens the whole message with its attachments, all escaped', async () => {
  const m = loadEmailModule();
  const evil = `<img src=x onerror="document.title='PWNED'">`;
  m.push([{ id: 'abc123', from_name: 'Dean', subject: 'Notice', snippet: 's', received_at: new Date().toISOString() }]);
  m.opened.abc123 = {
    id: 'abc123', threadId: 't1', subject: `Exam routine ${evil}`, from_name: `Dean ${evil}`, from_email: 'dean@x.edu',
    to: 'me@x.edu', cc: '', received_at: new Date().toISOString(),
    text: `Line one\nSee https://diu.edu.bd/notice ${evil}`, html: '',
    attachments: [{ attachmentId: 'a1', partId: '1', filename: `routine${evil}.pdf`, mimeType: 'application/pdf', size: 20480 }],
  };
  await m.clickRow('abc123');
  const html = m.list();
  assert.ok(!/<img/i.test(html), 'raw tags must not reach innerHTML');
  assert.match(html, /Exam routine &lt;img/);
  assert.match(html, /1 attachment/);
  assert.match(html, /routine&lt;img.*\.pdf/);
  assert.match(html, /data-att-action="open"/);
  assert.match(html, /data-att-action="save"/);
  assert.match(html, /20 KB/);
  assert.match(m.body(), /<div class="email-text">Line one/);
  assert.match(m.body(), /<a href="https:\/\/diu\.edu\.bd\/notice"/);
});
