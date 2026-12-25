'use strict';
// EMAIL-P8 (audit 2026-12-25, D7/D8/D23): trustworthy local categories and one rule for student mail.
//  - the classifier accepts only the six categories and three priorities; anything else keeps the instant
//    category (or stays unclassified); object-wrapped arrays and JSON in prose are read (json-loose)
//  - without the local model it backs off (no model call per poll) and resumes when the model answers
//  - student-mail.js decides "student mail" for every email file; student mail is drafted locally only
// Fake model routers only; every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const C = h.src('modules/email/email-classifier');
const SM = h.src('modules/email/student-mail');
const F = h.src('modules/email/email-filter');
const draft = h.src('modules/email/email-draft');

/** A small student table for pii-guard (it reads only these columns; plain names count as legacy rows). */
function studentTable(names = []) {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE students (id INTEGER PRIMARY KEY, course_id INTEGER, student_id_anon TEXT, name_anon TEXT, enrollment_no_anon TEXT, name_enc TEXT, student_id_enc TEXT, enrollment_no_enc TEXT)');
  names.forEach((n, i) => db.prepare('INSERT INTO students (course_id, student_id_anon, name_anon, enrollment_no_anon, name_enc) VALUES (1, ?, ?, ?, ?)')
    .run(`S${900 + i}`, `Student_S${900 + i}`, `E${900 + i}`, n));
  return db;
}

const mail = (id, extra = {}) => ({ id, subject: `Subject ${id}`, from_name: 'Someone', from_email: 'someone@example.com', snippet: 's', ...extra });
const router = (reply, extra = {}) => ({ ...h.fakeAiRouter({ active: 'ollama', reply }), ...extra });
const cats = (list) => list.map(e => `${e.id}=${e.ai_category || '-'}/${e.ai_priority || '-'}`).join(' ');

describe('EMAIL-P8: the classifier\'s reply is validated (D7, probe C)', () => {
  beforeEach(() => C.resetBackoff());

  test('a garbled id keeps the instant category (never "Personal"); an unknown category or priority is not accepted', async () => {
    const r = router(JSON.stringify([{ id: 'zzz', category: 'Students', priority: 'HIGH' }, { id: 'e2', category: 'Promotions', priority: 'URGENT' }]));
    const out = await C.classifyBatch(r, [mail('e1', { ai_category: 'Work', ai_priority: 'NORMAL' }), mail('e2')], null, 'ollama');
    assert.equal(cats(out), 'e1=Work/NORMAL e2=-/-');
    assert.equal(out[0].ai_classified, undefined, 'not marked as classified by the model');
  });

  test('a valid category with an invalid priority: the category counts, the priority falls back', async () => {
    const out = await C.classifyBatch(router(JSON.stringify([{ id: 'e1', category: 'students', priority: 'URGENT', summary: 'asks for a resit' }])), [mail('e1')], null, 'ollama');
    assert.equal(cats(out), 'e1=Students/NORMAL');
    assert.equal(out[0].ai_classified, true);
    assert.equal(out[0].ai_summary, 'asks for a resit');
  });

  test('object-wrapped arrays and JSON in prose are read', async () => {
    const two = [mail('a1'), mail('a2')];
    const wrapped = await C.classifyBatch(router(JSON.stringify({ emails: [{ id: 'a1', category: 'OTP', priority: 'LOW' }, { id: 'a2', category: 'Work', priority: 'HIGH' }] })), two, null, 'ollama');
    assert.equal(cats(wrapped), 'a1=OTP/LOW a2=Work/HIGH');
    const prose = await C.classifyBatch(router('Sure! Here is the JSON: {"results": [{"id": "a1", "category": "Payments", "priority": "NORMAL"}]} Hope it helps.'), two, null, 'ollama');
    assert.equal(cats(prose), 'a1=Payments/NORMAL a2=-/-');
    const arrayInProse = await C.classifyBatch(router('Result:\n[{"id":"a1","category":"Advertisement","priority":"LOW"},{"id":"a2","category":"Personal","priority":"LOW"}]'), two, null, 'ollama');
    assert.equal(cats(arrayInProse), 'a1=Advertisement/LOW a2=Personal/LOW');
    assert.deepEqual(C.entriesOf('{"id":"x1","category":"Work"}').map(e => e.id), ['x1'], 'a single object');
    assert.throws(() => C.entriesOf('no JSON here at all'));
  });

  test('only the six categories and three priorities, case and plural forgiven', () => {
    assert.deepEqual(['students', 'Student', 'OTP', 'otp', 'advertisements', 'payment', 'WORK', 'personal'].map(C.validCategory),
      ['Students', 'Students', 'OTP', 'OTP', 'Advertisement', 'Payments', 'Work', 'Personal']);
    for (const bad of ['Promotions', 'Spam', 'URGENT', '', null, 7]) assert.equal(C.validCategory(bad), null, String(bad));
    assert.deepEqual(['high', 'Normal', 'LOW', 'urgent', 'medium'].map(C.validPriority), ['HIGH', 'NORMAL', 'LOW', null, null]);
  });
});

describe('EMAIL-P8: no local model -> back off (D8)', () => {
  test('after LOCAL_ONLY_UNAVAILABLE no model call per poll; it resumes when the local model answers again', async () => {
    let now = 1_000_000, up = false, calls = 0;
    C.resetBackoff({ now: () => now });
    const r = {
      async send() { calls++; if (!up) { const e = new Error('local only'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; } return { text: JSON.stringify([{ id: 'p1', category: 'Work', priority: 'NORMAL' }]) }; },
      async isOllamaAvailable() { return up; },
    };
    const many = Array.from({ length: 25 }, (_, i) => mail(`m${i}`));
    const first = await C.classifyBatch(r, many, null, 'claude-login');
    assert.equal(calls, 1, 'one failed call for 25 emails, not one per chunk');
    assert.equal(first.length, 25);
    assert.equal(C.shouldClassify && await C.shouldClassify(r), false);
    for (let poll = 0; poll < 3; poll++) await C.classifyBatch(r, [mail('p1', { ai_category: 'Work' })], null, 'claude-login');
    assert.equal(calls, 1, 'no model call while backing off');
    assert.ok(C.backoffState().until > now);
    up = true;                                   // the teacher starts Ollama
    const back = await C.classifyBatch(r, [mail('p1')], null, 'claude-login');
    assert.equal(calls, 2);
    assert.equal(back[0].ai_category, 'Work');
    assert.deepEqual(C.backoffState(), { failures: 0, until: 0 });
    C.resetBackoff();
  });

  test('the wait grows (2, 4, 8 … minutes, at most 30) while the model stays away', async () => {
    let now = 5_000_000;
    C.resetBackoff({ now: () => now });
    const r = { async send() { const e = new Error('x'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; }, async isOllamaAvailable() { return false; } };
    const waits = [];
    for (let i = 0; i < 6; i++) {
      await C.classifyBatch(r, [mail('w1')], null, 'ollama');
      waits.push((C.backoffState().until - now) / 60000);
      now = C.backoffState().until;                // the next try comes when the wait is over
    }
    assert.deepEqual(waits, [2, 4, 8, 16, 30, 30]);
    C.resetBackoff();
  });

  test('a reply that is not JSON is not a reason to back off (the model is there)', async () => {
    C.resetBackoff();
    await C.classifyBatch(router('not json'), [mail('n1')], null, 'ollama');
    assert.equal(C.backoffState().failures, 0);
  });
});

describe('EMAIL-P8: one rule for student mail (D23)', () => {
  test('addresses: student domains and @diu.edu.bd with digits are students; staff are not', () => {
    for (const a of ['221-15-1234@diu.edu.bd', 'rahim15-1234@s.diu.edu.bd', 'karim@std.diu.edu.bd', 'Rahim2021@DIU.EDU.BD']) assert.equal(SM.isStudentAddress(a), true, a);
    for (const a of ['dean@diu.edu.bd', 'registrar@daffodilvarsity.edu.bd', '221-15-1234@gmail.com', 'nobody', '']) assert.equal(SM.isStudentAddress(a), false, a);
  });

  test('isStudentMail: an address (sender, Reply-To, To, a recipient), an identifier, or the local classifier\'s label', () => {
    const db = studentTable(['Tahmid Anwar']);
    const opts = (o = {}) => ({ db, ...o });
    assert.equal(SM.isStudentMail({ from_email: 'colleague@daffodilvarsity.edu.bd', subject: 'Lab budget' }, opts({ text: 'Please send the marks and the result summary.' })), false,
      'everyday words such as marks or result alone are not student mail');
    assert.equal(SM.isStudentMail({ from_email: '221-15-1234@diu.edu.bd' }, opts()), true);
    assert.equal(SM.isStudentMail({ from_email: 'office@x.edu', reply_to: 'Karim <karim15-9@s.diu.edu.bd>' }, opts()), true, 'Reply-To counts');
    assert.equal(SM.isStudentMail({ from_email: 'me@x.edu', to: 'a@x.edu, 191-35-2345@diu.edu.bd' }, opts()), true, 'To counts');
    assert.equal(SM.isStudentMail({ subject: 'Note' }, opts({ recipients: [{ address: 'x22@diu.edu.bd' }] })), true, 'a new email\'s recipient counts');
    assert.equal(SM.isStudentMail({ from_email: 'a@gmail.com', subject: 'Resit for 221-15-4321' }, opts()), true, 'a DIU ID');
    assert.equal(SM.isStudentMail({ from_email: 'a@gmail.com' }, opts({ text: 'This is Tahmid Anwar from section B.' })), true, 'a name from the student table');
    assert.equal(SM.isStudentMail({ from_email: 'a@gmail.com', ai_category: 'Students' }, opts()), true, 'the local classifier said Students');
    assert.equal(SM.isStudentMail({ from_email: 'a@gmail.com' }, { text: 'hello', db: null, addressesOnly: true }), false);
  });

  test('every place in the email files that decides "student" uses student-mail.js (no private copies of the rule)', () => {
    const dir = path.join(h.ROOT, 'src/modules/email');
    for (const f of ['email-draft.js', 'email-filter.js', 'email-classifier.js', 'rule-engine.js', 'email-insights.js', 'email-focus.js', 'email-search-parse.js', 'email-send-parse.js']) {
      const code = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(l => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
      assert.doesNotMatch(code, /\(s\|std\)\\\.diu|\\d\{3\}-\\d\{2\}-\\d\{3,5\}|hasStudentIdentifier\(.*pii-guard|pii-guard'\)\.hasStudentIdentifier/, `${f} decides "student" on its own`);
    }
    const draftSrc = fs.readFileSync(path.join(dir, 'email-draft.js'), 'utf8');
    assert.match(draftSrc, /require\('\.\/student-mail'\)/);
  });

  test('the filter: an uncategorised student at @diu.edu.bd passes "only student mails" (the model is off)', () => {
    const inbox = [{ id: 's1', from_email: '221-15-1234@diu.edu.bd' }, { id: 't1', from_email: 'dean@diu.edu.bd' }, { id: 'u1', from_email: 'x@gmail.com' }];
    const shown = F.applyFilters(inbox, [{ mode: 'only', categories: ['Students'], until: null }]);
    assert.deepEqual(shown.map(e => e.id), ['s1']);
    assert.equal(F.categoryOf({ from_email: 'dean@diu.edu.bd' }), null);
  });

  test('drafting: mail the local classifier labelled "Students" is written by the local model only, reply or new email', async () => {
    const db = studentTable(['Tahmid Anwar']);
    h.src('modules/security/pii-guard').setDbSource(() => db);
    const row = { id: 'msgLab00001', threadId: 'tLab', from_name: 'Nadia Ferdous', from_email: 'nadia.ferdous@gmail.com', subject: 'Question about the lab',
      message_id: '<lab@x>', references: '', reply_to: '', to: 'teacher@x.edu', text: 'Sir, can I submit the lab report on Monday?', ai_category: 'Students' };
    const ordinary = { ...row, id: 'msgLab00002', from_name: 'Office', from_email: 'office@daffodilvarsity.edu.bd', subject: 'Room booking', text: 'The room is booked.', ai_category: 'Work' };
    draft.reset();
    draft.configure({ loadEmail: async (id) => [row, ordinary].find(e => e.id === id), sendReply: async () => ({}), recentEmails: () => [row, ordinary] });
    const ai = h.fakeAiRouter({ active: 'claude', reply: 'Dear Nadia,\n\nYes.\n\nBest regards,' });
    const deps = { aiRouter: ai, activeModel: 'claude', apiKey: 'k' };
    draft.noteEmail(row.id);
    await draft.handleReply({ intent: 'EMAIL_REPLY', raw_query: 'reply to it saying yes', entities: {} }, deps);
    assert.equal(ai.calls.at(-1).options.localOnly, true, 'the inbox label alone keeps it local');
    draft.noteEmail(ordinary.id);
    await draft.handleReply({ intent: 'EMAIL_REPLY', raw_query: 'reply to it saying thanks', entities: {} }, deps);
    assert.equal(ai.calls.at(-1).options.localOnly, false, 'ordinary mail may use the active provider');
    await draft.handleSend({ intent: 'EMAIL_SEND', raw_query: 'send an email to nadia.ferdous@gmail.com saying the lab is open', entities: {} }, deps);
    assert.equal(ai.calls.at(-1).options.localOnly, true, 'a new email to someone the classifier labelled a student stays local');
  });
});
