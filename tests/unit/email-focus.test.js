'use strict';
// EMAIL-FOCUS: one shared "which email" for every route (Shad, real use: "open the email from X" then
// "reply to it" drafted for a random email). Fake Gmail, fake loaders, fake AI router; no real Gmail,
// no %APPDATA%, nothing on disk.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const focus = h.src('modules/email/email-focus');
const draft = h.src('modules/email/email-draft');
const open = h.src('modules/email/email-open');
const notif = h.src('modules/email/notifications');
const router = h.src('modules/ai/module-router');
const rules = h.src('modules/ai/intent-rules');
const { decide } = h.src('main/dash2-app-router');
const as = h.src('modules/email/attachment-save');

const mk = (id, from_name, from_email, subject, extra = {}) => ({
  id, threadId: 't' + id, from_name, from_email, subject, message_id: `<${id}@mail>`, references: '', reply_to: '',
  text: `Hello, this is ${from_name} about ${subject}.`, html: '', snippet: subject, attachments: [], ...extra,
});
const RAHIM = mk('msgRahim001', 'Rahim Uddin', 'rahim@daffodilvarsity.edu.bd', 'Exam schedule for ICE301', { attachments: [{ filename: 'routine.pdf' }] });
const KARIM = mk('msgKarim001', 'Karim Ahmed', 'karim@daffodilvarsity.edu.bd', 'Lab booking');
const DEAN = mk('msgDean0001', 'The Dean', 'dean@daffodilvarsity.edu.bd', 'Faculty meeting');
const NEWS = mk('msgNews0001', 'Shop', 'deals@shop.com', '50% off', { ai_category: 'Advertisement' });
const ALL = [RAHIM, KARIM, DEAN, NEWS];
const INBOX = [NEWS, DEAN, KARIM, RAHIM];   // newest first

// a fake Gmail client: list honours "from:<word>" only
function fakeGmail(mails) {
  return { users: { messages: {
    list: async ({ q }) => {
      const m = /from:\(?([^) ]+)/.exec(q || '');
      const hits = mails.filter(x => !m || `${x.from_name} ${x.from_email}`.toLowerCase().includes(m[1]));
      return { data: { messages: hits.map(x => ({ id: x.id })) } };
    },
    get: async ({ id }) => {
      const x = mails.find(y => y.id === id);
      return { data: { threadId: x.threadId, snippet: x.snippet, labelIds: [], internalDate: String(Date.parse('2026-12-08T10:00:00Z')),
        payload: { headers: [{ name: 'From', value: `${x.from_name} <${x.from_email}>` }, { name: 'Subject', value: x.subject }, { name: 'Date', value: 'Tue, 08 Dec 2026 10:00:00 +0600' }] } } };
    },
  } } };
}

let now, loads, ai, deps;
function setup() {
  draft.reset(); open.reset();
  now = 1_000_000_000;
  loads = [];
  const loadEmail = async (id) => { loads.push(id); return ALL.find(e => e.id === id) || null; };
  draft.configure({ loadEmail, sendReply: async () => ({ id: 'x' }), recentEmails: () => INBOX, now: () => now });
  open.configure({ loadEmail, recentEmails: () => INBOX,
    summarize: async (id) => { const e = ALL.find(x => x.id === id); return { ok: true, text: `**${e.subject}**\nSummary of ${e.from_name}.`, buttons: [] }; } });
  ai = h.fakeAiRouter({ active: 'ollama', reply: 'Dear colleague,\n\nNoted.\n\nBest regards,' });
  deps = { aiRouter: ai, activeModel: 'ollama', apiKey: null, db: null, keychain: {}, gmail: fakeGmail(ALL) };
}
const intent = (text) => rules.classifyByRules(text) || { intent: null, raw_query: text };
async function say(text) {
  const i = intent(text);
  assert.ok(i.intent, `no intent for "${text}"`);
  return { i, r: await router.route(i, deps) };
}
const draftTo = () => (draft.pending() || {}).messageId;

describe('EMAIL-FOCUS: the focus module', () => {
  beforeEach(setup);

  test('set / get / stale after 30 minutes', () => {
    assert.equal(focus.get(), null);
    assert.ok(focus.set(RAHIM, 'open'));
    assert.equal(focus.get().id, RAHIM.id);
    assert.equal(focus.get().from, 'Rahim Uddin');
    assert.equal(focus.get().subject, RAHIM.subject);
    now += focus.FRESH_MS + 1;
    assert.equal(focus.get(), null);
  });

  test('an alert never replaces an email the person chose; it does when the focus came from an alert', () => {
    focus.set(RAHIM, 'open');
    assert.equal(focus.set(KARIM, 'alert'), false);
    assert.equal(focus.get().id, RAHIM.id);
    focus.reset(); focus.configure({ now: () => now });
    focus.set(KARIM, 'alert');
    assert.ok(focus.set(DEAN, 'alert'));
    assert.equal(focus.get().id, DEAN.id);
  });

  test('an id-only set keeps what the list knew about it', () => {
    focus.setList([RAHIM, KARIM]);
    focus.set(KARIM.id, 'open');
    assert.equal(focus.get().subject, 'Lab booking');
  });

  test('a newer list of several hides the older focus (so "it" asks); one-item list becomes the focus', () => {
    focus.set(RAHIM, 'open');
    focus.setList([KARIM, DEAN]);
    assert.equal(focus.get(), null);
    focus.setList([DEAN]);
    assert.equal(focus.get().id, DEAN.id);
  });

  test('ordinals', () => {
    const cases = [['reply to the second one', 1], ['open number 3', 2], ['open number two', 1], ['summarise the first one', 0],
      ['show #2', 1], ['reply to the 2nd email', 1], ['open the last one', 'last'], ['reply to it', null],
      ['reply to it saying the first class is cancelled', null], ['reply to number 2 saying yes', 1]];
    for (const [t, want] of cases) assert.equal(focus.ordinalIn(t), want, t);
  });

  test('parseCommand', () => {
    const P = (t) => { const c = focus.parseCommand(t); return c && `${c.op}/${c.kind}`; };
    assert.equal(P('open the email from Rahim'), 'open/search');
    assert.equal(P('show me the mail from the dean'), 'open/search');
    assert.equal(P("open Rahim's email"), 'open/search');
    assert.equal(P('rahim er mail ta kholo'), 'open/search');
    assert.equal(P('open it'), 'full/pronoun');
    assert.equal(P('what does it say?'), 'full/pronoun');
    assert.equal(P('show that email'), 'full/named');
    assert.equal(P('summarise it'), 'summary/pronoun');
    assert.equal(P('summarize that email please'), 'summary/named');
    assert.equal(P('open number 3'), 'full/ordinal');
    assert.equal(P('summarise the second one'), 'summary/ordinal');
    for (const t of ['open my inbox', 'open email', 'summarise my emails', 'open chrome', 'open the vault', 'show my schedule']) assert.equal(focus.parseCommand(t), null, t);
  });

  test('bare pronouns and ordinals become EMAIL_FOCUS only while an email / list is in view', () => {
    assert.notEqual(intent('open it').intent, 'EMAIL_FOCUS');
    assert.notEqual(intent('open number 3').intent, 'EMAIL_FOCUS');
    assert.notEqual(intent('reply to the second one').intent, 'EMAIL_REPLY');
    assert.equal(intent('open the email from Rahim').intent, 'EMAIL_FOCUS');
    focus.setList([RAHIM, KARIM]);
    assert.equal(intent('open number 2').intent, 'EMAIL_FOCUS');
    assert.equal(intent('reply to the second one').intent, 'EMAIL_REPLY');
    assert.equal(intent('summarise it').intent, 'EMAIL_FOCUS');
    // the existing email intents are untouched
    assert.equal(intent('find the email from Rahim').intent, 'EMAIL_SEARCH');
    assert.equal(intent('any new emails?').intent, 'EMAIL_FETCH');
    assert.equal(intent('reply to it').intent, 'EMAIL_REPLY');
  });

  test('the module writes nothing to disk and logs nothing', async () => {
    const logs = [];
    const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(' '));
    try {
      await say('open the email from Rahim');
      await say('reply to it');
      await say('summarise it');
    } finally { Object.assign(console, orig); }
    assert.ok(!logs.some(l => /rahim|exam schedule|ICE301/i.test(l)), logs.join('\n'));
  });
});

describe('EMAIL-FOCUS: end to end (fake Gmail)', () => {
  beforeEach(setup);

  test('open the email from X -> reply to it drafts for THAT email (not the newest)', async () => {
    const { r } = await say('open the email from Rahim');
    assert.match(r.text, /Exam schedule for ICE301/);
    assert.match(r.text, /From: Rahim Uddin <rahim@/);
    assert.equal(r.data.action, 'email:full');
    assert.ok(r.data.buttons.some(b => b.action === `email:att:${RAHIM.id}:0:pick`));
    assert.equal(focus.get().id, RAHIM.id);
    const rep = await say('reply to it');
    assert.equal(rep.i.intent, 'EMAIL_REPLY');
    assert.equal(draftTo(), RAHIM.id);
    assert.match(rep.r.text, /Reply to Rahim Uddin/);
  });

  test('regression: new mail announced after opening X does not change "it"', async () => {
    await say('open the email from Rahim');
    // what announceNewEmails does with a poll of several new emails, and with one
    focus.setList([DEAN, KARIM], { source: 'alert' });
    focus.set(KARIM, 'alert');
    // getEmailCached no longer moves the focus, so background attachment loads cannot either
    await say('reply to it');
    assert.equal(draftTo(), RAHIM.id);
    assert.equal(notif.getLastEmail(), RAHIM.id);
  });

  test('regression through announceNewEmails itself: alerts after opening X leave "it" on X', async () => {
    notif.setFullLoader(async (id) => ALL.find(e => e.id === id));
    try {
      await say('open the email from Rahim');
      await notif.announceNewEmails([DEAN, KARIM]);
      await notif.announceNewEmails([KARIM]);
      await say('reply to it');
      assert.equal(draftTo(), RAHIM.id);
      // with no email chosen, a single alert IS "it"
      setup();
      notif.setFullLoader(async (id) => ALL.find(e => e.id === id));
      await notif.announceNewEmails([DEAN]);
      await say('reply to it');
      assert.equal(draftTo(), DEAN.id);
    } finally { notif.setFullLoader(null); }
  });

  test('"save its attachment to the lab folder" routes and uses the focused email', async () => {
    assert.equal(intent('save its attachment to the lab folder').intent, 'EMAIL_ATTACHMENT_SAVE');
    await say('open the email from Rahim');
    const n = { getLastEmail: notif.getLastEmail, loadAttachments: async (id) => (ALL.find(e => e.id === id) || {}).attachments || [] };
    const r = await as.ask('save its attachment to the lab folder', { home: require('os').tmpdir(), notif: n });
    assert.match(r.text, /routine\.pdf/);
  });

  test('"the last email" is not an ordinal; "the last one" is', () => {
    assert.equal(focus.ordinalIn('reply to the last email'), null);
    assert.equal(focus.ordinalIn('open the last one'), 'last');
  });

  test('open the email from X with several matches lists them and asks; "open number 2" / "reply to the first one"', async () => {
    deps.gmail = fakeGmail(ALL);
    const { r } = await say('open the email from daffodilvarsity');
    assert.match(r.text, /3 emails match\. Which one\?/);
    assert.match(r.text, /2\. \*\*Karim Ahmed\*\*/);
    assert.equal(focus.get(), null, 'no silent pick');
    const two = await say('open number 2');
    assert.equal(two.i.intent, 'EMAIL_FOCUS');
    assert.match(two.r.text, /Lab booking/);
    assert.equal(focus.get().id, KARIM.id);
    await say('reply to it');
    assert.equal(draftTo(), KARIM.id);
    await say('reply to the first one');
    assert.equal(draftTo(), RAHIM.id);
  });

  test('search with exactly one result -> reply to it', async () => {
    const { r } = await say('find the email from Karim');
    assert.match(r.text, /Found 1 matching email/);
    await say('reply to it');
    assert.equal(draftTo(), KARIM.id);
  });

  test('search with several results -> "reply to the second one"; plain "reply to it" asks', async () => {
    focus.set(DEAN, 'open');   // an older focus must not be reused after a newer list
    deps.gmail = fakeGmail(ALL);
    await say('find the email from daffodilvarsity');
    const ask = await say('reply to it');
    assert.match(ask.r.text, /Which email do you mean\?/);
    assert.equal(draft.pending(), null);
    const two = await say('reply to the second one');
    assert.equal(two.i.intent, 'EMAIL_REPLY');
    assert.equal(draftTo(), KARIM.id);
  });

  test('stale focus (over 30 minutes) -> asks with the 3 newest non-advert emails, then "reply to number 1"', async () => {
    await say('open the email from Rahim');
    now += focus.FRESH_MS + 60_000;
    const { r } = await say('reply to it');
    assert.match(r.text, /Which email do you mean\?/);
    assert.match(r.text, /1\. \*\*The Dean\*\*: Faculty meeting/);
    assert.ok(!/50% off/.test(r.text), 'adverts are not offered');
    assert.equal(draft.pending(), null, 'no silent guess');
    assert.deepEqual(r.data.buttons.map(b => b.action), ['ask:reply to number 1', 'ask:reply to number 2', 'ask:reply to number 3']);
    await say('reply to number 3');
    assert.equal(draftTo(), RAHIM.id);
  });

  test('alert then reply: one announced email is "it"', async () => {
    focus.set(DEAN, 'alert');
    await say('reply to it');
    assert.equal(draftTo(), DEAN.id);
  });

  test('alert of several then "summarise the second one"', async () => {
    focus.setList([DEAN, KARIM], { source: 'alert' });
    const { i, r } = await say('summarise the second one');
    assert.equal(i.intent, 'EMAIL_FOCUS');
    assert.match(r.text, /Summary of Karim Ahmed/);
    assert.equal(focus.get().id, KARIM.id);
  });

  test('summarise it / what does it say use the focus', async () => {
    notif.setLastEmail(KARIM);   // the Email screen / alert button path (email:get)
    const s = await say('summarise it');
    assert.match(s.r.text, /Summary of Karim/);
    const w = await say('what does it say');
    assert.match(w.r.text, /Lab booking/);
    assert.deepEqual(loads.slice(-1), [KARIM.id]);
  });

  test('save its attachment: uses the focus; with none, asks which email', async () => {
    const n = { getLastEmail: notif.getLastEmail, getRecentEmails: () => INBOX, loadAttachments: async (id) => (ALL.find(e => e.id === id) || {}).attachments || [] };
    const none = await as.ask('save the attachment to Downloads', { home: require('os').tmpdir(), notif: n });
    assert.match(none.text, /Which email's attachment do you mean\?/);
    await say('open the email from Rahim');
    const ok = await as.ask('save the attachment to Downloads', { home: require('os').tmpdir(), notif: n });
    assert.match(ok.text, /routine\.pdf/);
    assert.match(ok.data.buttons[0].action, new RegExp(`^email:att:${RAHIM.id}:0:`));
  });

  test('voice (DASH decide) shares the same focus', () => {
    assert.equal(decide('open it').handled, false, 'no email in view: the screen\'s');
    assert.equal(decide('summarise this email').handled, false);
    assert.equal(decide('open the email from Rahim').intent, 'EMAIL_FOCUS');
    assert.equal(decide('open the email from Rahim this morning').intent, 'EMAIL_FOCUS');
    focus.set(RAHIM, 'open');
    for (const s of ['open it', 'summarise it', 'what does it say', 'summarise this email', 'reply to it']) {
      const d = decide(s);
      assert.equal(d.handled, true, s);
    }
    now += 6 * 60 * 1000;   // a bare "open it" by voice is FacultyMind's only within 5 minutes
    assert.equal(decide('open it').handled, false);
    focus.setList([RAHIM, KARIM]);
    assert.equal(decide('reply to the second one').intent, 'EMAIL_REPLY');
    assert.equal(decide('open number 2').intent, 'EMAIL_FOCUS');
  });
});
