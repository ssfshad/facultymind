'use strict';
// EMAIL-FILTER: "only student mails today" / "no advertisements today" must really filter.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../src/modules/email/email-filter');

const NOON = new Date(2026, 11, 9, 12, 0, 0).getTime();   // local, 9 Dec 2026 12:00

describe('parseFilterCommand', () => {
  test('only student mails today', () => {
    for (const s of ['only student mails today', 'show only student emails today', 'Only show me student emails today', 'just student mail today']) {
      const f = F.parseFilterCommand(s, NOON);
      assert.deepEqual([f.mode, f.categories], ['only', ['Students']], s);
      assert.equal(new Date(f.until).getDate(), 9, s);
      assert.ok(Date.parse(f.until) > NOON);
    }
  });
  test('no advertisement today (with or without the word mail)', () => {
    for (const s of ['no advertisements today', 'no advertisement emails today', 'hide ads today', "don't show promotional mails today", 'no promo mails today']) {
      const f = F.parseFilterCommand(s, NOON);
      assert.deepEqual([f.mode, f.categories], ['hide', ['Advertisement']], s);
    }
  });
  test('several categories, durations, until cleared', () => {
    assert.deepEqual(F.parseFilterCommand('hide ads and otp emails', NOON).categories, ['Advertisement', 'OTP']);
    assert.equal(F.parseFilterCommand('hide ads and otp emails', NOON).until, null);
    assert.equal(Date.parse(F.parseFilterCommand('no advertisement emails for 3 hours', NOON).until), NOON + 3 * 3600 * 1000);
  });
  test('clear', () => {
    for (const s of ['show all emails', 'clear the email filter', 'show everything in my inbox', 'reset email filters']) {
      assert.deepEqual(F.parseFilterCommand(s, NOON), { clear: true }, s);
    }
  });
  test('sentences that are not filters', () => {
    for (const s of ['only students passed ICE301', 'no students came today', 'how many students emailed me', 'any new emails?', 'show all students', 'reply to the dean', 'hide the sidebar', '']) {
      assert.equal(F.parseFilterCommand(s, NOON), null, s);
    }
  });
});

describe('applyFilters', () => {
  const mails = [
    { id: 1, ai_category: 'Students' }, { id: 2, ai_category: 'Advertisement' }, { id: 3, ai_category: 'Work' },
    { id: 4 }, { id: 5, labels: ['CATEGORY_PROMOTIONS'] },
  ];
  const ids = (l) => l.map((e) => e.id);
  test('only keeps just that category; unclassified mail is held back', () => {
    assert.deepEqual(ids(F.applyFilters(mails, [{ mode: 'only', categories: ['Students'], until: null }], NOON)), [1]);
  });
  test('hide drops the category, promotions label counts as advertisement', () => {
    assert.deepEqual(ids(F.applyFilters(mails, [{ mode: 'hide', categories: ['Advertisement'], until: null }], NOON)), [1, 3, 4]);
  });
  test('an expired filter does nothing', () => {
    const f = { mode: 'only', categories: ['Students'], until: new Date(NOON - 1000).toISOString() };
    assert.equal(F.applyFilters(mails, [f], NOON), mails);
    assert.equal(F.describeFilters([f], NOON), '');
  });
  test('no filters returns the same list', () => {
    assert.equal(F.applyFilters(mails, [], NOON), mails);
  });
  test('wording', () => {
    assert.equal(F.describeFilter({ mode: 'only', categories: ['Students'], until: F.endOfLocalDay(NOON) }, NOON), 'Showing only student emails until tonight.');
    assert.equal(F.describeFilter({ mode: 'hide', categories: ['Advertisement', 'OTP'], until: null }, NOON), 'Hiding advertisement and code emails until you clear it.');
  });
});

describe('chat routing and storage', () => {
  const h = require('../helpers/harness');
  test('the sentences route to EMAIL_RULE', () => {
    const rules = h.src('modules/ai/intent-rules');
    for (const s of ['only student mails today', 'no advertisements today', 'show only student emails today', 'hide ads today', 'show all emails', 'clear the email filter']) {
      assert.equal(rules.classifyByRules(s)?.intent, 'EMAIL_RULE', s);
    }
    assert.notEqual(rules.classifyByRules('any new emails?')?.intent, 'EMAIL_RULE');
    assert.notEqual(rules.classifyByRules('reply to the dean email')?.intent, 'EMAIL_RULE');
  });

  test('saved filters are applied, replaced, expire and clear', () => {
    const Database = require('better-sqlite3');
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE email_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_json TEXT NOT NULL, active INTEGER DEFAULT 1, expires_at TEXT, created_at TEXT DEFAULT (datetime('now')));`);
    const R = h.src('modules/email/rule-engine');
    const now = Date.now();
    assert.match(R.applyFilterCommand('only student mails today', now, db), /Showing only student emails until tonight/);
    assert.deepEqual(R.activeFilters(now, db).map((f) => [f.mode, f.categories]), [['only', ['Students']]]);
    R.applyFilterCommand('only work emails today', now, db);       // replaces the earlier "only"
    R.applyFilterCommand('no advertisements today', now, db);      // adds a "hide"
    assert.equal(R.activeFilters(now, db).length, 2);
    assert.equal(R.activeFilters(now + 30 * 3600 * 1000, db).length, 0, 'expired the next day');
    R.applyFilterCommand('hide otp emails', now, db);
    assert.match(R.applyFilterCommand('show all emails', now, db), /cleared/);
    assert.equal(R.activeFilters(now, db).length, 0);
    assert.match(R.applyFilterCommand('show all emails', now, db), /no email filter/);
    assert.equal(R.applyFilterCommand('write a poem', now, db), null);
    db.close();
  });
});
