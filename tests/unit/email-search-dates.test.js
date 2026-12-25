'use strict';
// EMAIL-SEARCH-DATES (2026-12-25): email search results show the day on this PC's clock, not the UTC day (which is
// yesterday's date before 06:00 in Dhaka), and EMAIL_FETCH says when its answer comes from an old snapshot of the
// inbox (notifications.getSyncStatus). Gmail is a fake client; every person and message here is invented.
process.env.TZ = 'Asia/Dhaka';   // UTC+6 all year: the case the teachers live in, whatever this machine's zone is

const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/module-router');
const notif = h.src('modules/email/notifications');

describe('EMAIL-SEARCH-DATES: search results carry the local day', () => {
  // 20:30 UTC on 25 December is 02:30 on 26 December in Dhaka
  const MAIL = { id: 'msgDate0001', threadId: 'thrDate1', from: 'Rahim Uddin <rahim.uddin@daffodilvarsity.edu.bd>', subject: 'Lab schedule',
    internalDate: String(Date.parse('2026-12-25T20:30:00Z')) };
  const fakeGmail = () => ({ users: { messages: {
    list: async () => ({ data: { messages: [{ id: MAIL.id }] } }),
    get: async () => ({ data: { threadId: MAIL.threadId, labelIds: ['INBOX'], internalDate: MAIL.internalDate, snippet: '',
      payload: { headers: [{ name: 'From', value: MAIL.from }, { name: 'Subject', value: MAIL.subject }] } } }),
    send: async () => { throw new Error('a search never sends'); },
  } } });

  test('the time zone of this test is Dhaka', () => {
    assert.equal(new Date('2026-12-25T20:30:00Z').getTimezoneOffset(), -360);
  });

  test('a result received at 02:30 Dhaka time on 26 December says 2026-12-26 (not the UTC day, 2026-12-25)', async () => {
    const r = await router.route({ intent: 'EMAIL_SEARCH', raw_query: 'find the email from Rahim' }, { gmail: fakeGmail(), keychain: {} });
    assert.match(r.text, /Rahim Uddin\*\*: Lab schedule \(2026-12-26\)/);
    assert.doesNotMatch(r.text, /2026-12-25/);
  });
});

describe('EMAIL-SEARCH-DATES: EMAIL_FETCH says when its answer is old', () => {
  const realRecent = notif.getRecentEmails, realStatus = notif.getSyncStatus;
  const INBOX = [{ id: 'm1', from_name: 'Exam Office', from_email: 'exam@daffodilvarsity.edu.bd', subject: 'Invigilation list', ai_category: 'Work',
    received_at: new Date(Date.now() - 40 * 60 * 1000).toISOString() }];
  let status;
  before(() => { notif.getRecentEmails = () => INBOX; notif.getSyncStatus = () => status; });
  after(() => { notif.getRecentEmails = realRecent; notif.getSyncStatus = realStatus; });
  const fetch = () => router.route({ intent: 'EMAIL_FETCH', raw_query: 'check my email' }, {});
  const clock = (ms) => { const t = new Date(ms); return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };

  test('a fresh sync: no note', async () => {
    status = { state: 'ok', lastSync: Date.now() - 60 * 1000 };
    const r = await fetch();
    assert.match(r.text, /Latest: \*\*Exam Office\*\*/);
    assert.doesNotMatch(r.text, /last check/);
  });

  test('offline for 25 minutes: the answer says it is from the last check, when, and why', async () => {
    const last = Date.now() - 25 * 60 * 1000;
    status = { state: 'offline', lastSync: last };
    const r = await fetch();
    assert.match(r.text, /Latest: \*\*Exam Office\*\*/);
    assert.ok(r.text.includes(`This is from the last check of your inbox at ${clock(last)} (25m ago): Gmail cannot be reached right now`), r.text);
  });

  test('the sign-in ended: it says what to do', async () => {
    status = { state: 'expired', lastSync: Date.now() - 3 * 60 * 1000 };
    const r = await fetch();
    assert.match(r.text, /the Gmail sign-in has ended\. Open the Email screen and click Reconnect/);
  });

  test('no failure, but no sync for half an hour: the age alone', async () => {
    status = { state: 'ok', lastSync: Date.now() - 30 * 60 * 1000 };
    const r = await fetch();
    assert.match(r.text, /This is from the last check of your inbox at \d\d:\d\d \(30m ago\)\._/);
  });

  test('the count answer carries the note too', async () => {
    status = { state: 'offline', lastSync: Date.now() - 25 * 60 * 1000 };
    const r = await router.route({ intent: 'EMAIL_FETCH', raw_query: 'how many emails do I have' }, {});
    assert.match(r.text, /in your recent inbox/);
    assert.match(r.text, /Gmail cannot be reached right now/);
  });
});
