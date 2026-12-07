'use strict';
// DASH by chat (2026-12-07): vault notes/links/files, reminders that fire, classes and lesson log.
// Clear commands are read without any model call.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fix = h.src('modules/ai/entity-fixups');
const rules = h.src('modules/ai/intent-rules');
const router = h.src('modules/ai/module-router');
const NOW = new Date('2026-12-07T10:00:00');

function classify(msg) {
  const r = rules.classifyByRules(msg);
  return r ? { ...r, entities: { ...r.entities, ...(fix.quickEntities(r.intent, msg, NOW) || {}) } } : null;
}
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'fm-vault-')); }
function deps(db, extra = {}) {
  const ai = h.fakeAiRouter({ reply: () => { throw new Error('no model call expected'); } });
  return { db, aiRouter: ai, apiKey: 'k', activeModel: 'claude', vaultDir: tmpDir(), ...extra };
}

describe('DASH: clear commands are read instantly (no model)', () => {
  for (const [msg, intent, want] of [
    ['remind me in 1 minute to drink water', 'REMINDER_SET', { reminder_text: 'Drink water', datetime: '2026-12-07T10:01:00' }],
    ['Remind me to submit CT marks tomorrow at 3pm', 'REMINDER_SET', { reminder_text: 'Submit CT marks', datetime: '2026-12-08T15:00:00' }],
    ['save this link https://daffodilvarsity.edu.bd/routine as DIU routine', 'VAULT_SAVE', { url: 'https://daffodilvarsity.edu.bd/routine', title: 'DIU routine' }],
    ['create a file named todo.txt in my vault with: buy chalk, print CT papers', 'VAULT_SAVE', { type: 'file', filename: 'todo.txt', content: 'buy chalk, print CT papers' }],
    ['save a note called Exam duty: room 405 at 9am', 'VAULT_SAVE', { title: 'Exam duty', content: 'room 405 at 9am' }],
    ['find my ICE301 outline in the vault', 'VAULT_SEARCH', { query: 'ICE301 outline' }],
    ['open todo.txt from the vault', 'VAULT_SEARCH', { query: 'todo.txt' }],
    ['what are my reminders', 'REMINDER_LIST', {}],
    ['covered sampling theorem in ICE301 today', 'LESSON_LOG', { course_code: 'ICE301' }],
  ]) {
    test(`"${msg}"`, () => {
      const r = classify(msg);
      assert.equal(r && r.intent, intent);
      for (const [k, v] of Object.entries(want)) assert.equal(r.entities[k], v, k);
    });
  }
  test('a password still goes to the model (user / password / site split)', () => {
    assert.equal(fix.quickEntities('VAULT_SAVE', 'save my BLC password hunter42 to the vault', NOW), null);
  });
  test('a reminder without a time asks the model / the user', () => {
    assert.equal(fix.quickEntities('REMINDER_SET', 'remind me to call the dean', NOW), null);
  });
  test('"did the students in ICE301 pass?" is not a lesson log', () => {
    assert.notEqual(rules.classifyByRules('did the students in ICE301 pass?')?.intent, 'LESSON_LOG');
  });
});

describe('DASH-2: vault by chat', () => {
  test('a note saved by chat is found by a word from its text, with an Open button', async () => {
    const { db } = h.freshDb();
    const d = deps(db);
    const saved = await router.route({ intent: 'VAULT_SAVE', raw_query: 'x', entities: { content: 'Exam committee meets in room 405', title: 'Exam committee' } }, d);
    assert.equal(saved.data.action, 'vault:changed');
    const r = await router.route({ intent: 'VAULT_SEARCH', raw_query: 'find room 405 in my vault', entities: {} }, d);
    assert.match(r.text, /Exam committee/);
    assert.ok(r.data.buttons.some(b => /^vault:open:\d+$/.test(b.action)), JSON.stringify(r.data));
  });

  test('an item added on the Vault screen a second ago is found at once', async () => {
    const { db } = h.freshDb();
    db.prepare("INSERT INTO vault_items (title, type, url) VALUES ('DIU routine', 'link', 'https://example.org/r')").run();
    const r = await router.route({ intent: 'VAULT_SEARCH', raw_query: 'where is the DIU routine link', entities: { query: 'DIU routine' } }, deps(db));
    assert.match(r.text, /DIU routine/);
    assert.ok(r.data.buttons.some(b => /^vault:link:\d+$/.test(b.action)));
  });

  test('a file created by chat round-trips; the copy on disk is encrypted', async () => {
    const { db } = h.freshDb();
    const d = deps(db);
    const r = await router.route({ intent: 'VAULT_SAVE', raw_query: 'x', entities: { type: 'file', filename: 'todo.txt', content: 'buy chalk, print CT papers' } }, d);
    assert.match(r.text, /Created the file \*\*todo\.txt\*\*/);
    const id = Number(r.data.buttons[0].action.split(':')[2]);
    const vf = h.src('modules/vault/vault-files');
    const f = vf.readFile(db, d.vaultDir, id);
    assert.equal(f.bytes.toString('utf8'), 'buy chalk, print CT papers');
    const blob = fs.readdirSync(d.vaultDir).map(n => fs.readFileSync(path.join(d.vaultDir, n)))[0];
    assert.ok(!blob.includes(Buffer.from('chalk')), 'plaintext on disk');
    vf.deleteBlob(db, d.vaultDir, id);
    assert.equal(fs.readdirSync(d.vaultDir).length, 0);
  });

  test('a binary file (any type) is kept byte for byte', () => {
    const { db } = h.freshDb();
    const dir = tmpDir();
    const vf = h.src('modules/vault/vault-files');
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256));
    const id = vf.saveFile(db, dir, { name: 'scan.docx', bytes });
    assert.ok(Buffer.compare(vf.readFile(db, dir, id).bytes, bytes) === 0);
    assert.equal(db.prepare('SELECT type, title FROM vault_items WHERE id=?').get(id).type, 'file');
  });

  test('"show my vault files" lists the files', async () => {
    const { db } = h.freshDb();
    const d = deps(db);
    h.src('modules/vault/vault-files').saveFile(db, d.vaultDir, { name: 'a.pdf', bytes: Buffer.from('%PDF') });
    const r = await router.route({ intent: 'VAULT_SEARCH', raw_query: 'show my vault files', entities: { query: 'files' } }, d);
    assert.match(r.text, /a\.pdf/);
  });
});

describe('DASH-4: reminders go off', () => {
  test('a due reminder fires once; done and snooze work', () => {
    const { db } = h.freshDb();
    const rem = h.src('modules/schedule/reminders');
    const past = new Date(Date.now() - 60000).toISOString();
    const future = new Date(Date.now() + 3600000).toISOString();
    const a = db.prepare('INSERT INTO tasks (title, reminder_datetime) VALUES (?, ?)').run('Drink water', past).lastInsertRowid;
    db.prepare('INSERT INTO tasks (title, reminder_datetime) VALUES (?, ?)').run('Later', future);
    const due = rem.dueReminders(db);
    assert.deepEqual(due.map(r => r.title), ['Drink water']);
    rem.markFired(db, a);
    assert.equal(rem.dueReminders(db).length, 0, 'fires only once');
    rem.snooze(db, a, 10);
    assert.equal(rem.dueReminders(db).length, 0);
    assert.equal(rem.dueReminders(db, new Date(Date.now() + 11 * 60000)).length, 1, 'snoozed reminder fires again');
    rem.markDone(db, a);
    assert.equal(rem.dueReminders(db, new Date(Date.now() + 11 * 60000)).length, 0);
  });

  test('chat reminder saves the time and offers a cancel button; list shows it', async () => {
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me in 5 minutes to call the dean', entities: { reminder_text: 'Call the dean', datetime: fix.parseWhen('in 5 minutes') } }, deps(db));
    assert.match(r.text, /Reminder set/);
    assert.ok(r.data.buttons.some(b => /^reminder:done:\d+$/.test(b.action)));
    const l = await router.route({ intent: 'REMINDER_LIST', raw_query: 'what are my reminders', entities: {} }, deps(db));
    assert.match(l.text, /Call the dean/);
  });

  test('no time at all: asks when instead of saving a reminder that never fires', async () => {
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me to call the dean', entities: { reminder_text: 'Call the dean' } }, deps(db));
    assert.match(r.text, /When should I remind you/);
  });
});

describe('DASH-3: classes and lesson log by chat', () => {
  test('add class, then delete it with the confirm button only', async () => {
    const { db } = h.freshDb();
    const before = db.prepare('SELECT COUNT(*) n FROM schedule').get().n;
    const r = await router.route({ intent: 'DATA_ADD', raw_query: 'add class ICE301 on Saturday 2:30-4pm in room 405', entities: {} }, deps(db));
    assert.match(r.text, /Added \*\*ICE301\*\* on \*\*Saturday\*\*, 14:30–16:00 in room 405/, r.text);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM schedule').get().n, before + 1);
    const del = await router.route({ intent: 'DATA_DELETE', raw_query: 'delete my ICE301 class on Saturday', entities: {} }, deps(db));
    assert.match(del.text, /Nothing is deleted until you press a button/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM schedule').get().n, before + 1, 'not deleted by the reply');
    assert.ok(del.data.buttons.some(b => /^schedule:delete:\d+$/.test(b.action)));
  });

  test('missing parts are asked for', async () => {
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'DATA_ADD', raw_query: 'add a class ICE301 on Sunday', entities: {} }, deps(db));
    assert.match(r.text, /need the start and end time/);
  });

  test('lesson log is saved for today', async () => {
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'LESSON_LOG', raw_query: 'covered sampling theorem in ICE301 today', entities: { course_code: 'ICE301' } }, deps(db));
    assert.match(r.text, /Logged for \*\*ICE301\*\*/i);
    const row = db.prepare('SELECT topic_covered FROM lesson_log ORDER BY id DESC LIMIT 1').get();
    assert.equal(row.topic_covered, 'sampling theorem');
  });

  test('a delete that is not a class never answers "Deleted" without deleting', async () => {
    const { db } = h.freshDb();
    const ai = h.fakeAiRouter({ reply: '{"target":"course","summary":"course CSE401","warning":""}' });
    const d = { db, aiRouter: ai, apiKey: 'k', activeModel: 'claude' };
    await router.route({ intent: 'DATA_DELETE', raw_query: 'remove course CSE401', entities: {} }, d);
    const r = await router.route({ intent: 'DATA_DELETE', raw_query: "yes I'm sure", entities: {} }, d);
    assert.doesNotMatch(r.text, /^Deleted/);
  });
});
