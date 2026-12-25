'use strict';
// EMAIL-P4 (audit 2026-12-25, D3/D16/D22): one drafting path. "draft / write / compose an email to …" and
// "reply to <person> saying …" reach the real draft code (card with [Send], or one question back), never the
// old EMAIL_DRAFT stub. Names are looked up in the cached inbox and in Gmail history (read-only search) as
// whole words; two people with one name -> "Which Rahim?". Bangla names keep their vowel signs.
// Everything goes through module-router.route; Gmail is a fake client, the model a fake router.
// Every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/module-router');
const rules = h.src('modules/ai/intent-rules');
const draft = h.src('modules/email/email-draft');
const focus = h.src('modules/email/email-focus');
const P = h.src('modules/email/email-send-parse');
const { parseEmailSearch } = h.src('modules/email/email-search-parse');

const mk = (id, from_name, from_email, subject, at, extra = {}) => ({
  id, threadId: 't' + id, from_name, from_email, subject, received_at: at, snippet: subject,
  message_id: `<${id}@mail.example>`, references: '', reply_to: '', to: 'teacher@daffodilvarsity.edu.bd',
  text: `Hello, this is ${from_name} about ${subject}.`, html: '', labels: ['INBOX'], ...extra,
});
const DEAN = mk('msgDean0001', 'Dean, Faculty of Engineering', 'dean.fe@daffodilvarsity.edu.bd', 'Lab budget for spring', '2026-12-24T09:00:00Z');
const RAHIM = mk('msgRahim001', 'Rahim Uddin', 'rahim.uddin@daffodilvarsity.edu.bd', 'Quiz 2 timing', '2026-12-24T08:00:00Z');
const RAHIMA = mk('msgRahima01', 'Rahima Akter', 'rahima.akter@daffodilvarsity.edu.bd', 'Seminar room', '2026-12-24T10:00:00Z');
const ABDUR = mk('msgAbdur001', 'Abdur Rahim', 'abdur.rahim@daffodilvarsity.edu.bd', 'Exam committee', '2026-12-23T08:00:00Z');
const REGISTRAR = mk('msgRegi0001', 'Office of the Registrar', 'registrar@daffodilvarsity.edu.bd', 'Transcript requests', '2026-11-02T08:00:00Z');
const BANGLA = mk('msgBangla01', 'রহিম উদ্দিন', 'rahim.bn@daffodilvarsity.edu.bd', 'পরীক্ষার রুটিন', '2026-12-22T08:00:00Z');
const STUDENT = mk('msgStud0001', 'Karim Hasan', '221-15-9999@diu.edu.bd', 'Lab report', '2026-12-21T08:00:00Z');

/** A fake Gmail client: list honours the words of from:(…) loosely, get returns metadata; send must never be called. */
function fakeGmail(mails) {
  const calls = { list: [], get: [], send: [] };
  return {
    calls,
    users: { messages: {
      list: async (p) => {
        calls.list.push(p);
        const m = /from:\(?([^)]+)\)?/.exec(p.q || '');
        const ws = m ? m[1].toLowerCase().split(/\s+/) : [];
        const hits = mails.filter(x => ws.some(w => `${x.from_name} ${x.from_email}`.toLowerCase().includes(w)));
        return { data: { messages: hits.map(x => ({ id: x.id })) } };
      },
      get: async (p) => {
        calls.get.push(p);
        const x = mails.find(y => y.id === p.id);
        return { data: { threadId: x.threadId, snippet: x.snippet, labelIds: x.labels, internalDate: String(Date.parse(x.received_at)),
          payload: { headers: [{ name: 'From', value: `${x.from_name} <${x.from_email}>` }, { name: 'Subject', value: x.subject }, { name: 'Date', value: x.received_at }] } } };
      },
      send: async (p) => { calls.send.push(p); return { data: { id: 'never' } }; },
    } },
  };
}

// pii-guard reads a small student table (so it can tell, instead of failing closed). In memory: the seeded
// template database takes long to build on a busy machine, and pii-guard reads only these columns.
const studentDb = (() => {
  const db = new (require('better-sqlite3'))(':memory:');
  db.exec('CREATE TABLE students (id INTEGER PRIMARY KEY, course_id INTEGER, student_id_anon TEXT, name_anon TEXT, enrollment_no_anon TEXT, name_enc TEXT, student_id_enc TEXT, enrollment_no_enc TEXT)');
  db.prepare("INSERT INTO students (course_id, student_id_anon, name_anon, enrollment_no_anon, name_enc) VALUES (1, 'S901', 'Student_S901', 'E901', 'Tahmid Anwar')").run();
  return db;
})();
h.src('modules/security/pii-guard').setDbSource(() => studentDb);

let sent, ai, deps, inbox, all;
function setup({ inboxMails = [DEAN, RAHIM, RAHIMA], gmailMails = null } = {}) {
  draft.reset();
  sent = [];
  inbox = inboxMails;
  all = [DEAN, RAHIM, RAHIMA, ABDUR, REGISTRAR, BANGLA, STUDENT];
  draft.configure({
    loadEmail: async (id) => all.find(e => e.id === id) || null,
    sendReply: async (p) => { sent.push(p); return { id: 'sent1' }; },
    recentEmails: () => inbox,
  });
  ai = h.fakeAiRouter({ active: 'ollama', reply: 'Dear colleague,\n\nThank you. Noted.\n\nBest regards,' });
  deps = { aiRouter: ai, activeModel: 'ollama', apiKey: null, db: null };
  if (gmailMails) { deps.gmail = fakeGmail(gmailMails); deps.keychain = {}; }
  return deps;
}
const say = (text) => {
  const i = rules.classifyByRules(text);
  assert.ok(i && i.intent, `no rule for "${text}"`);
  return router.route(i, deps).then(r => ({ i, r }));
};
const sendButton = (r) => ((r.data && r.data.buttons) || []).find(b => /^email:send:/.test(b.action));
const isCard = (r) => !!(r.data && r.data.action === 'email:reply-draft' && sendButton(r) && sendButton(r).action === `email:send:${draft.pending().draftId}`);
const noStub = (r) => { assert.doesNotMatch(r.text, /Email generator/); assert.notEqual(r.data && r.data.action, 'open_email'); };

describe('EMAIL-P4: the audit\'s stub phrases now draft for real', () => {
  beforeEach(() => setup());

  test('"draft an email to the dean about the lab budget" -> a new-email card with Send, to the dean', async () => {
    const { i, r } = await say('draft an email to the dean about the lab budget');
    assert.equal(i.intent, 'EMAIL_SEND');
    noStub(r);
    assert.ok(isCard(r), r.text);
    assert.equal(draft.pending().kind, 'new');
    assert.match(r.text, /\*\*To:\*\* Dean, Faculty of Engineering <dean\.fe@daffodilvarsity\.edu\.bd>/);
    assert.match(ai.calls[0].message, /What the teacher wants to say: the lab budget/);
    assert.equal(sent.length, 0, 'nothing is sent before [Send]');
  });

  test('"write an email to Rahim about the quiz" -> whole words: Rahim Uddin, never Rahima', async () => {
    const { r } = await say('write an email to Rahim about the quiz');
    assert.ok(isCard(r), r.text);
    assert.match(draft.pending().to, /rahim\.uddin@/);
    assert.doesNotMatch(draft.pending().to, /rahima/);
  });

  test('"compose a mail to the registrar asking for the transcript" -> found in Gmail history (read-only search)', async () => {
    setup({ gmailMails: [REGISTRAR] });   // the registrar is not among the cached inbox mails
    const { r } = await say('compose a mail to the registrar asking for the transcript');
    assert.ok(isCard(r), r.text);
    assert.match(draft.pending().to, /registrar@daffodilvarsity\.edu\.bd/);
    assert.match(ai.calls[0].message, /asking for the transcript/);
    const g = deps.gmail.calls;
    assert.equal(g.list.length, 1);
    assert.equal(g.list[0].q, '{from:(registrar) to:(registrar)}');   // EMAIL-HEADERS: a new email may go to someone only written to
    assert.ok(g.get.every(c => c.format === 'metadata'), 'headers only');
    assert.equal(g.send.length, 0, 'the look-up never sends');
  });

  test('"draft a reply to Rahim saying I will be late" -> a reply in Rahim\'s thread with the teacher\'s words', async () => {
    const { i, r } = await say('draft a reply to Rahim saying I will be late');
    assert.equal(i.intent, 'EMAIL_REPLY');
    noStub(r);
    assert.ok(isCard(r), r.text);
    const p = draft.pending();
    assert.equal(p.messageId, RAHIM.id);
    assert.equal(p.threadId, RAHIM.threadId);
    assert.equal(p.subject, 'Re: Quiz 2 timing');
    assert.match(ai.calls[0].message, /What the teacher wants to say: I will be late/);
  });

  test('"send an email to rahim@diu.edu.bd saying the class is cancelled" -> a card to that address', async () => {
    const { r } = await say('send an email to rahim@diu.edu.bd saying the class is cancelled');
    assert.ok(isCard(r));
    assert.equal(draft.pending().to, 'rahim@diu.edu.bd');
  });

  test('"reply to the registrar saying yes" -> the registrar\'s newest email (Gmail history)', async () => {
    setup({ gmailMails: [REGISTRAR] });
    const { i, r } = await say('reply to the registrar saying yes');
    assert.equal(i.intent, 'EMAIL_REPLY');
    assert.ok(isCard(r), r.text);
    assert.equal(draft.pending().messageId, REGISTRAR.id);
    assert.match(ai.calls[0].message, /What the teacher wants to say: yes/);
  });

  test('the same phrases sent as EMAIL_DRAFT (a model label) reach the same code', async () => {
    for (const text of ['draft an email to the dean about the lab budget', 'draft a reply to Rahim saying I will be late', 'write an email to Rahim about the quiz']) {
      setup();
      const r = await router.route({ intent: 'EMAIL_DRAFT', raw_query: text, entities: {} }, deps);
      noStub(r);
      assert.ok(isCard(r), `${text}: ${r.text}`);
    }
  });

  test('no recipient: one question back, no model call; the typed address continues the same email', async () => {
    const r1 = await router.route({ intent: 'EMAIL_DRAFT', raw_query: 'help me write an email', entities: {} }, deps);
    assert.match(r1.text, /Who should the email go to/);
    const r2 = await say('draft an email about the exam routine');
    assert.equal(r2.i.intent, 'EMAIL_DRAFT');
    assert.match(r2.r.text, /Who should the email about "the exam routine" go to\?/);
    assert.equal(ai.calls.length, 0);
    assert.equal(draft.pending(), null);
    const f = draft.followUpIntent('office@daffodilvarsity.edu.bd');
    assert.equal(f.intent, 'EMAIL_SEND');
    const r3 = await router.route(f, deps);
    assert.ok(isCard(r3), r3.text);
    assert.match(ai.calls[0].message, /What the teacher wants to say: the exam routine/);
  });
});

describe('EMAIL-P4: "Which Rahim?" (D22)', () => {
  test('a new email: two people named Rahim -> a question with both, no draft, no model call; "the second one" picks', async () => {
    setup({ inboxMails: [RAHIM, ABDUR, RAHIMA] });
    const { r } = await say('write an email to Rahim about the quiz');
    assert.match(r.text, /^Which Rahim\? 2 people match:/);
    assert.match(r.text, /Rahim Uddin <rahim\.uddin@daffodilvarsity\.edu\.bd>/);
    assert.match(r.text, /Abdur Rahim <abdur\.rahim@daffodilvarsity\.edu\.bd>/);
    assert.doesNotMatch(r.text, /Rahima/);
    assert.equal(draft.pending(), null);
    assert.equal(ai.calls.length, 0);
    assert.deepEqual(r.data.buttons.map(b => b.action), [
      'ask:email Rahim Uddin <rahim.uddin@daffodilvarsity.edu.bd> saying the quiz',
      'ask:email Abdur Rahim <abdur.rahim@daffodilvarsity.edu.bd> saying the quiz',
    ]);
    // the button's words read back as the same request, to that one address
    assert.equal(P.parseSendRequest(r.data.buttons[1].action.slice(4)).toAddress, 'abdur.rahim@daffodilvarsity.edu.bd');
    const f = draft.followUpIntent('the second one');
    assert.equal(f.entities.pendingAddress, 'abdur.rahim@daffodilvarsity.edu.bd');
    const r2 = await router.route(f, deps);
    assert.ok(isCard(r2), r2.text);
    assert.match(draft.pending().to, /^Abdur Rahim <abdur\.rahim@/);
  });

  test('a reply: one Rahim in the inbox and another in Gmail history -> asks, then "reply to number 2 saying …"', async () => {
    setup({ inboxMails: [RAHIM, RAHIMA], gmailMails: [RAHIM, ABDUR] });
    const { r } = await say('reply to Rahim saying I will be late');
    assert.match(r.text, /^Which Rahim\? 2 people match:/);
    assert.equal(draft.pending(), null);
    assert.deepEqual(r.data.buttons.map(b => b.action), ['ask:reply to number 1 saying I will be late', 'ask:reply to number 2 saying I will be late']);
    const two = await say('reply to number 2 saying I will be late');
    assert.equal(two.i.intent, 'EMAIL_REPLY');
    assert.ok(isCard(two.r), two.r.text);
    assert.equal(draft.pending().messageId, ABDUR.id);
    assert.match(ai.calls.at(-1).message, /What the teacher wants to say: I will be late/);
  });

  test('nobody by that name: one question back (type an address), nothing drafted', async () => {
    setup({ gmailMails: [] });
    const { r } = await say('reply to Zubair saying thanks');
    assert.match(r.text, /couldn't find any email from \*\*zubair\*\* in your Gmail/);
    assert.match(r.text, /type their address/);
    assert.equal(draft.pending(), null);
    assert.ok(draft.awaitingAddress(), 'a typed address continues it as a new email');
  });

  test('matching is by whole words; an address matches exactly; the teacher\'s own sent mail is never a person', () => {
    const k = draft.nameKey('Rahim');
    assert.equal(draft.senderMatches(k, RAHIM), true);
    assert.equal(draft.senderMatches(k, ABDUR), true);
    assert.equal(draft.senderMatches(k, RAHIMA), false);
    assert.equal(draft.senderMatches(draft.nameKey('the dean'), DEAN), true);
    assert.equal(draft.senderMatches(draft.nameKey('rahim.uddin@daffodilvarsity.edu.bd'), RAHIM), true);
    assert.equal(draft.senderMatches(draft.nameKey('rahim.uddin@daffodilvarsity.edu.bd'), ABDUR), false);
    assert.equal(draft.senderMatches(draft.nameKey('রহিমের'), BANGLA), true, 'Bangla genitive -er');
  });
});

describe('EMAIL-P4: students stay on the local model', () => {
  test('a recipient with a student address: the new email is written by the local model only; the dean\'s is not', async () => {
    setup({ inboxMails: [STUDENT, DEAN] });
    const { r } = await say('write an email to Karim about the lab report');
    assert.ok(isCard(r), r.text);
    assert.match(draft.pending().to, /221-15-9999@diu\.edu\.bd/);
    assert.equal(ai.calls[0].options.localOnly, true);
    await say('draft an email to the dean about the lab budget');
    assert.equal(ai.calls[1].options.localOnly, false, 'ordinary mail may use the active provider (redacted by sendCloud)');
  });
});

describe('EMAIL-P4: Bangla keeps its vowel signs (D16, probe R inverted)', () => {
  test('search, send and reply parsers', () => {
    assert.equal(parseEmailSearch('find emails about পরীক্ষার রুটিন').q, 'পরীক্ষার রুটিন');
    assert.equal(parseEmailSearch('find email from রহিম').q, 'from:রহিম');
    assert.equal(parseEmailSearch('রহিম er mail khujo').q, 'from:রহিম');
    assert.deepEqual(P.parseSendRequest('email রহিম saying কাল ক্লাস নেই'), { toAddress: null, toName: 'রহিম', saying: 'কাল ক্লাস নেই', subject: null });
    assert.equal(draft.nameIn("reply to রহিম's email"), 'রহিম');
    assert.equal(P.parseReplyRequest('reply to রহিম saying কাল আসব').name, 'রহিম');
    assert.equal(focus.parseCommand("show me রহিম's email").from, 'রহিম');
  });

  test('"reply to রহিম\'s email" routes to EMAIL_REPLY and answers the Bangla-named sender', async () => {
    setup({ inboxMails: [BANGLA, RAHIM] });
    const { i, r } = await say("reply to রহিম's email");
    assert.equal(i.intent, 'EMAIL_REPLY');
    assert.ok(isCard(r), r.text);
    assert.equal(draft.pending().messageId, BANGLA.id);
    assert.match(r.text, /Reply to রহিম উদ্দিন/);
  });
});

describe('EMAIL-P4: routing stays narrow', () => {
  test('a question about writing, another app, or a thing to answer is not a draft command', () => {
    for (const s of ['how do I write an email to a professor', 'write a message to Rahim on WhatsApp', "respond to the student's question about CLO2", 'respond to the comments']) {
      const i = (rules.classifyByRules(s) || {}).intent;
      assert.ok(!/^EMAIL_(SEND|REPLY|DRAFT)$/.test(i || ''), `${s} -> ${i}`);
    }
    for (const [s, want] of [['write Rahim an email about the quiz', 'EMAIL_SEND'], ['rahim ke ekta mail likho je kal class nei', 'EMAIL_SEND'],
      ['reply to the last email', 'EMAIL_REPLY'], ['write a reply to the last email', 'EMAIL_REPLY'], ['send me the latest email', null]]) {
      assert.equal((rules.classifyByRules(s) || {}).intent || null, want, s);
    }
  });
});
