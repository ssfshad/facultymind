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
    rem.dueReminders(db);   // first run of this build: initialises the fired list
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

describe('Supervisor review fixes (2026-12-07)', () => {
  test('first start of this build: old overdue reminders do not flood; a new one still fires', () => {
    const { db } = h.freshDb();
    const rem = h.src('modules/schedule/reminders');
    for (let i = 0; i < 5; i++) db.prepare('INSERT INTO tasks (title, reminder_datetime) VALUES (?, ?)').run('old ' + i, new Date(Date.now() - 86400000 * (i + 1)).toISOString());
    assert.equal(rem.dueReminders(db).length, 0, 'no flood at start-up');
    db.prepare('INSERT INTO tasks (title, reminder_datetime) VALUES (?, ?)').run('new', new Date(Date.now() - 1000).toISOString());
    assert.deepEqual(rem.dueReminders(db).map(r => r.title), ['new']);
  });

  test('a reminder missed by more than 12 h is not announced', () => {
    const { db } = h.freshDb();
    const rem = h.src('modules/schedule/reminders');
    rem.dueReminders(db);
    db.prepare('INSERT INTO tasks (title, reminder_datetime) VALUES (?, ?)').run('stale', new Date(Date.now() - 13 * 3600000).toISOString());
    assert.equal(rem.dueReminders(db).length, 0);
  });

  for (const [msg, intent] of [['find my midterm file', 'VAULT_SEARCH'], ['open budget.xlsx', 'VAULT_SEARCH'], ['open my midterm pdf', 'VAULT_SEARCH'],
    ['delete my note exam duty', 'VAULT_DELETE'], ['remove todo.txt from the vault', 'VAULT_DELETE'], ['cancel the reminder about water', 'REMINDER_CANCEL'],
    ['open the BLC portal', 'PORTAL_OPEN']]) {
    test(`"${msg}" -> ${intent}`, () => assert.equal(rules.classifyByRules(msg)?.intent, intent));
  }

  test('a file found by part of its real name; "open X" with one clear match opens it directly', async () => {
    const { db } = h.freshDb();
    const d = deps(db);
    const vf = h.src('modules/vault/vault-files');
    vf.saveFile(db, d.vaultDir, { name: 'Midterm_Q_ICE301.pdf', bytes: Buffer.from('%PDF') });
    vf.saveFile(db, d.vaultDir, { name: 'budget.xlsx', bytes: Buffer.from('PK') });
    const f = await router.route({ intent: 'VAULT_SEARCH', raw_query: 'find my midterm pdf', entities: { query: fix.vaultQuery('find my midterm pdf') } }, d);
    assert.match(f.text, /Midterm_Q_ICE301\.pdf/);
    const o = await router.route({ intent: 'VAULT_SEARCH', raw_query: 'open budget.xlsx', entities: { query: fix.vaultQuery('open budget.xlsx') } }, d);
    assert.match(o.data.autoRun || '', /^vault:file:\d+$/, JSON.stringify(o));
  });

  test('a .docx asked for by chat is written as .txt (never a corrupt Office file)', async () => {
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'VAULT_SAVE', raw_query: 'x', entities: { type: 'file', filename: 'report.docx', content: 'hello' } }, deps(db));
    assert.match(r.text, /report\.txt/);
  });

  test('delete by chat only offers a button; nothing is deleted by the reply', async () => {
    const { db } = h.freshDb();
    const id = db.prepare("INSERT INTO vault_items (title, type) VALUES ('Exam duty', 'note')").run().lastInsertRowid;
    const r = await router.route({ intent: 'VAULT_DELETE', raw_query: 'delete my note exam duty', entities: {} }, deps(db));
    assert.ok(r.data.buttons.some(b => b.action === `vault:delete:${id}`), JSON.stringify(r));
    assert.ok(db.prepare('SELECT 1 FROM vault_items WHERE id=?').get(id));
  });

  test('"create a note called X with Y" needs no model', () => {
    assert.deepEqual(fix.quickEntities('VAULT_SAVE', 'create a note called Exam duty with room 405 at 9am', NOW), { title: 'Exam duty', content: 'room 405 at 9am' });
  });
});

describe('Code review + live test fixes (2026-12-07)', () => {
  for (const [msg, intent] of [['which CLO is weakest in ICE301', 'SHADSYNC_QUERY'], ['what is the best way to teach outcomes', 'GENERAL_CHAT'],
    ['I finished grading CSE101 midterm scripts', undefined], ['I taught CSE101 for 5 years, what do you suggest', undefined]]) {
    test(`"${msg}" -> ${intent}`, () => assert.equal(rules.classifyByRules(msg)?.intent, intent));
  }
  for (const [msg, text] of [['remind me tomorrow at 9am to submit grades', 'Submit grades'], ['remind me today at 5pm to call the dean', 'Call the dean'],
    ['remind me at 8 tonight to call home', 'Call home']]) {
    test(`reminder text: "${msg}"`, () => assert.equal(fix.quickEntities('REMINDER_SET', msg, NOW)?.reminder_text, text));
  }
  test('vault listing phrasings list everything', () => {
    assert.equal(fix.vaultQuery("what's in my vault"), '');
    assert.equal(fix.vaultQuery('list my vault'), '');
  });
  test('note content keeps a hyphenated course code', () => {
    assert.equal(fix.quickEntities('VAULT_SAVE', 'save a note for ICE-301: week 3 lab', NOW).content, 'week 3 lab');
  });
  test('class times without am/pm: "5-7" is 17:00-19:00; a room number is not a course', async () => {
    const d = h.src('modules/ai/dash-commands');
    assert.deepEqual(d.timesFrom('5-7'), { start: '17:00', end: '19:00' });
    const { db } = h.freshDb();
    const r = await router.route({ intent: 'DATA_ADD', raw_query: 'add class on Sunday 10-11 in room 405 for ICE301', entities: {} }, deps(db));
    assert.match(r.text, /Added \*\*ICE301\*\*/, r.text);
  });
  test('general chat works on "Claude (my login)" without an API key', async () => {
    const ai = h.fakeAiRouter({ reply: 'Hello!' });
    const r = await router.route({ intent: 'GENERAL_CHAT', raw_query: 'hello' }, { aiRouter: ai, apiKey: null, activeModel: 'claude-login' });
    assert.equal(r.text, 'Hello!');
  });
});

// DASH-UI5 (live test 2026-12-07): mid-conversation "find a3-chalkfile" (no "in my vault") went to the
// cloud model, which said the file does not exist. A file-like name after "find" is a vault search.
describe('DASH-UI5: "find <file-like name>" is a vault search, also mid-conversation', () => {
  for (const [msg, query] of [['find a3-chalkfile', 'a3-chalkfile'], ['Find a3-chalkfile', 'a3-chalkfile'],
    ['search for lab_report_v2', 'lab_report_v2'], ['find ICE301-midterm', 'ICE301-midterm'], ['where is a3-chalkfile?', 'a3-chalkfile'],
    ['find notes.txt', 'notes.txt'], ['please find exam_room_list', 'exam_room_list']]) {
    test(`"${msg}" -> VAULT_SEARCH "${query}"`, () => {
      const r = classify(msg);
      assert.equal(r && r.intent, 'VAULT_SEARCH');
      assert.equal(r.entities.query, query);
    });
  }
  for (const msg of ['find a good example of recursion', 'find a step-by-step guide to recursion', 'search for the best way to teach outcomes',
    'find the area of a circle with radius 5', 'find the derivative of x^2 + 3x', 'find 3 examples of good CLOs', 'find a well-known paper on OBE',
    'find me a COVID-19 article', 'find the top 10 tips for lectures']) {
    test(`"${msg}" stays chat (not the vault)`, () => assert.notEqual(rules.classifyByRules(msg)?.intent, 'VAULT_SEARCH'));
  }
  test('mid-conversation peek routes it to the vault (same gate as ai:send)', async () => {
    await h.bootMain();
    const r = await h.invoke('ai:peek-intent', 'find a3-chalkfile', { midChat: true });
    assert.deepEqual([r.branch, r.intent], ['vault', 'VAULT_SEARCH']);
    const c = await h.invoke('ai:peek-intent', 'find a good example of recursion', { midChat: true });
    assert.equal(c.intent, null);
  });
  // Live: mid-chat "find chalkfile" (no file-like token) went to the chat model, which invented a vault answer.
  test('"find <word of a saved title>" is a vault search only when a saved title has that word', () => {
    const { db } = h.freshDb();
    db.prepare("INSERT INTO vault_items (title, type) VALUES ('a3-chalkfile.txt', 'file'), ('Exam duty', 'note')").run();
    assert.equal(fix.vaultTitleHit(db, 'find chalkfile')?.entities.query, 'chalkfile');
    assert.equal(fix.vaultTitleHit(db, 'where is my exam duty note?')?.intent, 'VAULT_SEARCH');
    for (const msg of ['find recursion examples', 'find a good example of recursion', 'tell me about chalkfile', 'find the chalkfile email',
      'find chalkfile and then explain how merge sort works step by step']) {
      assert.equal(fix.vaultTitleHit(db, msg), null, msg);
    }
    assert.equal(fix.vaultTitleHit(null, 'find chalkfile'), null);
  });
});

// DASH-UI7 (live test): "delete class TST499 on Wednesday 2pm" offered every TST499 Wednesday class.
describe('DASH-UI7: delete a class with a time narrows to that class', () => {
  function twoClasses() {
    const { db } = h.freshDb();
    const cid = db.prepare("INSERT INTO courses (code, name) VALUES ('TST499', 'Signals')").run().lastInsertRowid;
    const q = db.prepare('INSERT INTO schedule (course_id, day_of_week, start_time, end_time, room) VALUES (?, 3, ?, ?, ?)');
    const a = q.run(cid, '13:00', '14:30', 'Lab3').lastInsertRowid;
    const b = q.run(cid, '14:00', '15:00', '701').lastInsertRowid;
    return { db, a, b };
  }
  const d = h.src('modules/ai/dash-commands');
  const ids = (r) => (r.data?.buttons || []).map(x => x.action);
  for (const [msg, want] of [['delete class TST499 on Wednesday 2pm', 'b'], ['delete class TST499 on Wednesday at 1pm', 'a'],
    ['delete my TST499 class on Wednesday 14:00', 'b'], ['delete class TST499 on Wednesday 2-3pm', 'b'], ['delete the TST499 class on Wednesday at 2', 'b']]) {
    test(`"${msg}" -> one class`, () => {
      const { db, a, b } = twoClasses();
      const id = want === 'a' ? a : b;
      const r = d.classDelete(db, msg);
      assert.deepEqual(ids(r), [`schedule:delete:${id}`], r.text);
      assert.match(r.text, /^Delete this class\?/);
    });
  }
  test('no time, or a time that matches no class: still lists all of them', () => {
    const { db } = twoClasses();
    assert.equal(ids(d.classDelete(db, 'delete class TST499 on Wednesday')).length, 2);
    assert.equal(ids(d.classDelete(db, 'delete class TST499 on Wednesday 9am')).length, 2);
  });
});
