'use strict';
// EMAIL-MEMORY: encrypted local memory of incoming + sent mail (migration 009), its sync from a
// faked Gmail client, search, insights, DASH command, export and delete. Temp DBs only; no real Gmail.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const mem = h.src('modules/email/email-memory');
// The memory is OFF until switched on (Working Rule 2); tests switch it on unless they test the default.
function freshOn() { const r = h.freshDb(); mem.setEnabled(r.db, true); return r; }
const ins = h.src('modules/email/email-insights');
const backend = h.src('modules/email/email-backend');
const sc = h.src('modules/security/student-crypto');
const rules = h.src('modules/ai/intent-rules');
const router = h.src('main/dash2-app-router');

const ME = 'shad@daffodilvarsity.edu.bd';
const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-12-09T10:00:00Z');
const iso = (daysAgo, h0 = 0) => new Date(NOW - daysAgo * DAY + h0 * 3600 * 1000).toISOString();

// Memory record (email-backend toMemoryRecord shape)
function rec(o) {
  return {
    id: o.id, threadId: o.thread || o.id, direction: o.out ? 'out' : 'in',
    from_name: o.out ? 'Shad' : (o.name || o.from), from_email: o.out ? ME : o.from,
    to: o.out ? o.to : ME, subject: o.subject || 'Hello', date: o.date || iso(1),
    labels: o.out ? ['SENT'] : ['INBOX'], snippet: (o.body || '').slice(0, 100), text: o.body || '',
    attachmentNames: o.att || [],
  };
}

// Gmail API message (format=full) for the fake client
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
function gmailMsg({ id, thread, from, to, subject, body, html, date, labels, att }) {
  const parts = [];
  if (body != null) parts.push({ partId: '0', mimeType: 'text/plain', headers: [], body: { data: b64url(body), size: body.length } });
  if (html != null) parts.push({ partId: '1', mimeType: 'text/html', headers: [], body: { data: b64url(html), size: html.length } });
  for (const a of att || []) parts.push({ partId: '9', mimeType: 'application/pdf', filename: a, headers: [{ name: 'Content-Disposition', value: 'attachment' }], body: { attachmentId: 'att-' + a, size: 10 } });
  return {
    id, threadId: thread || id, labelIds: labels || ['INBOX'], snippet: String(body || '').slice(0, 100),
    internalDate: String(Date.parse(date)),
    payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'To', value: to || ME }, { name: 'Subject', value: subject }, { name: 'Date', value: date }], parts },
  };
}

// A fake gmail client: users.messages.list (q 'in:sent' or not, pageToken, maxResults) + get.
function fakeGmail(messages, { failIds = [] } = {}) {
  const calls = { list: [], get: [] };
  const gmail = {
    calls,
    users: { messages: {
      async list({ q, pageToken, maxResults }) {
        calls.list.push({ q, pageToken });
        const sent = /\bin:sent\b/.test(q) && !/-in:sent/.test(q);
        const after = Number((/after:(\d+)/.exec(q) || [])[1] || 0) * 1000;
        const before = Number((/before:(\d+)/.exec(q) || [])[1] || 0) * 1000 || Infinity;
        const hits = messages.filter(m => m.labelIds.includes('SENT') === sent)
          .filter(m => Number(m.internalDate) > after && Number(m.internalDate) < before)
          .sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
        const start = Number(pageToken || 0);
        const page = hits.slice(start, start + maxResults);
        return { data: { messages: page.map(m => ({ id: m.id })), nextPageToken: start + maxResults < hits.length ? String(start + maxResults) : undefined } };
      },
      async get({ id }) {
        calls.get.push(id);
        if (failIds.includes(id)) throw new Error('boom SECRETBODY');
        const m = messages.find(x => x.id === id);
        if (!m) throw new Error('404');
        return { data: JSON.parse(JSON.stringify(m)) };
      },
    } },
  };
  return gmail;
}

function seed(db) {
  const recs = [
    rec({ id: 'r1', thread: 't1', from: 'rahim@daffodilvarsity.edu.bd', name: 'Rahim Uddin', subject: 'Lab report deadline', body: 'Sir, can we extend the lab report deadline to Sunday?', date: iso(3) }),
    rec({ id: 'r1s', thread: 't1', out: true, to: 'Rahim Uddin <rahim@daffodilvarsity.edu.bd>', subject: 'Re: Lab report deadline', body: 'Dear Rahim,\nYes, Sunday is fine. Please submit by noon.\nBest,\nShad\n\nOn Mon, Rahim wrote:\n> Sir, can we extend', date: iso(3, 2) }),
    rec({ id: 'r2', thread: 't2', from: 'rahim@daffodilvarsity.edu.bd', name: 'Rahim Uddin', subject: 'Quiz marks', body: 'Sir, quiz 2 marks are uploaded on BLC.', date: iso(20) }),
    rec({ id: 'r2s', thread: 't2', out: true, to: 'rahim@daffodilvarsity.edu.bd', subject: 'Re: Quiz marks', body: 'Thanks Rahim, I will check them tonight.', date: iso(20, 4) }),
    rec({ id: 'g1', thread: 't3', from: 'registrar@daffodilvarsity.edu.bd', name: 'Office of the Registrar', subject: 'Final exam schedule', body: 'Please confirm the final exam schedule for ICE301 by Thursday.', date: iso(2) }),
    rec({ id: 'n1', thread: 't4', from: 'news@shop.example', name: 'Shop', subject: 'Big sale', body: 'Huge discount this week only', date: iso(5) }),
    rec({ id: 'n2', thread: 't5', from: 'news@shop.example', name: 'Shop', subject: 'Bigger sale', body: 'Even more discount', date: iso(4) }),
    rec({ id: 'n3', thread: 't6', from: 'news@shop.example', name: 'Shop', subject: 'Last chance sale', body: 'Final discount', date: iso(1) }),
    rec({ id: 's1', thread: 't7', out: true, to: 'dean@daffodilvarsity.edu.bd', subject: 'Exam schedule for ICE301', body: 'Dear Sir, the exam schedule for ICE301 is attached.', date: iso(6), att: ['schedule.pdf'] }),
  ];
  mem.upsertMany(db, recs, { categoryOf: r => (r.from_email === 'news@shop.example' ? 'Advertisement' : r.direction === 'in' ? 'Work' : null) });
  return recs;
}

function dbBytes(file) {
  let buf = fs.readFileSync(file);
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(file + ext)) buf = Buffer.concat([buf, fs.readFileSync(file + ext)]);
  return buf.toString('latin1');
}

describe('email memory storage', () => {
  test('upsert is idempotent on the Gmail id; labels/category refresh', () => {
    const { db } = freshOn();
    const r = rec({ id: 'x1', from: 'a@b.com', subject: 'Hi', body: 'Body text' });
    assert.equal(mem.upsert(db, r), 'inserted');
    assert.equal(mem.upsert(db, { ...r, labels: ['INBOX', 'IMPORTANT'] }, { category: 'Work' }), 'updated');
    assert.equal(mem.upsert(db, r), 'updated');
    const rows = db.prepare('SELECT * FROM email_memory').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].category, 'Work', 'a later upsert with no category keeps the old one');
    assert.equal(mem.getMessage(db, 'x1').body, 'Body text');
  });

  test('subject, snippet and body never reach the DB file in plaintext', () => {
    const { db, file } = freshOn();
    // short body: the snippet equals it, so a plaintext snippet column would show up here
    mem.upsert(db, rec({ id: 'p1', from: 'a@b.com', subject: 'ZQXSUBJECTMARK', body: 'ZQXBODYMARK Karim got 18/20' }));
    mem.searchMemory(db, 'zqxbodymark');   // builds the in-memory index; must not write anything
    db.pragma('wal_checkpoint(TRUNCATE)');
    const bytes = dbBytes(file);
    assert.ok(!bytes.includes('ZQXBODYMARK'), 'body/snippet plaintext found in the DB file');
    assert.ok(!bytes.includes('ZQXSUBJECTMARK'), 'subject plaintext found in the DB file');
    assert.ok(!bytes.toLowerCase().includes('zqxbodymark'), 'a body word reached an on-disk index');
    const row = db.prepare('SELECT body_enc, snippet_enc, subject_enc FROM email_memory').get();
    for (const v of Object.values(row)) assert.match(v, sc.CIPHERTEXT);
    assert.equal(mem.getMessage(db, 'p1').body, 'ZQXBODYMARK Karim got 18/20');
  });

  test('email text uses its own subkey (not the vault or student key)', () => {
    const { db } = freshOn();
    mem.upsert(db, rec({ id: 'k1', from: 'a@b.com', body: 'hello' }));
    const enc = db.prepare('SELECT body_enc FROM email_memory').get().body_enc;
    assert.throws(() => sc.vaultDecrypt(enc));
    assert.equal(sc.emailDecrypt(enc), 'hello');
  });

  test('no key loaded: nothing is saved (no plaintext fallback)', () => {
    const { db } = freshOn();
    sc.useKey(null);
    try {
      assert.throws(() => mem.upsert(db, rec({ id: 'nk', from: 'a@b.com', body: 'x' })), /key/i);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM email_memory').get().n, 0);
    } finally { sc.useKey(h.TEST_STUDENT_KEY); }
  });

  test('search: topic words in body, sender filter (FTS on people), direction, date', () => {
    const { db } = freshOn();
    seed(db);
    const ex = mem.searchMemory(db, 'exam schedule');
    assert.deepEqual(ex.map(x => x.gmail_id).sort(), ['g1', 's1']);
    assert.deepEqual(mem.searchMemory(db, 'exam schedule', { direction: 'out' }).map(x => x.gmail_id), ['s1']);
    assert.deepEqual(mem.searchMemory(db, '', { from: 'rahim' }).map(x => x.gmail_id), ['r1', 'r2']);
    assert.deepEqual(mem.searchMemory(db, '', { from: 'registrar' }).map(x => x.gmail_id), ['g1']);
    assert.deepEqual(mem.searchMemory(db, '', { from: 'rahim', since: iso(7) }).map(x => x.gmail_id), ['r1']);
    assert.deepEqual(mem.searchMemory(db, '', { to: 'dean', direction: 'out' }).map(x => x.gmail_id), ['s1']);
    assert.deepEqual(mem.searchMemory(db, 'nothingmatcheshere'), []);
    const [top] = mem.searchMemory(db, 'quiz marks');
    assert.equal(top.gmail_id, 'r2');
    assert.equal(top.body, undefined, 'search results carry no body');
  });

  test('recentFrom and thread', () => {
    const { db } = freshOn();
    seed(db);
    assert.deepEqual(mem.recentFrom(db, 'rahim@daffodilvarsity.edu.bd').map(x => x.gmail_id), ['r1', 'r2']);
    const t = mem.thread(db, 't1');
    assert.deepEqual(t.map(x => [x.gmail_id, x.direction]), [['r1', 'in'], ['r1s', 'out']]);
    assert.match(t[1].body, /Sunday is fine/);
  });

  test('a new email is searchable at once (in-memory index kept current)', () => {
    const { db } = freshOn();
    seed(db);
    assert.equal(mem.searchMemory(db, 'thesis').length, 0);
    mem.upsert(db, rec({ id: 'new1', from: 'x@y.com', subject: 'Thesis draft', body: 'Attached my thesis draft' }));
    assert.deepEqual(mem.searchMemory(db, 'thesis').map(x => x.gmail_id), ['new1']);
  });

  test('warmIndex builds the same index in the background; a wipe during it wins', async () => {
    const { db } = freshOn();
    seed(db);
    const cold = mem.searchMemory(db, 'exam schedule').map(x => x.gmail_id);
    mem.dropIndex(db);
    await mem.warmIndex(db, { chunk: 2 });
    assert.deepEqual(mem.searchMemory(db, 'exam schedule').map(x => x.gmail_id), cold);
    mem.dropIndex(db);
    const p = mem.warmIndex(db, { chunk: 2 });
    mem.wipe(db);
    await p;
    assert.deepEqual(mem.searchMemory(db, 'exam schedule'), []);
  });

  test('wipe removes rows, the people index, sync state and the bytes', () => {
    const { db, file } = freshOn();
    seed(db);
    mem.upsert(db, rec({ id: 'w1', from: 'zzwipeperson@x.com', name: 'Zzwipeperson', body: 'b' }));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('email_memory_state', '{}')").run();
    const ctBefore = db.prepare("SELECT body_enc FROM email_memory WHERE gmail_id='w1'").get().body_enc;
    const r = mem.wipe(db);
    assert.equal(r.deleted, 10);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM email_memory').get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM email_memory_fts WHERE email_memory_fts MATCH 'zzwipeperson'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key='email_memory_state'").get().n, 0);
    assert.deepEqual(mem.searchMemory(db, 'exam'), []);
    db.pragma('wal_checkpoint(TRUNCATE)');
    const bytes = dbBytes(file);
    assert.ok(!bytes.includes(ctBefore.slice(-40)), 'ciphertext still on disk after wipe');
    assert.ok(!bytes.includes('zzwipeperson@x.com'), 'address still on disk after wipe');
    assert.equal(mem.stats(db).total, 0);
  });

  test('stats and the Settings switch (default on)', () => {
    const { db } = freshOn();
    assert.equal(mem.isEnabled(db), true);
    seed(db);
    const s = mem.stats(db);
    assert.equal(s.total, 9); assert.equal(s.incoming, 6); assert.equal(s.sent, 3);
    assert.equal(s.backfillDays, 90);
    assert.equal(mem.setEnabled(db, false), false);
    assert.equal(mem.stats(db).enabled, false);
  });

  test('Markdown export to a chosen path', () => {
    const { db, dir } = freshOn();
    seed(db);
    const file = path.join(dir, 'mem.md');
    const r = mem.exportMarkdown(db, file);
    assert.equal(r.count, 9);
    const md = fs.readFileSync(file, 'utf8');
    assert.match(md, /^# Email memory/);
    assert.match(md, /## Sent: Exam schedule for ICE301/);
    assert.match(md, /\*\*Attachments:\*\* schedule\.pdf/);
    assert.match(md, /Sunday is fine/);
  });
});

describe('email memory sync (fake Gmail)', () => {
  const box = () => [
    gmailMsg({ id: 'a1', from: 'Rahim <rahim@x.edu>', subject: 'One', body: 'first', date: iso(1) }),
    gmailMsg({ id: 'a2', from: 'Karim <karim@x.edu>', subject: 'Two', html: '<p>Hello <b>there</b></p><style>x{}</style>', date: iso(2), att: ['marks.xlsx'] }),
    gmailMsg({ id: 'a3', from: 'Dean <dean@x.edu>', subject: 'Three', body: 'third', date: iso(10) }),
    gmailMsg({ id: 'a4', from: 'Old <old@x.edu>', subject: 'Too old', body: 'old', date: iso(120) }),
    gmailMsg({ id: 'o1', from: `Shad <${ME}>`, to: 'rahim@x.edu', subject: 'Re: One', body: 'reply', date: iso(1), labels: ['SENT'] }),
    gmailMsg({ id: 'o2', from: `Shad <${ME}>`, to: 'dean@x.edu', subject: 'Report', body: 'sent', date: iso(30), labels: ['SENT'] }),
    gmailMsg({ id: 'self', from: `Shad <${ME}>`, to: ME, subject: 'Note to self', body: 'self', date: iso(3), labels: ['SENT', 'INBOX'] }),
  ];

  test('first run back-fills the last 90 days (incoming + sent), small budget resumes next run', async () => {
    const { db } = freshOn();
    const gmail = fakeGmail(box());
    const opts = { maxPerRun: 2, pageSize: 2, delayMs: 0, now: NOW };
    let total = 0, runs = 0, res;
    do { res = await mem.syncMemory(db, gmail, opts); total += res.saved; runs++; } while (!res.backfillDone && runs < 20);
    assert.ok(res.backfillDone);
    assert.ok(runs > 1, 'a small budget spreads the back-fill over several runs');
    const ids = db.prepare('SELECT gmail_id, direction FROM email_memory ORDER BY gmail_id').all();
    assert.deepEqual(ids.map(r => r.gmail_id), ['a1', 'a2', 'a3', 'o1', 'o2', 'self'], 'nothing older than 90 days');
    assert.equal(ids.find(r => r.gmail_id === 'self').direction, 'out', 'self-sent counts as sent');
    assert.equal(new Set(gmail.calls.get).size, gmail.calls.get.length, 'no message fetched twice');
    const a2 = mem.getMessage(db, 'a2');
    assert.equal(a2.body, 'Hello there', 'HTML-only mail stored as text');
    assert.deepEqual(a2.attachments, ['marks.xlsx']);
    assert.equal(a2.from_email, 'karim@x.edu');
  });

  test('incremental: a later poll stores only new mail; stored ids are never fetched again', async () => {
    const { db } = freshOn();
    const msgs = box();
    const gmail = fakeGmail(msgs);
    await mem.syncMemory(db, gmail, { delayMs: 0, now: NOW });
    const before = gmail.calls.get.length;
    msgs.push(gmailMsg({ id: 'b1', from: 'New <new@x.edu>', subject: 'Fresh', body: 'fresh', date: new Date(NOW + 3600e3).toISOString() }));
    const r = await mem.syncMemory(db, gmail, { delayMs: 0, now: NOW + 2 * 3600e3 });
    assert.equal(r.saved, 1);
    assert.deepEqual(gmail.calls.get.slice(before), ['b1']);
    assert.equal(mem.stats(db).total, 7);
  });

  test('categories come from the classifier callback (incoming only)', async () => {
    const { db } = freshOn();
    await mem.syncMemory(db, fakeGmail(box()), { delayMs: 0, now: NOW, categoryOf: r => (r.direction === 'in' ? 'Work' : null) });
    assert.equal(mem.getMessage(db, 'a1').category, 'Work');
    assert.equal(mem.getMessage(db, 'o1').category, null);
    assert.equal(mem.setCategories(db, [['a1', 'Students'], ['o1', 'Work']]), 1);
    assert.equal(mem.getMessage(db, 'a1').category, 'Students');
  });

  test('switch off, no key, no client: nothing is fetched', async () => {
    const { db } = freshOn();
    const gmail = fakeGmail(box());
    mem.setEnabled(db, false);
    assert.equal((await mem.syncMemory(db, gmail, { now: NOW })).skipped, 'off');
    mem.setEnabled(db, true);
    sc.useKey(null);
    try { assert.equal((await mem.syncMemory(db, gmail, { now: NOW })).skipped, 'key'); }
    finally { sc.useKey(h.TEST_STUDENT_KEY); }
    assert.equal((await mem.syncMemory(db, null, { now: NOW })).skipped, 'not connected');
    assert.equal(gmail.calls.list.length + gmail.calls.get.length, 0);
  });

  test('a failing message is skipped and nothing about it is logged', async () => {
    const { db } = freshOn();
    const lines = [];
    const orig = { error: console.error, warn: console.warn, log: console.log };
    console.error = console.warn = console.log = (...a) => lines.push(a.join(' '));
    try {
      const r = await mem.syncMemory(db, fakeGmail(box(), { failIds: ['a1'] }), { delayMs: 0, now: NOW });
      assert.equal(r.saved, 5);
    } finally { Object.assign(console, orig); }
    assert.ok(!lines.some(l => /SECRETBODY|first|third/.test(l)), 'email content logged');
  });

  test('a fetch that fails once (quota, Wi-Fi) is retried next run; a permanent failure is given up after 3 tries', async () => {
    const { db } = freshOn();
    const gmail = fakeGmail(box(), { failIds: ['a3'] });
    const opts = { delayMs: 0, now: NOW };
    await mem.syncMemory(db, gmail, opts);
    assert.equal(mem.getMessage(db, 'a3'), null);
    assert.equal(mem.stats(db).backfillDone, false, 'the page with the failed id is not passed yet');
    // flaky: works on the second run
    const ok = fakeGmail(box());
    await mem.syncMemory(db, ok, opts);
    assert.ok(mem.getMessage(db, 'a3'), 'retried and stored');
    // permanent: gives up after 3 tries, back-fill still finishes
    const { db: db2 } = freshOn();
    const bad = fakeGmail(box(), { failIds: ['a3'] });
    let r; for (let i = 0; i < 5; i++) r = await mem.syncMemory(db2, bad, opts);
    assert.equal(r.backfillDone, true);
    assert.ok(bad.calls.get.filter(id => id === 'a3').length <= 3);
  });

  test('after "delete my email memory" only mail newer than the delete is remembered (no 90-day refill)', async () => {
    const { db } = freshOn();
    const msgs = box();
    await mem.syncMemory(db, fakeGmail(msgs), { delayMs: 0, now: NOW });
    assert.equal(mem.stats(db).total, 6);
    mem.wipe(db, { startFresh: true, now: NOW });
    msgs.push(gmailMsg({ id: 'late', from: 'New <new@x.edu>', subject: 'After', body: 'after', date: new Date(NOW + 600e3).toISOString() }));
    await mem.syncMemory(db, fakeGmail(msgs), { delayMs: 0, now: NOW + 1200e3 });
    assert.deepEqual(db.prepare('SELECT gmail_id FROM email_memory').all().map(r => r.gmail_id), ['late']);
  });

  test('backend: listSent uses in:sent; toMemoryRecord reads To/Cc and labels', async () => {
    const gmail = fakeGmail(box());
    const page = await backend.listSent(gmail, { days: 90 });
    assert.match(gmail.calls.list[0].q, /^in:sent newer_than:90d$/);
    assert.ok(page.ids.includes('o1'));
    const [r] = await backend.fetchFullMessages(gmail, ['o1'], { delayMs: 0 });
    assert.equal(r.direction, 'out');
    assert.equal(r.to, 'rahim@x.edu');
    assert.equal(r.text, 'reply');
  });
});

describe('email insights', () => {
  test('per-sender stats: counts, reply rate, median reply time', () => {
    const { db } = freshOn();
    seed(db);
    const s = ins.senderStats(db);
    const rahim = s.find(x => x.email === 'rahim@daffodilvarsity.edu.bd');
    assert.equal(rahim.in, 2); assert.equal(rahim.out, 2); assert.equal(rahim.replied, 2);
    assert.equal(rahim.replyRate, 1);
    assert.equal(rahim.medianReplyHours, 3);          // replies after 2 h and 4 h
    const reg = s.find(x => x.email === 'registrar@daffodilvarsity.edu.bd');
    assert.equal(reg.replyRate, 0); assert.equal(reg.medianReplyHours, null);
    assert.equal(s.find(x => x.email === 'dean@daffodilvarsity.edu.bd').out, 1);
  });

  test('priority senders (fast replies + VIP list), ignored senders, category mix', () => {
    const { db } = freshOn();
    seed(db);
    db.prepare("INSERT OR IGNORE INTO vip_senders (email, name) VALUES ('registrar@daffodilvarsity.edu.bd', 'Registrar')").run();
    const p = ins.prioritySenders(db);
    assert.deepEqual(p.map(x => x.email).sort(), ['rahim@daffodilvarsity.edu.bd', 'registrar@daffodilvarsity.edu.bd']);
    assert.ok(p.find(x => x.email === 'registrar@daffodilvarsity.edu.bd').vip);
    assert.deepEqual(ins.ignoredSenders(db).map(x => x.email), ['news@shop.example']);
    const mix = ins.categoryMix(db);
    assert.deepEqual(mix.Advertisement, { in: 3, out: 0 });
    assert.deepEqual(mix.Work, { in: 3, out: 0 });
    assert.deepEqual(mix.Uncategorised, { in: 0, out: 3 });
  });

  test('suggestPriority explains itself', () => {
    const { db } = freshOn();
    seed(db);
    const hi = ins.suggestPriority(db, { from_email: 'rahim@daffodilvarsity.edu.bd' });
    assert.equal(hi.priority, 'HIGH'); assert.match(hi.why, /answered 2 of their 2/);
    const lo = ins.suggestPriority(db, { from_email: 'news@shop.example' });
    assert.equal(lo.priority, 'LOW'); assert.match(lo.why, /never replied/);
    assert.equal(ins.suggestPriority(db, { from_email: 'stranger@x.com' }).priority, 'NORMAL');
  });

  test('similarRepliesFor: the teacher\'s own past replies to similar emails, quoted text removed', async () => {
    const { db } = freshOn();
    seed(db);
    const r = await ins.similarRepliesFor(db, { subject: 'Assignment deadline', text: 'Sir, could the assignment deadline be extended?', from_email: 'karim@x.edu' }, 2, { useEmbeddings: false });
    assert.equal(r[0].gmail_id, 'r1s');
    assert.match(r[0].text, /Sunday is fine/);
    assert.ok(!/wrote:|^>/m.test(r[0].text), 'quoted history removed');
    assert.equal(r[0].repliedTo.subject, 'Lab report deadline');
  });

  test('styleExamples redacts for the cloud: student names, addresses, phones', async () => {
    const { db } = freshOn();
    const row = db.prepare('SELECT name_enc FROM students WHERE name_enc IS NOT NULL LIMIT 1').get();
    const student = sc.reveal(row.name_enc, null);
    assert.ok(student, 'seeded student name');
    mem.upsert(db, rec({ id: 'q1', thread: 'tq', from: 'karim@x.edu', subject: 'Attendance shortage', body: 'Sir, my attendance is short.', date: iso(4) }));
    mem.upsert(db, rec({ id: 'q1s', thread: 'tq', out: true, to: 'karim@x.edu', subject: 'Re: Attendance shortage', body: `Dear ${student}, your attendance is short. Call 01712345678 or write to office@diu.edu.bd.`, date: iso(4, 1) }));
    const email = { subject: 'Attendance', text: 'my attendance is short, please help' };
    const local = await ins.styleExamples(db, email);
    assert.equal(local.redacted, false);
    assert.ok(local.examples[0].text.includes(student));
    const cloud = await ins.styleExamples(db, email, { forCloud: true });
    assert.equal(cloud.redacted, true);
    const t = cloud.examples[0].text;
    assert.ok(!t.toLowerCase().includes(student.toLowerCase().split(' ')[0]), 'student name sent to cloud: ' + t);
    assert.ok(!t.includes('01712345678') && !t.includes('office@diu.edu.bd'), t);
    assert.match(t, /\[EMAIL\]/);
  });
});

describe('EMAIL_MEMORY intent and DASH command', () => {
  const ASKS = [
    'what did Rahim write me last week',
    'did I reply to the registrar',
    'show emails about the exam schedule I sent',
    'export my email memory',
    'delete my email memory',
    'what did the dean email me about the exam?',
    'have I replied to Karim',
    'find the emails I sent to the dean',
  ];
  test('rules: the asks are EMAIL_MEMORY', () => {
    for (const a of ASKS) assert.equal(rules.classifyByRules(a)?.intent, 'EMAIL_MEMORY', a);
  });

  test('rules: drafting, filtering and inbox checks keep their intents', () => {
    const KEEP = [
      // EMAIL-P4: drafting sentences reach the real draft path (a reply to a person, or a new email)
      ['draft a reply to the registrar about the exam', 'EMAIL_REPLY'],
      ['reply to the registrar saying I will attend', 'EMAIL_REPLY'],
      ['write an email to the dean asking for leave', 'EMAIL_SEND'],
      ['ignore emails from the shop', 'EMAIL_RULE'],
      ['any new emails?', 'EMAIL_FETCH'],
      ['check my inbox', 'EMAIL_FETCH'],
    ];
    for (const [m, want] of KEEP) assert.equal(rules.classifyByRules(m)?.intent, want, m);
  });

  test('DASH decide() hands the asks to FacultyMind as EMAIL_MEMORY', () => {
    for (const a of ASKS.slice(0, 4)) {
      const d = router.decide(a);
      assert.equal(d.handled, true, a + ' ' + d.why);
      assert.equal(d.intent, 'EMAIL_MEMORY', a);
    }
  });

  test('answers: from a person, did I reply, what I sent, export, delete with confirmation', async () => {
    const { db, dir } = freshOn();
    seed(db);
    let a = await mem.answerAsk(db, 'what did Rahim write me last week', { now: NOW });
    assert.match(a.text, /One email from Rahim Uddin/);
    assert.match(a.text, /Lab report deadline/);
    assert.ok(!/Quiz marks/.test(a.text), 'last week only');

    a = await mem.answerAsk(db, 'did I reply to the registrar', { now: NOW });
    assert.match(a.text, /^Not to the latest one/);
    a = await mem.answerAsk(db, 'did I reply to Rahim?', { now: NOW });
    assert.match(a.text, /^Yes\. You replied/);

    a = await mem.answerAsk(db, 'show emails about the exam schedule I sent', { now: NOW });
    assert.match(a.text, /Exam schedule for ICE301/);
    assert.ok(!/Final exam schedule/.test(a.text), 'only sent mail');

    const file = path.join(dir, 'export.md');
    a = await mem.answerAsk(db, 'export my email memory', { pickPath: async () => file });
    assert.match(a.text, /Exported 9 emails/);
    assert.ok(fs.existsSync(file));
    a = await mem.answerAsk(db, 'export my email memory', { pickPath: async () => null });
    assert.equal(a.text, 'Export cancelled.');

    a = await mem.answerAsk(db, 'delete my email memory');
    assert.match(a.text, /deletes all 9 remembered emails/);
    assert.equal(mem.stats(db).total, 9, 'asks before deleting');
    assert.equal(rules.classifyByRules('yes, delete my email memory')?.intent, 'EMAIL_MEMORY');
    a = await mem.answerAsk(db, 'yes, delete my email memory');
    assert.match(a.text, /deleted 9/);
    assert.equal(mem.stats(db).total, 0);
  });

  test('export / delete words only act when the memory itself is named', async () => {
    const { db } = freshOn();
    seed(db);
    let picked = 0;
    const pickPath = async () => { picked++; return null; };
    await mem.answerAsk(db, 'did I email the students the link to download the slides', { pickPath, now: NOW });
    assert.equal(picked, 0, 'no export dialog for a search');
    await mem.answerAsk(db, 'yes, did I reply to the dean or did I forget?', { pickPath, now: NOW });
    assert.equal(mem.stats(db).total, 9, 'nothing deleted');
  });

  test('module-router routes EMAIL_MEMORY to the memory', async () => {
    const { db } = freshOn();
    seed(db);
    const mr = h.src('modules/ai/module-router');
    const r = await mr.route({ intent: 'EMAIL_MEMORY', raw_query: 'how many emails are in my email memory' }, { db });
    assert.match(r.text, /I remember 9 emails/);
  });
});

describe('email memory stays private', () => {
  test('DB files and the Markdown export name are git-ignored', () => {
    const gi = fs.readFileSync(path.join(h.ROOT, '.gitignore'), 'utf8');
    assert.match(gi, /^\*\.db$/m);
    assert.match(gi, /^email-memory\*\.md$/m);
  });
});
