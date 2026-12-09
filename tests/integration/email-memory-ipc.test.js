'use strict';
// EMAIL-MEMORY: Settings IPC (status / switch / delete) and the DB export leaving the memory out
// unless asked. Boots main.js against the fake Electron in a temp userData.

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));

let db, mem;
before(async () => {
  await h.bootMain();
  db = h.src('database/db').getDb();
  mem = h.src('modules/email/email-memory');
  assert.equal(mem.isEnabled(db), false, 'a fresh profile starts with the email memory OFF');
  mem.setEnabled(db, true);
});

function add(id) {
  mem.upsert(db, { id, threadId: id, direction: 'in', from_name: 'A', from_email: 'a@x.edu', to: 'me@x.edu',
    subject: 'S ' + id, date: new Date().toISOString(), labels: ['INBOX'], snippet: 's', text: 'body', attachmentNames: [] });
}

function exportedCount(file) {
  const copy = new Database(file, { readonly: true });
  try { return copy.prepare('SELECT COUNT(*) n FROM email_memory').get().n; } finally { copy.close(); }
}

describe('email memory IPC', () => {
  test('status, switch, delete', async () => {
    add('ipc1'); add('ipc2');
    let s = await h.invoke('email-memory:status');
    assert.equal(s.ok, true); assert.equal(s.total, 2); assert.equal(s.enabled, true);
    assert.equal((await h.invoke('email-memory:set-enabled', false)).enabled, false);
    assert.equal((await h.invoke('email-memory:status')).enabled, false);
    await h.invoke('email-memory:set-enabled', true);
    const d = await h.invoke('email-memory:delete');
    assert.equal(d.ok, true); assert.equal(d.deleted, 2);
    s = await h.invoke('email-memory:status');
    assert.equal(s.total, 0);
  });

  test('db:export leaves the email memory out unless asked', async () => {
    add('ex1');
    const out = path.join(h.tmpRoot, 'export-no-mail.db');
    h.dialogQueue.save.push({ canceled: false, filePath: out });
    assert.equal((await h.invoke('db:export', { passphrase: 'export passphrase' })).ok, true);
    assert.equal(exportedCount(out), 0, 'memory left the laptop in a DB export');

    const out2 = path.join(h.tmpRoot, 'export-with-mail.db');
    h.dialogQueue.save.push({ canceled: false, filePath: out2 });
    assert.equal((await h.invoke('db:export', { passphrase: 'export passphrase', includeEmailMemory: true })).ok, true);
    assert.equal(exportedCount(out2), 1);
    assert.equal(mem.stats(db).total, 1, 'the live memory is untouched');
  });

  test('Markdown export goes to the picked path; cancel writes nothing', async () => {
    const file = path.join(h.tmpRoot, 'email-memory-test.md');
    h.dialogQueue.save.push({ canceled: false, filePath: file });
    const r = await h.invoke('email-memory:export');
    assert.equal(r.ok, true); assert.equal(r.path, file); assert.equal(r.count, 1);
    h.dialogQueue.save.push({ canceled: true });
    assert.equal((await h.invoke('email-memory:export')).error, 'Cancelled');
  });
});
