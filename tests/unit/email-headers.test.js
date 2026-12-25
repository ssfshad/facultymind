'use strict';
// EMAIL-HEADERS (2026-12-25): long headers are folded (RFC 5322 2.2.3), never cut; an encoded-word subject folds
// between encoded words (RFC 2047); the To header takes a list of addresses and every recipient keeps a name; the
// list rows carry To, so a new email finds someone the teacher has only written to; email-draft reads an email's
// text with the shared email-text.messageText. Gmail is a fake client throughout; nothing is sent anywhere.
// Every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const backend = h.src('modules/email/email-backend');
const draft = h.src('modules/email/email-draft');
const P = h.src('modules/email/email-send-parse');

const headOf = (raw) => raw.split('\r\n\r\n')[0];
const unfold = (head) => head.replace(/\r\n(?=[ \t])/g, '');
const field = (raw, name) => (unfold(headOf(raw)).split('\r\n').find(l => l.startsWith(`${name}: `)) || '').slice(name.length + 2);
const decodeWords = (v) => v.split(' ').map(w => Buffer.from(w.slice('=?UTF-8?B?'.length, -2), 'base64').toString('utf-8')).join('');
const allLinesFit = (raw) => headOf(raw).split('\r\n').every(l => l.length <= 78);

describe('EMAIL-HEADERS: folding in buildReplyRaw', () => {
  test('a long ASCII subject is folded at spaces and unfolds to exactly the same text', () => {
    const subject = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const raw = backend.buildReplyRaw({ to: 'r@x.edu', subject, body: 'x', isNew: true });
    assert.ok(allLinesFit(raw));
    assert.ok(headOf(raw).split('\r\n').filter(l => /^ /.test(l)).length > 1, 'folded onto several lines');
    assert.equal(field(raw, 'Subject'), subject, 'a new email: the subject as written, whole (EMAIL-NEW-SUBJECT kept)');
  });

  test('a reply still gets "Re: " once', () => {
    assert.equal(field(backend.buildReplyRaw({ to: 'r@x.edu', subject: 'Exam schedule', body: 'x', inReplyTo: '<p@x>' }), 'Subject'), 'Re: Exam schedule');
    assert.equal(field(backend.buildReplyRaw({ to: 'r@x.edu', subject: 'Re: Exam schedule', body: 'x', inReplyTo: '<p@x>' }), 'Subject'), 'Re: Exam schedule');
  });

  test('a Bangla subject: encoded words of at most 75 characters, whole characters each, decoding to the full subject', () => {
    const subject = 'মিডটার্ম পরীক্ষার রুটিন ও কক্ষ বণ্টন '.repeat(12).trim();
    const raw = backend.buildReplyRaw({ to: 'r@x.edu', subject, body: 'x', inReplyTo: '<p@x>' });
    assert.ok(allLinesFit(raw));
    const words = field(raw, 'Subject').split(' ');
    assert.ok(words.length > 5);
    for (const w of words) {
      assert.ok(w.length <= 75, `encoded word of ${w.length}`);
      const bytes = Buffer.from(w.slice(10, -2), 'base64');
      assert.equal(Buffer.from(bytes.toString('utf-8'), 'utf-8').compare(bytes), 0, 'no character split between two words');
    }
    assert.equal(decodeWords(field(raw, 'Subject')), `Re: ${subject}`);
  });

  test('one 1,200-character word with no space is encoded so it can fold too', () => {
    const subject = 'x'.repeat(1200);
    const raw = backend.buildReplyRaw({ to: 'r@x.edu', subject, body: 'x', isNew: true });
    assert.ok(allLinesFit(raw));
    assert.equal(decodeWords(field(raw, 'Subject')), subject);
  });

  test('References: every id kept in order, the parent last and once, folded between ids', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `<id${i}.${'a'.repeat(30)}@mail.example>`);
    const parent = ids[12];
    const raw = backend.buildReplyRaw({ to: 'r@x.edu', subject: 's', body: 'x', inReplyTo: parent, references: ids.join(' ') });
    assert.ok(allLinesFit(raw));
    assert.deepEqual(field(raw, 'References').split(' '), [...ids.filter(x => x !== parent), parent]);
    assert.equal(field(raw, 'In-Reply-To'), parent);
  });

  test('header injection is still impossible: a line break in any value never starts a new header', () => {
    const raw = backend.buildReplyRaw({ to: 'r@x.edu\r\nBcc: evil@x.edu', subject: 'Hi\r\nBcc: evil@x.edu', body: 'x', isNew: true });
    assert.doesNotMatch(unfold(headOf(raw)), /^Bcc:/m);
  });
});

describe('EMAIL-HEADERS: encodeAddress takes a list', () => {
  test('several addresses: ASCII names quoted, a Bangla name encoded, a bare address as it is', () => {
    const out = backend.encodeAddress('Rahim Uddin <rahim@x.edu>, রহিম উদ্দিন <rahim.bn@y.edu>, plain@z.edu');
    assert.match(out, /^"Rahim Uddin" <rahim@x\.edu>, =\?UTF-8\?B\?[^ ]+\?= <rahim\.bn@y\.edu>, plain@z\.edu$/);
    assert.deepEqual(P.parseAddressList(out), [
      { name: 'Rahim Uddin', address: 'rahim@x.edu' }, { name: 'রহিম উদ্দিন', address: 'rahim.bn@y.edu' }, { name: '', address: 'plain@z.edu' }]);
  });

  test('one "Name <addr>" with a comma in the name stays one address (as before)', () => {
    assert.equal(backend.encodeAddress('Uddin, Rahim <rahim@x.edu>'), '"Uddin, Rahim" <rahim@x.edu>');
    assert.equal(backend.encodeAddress('rahim@x.edu'), 'rahim@x.edu');
  });

  test('a long list folds after its commas and unfolds to every recipient', () => {
    const list = Array.from({ length: 50 }, (_, i) => `Teacher Number ${i} <teacher.number.${i}@daffodilvarsity.edu.bd>`).join(', ');
    const raw = backend.buildReplyRaw({ to: list, subject: 's', body: 'x', isNew: true });
    assert.ok(allLinesFit(raw));
    const got = P.parseAddressList(field(raw, 'To'));
    assert.equal(got.length, 50);
    assert.deepEqual(got[49], { name: 'Teacher Number 49', address: 'teacher.number.49@daffodilvarsity.edu.bd' });
  });
});

describe('EMAIL-HEADERS: drafts send whole headers and keep every name', () => {
  const TEACHER = 'teacher@daffodilvarsity.edu.bd';
  let raws;
  beforeEach(() => {
    draft.reset();
    raws = [];
    const gmail = { users: { messages: { send: async (req) => { raws.push(Buffer.from(req.requestBody.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8')); return { data: { id: 'g1' } }; } } } };
    draft.configure({ sendReply: (p) => backend.sendReply(null, p, { gmail }), selfAddress: async () => TEACHER });
  });
  const mail = (extra) => ({ id: 'msgH1234567', threadId: 'thrH1', subject: 'Invigilation', from_name: 'Exam Office', from_email: 'exam@x.edu',
    message_id: '<h1@mail.example>', references: '', reply_to: '', to: TEACHER, cc: '', text: 'Please confirm.', ...extra });

  test('a reply to sixty Reply-To addresses is sent (no "too many recipients"), every one with its name', async () => {
    const replyTo = Array.from({ length: 60 }, (_, i) => `"Committee Member ${i}" <committee.member.${i}@daffodilvarsity.edu.bd>`).join(', ');
    draft.startDraft(mail({ reply_to: replyTo }), '', { self: new Set([TEACHER]) });
    const r = await draft.sendPending(draft.setBody('Dear colleagues,\n\nConfirmed.\n\nBest regards,').draftId);
    assert.equal(r.ok, true, r.error);
    assert.ok(allLinesFit(raws[0]));
    const got = P.parseAddressList(field(raws[0], 'To'));
    assert.equal(got.length, 60);
    assert.deepEqual(got[0], { name: 'Committee Member 0', address: 'committee.member.0@daffodilvarsity.edu.bd' });
  });

  test('a recipient named "Uddin, Rahim" among two stays one person', async () => {
    draft.startDraft(mail({ reply_to: '"Uddin, Rahim" <rahim@x.edu>, Karim Ahmed <karim@x.edu>' }), '', { self: new Set([TEACHER]) });
    const r = await draft.sendPending(draft.setBody('Noted.').draftId);
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(P.parseAddressList(field(raws[0], 'To')), [{ name: 'Uddin, Rahim', address: 'rahim@x.edu' }, { name: 'Karim Ahmed', address: 'karim@x.edu' }]);
  });

  test('a new email keeps its own subject, whole', async () => {
    const subject = 'Request for the revised lab schedule of the spring semester '.repeat(3).trim();
    draft.startNewDraft({ to: 'dean.fe@daffodilvarsity.edu.bd', toName: 'the dean', subject, saying: 'the lab schedule' });
    const r = await draft.sendPending(draft.setBody('Dear Dean,\n\nPlease share it.\n\nBest regards,').draftId);
    assert.equal(r.ok, true, r.error);
    assert.equal(field(raws[0], 'Subject'), subject);
    assert.equal(field(raws[0], 'References'), '');
  });
});

describe('EMAIL-HEADERS: the list rows carry To, so a new email finds someone only written to', () => {
  // A fake Gmail: list returns the messages whose From or To holds a word of the query; get returns metadata.
  const SENT = { id: 'msgSent001', threadId: 'thrSent1', labelIds: ['SENT'], from: 'Teacher <teacher@daffodilvarsity.edu.bd>',
    to: 'Nusrat Jahan <nusrat.jahan@daffodilvarsity.edu.bd>', subject: 'Seminar slides', date: '2026-12-20T08:00:00Z' };
  function fakeGmail(mails) {
    const calls = { list: [], get: [] };
    return { calls, users: { messages: {
      list: async (p) => {
        calls.list.push(p);
        const ws = [...String(p.q || '').matchAll(/\(([^)]+)\)/g)].flatMap(m => m[1].toLowerCase().split(/\s+/));
        return { data: { messages: mails.filter(x => ws.some(w => `${x.from} ${x.to}`.toLowerCase().includes(w))).map(x => ({ id: x.id })) } };
      },
      get: async (p) => {
        calls.get.push(p);
        const x = mails.find(y => y.id === p.id);
        const want = new Set((p.metadataHeaders || []).map(s => s.toLowerCase()));
        const headers = [['From', x.from], ['To', x.to], ['Subject', x.subject], ['Date', x.date]].filter(([n]) => want.has(n.toLowerCase())).map(([name, value]) => ({ name, value }));
        return { data: { threadId: x.threadId, labelIds: x.labelIds, internalDate: String(Date.parse(x.date)), snippet: '', payload: { headers } } };
      },
      send: async () => { throw new Error('the look-up must never send'); },
    } } };
  }

  test('the metadata asks for To and each row has it', async () => {
    const g = fakeGmail([SENT]);
    const rows = await backend.searchEmails(null, 'to:(nusrat)', { gmail: g });
    assert.ok(g.calls.get[0].metadataHeaders.includes('To'));
    assert.equal(rows[0].to, 'Nusrat Jahan <nusrat.jahan@daffodilvarsity.edu.bd>');
  });

  test('"write an email to Nusrat about the seminar": she was only ever written to, and is found', async () => {
    draft.reset();
    draft.configure({ loadEmail: async () => null, sendReply: async () => ({ id: 'x' }), recentEmails: () => [] });
    const g = fakeGmail([SENT]);
    const ai = h.fakeAiRouter({ active: 'ollama', reply: 'Dear Nusrat,\n\nShall we meet about the seminar?\n\nBest regards,' });
    const r = await draft.handleSend({ intent: 'EMAIL_SEND', raw_query: 'write an email to Nusrat about the seminar' },
      { gmail: g, keychain: {}, aiRouter: ai, activeModel: 'ollama', apiKey: null, db: null });
    assert.doesNotMatch(r.text, /don't have an email address/, r.text);
    assert.equal(draft.pending().to, 'Nusrat Jahan <nusrat.jahan@daffodilvarsity.edu.bd>');
    assert.equal(g.calls.list[0].q, '{from:(nusrat) to:(nusrat)}');
  });

  test('a reply still needs an email FROM the person (someone only written to has nothing to answer)', async () => {
    const g = fakeGmail([SENT]);
    const { people } = await draft.findPeople('Nusrat', { gmail: g, keychain: {} });
    assert.deepEqual(people, []);
    assert.equal(g.calls.list[0].q, 'from:(nusrat)');
  });
});

describe('EMAIL-HEADERS: email-draft reads the text with the shared messageText', () => {
  test('an HTML-only email: every entity decoded, scripts dropped', () => {
    draft.reset();
    const d = draft.startDraft({ id: 'msgHtml0001', threadId: 'thrHtml1', subject: 'Notice', from_name: 'Exam Office', from_email: 'exam@x.edu',
      message_id: '<html1@mail.example>', references: '', reply_to: '', to: 'teacher@x.edu', cc: '', text: '',
      html: '<html><head><style>p{color:red}</style></head><body><p>It&rsquo;s confirmed &mdash; room 404&hellip;</p><script>alert(1)</script></body></html>' });
    assert.equal(d.original, 'It’s confirmed — room 404…');
  });
});
