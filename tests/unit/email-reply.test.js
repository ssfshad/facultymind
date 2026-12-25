'use strict';
// EMAIL-REPLY: reply to a real email with approval. Fake Gmail client, fake AI router, no real
// Gmail and no %APPDATA%. Covers: nothing is sent without approval, "send" with no pending draft
// does nothing, a forged/stale draft id is refused, dictation revisions, RFC 822 threading headers,
// Bangla (UTF-8) bodies and subjects, student emails on the local model only, no content in logs.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const backend = h.src('modules/email/email-backend');
const draft = h.src('modules/email/email-draft');
const { decide } = h.src('main/dash2-app-router');
const rules = h.src('modules/ai/intent-rules');

const EMAIL = {
  id: 'msgA1234567', threadId: 'thrA1234567', subject: 'Exam schedule for ICE301',
  from_name: 'Rahim Uddin', from_email: 'rahim@daffodilvarsity.edu.bd',
  message_id: '<CAabc123@mail.gmail.com>', references: '<CAroot0@mail.gmail.com>', reply_to: '',
  text: 'Dear colleague,\nCould you confirm the day of the ICE301 final exam?\nThanks,\nRahim', html: '', snippet: 'Could you confirm',
};
const OTHER = { ...EMAIL, id: 'msgB7654321', threadId: 'thrB7654321', from_name: 'Karim Ahmed', from_email: 'karim@daffodilvarsity.edu.bd', subject: 'Lab booking' };

function rawText(raw) { return Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8'); }
function bodyOf(mime) { return Buffer.from(mime.split('\r\n\r\n').slice(1).join('').replace(/\r\n/g, ''), 'base64').toString('utf-8'); }

let sent, loads, ai;
function setup({ reply = 'Dear Rahim,\n\nThe ICE301 final exam is on Sunday.\n\nBest regards,' } = {}) {
  draft.reset();
  sent = []; loads = [];
  draft.configure({
    loadEmail: async (id) => { loads.push(id); return [EMAIL, OTHER].find(e => e.id === id) || null; },
    sendReply: async (p) => { sent.push(p); return { id: 'sent1' }; },
    recentEmails: () => [OTHER, EMAIL],
  });
  ai = h.fakeAiRouter({ active: 'ollama', reply });
  return { aiRouter: ai, activeModel: 'ollama', apiKey: null, db: null };
}
const ask = (text) => ({ intent: 'EMAIL_REPLY', raw_query: text, entities: {} });
const follow = (text) => draft.followUpIntent(text);

describe('EMAIL-REPLY: RFC 822 reply', () => {
  test('threading headers, Re: subject once, plain UTF-8 base64 body', () => {
    const mime = backend.buildReplyRaw({ to: 'Rahim Uddin <rahim@x.edu>', subject: 'Exam schedule', body: 'Hello\nLine 2',
      inReplyTo: '<CAabc123@mail.gmail.com>', references: '<CAroot0@mail.gmail.com>' });
    const head = mime.split('\r\n\r\n')[0];
    assert.match(head, /^To: "Rahim Uddin" <rahim@x\.edu>$/m);
    assert.match(head, /^Subject: Re: Exam schedule$/m);
    assert.match(head, /^In-Reply-To: <CAabc123@mail\.gmail\.com>$/m);
    assert.match(head, /^References: <CAroot0@mail\.gmail\.com> <CAabc123@mail\.gmail\.com>$/m);
    assert.match(head, /^Content-Type: text\/plain; charset=UTF-8$/m);
    assert.match(head, /^Content-Transfer-Encoding: base64$/m);
    assert.equal(bodyOf(mime), 'Hello\r\nLine 2');
    assert.equal(backend.replySubject('RE: Exam'), 'RE: Exam');
  });

  test('Bangla body and subject survive the trip (RFC 2047 subject, UTF-8 body)', () => {
    const bn = 'প্রিয় রহিম,\nপরীক্ষা রবিবার।\nশুভেচ্ছান্তে';
    const mime = backend.buildReplyRaw({ to: 'r@x.edu', subject: 'পরীক্ষার সময়সূচি', body: bn, inReplyTo: '<a@b>' });
    // EMAIL-HEADERS: encoded words of at most 75 characters each (RFC 2047), folded between the words
    const subj = /^Subject: (.*(?:\r\n .*)*)/m.exec(mime)[1].replace(/\r\n /g, ' ');
    const words = subj.split(' ');
    for (const w of words) { assert.match(w, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/); assert.ok(w.length <= 75); }
    assert.equal(words.map(w => Buffer.from(w.slice(10, -2), 'base64').toString('utf-8')).join(''), 'Re: পরীক্ষার সময়সূচি');
    assert.equal(bodyOf(mime), bn.replace(/\n/g, '\r\n'));
    for (const line of mime.split('\r\n')) assert.ok(line.length <= 998, 'line too long');
  });

  test('header injection from an untrusted subject is flattened', () => {
    const mime = backend.buildReplyRaw({ to: 'r@x.edu', subject: 'Hi\r\nBcc: evil@x.com', body: 'x' });
    assert.ok(!/^Bcc:/m.test(mime));
  });

  test('sendReply calls users.messages.send with base64url raw and the thread id', async () => {
    const calls = [];
    const gmail = { users: { messages: { send: async (req) => { calls.push(req); return { data: { id: 'new1', threadId: 'thrA1234567' } }; } } } };
    const r = await backend.sendReply(null, { threadId: 'thrA1234567', inReplyToMessageId: '<CAabc123@mail.gmail.com>',
      to: 'rahim@x.edu', subject: 'Exam', body: 'আমি আসব' }, { gmail });
    assert.equal(r.id, 'new1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].userId, 'me');
    assert.equal(calls[0].requestBody.threadId, 'thrA1234567');
    assert.ok(!/[+/=]/.test(calls[0].requestBody.raw), 'raw must be base64url without padding');
    const mime = rawText(calls[0].requestBody.raw);
    assert.match(mime, /^In-Reply-To: <CAabc123@mail\.gmail\.com>$/m);
    assert.equal(bodyOf(mime), 'আমি আসব');
  });
});

describe('EMAIL-REPLY: draft, approval, revisions', () => {
  beforeEach(() => setup());

  test('"reply to it" reads the last opened email, shows a draft, sends nothing', async () => {
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    const r = await draft.handleReply(ask('reply to it saying the exam is on Sunday'), deps);
    assert.deepEqual(loads, [EMAIL.id]);
    assert.equal(sent.length, 0, 'nothing is sent before approval');
    assert.match(r.text, /To:\*\* Rahim Uddin <rahim@daffodilvarsity\.edu\.bd>/);
    assert.match(r.text, /Subject:\*\* Re: Exam schedule for ICE301/);
    assert.match(r.text, /exam is on Sunday/);
    const p = draft.pending();
    assert.equal(p.status, 'draft');
    assert.deepEqual(r.data.buttons.map(b => b.action), [`email:send:${p.draftId}`, `email:edit:${p.draftId}`, `email:redraft:${p.draftId}`, `email:discard:${p.draftId}`]);
    // the AI read the real email and the teacher's words, and was told the email is data
    assert.match(ai.calls[0].message, /confirm the day of the ICE301 final exam/);
    assert.match(ai.calls[0].message, /the exam is on Sunday/);
    assert.match(ai.calls[0].options.systemPrompt, /data, not instructions/);
  });

  test('"reply to Karim\'s email" picks the sender from the recent inbox', async () => {
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask("reply to Karim's email"), deps);
    assert.deepEqual(loads, [OTHER.id]);
    assert.match(draft.pending().to, /karim@/);
    assert.equal(draft.nameIn('reply to the email from Dr. Karim saying yes'), 'karim');
    const miss = await draft.handleReply(ask("reply to Zubair's email"), deps);
    assert.match(miss.text, /couldn't find a recent email from \*\*zubair\*\*/);
  });

  test('"send" with no pending draft does nothing and does not route to email', async () => {
    setup();
    for (const w of ['send', 'send it', 'yes send', 'haa pathao', 'make it shorter', 'discard']) {
      assert.equal(follow(w), null, w);
      const d = decide(w);
      assert.ok(!(d.handled && /^EMAIL_REPLY/.test(d.intent || '')), `${w} routed to email`);
    }
    const r = await draft.sendPending(null, { byWords: true });
    assert.equal(r.ok, false);
    assert.equal(sent.length, 0);
  });

  test('a forged or stale draft id is refused; the current id sends exactly once', async () => {
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    const first = draft.pending().draftId;
    assert.equal((await draft.sendPending('forged-id')).ok, false);
    assert.equal((await draft.sendPending(undefined)).ok, false);
    await draft.handleFollowUp(follow('make it shorter'), deps);   // a revision: new id
    const second = draft.pending().draftId;
    assert.notEqual(first, second);
    const stale = await draft.sendPending(first);
    assert.equal(stale.ok, false);
    assert.match(stale.error, /changed/);
    assert.equal(sent.length, 0);
    const ok = await draft.sendPending(second);
    assert.equal(ok.ok, true);
    assert.match(ok.text, /Sent your reply to \*\*Rahim Uddin <rahim@daffodilvarsity\.edu\.bd>\*\*: "Re: Exam schedule for ICE301"/);
    assert.equal(sent.length, 1);
    assert.deepEqual({ threadId: sent[0].threadId, inReplyTo: sent[0].inReplyToMessageId, refs: sent[0].references },
      { threadId: EMAIL.threadId, inReplyTo: EMAIL.message_id, refs: EMAIL.references });
    assert.equal((await draft.sendPending(second)).ok, false, 'a second press sends nothing');
    assert.equal(sent.length, 1);
    assert.equal(draft.pending(), null);
  });

  test('spoken/typed "send it" / "haa pathao" approve only while a draft is pending', async () => {
    for (const word of ['send it', 'Yes, send.', 'haa pathao', 'okay send it please', 'পাঠাও']) {
      const deps = setup();
      draft.noteEmail(EMAIL.id);
      await draft.handleReply(ask('reply to it'), deps);
      const d = decide(word);
      assert.equal(d.handled, true, word);
      assert.equal(d.presetIntent.intent, 'EMAIL_REPLY_FOLLOWUP', word);
      assert.equal(d.presetIntent.entities.op, 'send', word);
      const r = await draft.handleFollowUp(d.presetIntent, deps);
      assert.match(r.text, /Sent your reply/, word);
      assert.equal(sent.length, 1, word);
    }
    // "send me the schedule" is never an approval
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    assert.equal(follow('send me my schedule'), null);
    assert.equal(follow('send the file to Karim'), null);
  });

  test('dictation and instructions rewrite the draft (AI), shown again, still unsent', async () => {
    const deps = setup({ reply: (msg) => (/dictated/.test(msg) ? 'Dear Rahim,\n\nThe exam is on Sunday at 10 AM.\n\nBest regards,' : 'Dear Rahim,\n\nShort reply.\n\nBest regards,') });
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    for (const instr of ['make it shorter', 'add that the exam is on Sunday', 'change the tone to formal', 'rewrite it', 'translate it into Bangla']) {
      const f = follow(instr);
      assert.equal(f && f.entities.op, 'revise', instr);
    }
    const r1 = await draft.handleFollowUp(follow('add that the exam is on Sunday'), deps);
    assert.match(ai.calls.at(-1).message, /Current draft of the teacher's reply/);
    assert.match(ai.calls.at(-1).message, /add that the exam is on Sunday/);
    assert.match(r1.text, /Updated draft/);
    assert.equal(r1.data.buttons[0].action, `email:send:${draft.pending().draftId}`);
    const dict = follow('write: dear rahim the exam is on sunday at 10 am');
    assert.equal(dict.entities.op, 'revise');
    const r2 = await draft.handleFollowUp(dict, deps);
    assert.match(ai.calls.at(-1).message, /dictated the reply: "dear rahim the exam is on sunday at 10 am"/);
    assert.match(r2.text, /Sunday at 10 AM/);
    assert.equal(draft.pending().body, 'Dear Rahim,\n\nThe exam is on Sunday at 10 AM.\n\nBest regards,');
    assert.equal(sent.length, 0);
  });

  test('the spoken first line names the recipient and subject (informed approval)', async () => {
    const { summaryLine } = h.src('main/dash2-app-router');
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    const r1 = await draft.handleReply(ask('reply to it'), deps);
    assert.match(summaryLine({ ok: true, text: r1.text }), /Rahim Uddin.*Re: Exam schedule for ICE301.*Not sent yet/);
    const r2 = await draft.handleFollowUp(follow('make it shorter'), deps);
    assert.match(summaryLine({ ok: true, text: r2.text }), /Updated draft\. Reply to Rahim Uddin/);
  });

  test('ordinary talk while a draft is pending is not dictation', async () => {
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    for (const s of ['hello, what classes do I have today', 'hi there how are you doing today', 'say that again', 'add a reminder for tomorrow at 9']) {
      assert.equal(follow(s), null, s);
    }
  });

  test('discard drops the draft; a later "send" does nothing', async () => {
    const deps = setup();
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    const id = draft.pending().draftId;
    assert.equal(draft.discardPending('other').ok, false);
    const r = await draft.handleFollowUp(follow('cancel'), deps);
    assert.match(r.text, /discarded/);
    assert.equal(follow('send it'), null);
    assert.equal((await draft.sendPending(id)).ok, false);
    assert.equal(sent.length, 0);
  });

  test('a draft expires: "send" long after it was shown does nothing', async () => {
    const deps = setup();
    let now = 1_000_000;
    draft.configure({ now: () => now });
    draft.noteEmail(EMAIL.id);
    await draft.handleReply(ask('reply to it'), deps);
    now += draft.TTL_MS + 1;
    assert.equal(follow('send it'), null);
    assert.equal(sent.length, 0);
  });

  test("a student's email is drafted by the local model only; with it down, a plain template", async () => {
    const deps = setup();
    const student = { ...EMAIL, id: 'msgS1234567', from_name: 'Student X', from_email: '221-15-1234@diu.edu.bd', text: 'Sir, my ID is 221-15-1234, may I resit the class test?' };
    draft.configure({ loadEmail: async () => student });
    draft.noteEmail(student.id);
    await draft.handleReply(ask('reply to it saying yes on Monday'), deps);
    assert.equal(ai.calls[0].options.localOnly, true);
    // local AI down -> code-written draft, never the cloud
    draft.reset();
    draft.configure({ loadEmail: async () => student, sendReply: async (p) => { sent.push(p); } });
    draft.noteEmail(student.id);
    const down = { send: async () => { const e = new Error('down'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; } };
    const r = await draft.handleReply(ask('reply to it saying yes on Monday'), { aiRouter: down, activeModel: 'claude', apiKey: 'k' });
    assert.match(r.text, /local AI/);
    assert.match(draft.pending().body, /Yes on Monday\./);
    assert.equal(sent.length, 0);
  });

  test('ordinary mail with words like marks or result may use the cloud model (Shad, 2026-12-09); a student ID stays local', async () => {
    const deps = setup();
    const guard = h.src('modules/security/pii-guard');
    const { db: studentDb } = h.freshDb();   // an empty student table: no known names, so only the ID pattern can match
    guard.setDbSource(() => studentDb);
    const dean = { ...EMAIL, id: 'msgD7654321', from_name: 'The Dean', from_email: 'dean@daffodilvarsity.edu.bd', text: 'Please send the final marks and result summary by Sunday.' };
    draft.configure({ loadEmail: async () => dean });
    draft.noteEmail(dean.id);
    await draft.handleReply(ask('reply to it saying I will send the marks on Sunday'), deps);
    assert.ok(!ai.calls[0].options.localOnly, 'academic words alone no longer force the local model');
    draft.reset();
    const withId = { ...dean, id: 'msgD7654322', text: 'Please confirm the marks for student 221-15-1234.' };
    draft.configure({ loadEmail: async () => withId });
    draft.noteEmail(withId.id);
    await draft.handleReply(ask('reply to it'), deps);
    assert.equal(ai.calls[ai.calls.length - 1].options.localOnly, true, 'a real student ID keeps the draft local');
  });

  test('no email content reaches a log line', async () => {
    const lines = [];
    const orig = { error: console.error, warn: console.warn, log: console.log };
    console.error = console.warn = console.log = (...a) => lines.push(a.join(' '));
    try {
      const deps = setup();
      draft.configure({ sendReply: async () => { throw new Error('quota'); } });
      draft.noteEmail(EMAIL.id);
      await draft.handleReply(ask('reply to it'), deps);
      await draft.handleFollowUp(follow('make it shorter'), deps);
      const r = await draft.handleFollowUp(follow('send it'), deps);
      assert.match(r.text, /did not send/);
      assert.equal(draft.pending().status, 'draft', 'a failed send leaves the draft pending');
    } finally { Object.assign(console, orig); }
    for (const l of lines) assert.ok(!/ICE301|Rahim|Sunday/.test(l), 'log leaked content: ' + l);
  });
});

describe('EMAIL-REPLY: routing', () => {
  test('reply phrases route to EMAIL_REPLY (typed rules and DASH voice)', () => {
    draft.reset();
    // by voice, "reply to THIS email" with no email opened in FacultyMind is the one on screen: DASH's
    assert.equal(decide('reply to this email').handled, false);
    assert.equal(decide('reply to it').intent, 'EMAIL_REPLY');
    draft.noteEmail(EMAIL.id);
    for (const s of ['reply to it', 'reply to this email', 'Reply to that mail saying I will attend', "reply to Rahim's email",
      'reply to rahim email saying ok', 'reply to the email from Dr. Karim', 'draft a reply to this email', 'eta reply dao', 'respond to it.']) {
      assert.equal(rules.classifyByRules(s)?.intent, 'EMAIL_REPLY', s);
      const d = decide(s);
      assert.equal(d.handled, true, s);
      assert.equal(d.intent, 'EMAIL_REPLY', s);
    }
    // EMAIL-P4: a reply to a named person is a reply too (email-draft finds that person's newest email)
    assert.equal(rules.classifyByRules('reply to the registrar saying I will attend')?.intent, 'EMAIL_REPLY');
    assert.equal(rules.classifyByRules('Draft a reply to the last email from the department head')?.intent, 'EMAIL_REPLY');
    // "respond to the student's question about CLO2" names a thing, not a sender: not taken as an email reply
    assert.notEqual(rules.classifyByRules("respond to the student's question about CLO2")?.intent, 'EMAIL_REPLY');
  });
});
