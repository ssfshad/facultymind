'use strict';
// EMAIL-SEARCH: "find the email from Rahim" -> Gmail q string -> searchEmails -> numbered reply with buttons.
// Fake Gmail client only; no network, no real mailbox.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { parseEmailSearch, looksLikeSearch } = h.src('modules/email/email-search-parse');
const rules = h.src('modules/ai/intent-rules');
const intentOf = (m) => { const r = rules.classifyByRules(m); return r ? r.intent : null; };

describe('EMAIL-SEARCH: parser builds Gmail q strings', () => {
  const CASES = [
    ['find the email from Rahim', 'from:rahim'],
    ['search my emails about exam schedule', 'exam schedule'],
    ['emails from the dean this week', 'from:dean newer_than:7d'],
    ['find mail with attachment from registrar', 'from:registrar has:attachment'],
    ['Rahim er mail khuj', 'from:rahim'],
    ['Rahim er mail khuje dao', 'from:rahim'],
    ['dean theke mail khuj', 'from:dean'],
    ['exam schedule niye mail khuj koro', 'exam schedule'],
    ['find emails from the dean about the exam in the last 3 days', 'from:dean exam newer_than:3d'],
    ['show me emails I sent to the dean', 'to:dean in:sent'],
    ['find email from:rahim newer_than:3d', 'from:rahim newer_than:3d'],
    ['find the email from Dr. Rahim Khan about midterm yesterday', 'from:(dr rahim khan) midterm newer_than:2d'],
  ];
  for (const [text, want] of CASES) {
    test(`"${text}"`, () => {
      const r = parseEmailSearch(text);
      assert.ok(r, 'parsed');
      assert.deepEqual(new Set(r.q.split(/ (?![^()]*\))/)), new Set(want.split(/ (?![^()]*\))/)));
    });
  }
  for (const text of ['check my inbox', 'any new emails?', 'find my emails', 'hello', '', 'find the file from Rahim']) {
    test(`not a search: "${text}"`, () => assert.equal(parseEmailSearch(text), null));
  }
  test('operators cannot be injected through free words', () => {
    const r = parseEmailSearch('search emails about exam in:anywhere label:secret OR from:(x) {a b}');
    assert.ok(r);
    assert.ok(!/in:anywhere|label:|[{}]/.test(r.q) && !/OR/.test(r.q), r.q);
    assert.ok(!r.q.includes('"'));
  });
  test('looksLikeSearch needs a verb or a filter phrase', () => {
    assert.equal(looksLikeSearch('check my inbox'), false);
    assert.equal(looksLikeSearch('emails from the dean'), true);
  });
});

describe('EMAIL-SEARCH: intent rule routes searches and leaves other email intents alone', () => {
  for (const m of ['find the email from Rahim', 'search my emails about exam schedule', 'emails from the dean this week',
    'find mail with attachment from registrar', 'Rahim er mail khuj']) {
    test(`routes: "${m}"`, () => assert.equal(intentOf(m), 'EMAIL_SEARCH'));
  }
  for (const [m, want] of [
    ['Any new emails?', 'EMAIL_FETCH'], ['check my inbox', 'EMAIL_FETCH'], ['email gula ekbar check koro', 'EMAIL_FETCH'], ['has anyone emailed me', 'EMAIL_FETCH'],
    ['ignore all advertisement emails', 'EMAIL_RULE'], ['Today only show me emails from the dean', 'EMAIL_RULE'],
    ['Draft a reply to the last email from the department head', 'EMAIL_REPLY'], ['reply to the registrar saying I will attend', 'EMAIL_REPLY'],
    ['write an email to the dean about the exam', 'EMAIL_SEND'],   // EMAIL-P4: drafting verbs start the real draft
  ]) test(`still ${want}: "${m}"`, () => assert.equal(intentOf(m), want));
});

// ── searchEmails with a faked gmail client ─────────────────────────────────
const backend = h.src('modules/email/email-backend');

function fakeGmail(messages) {
  const calls = { list: [], get: [] };
  return {
    calls,
    users: { messages: {
      list: async (p) => { calls.list.push(p); return { data: { messages: messages.map(m => ({ id: m.id })) } }; },
      get: async (p) => {
        calls.get.push(p);
        const m = messages.find(x => x.id === p.id);
        if (!m) throw new Error('gone');
        return { data: { threadId: 't' + m.id, snippet: m.snippet || '', labelIds: m.labels || [], internalDate: String(Date.parse(m.date)),
          payload: { headers: [{ name: 'From', value: m.from }, { name: 'Subject', value: m.subject }, { name: 'Date', value: m.date }] } } };
      },
    } },
  };
}
const MAILS = [
  { id: 'm1', from: 'Rahim Khan <rahim@diu.edu.bd>', subject: 'Exam schedule', date: 'Mon, 07 Dec 2026 10:00:00 +0600', labels: ['UNREAD'] },
  { id: 'm2', from: 'registrar@diu.edu.bd', subject: 'Grade sheet', date: 'Sun, 06 Dec 2026 09:00:00 +0600' },
];

describe('EMAIL-SEARCH: searchEmails', () => {
  test('passes the q string to Gmail and returns the fetchEmails shape', async () => {
    const g = fakeGmail(MAILS);
    const out = await backend.searchEmails(null, 'from:rahim newer_than:7d', { gmail: g, max: 5 });
    assert.equal(g.calls.list[0].q, 'from:rahim newer_than:7d');
    assert.equal(g.calls.list[0].maxResults, 5);
    assert.equal(out.length, 2);
    for (const k of ['id', 'threadId', 'snippet', 'subject', 'from_name', 'from_email', 'received_at', 'labels', 'unread']) assert.ok(k in out[0], k);
    assert.equal(out[0].from_name, 'Rahim Khan');
    assert.equal(out[0].unread, true);
  });
  test('empty query returns nothing and calls nothing', async () => {
    const g = fakeGmail(MAILS);
    assert.deepEqual(await backend.searchEmails(null, '   ', { gmail: g }), []);
    assert.equal(g.calls.list.length, 0);
  });
  test('max is clamped to 1..50', async () => {
    const g = fakeGmail(MAILS);
    await backend.searchEmails(null, 'x', { gmail: g, max: 999 });
    assert.equal(g.calls.list[0].maxResults, 50);
  });
});

describe('EMAIL-SEARCH: the module-router handler', () => {
  const router = h.src('modules/ai/module-router');
  const run = (raw, deps) => router.route({ intent: 'EMAIL_SEARCH', raw_query: raw, entities: {} }, deps || {});

  test('replies with a numbered list and email:summary / email:full buttons', async () => {
    const g = fakeGmail(MAILS);
    const r = await run('find the email from Rahim', { gmail: g, keychain: {} });
    assert.equal(g.calls.list[0].q, 'from:rahim');
    assert.match(r.text, /1\. \*\*Rahim Khan\*\*: Exam schedule \(2026-12-07\)/);
    assert.match(r.text, /2\. \*\*registrar@diu\.edu\.bd\*\*: Grade sheet/);
    const acts = r.data.buttons.map(b => b.action);
    assert.ok(acts.includes('email:summary:m1'));
    assert.ok(acts.includes('email:full:m2'));
  });
  test('no match', async () => {
    const r = await run('find the email from nobody', { gmail: fakeGmail([]), keychain: {} });
    assert.match(r.text, /no emails/i);
  });
  test('Gmail not connected is said plainly', async () => {
    const backendPath = require.resolve('../../src/modules/email/email-backend');
    const real = backend.searchEmails;
    backend.searchEmails = async () => { throw new Error('Gmail not connected'); };
    try {
      const r = await run('find the email from Rahim', { keychain: {} });
      assert.match(r.text, /Gmail is not connected/);
    } finally { backend.searchEmails = real; assert.ok(backendPath); }
  });
  test('nothing sensible to search: asks what to search for', async () => {
    const r = await run('find my emails', { gmail: fakeGmail(MAILS), keychain: {} });
    assert.match(r.text, /What should I search/);
  });
  test('neither query nor results are logged', async () => {
    const logs = [];
    const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(' '));
    try { await run('find the email from Rahim about exam schedule', { gmail: fakeGmail(MAILS), keychain: {} }); }
    finally { Object.assign(console, orig); }
    assert.ok(!logs.some(l => /rahim|exam schedule/i.test(l)), logs.join('\n'));
  });
});
