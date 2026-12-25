'use strict';
// EMAIL-P9 (audit 2026-12-25, D4): email rules that do what they say. "only show me emails from Rahim today",
// "mute X", "make the dean a VIP", "remove X from my VIPs", "what are my email rules", "clear my email rules"
// are read by code and kept in email_rules; notifications.visible() (the inbox list, the banner and new-email
// alerts) follows them; a VIP passes every filter. No rule sentence reaches any model (a teacher's words can
// name a student). The rule tables of migration 001 in memory, served through database/db's getDb() (the call
// rule-engine makes, BUG-ER1); fake Gmail backend; spy model router. Every person, address and message is invented.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };

const router = h.src('modules/ai/module-router');
const rules = h.src('modules/ai/intent-rules');
const F = h.src('modules/email/email-filter');

const at = (hh) => { const d = new Date(); d.setHours(hh, 0, 0, 0); return d.toISOString(); };
const mail = (id, from_name, from_email, extra = {}) => ({ id, threadId: 't' + id, from_name, from_email, subject: `About ${id}`, snippet: 'x', received_at: at(9), labels: ['INBOX'], ...extra });
const RAHIM = mail('mRahim0001', 'Rahim Uddin', 'rahim.uddin@daffodilvarsity.edu.bd', { ai_category: 'Work' });
const ABDUR = mail('mAbdur0001', 'Abdur Rahim', 'abdur.rahim@daffodilvarsity.edu.bd', { ai_category: 'Work' });
const RAHIMA = mail('mRahima001', 'Rahima Akter', 'rahima.akter@daffodilvarsity.edu.bd', { ai_category: 'Work' });
const DEAN = mail('mDean00001', 'Dean, Faculty of Engineering', 'dean.fe@daffodilvarsity.edu.bd', { ai_category: 'Work' });
const STUDENT = mail('mStud00001', 'Karim Hasan', 'karim15-9999@s.diu.edu.bd', { ai_category: 'Students' });
const FB = mail('mFace00001', 'Facebook', 'notification@facebookmail.com', { ai_category: 'Personal' });
const INBOX = [RAHIM, ABDUR, RAHIMA, DEAN, STUDENT, FB];
const ids = (list) => list.map(e => e.id);

let R, notif, ai;
before(() => {
  // the two tables of migration 001 the rules live in; rule-engine asks database/db for the open connection
  const mem = new (require('better-sqlite3'))(':memory:');
  mem.exec(`CREATE TABLE email_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_json TEXT NOT NULL, active INTEGER DEFAULT 1, expires_at TEXT, created_at TEXT DEFAULT (datetime('now')));
            CREATE TABLE vip_senders (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, added_at TEXT DEFAULT (datetime('now')));`);
  h.src('database/db').getDb = () => mem;
  R = h.src('modules/email/rule-engine');
  notif = h.src('modules/email/notifications');
});
beforeEach(() => { R.clearAll(); ai = h.fakeAiRouter({ active: 'claude', reply: 'MODEL WAS CALLED' }); });

/** The sentence as the chat sends it: rules -> module-router (spy model: it must never be called). */
async function say(text) {
  const i = rules.classifyByRules(text);
  assert.ok(i, `no rule for "${text}"`);
  assert.equal(i.intent, 'EMAIL_RULE', text);
  assert.ok(!i.needsModel, 'the intent needs no model either');
  const r = await router.route(i, { db: null, aiRouter: ai, apiKey: 'k', activeModel: 'claude' });
  assert.equal(ai.calls.length, 0, `a model was called for "${text}"`);
  return r;
}

describe('EMAIL-P9: sender rules', () => {
  test('"today only show me emails from Rahim" -> a filter visible() honours (whole words: never Rahima)', async () => {
    const r = await say('today only show me emails from Rahim');
    assert.match(r.text, /^Saved: Showing only emails from “Rahim” until tonight\./);
    assert.match(r.text, /applies to the inbox list and to new-email alerts/);
    assert.deepEqual(R.activeFilters().map(f => [f.kind, f.mode, f.senders.map(s => s.label)]), [['sender', 'only', ['Rahim']]]);
    const v = notif.visible(INBOX);
    assert.deepEqual(ids(v.emails), [RAHIM.id, ABDUR.id]);
    assert.equal(v.filter, 'Showing only emails from “Rahim” until tonight.');
    assert.equal(r.data.action, 'email:refresh', 'the inbox list is redrawn');
  });

  test('a new "only" replaces the earlier one and says so', async () => {
    await say('only student mails today');
    const r = await say('only show me emails from Rahim today');
    assert.match(r.text, /This replaces: Showing only student emails until tonight\./);
    assert.deepEqual(R.activeFilters().map(f => f.kind), ['sender']);
  });

  test('mute and unmute a sender; "mute the volume" is not an email rule', async () => {
    const r = await say('mute emails from Facebook');
    assert.match(r.text, /^Saved: Hiding emails from “Facebook” until you clear it\./);
    assert.deepEqual(ids(notif.visible(INBOX).emails), ids(INBOX.filter(e => e !== FB)));
    const u = await say('unmute Facebook');
    assert.match(u.text, /^Unmuted: emails from “Facebook” show again\./);
    assert.deepEqual(ids(notif.visible(INBOX).emails), ids(INBOX));
    assert.match((await say('unmute Facebook')).text, /no mute for “Facebook”/);
    for (const s of ['mute the volume', 'mute notifications', 'mute it']) assert.notEqual((rules.classifyByRules(s) || {}).intent, 'EMAIL_RULE', s);
  });

  test('Banglish: "shudhu Rahim er mail dekhao ajke"', async () => {
    const r = await say('shudhu Rahim er mail dekhao ajke');
    assert.match(r.text, /Showing only emails from “Rahim” until tonight/);
  });
});

describe('EMAIL-P9: VIPs pass every filter', () => {
  test('"make the dean a VIP": the dean\'s mail gets through an "only students" filter (list, banner and alerts)', async () => {
    const v1 = await say('make the dean a VIP');
    assert.match(v1.text, /^Saved: “the dean” is a VIP\. Their emails always show/);
    await say('only student mails today');
    const v = notif.visible(INBOX);
    assert.deepEqual(ids(v.emails), [DEAN.id, STUDENT.id]);
    assert.equal(v.filter, 'Showing only student emails until tonight. VIPs always show.');
    // a VIP alone filters nothing (and shows no banner)
    R.clearFilters();
    assert.deepEqual(ids(notif.visible(INBOX).emails), ids(INBOX));
    assert.equal(notif.visible(INBOX).filter, '');
  });

  test('new-email alerts follow the rules too (the real poll, a fake Gmail list)', async () => {
    new (require('electron').BrowserWindow)({});
    const backendPath = require.resolve(path.join(h.ROOT, 'src/modules/email/email-backend'));
    const notifPath = require.resolve(path.join(h.ROOT, 'src/modules/email/notifications'));
    const saved = require.cache[backendPath];
    let inbox = [STUDENT];
    require.cache[backendPath] = { id: backendPath, filename: backendPath, loaded: true, exports: {
      fetchEmails: async () => inbox, getEmail: async (_k, id) => ({ id, attachments: [] }), fetchBodyTexts: async () => new Map(),
      authenticate: async () => true, fetchProfile: async () => null, signOut: async () => {} } };
    delete require.cache[notifPath];
    const n = require(notifPath);
    delete require.cache[notifPath];
    if (saved) require.cache[backendPath] = saved; else delete require.cache[backendPath];
    try {
      await say('make the dean a VIP');
      await say('only student mails today');
      n.setConnected({ getKey: async (s) => (s === 'gmail_refresh' ? 'tok' : null) }, h.fakeAiRouter({ active: 'ollama', reply: '[]' }));
      await new Promise(r => setTimeout(r, 50));   // the first poll only learns the inbox
      h.sentToRenderer.length = 0;
      inbox = [DEAN, FB, STUDENT];                // the dean (a VIP) and Facebook (not a student) write
      await n.syncEmails();
      const alerts = h.sentToRenderer.filter(m => m.channel === 'ai:proactive').map(m => m.payload.text);
      assert.equal(alerts.length, 1);
      assert.match(alerts[0], /New email from Dean, Faculty of Engineering/);
      assert.doesNotMatch(alerts[0], /Facebook/);
    } finally { R.clearAll(); }
  });

  test('remove a VIP; removing someone who is not one says so', async () => {
    await say('make the dean a VIP');
    assert.match((await say('remove the dean from my VIPs')).text, /^Removed “the dean” from your VIPs\./);
    assert.match((await say('remove Karim from my VIPs')).text, /“Karim” is not on your VIP list/);
    assert.deepEqual(R.activeFilters(), []);
  });
});

describe('EMAIL-P9: list, clear, and sentences it does not understand', () => {
  test('"what are my email rules" lists every rule; "clear my email rules" removes them all', async () => {
    assert.match((await say('what are my email rules')).text, /^You have no email rules\./);
    await say('make the dean a VIP');
    await say('only show me emails from Rahim today');
    await say('hide advertisement emails');
    const l = await say('what are my email rules');
    assert.match(l.text, /^Your email rules:/);
    assert.match(l.text, /• Showing only emails from “Rahim” until tonight\./);
    assert.match(l.text, /• Hiding advertisement emails until you clear it\./);
    assert.match(l.text, /• VIPs \(always shown\): “the dean”\./);
    assert.equal(l.data, undefined, 'listing changes nothing');
    const c = await say('clear my email rules');
    assert.match(c.text, /^Cleared all your email rules: 2 filters and 1 VIP\./);
    assert.deepEqual(R.activeFilters(), []);
    assert.match((await say('clear my email rules')).text, /no email rules to clear/);
  });

  test('a rule sentence it does not understand: nothing saved, and it names the forms that exist', async () => {
    for (const s of ['hide emails with big attachments', 'prioritise urgent emails']) {
      const r = await say(s);
      assert.match(r.text, /^I didn't understand that as an email rule, so nothing was saved\./, s);
      assert.match(r.text, /only show me emails from Rahim today/);
      assert.match(r.text, /make the dean a VIP/);
      assert.match(r.text, /what are my email rules/);
    }
    assert.deepEqual(R.activeFilters(), []);
  });

  test('the old AI rule parser is gone (D4) and no rule sentence needs a model', () => {
    const src = require('fs').readFileSync(path.join(h.ROOT, 'src/modules/email/rule-engine.js'), 'utf8');
    assert.doesNotMatch(src, /aiRouter|\.send\(|RULE_PARSER_PROMPT/);
    for (const s of ['today only show me emails from Rahim', 'mute emails from Facebook', 'make the dean a VIP', 'remove the dean from my VIPs',
      'what are my email rules', 'clear my email rules', 'who are my VIPs', 'add Rahim to my VIP list', 'always show emails from the registrar']) {
      const i = rules.classifyByRules(s);
      assert.equal(i && i.intent, 'EMAIL_RULE', s);
      assert.ok(!i.needsModel, s);
    }
  });
});

describe('EMAIL-P9: the filter functions (pure)', () => {
  test('applyFilters: sender only / hide, VIPs, address keys, expiry', () => {
    const NOW = Date.now();
    const only = { kind: 'sender', mode: 'only', senders: [F.senderKey('Rahim')], until: null };
    const hide = { kind: 'sender', mode: 'hide', senders: [F.senderKey('notification@facebookmail.com')], until: null };
    const vip = { kind: 'vip', senders: [F.senderKey('the dean')], until: null };
    assert.deepEqual(ids(F.applyFilters(INBOX, [only], NOW)), [RAHIM.id, ABDUR.id]);
    assert.deepEqual(ids(F.applyFilters(INBOX, [hide], NOW)), ids(INBOX.filter(e => e !== FB)));
    assert.deepEqual(ids(F.applyFilters(INBOX, [only, vip], NOW)), [RAHIM.id, ABDUR.id, DEAN.id]);
    assert.equal(F.applyFilters(INBOX, [vip], NOW), INBOX, 'VIPs alone filter nothing');
    const expired = { ...only, until: new Date(NOW - 1000).toISOString() };
    assert.equal(F.applyFilters(INBOX, [expired], NOW), INBOX);
  });
});
