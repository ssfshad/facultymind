'use strict';
// Live bugs from Shad's 2026-12-11 afternoon test (bugs/ folder): each one is reproduced the way the app
// hit it, through the real wiring where the earlier tests only covered the pure function.
//
//   BUG-ER1  "Filter out all the advertisement emails" -> "Sorry, I couldn't understand that email rule"
//            (rule-engine.js called db.prepare on the database MODULE; every save threw).
//   FILTER   "Show me all the advertisement emails" cleared the filters instead of showing just those.
//   COUNT    "How many emails came to me today" answered with the latest email, not a count.
//   REMIND   "Remind me thirty minutes before the class on Saturday" (ICE420 11:00) was set for 09:00.
//   SELECT   the Day dropdown of Add Class opened as a white list in dark mode (color-scheme).
//   SEND     "can't send emails": a new email by chat/voice, the address typed when DASH does not know it.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const router = h.src('modules/ai/module-router');
const rules = h.src('modules/ai/intent-rules');
const fixups = h.src('modules/ai/entity-fixups');
const notif = h.src('modules/email/notifications');

const deps = (db, ai = h.fakeAiRouter({ active: 'ollama' })) => ({ db, aiRouter: ai, apiKey: null, activeModel: 'ollama' });

describe('BUG-ER1: email filters through the real database module', () => {
  let dbmod, R;
  before(() => {
    dbmod = h.src('database/db');
    dbmod.openDatabase();               // what main.js does at boot: the one connection rule-engine must use
    R = h.src('modules/email/rule-engine');
  });
  test('the rule engine never touches the database module as if it were a connection', () => {
    const src = fs.readFileSync(path.join(h.ROOT, 'src/modules/email/rule-engine.js'), 'utf8');
    assert.doesNotMatch(src, /\bdb\.(prepare|exec|transaction)\(/, 'db.prepare on the module exports was the live bug');
    assert.doesNotMatch(src, /database = db\)/);
  });
  test('"Filter out all the advertisement emails" saves and applies with NO database handed in', () => {
    R.clearFilters();
    const said = R.applyFilterCommand('Filter out all the advertisement emails');
    assert.match(said, /Hiding advertisement emails until you clear it/);
    assert.deepEqual(R.activeFilters().map(f => [f.mode, f.categories]), [['hide', ['Advertisement']]]);
    assert.match(R.applyFilterCommand('show all emails'), /cleared/);
    assert.equal(R.activeFilters().length, 0);
  });
  test('the chat handler answers from the rules, never "Sorry, I couldn\'t understand"', async () => {
    const ai = h.fakeAiRouter({ active: 'ollama', reply: 'not json' });
    const r = await router.route(rules.classifyByRules('Filter out all the advertisement emails'), deps(null, ai));
    assert.match(r.text, /Hiding advertisement emails/);
    assert.equal(ai.calls.length, 0, 'no model call for a sentence the rules read');
    const r2 = await router.route(rules.classifyByRules('Show me all the advertisement emails'), deps(null, ai));
    assert.match(r2.text, /Showing only advertisement emails/);
    assert.equal(ai.calls.length, 0);
    R.clearFilters();
  });
});

describe('FILTER: "show me the X emails" means only those', () => {
  const F = h.src('modules/email/email-filter');
  test('show me (all) the advertisement emails -> only Advertisement', () => {
    for (const s of ['Show me all the advertisement emails', 'show me the ads emails', 'list my student emails', 'show student mails']) {
      const f = F.parseFilterCommand(s);
      assert.deepEqual([f.mode, f.categories], ['only', [/student/i.test(s) ? 'Students' : 'Advertisement']], s);
    }
  });
  test('filter out / clear still read as before', () => {
    assert.deepEqual(F.parseFilterCommand('Filter out all the advertisement emails').mode, 'hide');
    assert.deepEqual(F.parseFilterCommand('show all emails'), { clear: true });
    assert.deepEqual(F.parseFilterCommand('clear the advertisement filter'), { clear: true });
    assert.deepEqual(F.parseFilterCommand('show everything in my inbox'), { clear: true });
    assert.equal(F.parseFilterCommand('show all students'), null);
    assert.equal(F.parseFilterCommand('show me the exam schedule'), null);
  });
  test('both sentences route to EMAIL_RULE', () => {
    for (const s of ['Filter out all the advertisement emails', 'Show me all the advertisement emails']) assert.equal(rules.classifyByRules(s)?.intent, 'EMAIL_RULE', s);
  });
});

describe('COUNT: how many emails', () => {
  const today = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const yesterday = () => new Date(Date.now() - 36 * 3600 * 1000).toISOString();
  const INBOX = [
    { id: 'a', from_name: 'Facebook', subject: 'Changes to message requests', received_at: today(9), ai_category: 'Advertisement' },
    { id: 'b', from_name: 'Rahim', subject: 'Lab report', received_at: today(10, 30), ai_category: 'Students' },
    { id: 'c', from_name: 'Dean', subject: 'Meeting', received_at: today(8), ai_category: 'Work' },
    { id: 'd', from_name: 'Old', subject: 'Yesterday', received_at: yesterday(), ai_category: 'Work' },
    { id: 'e', from_name: 'Older', subject: 'Promo', received_at: yesterday(), labels: ['CATEGORY_PROMOTIONS'] },
  ];
  test('the sentence routes to EMAIL_FETCH, not to the email memory', () => {
    for (const s of ['How many emails came to me today', 'how many new emails do I have', 'how many emails arrived today', 'koyta email ashche ajke']) {
      assert.equal(rules.classifyByRules(s)?.intent, 'EMAIL_FETCH', s);
    }
    assert.equal(rules.classifyByRules('how many emails did I send today')?.intent, 'EMAIL_MEMORY');
    assert.equal(rules.classifyByRules('how many emails are in my email memory')?.intent, 'EMAIL_MEMORY');
  });
  test('today: a count by category, not the latest email', async () => {
    notif.rememberInbox(INBOX);
    const r = await router.route({ intent: 'EMAIL_FETCH', raw_query: 'How many emails came to me today', entities: {} }, deps(null));
    assert.match(r.text, /^\*\*3\*\* emails came in today: 1 from students, 1 work, 1 advertisements\./);
    assert.doesNotMatch(r.text, /Latest:/);
  });
  test('all cached: the whole snapshot; a plain fetch still gives the latest email', async () => {
    notif.rememberInbox(INBOX);
    const r = await router.route({ intent: 'EMAIL_FETCH', raw_query: 'how many emails do I have', entities: {} }, deps(null));
    assert.match(r.text, /\*\*5\*\* emails in your recent inbox: 1 from students, 2 work, 2 advertisements/);
    const plain = await router.route({ intent: 'EMAIL_FETCH', raw_query: 'any new emails?', entities: {} }, deps(null));
    assert.match(plain.text, /Latest: \*\*/);
  });
  test('nothing today', async () => {
    notif.rememberInbox(INBOX.slice(3));
    const r = await router.route({ intent: 'EMAIL_FETCH', raw_query: 'how many emails came today', entities: {} }, deps(null));
    assert.match(r.text, /^No email has come in today/);
  });
});

describe('REMIND: N minutes before the class', () => {
  let db;
  const nextSat = () => { const d = new Date(); d.setHours(11, 0, 0, 0); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7)); if (d.getTime() - 30 * 60000 <= Date.now()) d.setDate(d.getDate() + 7); return d; };
  beforeEach(() => {
    db = h.freshDb().db;
    db.exec('DELETE FROM schedule; DELETE FROM tasks;');
    const id = db.prepare("INSERT INTO courses (code, name) VALUES ('ICE420', 'Networks')").run().lastInsertRowid;
    db.prepare("INSERT INTO schedule (course_id, day_of_week, start_time, end_time, room) VALUES (?, 6, '11:00', '13:30', '405')").run(id);
  });
  test('the words are read: digits, words, hours, a named course, a day', () => {
    assert.deepEqual(fixups.parseBeforeClass('Remind me thirty minutes before the class on Saturday'), { minutes: 30, day: 6, relative: null, course: null });
    assert.deepEqual(fixups.parseBeforeClass('remind me 10 mins before my ICE420 class'), { minutes: 10, day: null, relative: null, course: 'ICE420' });
    assert.deepEqual(fixups.parseBeforeClass('remind me an hour before class tomorrow'), { minutes: 60, day: null, relative: 'tomorrow', course: null });
    assert.deepEqual(fixups.parseBeforeClass('remind me half an hour before the lecture').minutes, 30);
    assert.equal(fixups.parseBeforeClass('remind me tomorrow to call the dean'), null);
    assert.equal(fixups.parseBeforeClass('remind me 30 minutes before the meeting'), null);
  });
  test('"in thirty minutes" and "forty five" work like digits', () => {
    const now = new Date(2026, 11, 11, 15, 0);
    assert.equal(fixups.parseWhen('remind me in thirty minutes to call the dean', now), '2026-12-11T15:30:00');
    assert.equal(fixups.parseWhen('remind me in half an hour', now), '2026-12-11T15:30:00');
    assert.equal(fixups.parseWhen('remind me in forty five minutes', now), '2026-12-11T15:45:00');
    assert.equal(fixups.wordNumber('forty-five'), 45);
    assert.equal(fixups.wordNumber('ninety nine'), 99);
    assert.equal(fixups.wordNumber('hello'), null);
  });
  test('the live sentence lands 30 minutes before ICE420, not at 09:00', async () => {
    const msg = 'Remind me thirty minutes before the class on Saturday';
    const intent = { intent: 'REMINDER_SET', raw_query: msg, entities: fixups.quickEntities('REMINDER_SET', msg) };
    assert.match(intent.entities.datetime, /T09:00:00$/, 'the old path: the day default');
    const r = await router.route(intent, deps(db));
    assert.match(r.text, /Reminder set for .*10:30.* \(30 minutes before ICE420 starts at 11:00\)/);
    assert.match(r.text, /ICE420 class at 11:00 in room 405/);
    const row = db.prepare('SELECT title, reminder_datetime FROM tasks ORDER BY id DESC LIMIT 1').get();
    const want = new Date(nextSat().getTime() - 30 * 60000);
    assert.equal(new Date(row.reminder_datetime).getTime(), want.getTime());
    assert.equal(row.title, 'ICE420 class at 11:00 in room 405');
    assert.ok(r.data.buttons.some(b => /Cancel reminder/.test(b.label)));
  });
  test('a named course and a day with no class', async () => {
    const r1 = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me 10 minutes before my ICE420 class', entities: {} }, deps(db));
    assert.match(r1.text, /10 minutes before ICE420 starts at 11:00/);
    const r2 = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me 15 minutes before the class on Friday', entities: {} }, deps(db));
    assert.match(r2.text, /couldn't find a class on Friday/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1);
  });
  test('two classes that day and none named: it asks, with one button per class', async () => {
    const id = db.prepare("INSERT INTO courses (code, name) VALUES ('ICE301', 'Data Structures')").run().lastInsertRowid;
    db.prepare("INSERT INTO schedule (course_id, day_of_week, start_time, end_time, room) VALUES (?, 6, '14:00', '15:30', '301')").run(id);
    const r = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me 20 minutes before the class on Saturday', entities: {} }, deps(db));
    assert.match(r.text, /2 classes on Saturday.*Which one/);
    assert.deepEqual(r.data.buttons.map(b => b.label), ['ICE420 at 11:00', 'ICE301 at 14:00']);
    assert.match(r.data.buttons[1].action, /^ask:remind me 20 minutes before my ICE301 class on Saturday$/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 0);
  });
  test('an ordinary reminder is unchanged', async () => {
    const r = await router.route({ intent: 'REMINDER_SET', raw_query: 'remind me tomorrow at 9am to print the papers', entities: { reminder_text: 'Print the papers', datetime: null } }, deps(db));
    assert.match(r.text, /Reminder set for .*09:00/);
    assert.match(r.text, /Print the papers/);
  });
});

describe('SELECT: native dropdowns follow the theme', () => {
  test('main.css sets color-scheme for dark (default) and light', () => {
    const css = fs.readFileSync(path.join(h.ROOT, 'src/renderer/styles/main.css'), 'utf8');
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    assert.match(root, /color-scheme:\s*dark/, 'dark is the default theme');
    const light = css.slice(css.indexOf('[data-theme="light"] {'), css.indexOf('}', css.indexOf('[data-theme="light"] {')));
    assert.match(light, /color-scheme:\s*light/);
    const media = css.slice(css.indexOf('@media (prefers-color-scheme: light)'), css.indexOf('/* Manual theme toggle override */'));
    assert.match(media, /color-scheme:\s*light/);
  });
});

describe('SEND: a new email by chat or voice', () => {
  const draft = h.src('modules/email/email-draft');
  const P = h.src('modules/email/email-send-parse');
  const { decide } = h.src('main/dash2-app-router');
  let sent, ai;
  const INBOX = [{ id: 'k1', from_name: 'Karim Ahmed', from_email: 'karim@daffodilvarsity.edu.bd', subject: 'Lab booking' }];
  function setup(reply = 'Dear Rahim,\n\nThe Sunday class is cancelled.\n\nBest regards,') {
    draft.reset(); sent = [];
    draft.configure({ loadEmail: async () => null, sendReply: async (p) => { sent.push(p); return { id: 's1' }; }, recentEmails: () => INBOX });
    ai = h.fakeAiRouter({ active: 'ollama', reply });
    return { aiRouter: ai, activeModel: 'ollama', apiKey: null, db: null };
  }
  const send = (text, extra = {}) => router.route({ intent: 'EMAIL_SEND', raw_query: text, entities: {}, ...extra }, setupDeps);
  let setupDeps;
  beforeEach(() => { setupDeps = setup(); });

  test('the sentences are read; replies and fragments are not', () => {
    assert.deepEqual(P.parseSendRequest('send an email to rahim@diu.edu.bd saying the Sunday class is cancelled'),
      { toAddress: 'rahim@diu.edu.bd', toName: null, saying: 'the Sunday class is cancelled', subject: null });
    assert.deepEqual(P.parseSendRequest('Email the dean about the lab budget'), { toAddress: null, toName: 'the dean', saying: 'the lab budget', subject: null });
    assert.equal(P.parseSendRequest('send an email to rahim at gmail dot com saying hello with subject Lab timing').toAddress, 'rahim@gmail.com');
    assert.equal(P.parseSendRequest('send an email to rahim at gmail dot com saying hello with subject Lab timing').subject, 'Lab timing');
    assert.equal(P.parseSendRequest('reply to rahim saying ok'), null);
    assert.equal(P.parseSendRequest('send it'), null);
    assert.equal(P.parseSendRequest('send an email to everyone about the exam'), null);
    assert.equal(P.addressIn('it is rahim.uddin@diu.edu.bd.'), 'rahim.uddin@diu.edu.bd');
    assert.equal(P.addressIn('rahim underscore uddin at gmail dot com'), 'rahim_uddin@gmail.com');
  });
  test('routing: the chat rules and DASH voice both hand it to FacultyMind; a reply to a named person is a reply (EMAIL-P4)', () => {
    assert.equal(rules.classifyByRules('send an email to rahim@diu.edu.bd saying the class is cancelled')?.intent, 'EMAIL_SEND');
    assert.equal(rules.classifyByRules('email the dean about the lab budget')?.intent, 'EMAIL_SEND');
    assert.equal(rules.classifyByRules('Draft a reply to the last email from the department head')?.intent, 'EMAIL_REPLY');
    assert.equal(rules.classifyByRules('reply to the registrar saying I will attend')?.intent, 'EMAIL_REPLY');
    assert.equal(decide('send an email to the dean about the lab budget').intent, 'EMAIL_SEND');
    assert.equal(decide('send an email in gmail to rahim saying hi').handled, false, 'Gmail in the browser is DASH\'s');
  });
  test('an address given: a draft card, nothing sent until the Send button', async () => {
    const r = await send('send an email to rahim@diu.edu.bd saying the Sunday class is cancelled');
    assert.match(r.text, /Here is the email\. Email to rahim@diu\.edu\.bd, "The Sunday class is cancelled"\. Not sent yet\./);
    assert.match(r.text, /\*\*To:\*\* rahim@diu\.edu\.bd/);
    assert.match(r.text, /The Sunday class is cancelled\./);
    assert.equal(sent.length, 0);
    assert.equal(ai.calls.length, 1);
    assert.match(ai.calls[0].options.systemPrompt, /You write emails for a university teacher/);
    assert.equal(ai.calls[0].options.localOnly, false, 'no student data: the active provider may write it');
    const id = r.data.buttons.find(b => /Send/.test(b.label)).action.replace('email:send:', '');
    const s = await draft.sendPending(id);
    assert.equal(s.ok, true);
    assert.match(s.text, /Sent your email to \*\*rahim@diu\.edu\.bd\*\*/);
    assert.equal(sent[0].to, 'rahim@diu.edu.bd');
    assert.equal(sent[0].subject, 'The Sunday class is cancelled');
    assert.equal(sent[0].threadId, null, 'a new email, not a reply in a thread');
    assert.equal(sent[0].inReplyToMessageId, '');
  });
  test('a name the inbox knows is resolved; a name it does not know is asked for, typed', async () => {
    const known = await send('email Karim saying the lab is booked for Monday');
    assert.match(known.text, /\*\*To:\*\* Karim Ahmed <karim@daffodilvarsity\.edu\.bd>/);
    draft.reset(); setupDeps = setup();
    const r = await send('Send an email to the dean about the lab budget');
    assert.match(r.text, /I don't have an email address for \*\*the dean\*\*\. Please type it here/);
    assert.equal(ai.calls.length, 0);
    assert.equal(draft.pending(), null, 'no draft yet');
    // the next message holds the address: it continues the SAME request
    const follow = draft.followUpIntent('dean@daffodilvarsity.edu.bd');
    assert.equal(follow.intent, 'EMAIL_SEND');
    assert.equal(follow.entities.pendingAddress, 'dean@daffodilvarsity.edu.bd');
    assert.equal(decide('dean@daffodilvarsity.edu.bd').intent, 'EMAIL_SEND', 'by voice/typed to DASH too');
    const r2 = await router.route(follow, setupDeps);
    assert.match(r2.text, /Email to the dean, "The lab budget"/);
    assert.match(r2.text, /\*\*To:\*\* dean <dean@daffodilvarsity\.edu\.bd>/);
    assert.match(ai.calls[0].message, /What the teacher wants to say: the lab budget/);
    assert.equal(draft.followUpIntent('dean@daffodilvarsity.edu.bd'), null, 'answered once');
  });
  test('while an address is awaited, "cancel" drops it and other chat is untouched', async () => {
    await send('email the registrar asking for the exam dates');
    assert.equal(draft.followUpIntent('what is my schedule today'), null);
    assert.ok(draft.awaitingAddress());
    const c = draft.followUpIntent('never mind');
    assert.equal(c.entities.op, 'cancel');
    assert.match((await router.route(c, setupDeps)).text, /no email/i);
    assert.equal(draft.awaitingAddress(), null);
    assert.equal(draft.followUpIntent('rahim@diu.edu.bd'), null, 'no question open: an address alone is not a command');
  });
  test('a student address or a student identifier keeps the writing on the local model', async () => {
    const r = await send('send an email to 221-15-4567@s.diu.edu.bd saying your lab report is accepted');
    assert.match(r.text, /Not sent yet/);
    assert.equal(ai.calls[0].options.localOnly, true);
  });
  test('no AI at all: a plain template is shown, still not sent', async () => {
    const d = { aiRouter: null, activeModel: 'claude', apiKey: null, db: null };
    const r = await router.route({ intent: 'EMAIL_SEND', raw_query: 'send an email to rahim@diu.edu.bd saying the viva is on Monday', entities: {} }, d);
    assert.match(r.text, /Dear rahim@diu\.edu\.bd,|Dear Sir\/Madam,/);
    assert.match(r.text, /The viva is on Monday\./);
    assert.doesNotMatch(r.text, /Thank you for your email/);
    assert.equal(sent.length, 0);
  });
  test('"send it" after the card sends the new email by words', async () => {
    await send('send an email to rahim@diu.edu.bd saying the Sunday class is cancelled');
    const f = draft.followUpIntent('send it');
    assert.equal(f.intent, 'EMAIL_REPLY_FOLLOWUP');
    const r = await router.route(f, setupDeps);
    assert.match(r.text, /Sent your email/);
    assert.equal(sent.length, 1);
  });
});
