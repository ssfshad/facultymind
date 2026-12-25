'use strict';
// EMAIL-P3: new mail is mail that ARRIVED (audit D2), a poll that changed nothing pushes nothing (D13),
// inbox zero is shown (D14), a notification click opens the email, no false "snoozed" message (D24).
// The real email-backend and email monitor run against a fake Gmail mailbox (every message invented).

const h = require('../helpers/harness');
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeMailbox, keychainWith } = require('../helpers/fake-gmail');

// the 2-minute poll timer must not hold the test process open
const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };

const { google } = require(path.join(h.ROOT, 'node_modules', 'googleapis'));
const NOTIF = path.join(h.ROOT, 'src/modules/email/notifications');

function freshMonitor() {
  delete require.cache[require.resolve(NOTIF)];
  return require(NOTIF);
}

const pushes = (ch) => h.sentToRenderer.filter(m => m.channel === ch);
const alerts = () => pushes('ai:proactive').map(m => m.payload.text);
const inboxPushes = () => pushes('email:inbox-update');

function mailbox(n = 25) {
  const box = fakeMailbox();
  for (let i = 0; i < n; i++) box.deliver({ id: 'msg' + String(i).padStart(4, '0'), subject: `Notice ${i}` });
  return box;
}

/** Monitor connected to the box, first sync done (it only learns the inbox), recorders cleared. */
async function start(box, { history = true } = {}) {
  google.gmail = () => box.gmail;
  if (!history) box.expireHistory(true);
  const n = freshMonitor();
  n.setConnected(keychainWith({ gmail_refresh: 'r1', google_client_id: 'cid', google_client_secret: 'sec' }), h.fakeAiRouter({ active: 'claude' }));
  await n.syncEmails();
  h.sentToRenderer.length = 0; h.notifications.length = 0; h.notificationObjects.length = 0;
  box.resetCalls();
  return n;
}

before(() => { new (require('electron').BrowserWindow)({}); });
beforeEach(() => { h.sentToRenderer.length = 0; h.notifications.length = 0; h.notificationObjects.length = 0; });

for (const history of [true, false]) {
  const how = history ? 'with Gmail history' : 'without history (internalDate high-water mark)';

  describe(`EMAIL-P3 new-mail detection ${how}`, () => {
    test('D2: archiving the 3 newest emails elsewhere announces nothing', async () => {
      const box = mailbox();
      const n = await start(box, { history });
      for (const id of ['msg0024', 'msg0023', 'msg0022']) box.archive(id);
      await n.syncEmails();
      assert.deepEqual(alerts(), [], 'older mail that slid into the newest 20 is not new');
      assert.equal(h.notifications.length, 0, 'no Windows notification');
      assert.equal(pushes('email:new-count').length, 0);
      const list = inboxPushes().at(-1).payload.emails.map(e => e.id);
      assert.equal(list.length, 20);
      assert.equal(list[0], 'msg0021', 'the list itself shows the change');
      assert.ok(list.includes('msg0002'));
    });

    test('a message whose headers failed once is not announced when it loads later', async () => {
      const box = mailbox();
      box.failNextGet('msg0010');                     // fails during the first sync only
      google.gmail = () => box.gmail;
      const n = await start(box, { history });
      assert.ok(!n.getRecentEmails().some(e => e.id === 'msg0010'), 'missing from the first list');
      await n.syncEmails();                          // loads now
      assert.ok(n.getRecentEmails().some(e => e.id === 'msg0010'), 'listed once it loads');
      assert.deepEqual(alerts(), []);
      assert.equal(h.notifications.length, 0);
    });

    test('new mail after archiving: exactly one alert, for the new email only', async () => {
      const box = mailbox();
      const n = await start(box, { history });
      for (const id of ['msg0024', 'msg0023', 'msg0022']) box.archive(id);
      box.deliver({ id: 'new00001', from: 'Prof. Example <prof@example.edu>', subject: 'Exam committee' });
      await n.syncEmails();
      assert.equal(alerts().length, 1);
      assert.match(alerts()[0], /New email from Prof\. Example: Exam committee/);
      assert.equal(h.notifications.length, 1);
      assert.equal(pushes('email:new-count')[0].payload.count, 1);
      await n.syncEmails();
      assert.equal(alerts().length, 1, 'announced once');
    });

    test('an identical poll pushes nothing', async () => {
      const box = mailbox();
      const n = await start(box, { history });
      box.deliver({ id: 'new00002' });
      await n.syncEmails();
      assert.equal(inboxPushes().length, 1);
      h.sentToRenderer.length = 0; box.resetCalls();
      await n.syncEmails();
      assert.equal(inboxPushes().length, 0, 'nothing changed, nothing pushed');
      assert.deepEqual(alerts(), []);
      if (history) {
        assert.equal(box.calls.list.length + box.calls.get.length, 0, 'the history said nothing changed: no list call at all');
        assert.equal(box.calls.history.length, 1);
      }
    });

    test('D14: an inbox that becomes empty is pushed once as empty, then nothing', async () => {
      const box = mailbox(3);
      const n = await start(box, { history });
      for (const m of box.messages.slice()) box.archive(m.id);
      await n.syncEmails();
      assert.equal(inboxPushes().length, 1);
      assert.deepEqual(inboxPushes()[0].payload.emails, []);
      assert.deepEqual(n.getRecentEmails(), [], 'DASH no longer uses archived mail');
      h.sentToRenderer.length = 0;
      await n.syncEmails();
      assert.equal(inboxPushes().length, 0, 'still empty: no push');
    });
  });
}

describe('EMAIL-P3 details', () => {
  test('new mail whose headers fail on arrival is announced once they load', async () => {
    const box = mailbox();
    const n = await start(box);
    box.deliver({ id: 'late0001', subject: 'Arrived during a hiccup' });
    box.failNextGet('late0001');
    await n.syncEmails();
    assert.deepEqual(alerts(), []);
    await n.syncEmails();
    assert.equal(alerts().length, 1);
    assert.match(alerts()[0], /Arrived during a hiccup/);
  });

  test('read on the phone: the row updates (one push), nothing is announced', async () => {
    const box = mailbox();
    const n = await start(box);
    box.markRead('msg0020');
    await n.syncEmails();
    const row = inboxPushes().at(-1).payload.emails.find(e => e.id === 'msg0020');
    assert.equal(row.unread, false);
    assert.deepEqual(alerts(), []);
    assert.equal(box.calls.get.filter(c => c.format === 'metadata').length, 1, 'only the changed message is fetched again');
  });

  test('history expired: one full list, still no false alert', async () => {
    const box = mailbox();
    const n = await start(box);
    box.archive('msg0024');
    box.forgetHistoryBefore();
    await n.syncEmails();
    assert.deepEqual(alerts(), []);
    assert.equal(inboxPushes().at(-1).payload.emails[0].id, 'msg0023');
  });

  test('clicking the new-mail notification opens that email; several open the inbox', async () => {
    const box = mailbox();
    const n = await start(box);
    box.deliver({ id: 'click001', subject: 'Open me' });
    await n.syncEmails();
    assert.equal(h.notificationObjects.length, 1);
    h.notificationObjects[0].click();
    assert.deepEqual(pushes('email:open').at(-1).payload, { id: 'click001' });
    box.deliver({ id: 'click002' }); box.deliver({ id: 'click003' });
    await n.syncEmails();
    h.notificationObjects.at(-1).click();
    assert.deepEqual(pushes('email:open').at(-1).payload, { id: null });
  });

  test('D24: no end-of-day "you snoozed N emails" message (nothing is ever snoozed)', () => {
    const src = fs.readFileSync(NOTIF + '.js', 'utf8');
    assert.doesNotMatch(src, /snoozed|suppressedQueue|End of Day/i);
  });

  test('two syncs at once share one Gmail round', async () => {
    const box = mailbox();
    const n = await start(box);
    box.deliver({ id: 'both0001' });
    const [a, b] = await Promise.all([n.syncEmails(), n.syncNow()]);
    assert.equal(a, b);
    assert.equal(box.calls.history.length, 1);
    assert.equal(alerts().length, 1);
  });
});

describe('EMAIL-P7: Load more', () => {
  test('the next older page comes by Gmail\'s pageToken and stays in sync; older mail is never "new"', async () => {
    const box = mailbox(45);
    const n = await start(box);
    assert.equal(n.getRecentEmails().length, 20);
    assert.equal(n.hasMore(), true);
    assert.equal(inboxPushes().length, 0);
    const r = await n.loadMore();
    assert.deepEqual([r.ok, r.added, r.more], [true, 20, true]);
    const pageCall = box.calls.list.find(c => c.q === 'in:inbox' && c.pageToken);
    assert.equal(pageCall.pageToken, '20', 'Gmail\'s own page token');
    assert.equal(n.getRecentEmails().length, 40);
    assert.equal(n.getRecentEmails()[39].id, 'msg0005');
    const push = inboxPushes().at(-1).payload;
    assert.equal(push.emails.length, 40);
    assert.equal(push.more, true);
    assert.deepEqual(alerts(), [], 'older mail is not announced');
    // new mail arrives: the whole window is listed again, the loaded older mail stays
    box.deliver({ id: 'newer0001', subject: 'Fresh notice' });
    await n.syncEmails();
    assert.equal(n.getRecentEmails().length, 40);
    assert.equal(n.getRecentEmails()[0].id, 'newer0001');
    assert.equal(alerts().length, 1);
    await n.loadMore();
    const last = await n.loadMore();
    assert.equal(last.more, false, 'the end of the inbox');
    assert.equal(n.getRecentEmails().length, 46);
    assert.equal(inboxPushes().at(-1).payload.more, false);
  });
});
