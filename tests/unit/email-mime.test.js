'use strict';
// EMAIL-P6: a message decoded correctly (audit D17, D19, D20, D30). Made-up MIME payloads, read through
// email-backend getEmail with a fake Gmail client, and through the email:get IPC handler (main.js booted
// on the fake Electron). Every name, address and text here is invented.

process.env.TZ = 'Asia/Dhaka';   // local dates are checked against a fixed zone (UTC+6)

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { fakeMailbox, keychainWith, b64url } = require('../helpers/fake-gmail');
const { createDom } = require('../helpers/fake-dom');

const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };

const T = h.src('modules/email/email-text');
const backend = h.src('modules/email/email-backend');
const { google } = require(path.join(h.ROOT, 'node_modules', 'googleapis'));

const hdr = (name, value) => ({ name, value });
const TOP = [hdr('From', 'Exam Office <exam.office@example.edu>'), hdr('To', 'teacher@example.edu'), hdr('Subject', 'Notice'), hdr('Date', 'Thu, 24 Dec 2026 20:30:00 +0000')];
const text = (s, charset = 'UTF-8', extra = {}) => ({ partId: extra.partId || '0', mimeType: 'text/plain', filename: '', headers: [hdr('Content-Type', `text/plain; charset=${charset}`)], body: { data: b64url(Buffer.isBuffer(s) ? s : Buffer.from(s, 'utf8')), size: 10 }, ...extra });
const html = (s, charset = 'UTF-8', extra = {}) => ({ partId: extra.partId || '1', mimeType: 'text/html', filename: '', headers: [hdr('Content-Type', `text/html; charset=${charset}`)], body: { data: b64url(Buffer.isBuffer(s) ? s : Buffer.from(s, 'utf8')), size: 10 }, ...extra });
const multi = (mimeType, parts, headers = []) => ({ mimeType, filename: '', headers, body: { size: 0 }, parts });
const file = (partId, mimeType, filename, attachmentId, headers = [], size = 2048) => ({ partId, mimeType, filename, headers, body: { attachmentId, size } });

// a mailbox holding exactly one message with this payload (plus attachment bodies by id)
function oneMessage(payload, attachments = {}) {
  const box = fakeMailbox();
  const m = box.deliver({ id: 'mimetest01', silent: true, internalDate: Date.parse('2026-12-24T20:30:00Z'), payload: { ...payload, headers: [...TOP, ...(payload.headers || [])] } });
  m.attachments = attachments;
  return box;
}
const read = (box) => backend.getEmail(null, 'mimetest01', { gmail: box.gmail });

const CP1252 = Buffer.from([0x93, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x94, 0x20, 0x96, 0x20, 0x63, 0x61, 0x66, 0xe9]);   // “Hello” – café

describe('EMAIL-P6: charsets', () => {
  test('a windows-1252 body is decoded by its own charset', async () => {
    const e = await read(oneMessage(text(CP1252, 'windows-1252')));
    assert.equal(e.text, '“Hello” – café');
  });
  test('an ISO-8859-1 body, and a quoted charset label', async () => {
    const e = await read(oneMessage(multi('multipart/alternative', [text(Buffer.from('Fran\xe7ais na\xefve', 'latin1'), '"ISO-8859-1"'), html(Buffer.from('<p>Fran\xe7ais</p>', 'latin1'), 'iso-8859-1')])));
    assert.equal(e.text, 'Français naïve');
    assert.equal(e.html, '<p>Français</p>');
  });
  test('UTF-8 keeps Bangla vowel signs; unlabelled 8-bit text falls back to windows-1252', async () => {
    assert.equal((await read(oneMessage(text('পরীক্ষার রুটিন রবিবার')))).text, 'পরীক্ষার রুটিন রবিবার');
    const bare = text(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    bare.headers = [hdr('Content-Type', 'text/plain')];
    assert.equal((await read(oneMessage(bare))).text, 'café');
  });
  test('encoded words in headers are decoded', () => {
    assert.equal(T.decodeMimeWords('=?ISO-8859-1?Q?Caf=E9_menu?='), 'Café menu');
    assert.equal(T.decodeMimeWords(`=?UTF-8?B?${Buffer.from('পরীক্ষা').toString('base64')}?= notice`), 'পরীক্ষা notice');
  });
});

describe('EMAIL-P6: bodies sent as attachmentId', () => {
  test('a long text and HTML body are fetched and decoded by charset', async () => {
    const big = 'Long notice. '.repeat(3000);
    const box = oneMessage(multi('multipart/alternative', [
      { partId: '0', mimeType: 'text/plain', filename: '', headers: [hdr('Content-Type', 'text/plain; charset=windows-1252')], body: { attachmentId: 'BIGTEXT', size: 40000 } },
      { partId: '1', mimeType: 'text/html', filename: '', headers: [hdr('Content-Type', 'text/html; charset=utf-8')], body: { attachmentId: 'BIGHTML', size: 90000 } },
    ]), { BIGTEXT: Buffer.concat([CP1252, Buffer.from(' ' + big)]), BIGHTML: `<p>${big}</p>` });
    const e = await read(box);
    assert.ok(e.text.startsWith('“Hello” – café Long notice.'), e.text.slice(0, 40));
    assert.ok(e.html.includes('Long notice.'));
    assert.deepEqual(e.attachments, [], 'a body is not an attachment called "attachment"');
  });
  test('a body over the size cap is not downloaded; the reader says it is too large', async () => {
    const box = oneMessage(multi('multipart/alternative', [
      { partId: '0', mimeType: 'text/plain', filename: '', headers: [], body: { attachmentId: 'HUGE', size: 5 * 1024 * 1024 } },
    ]), { HUGE: 'x' });
    const e = await read(box);
    assert.match(e.text, /too large to show here/);
    assert.equal(box.calls.attachments.length, 0);
  });
});

describe('EMAIL-P6: structure', () => {
  const nested = () => multi('multipart/mixed', [
    multi('multipart/related', [
      multi('multipart/alternative', [text('Dear colleagues, the routine is attached.'), html('<p>Dear colleagues, the routine is attached.<img src="cid:logo001@example"></p>')]),
      file('2', 'image/png', 'logo.png', 'LOGO', [hdr('Content-ID', '<logo001@example>'), hdr('Content-Disposition', 'inline; filename="logo.png"')], 300),
    ]),
    file('3', 'application/pdf', 'routine.pdf', 'PDF1', [hdr('Content-Disposition', 'attachment; filename="routine.pdf"')]),
    { partId: '4', mimeType: 'message/rfc822', filename: 'Fwd notice.eml', headers: [hdr('Content-Type', 'message/rfc822'), hdr('Content-Disposition', 'attachment')], body: { attachmentId: 'EML1', size: 4000 }, parts: [
      multi('multipart/mixed', [
        text('The lab will be closed on Sunday.'),
        file('4.2', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'marks.xlsx', 'XLSX1', [hdr('Content-Disposition', 'attachment')]),
      ], [hdr('From', 'Lab Office <lab@example.edu>'), hdr('Subject', 'Lab closed'), hdr('Date', 'Wed, 23 Dec 2026 09:00:00 +0600')]),
    ] },
  ]);

  test('nested multiparts and an attached email (message/rfc822) are all read', async () => {
    const e = await read(oneMessage(nested(), { LOGO: 'PNGDATA' }));
    assert.match(e.text, /^Dear colleagues, the routine is attached\./);
    assert.match(e.text, /Attached email[\s\S]*From: Lab Office <lab@example\.edu>[\s\S]*Subject: Lab closed[\s\S]*The lab will be closed on Sunday\./);
    assert.match(e.html, /Attached email/);
    assert.match(e.html, /The lab will be closed on Sunday/);
    assert.deepEqual(e.attachments.map(a => a.filename), ['routine.pdf', 'Fwd notice.eml', 'marks.xlsx']);
    assert.equal(e.has_attachment, true);
  });

  test('a picture the HTML shows is embedded, not listed; one it does not show is an attachment', async () => {
    const e = await read(oneMessage(nested(), { LOGO: 'PNGDATA' }));
    assert.match(e.html, /<img src="data:image\/png;base64,/);
    assert.ok(!e.attachments.some(a => a.filename === 'logo.png'));
    const unreferenced = multi('multipart/related', [html('<p>No picture here.</p>'), file('2', 'image/png', '', 'IMG2', [hdr('Content-ID', '<image001.png@01DA0000.12345678>')], 300)]);
    const u = await read(oneMessage(unreferenced, { IMG2: 'PNG' }));
    assert.deepEqual(u.attachments.map(a => a.filename), ['image001.png'], 'named after its Content-ID');
    const marked = multi('multipart/related', [html('<p><img src="cid:sig@x"></p>'), file('2', 'image/jpeg', 'signature.jpg', 'SIG', [hdr('Content-ID', '<sig@x>'), hdr('Content-Disposition', 'attachment; filename="signature.jpg"')], 300)]);
    const s = await read(oneMessage(marked, { SIG: 'JPG' }));
    assert.match(s.html, /data:image\/jpeg;base64,/, 'shown where the HTML puts it');
    assert.deepEqual(s.attachments.map(a => a.filename), ['signature.jpg'], 'and listed: its sender marked it as an attachment');
  });

  test('a calendar invite is named as one, and listed once', async () => {
    const both = multi('multipart/mixed', [
      multi('multipart/alternative', [text('Faculty meeting'), html('<p>Faculty meeting</p>'),
        { partId: '0.2', mimeType: 'text/calendar', filename: '', headers: [hdr('Content-Type', 'text/calendar; charset=UTF-8; method=REQUEST')], body: { data: b64url('BEGIN:VCALENDAR'), size: 15 } }]),
      file('1', 'application/ics', 'invite.ics', 'ICS1', [hdr('Content-Disposition', 'attachment; filename="invite.ics"')], 900),
    ]);
    const e = await read(oneMessage(both));
    assert.deepEqual(e.attachments.map(a => [a.filename, a.kind]), [['invite.ics', 'invite']]);
    const only = multi('multipart/alternative', [text('Faculty meeting'), { partId: '1', mimeType: 'text/calendar', filename: '', headers: [hdr('Content-Type', 'text/calendar; method=REQUEST')], body: { attachmentId: 'CAL', size: 900 } }]);
    const o = await read(oneMessage(only));
    assert.deepEqual(o.attachments.map(a => [a.filename, a.kind]), [['Calendar invite.ics', 'invite']]);
  });

  test('nameless parts get a name with an extension; a name without one gets it too', async () => {
    const p = multi('multipart/mixed', [text('See the files.'),
      file('1', 'application/pdf', '', 'A1'), file('2', 'application/pdf', '', 'A2'),
      file('3', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'report', 'A3', [hdr('Content-Disposition', 'attachment')]),
      file('4', 'application/octet-stream', '', 'A4', [hdr('Content-Type', 'application/octet-stream; name="=?UTF-8?B?' + Buffer.from('ফলাফল.xlsx').toString('base64') + '?="')])]);
    const e = await read(oneMessage(p));
    assert.deepEqual(e.attachments.map(a => a.filename), ['attachment.pdf', 'attachment-2.pdf', 'report.docx', 'ফলাফল.xlsx']);
  });

  test('has_attachment is false without attachments, and the list row says it too', async () => {
    const e = await read(oneMessage(multi('multipart/alternative', [text('Plain'), html('<p>Plain</p>')])));
    assert.equal(e.has_attachment, false);
    const box = fakeMailbox();
    box.deliver({ id: 'withfile01', attachment: true }); box.deliver({ id: 'nofile0001' });
    const page = await backend.listInbox(box.gmail, { max: 20 });
    const byId = Object.fromEntries(page.rows.map(r => [r.id, r.has_attachment]));
    assert.deepEqual(byId, { withfile01: true, nofile0001: false });
  });
});

describe('EMAIL-P6: one HTML-to-text with full entity decoding', () => {
  test('entities, scripts, styles, lists and links', () => {
    const t = T.htmlToText('<html><head><style>p{color:red}</style></head><body><!--[if mso]>x<![endif]--><p>We&rsquo;re pleased &#8212; the exam&#8217;s on Sunday&#160;10am &#150; Room&nbsp;405.</p><ul><li>One</li><li>Two &amp;lt;three&amp;gt;</li></ul><script>alert(1)</script><p>a &lt; b &#x1F600;</p></body></html>');
    assert.equal(t, 'We’re pleased — the exam’s on Sunday 10am – Room 405.\n\n• One\n• Two &lt;three&gt;\n\na < b 😀');
    assert.equal(T.htmlToText('<a href="https://notice.example/r?a=1&amp;b=2">Register</a>', { links: true }), 'Register (https://notice.example/r?a=1&b=2)');
  });
  test('messageText: the text part, else the HTML as text, else the snippet', () => {
    assert.equal(T.messageText({ text: 'Plain body', html: '<p>Plain body</p>' }), 'Plain body');
    assert.equal(T.messageText({ text: '', html: '<p>Only&nbsp;HTML &amp; more</p>' }), 'Only HTML & more');
    assert.equal(T.messageText({ text: '', html: '', snippet: 'It&#39;s short' }), 'It\'s short');
    assert.match(T.messageText({ text: 'View this email in your browser', html: `<p>${'The full notice. '.repeat(30)}</p>` }), /^The full notice\./);
  });
  test('"Show whole email" (email-open) and the summary use it: no raw entities reach the chat', () => {
    const open = h.src('modules/email/email-open');
    const m = open.fullMessage({ id: 'html000001', subject: 'Notice', from_name: 'Office', from_email: 'o@example.edu', text: '', html: '<p>We&rsquo;re pleased &#8212; the exam&#8217;s on Sunday&#160;10am.</p>', attachments: [] });
    assert.match(m.text, /We’re pleased — the exam’s on Sunday 10am\./);
    assert.doesNotMatch(m.text, /&[#a-z0-9]+;/i);
  });
});

describe('EMAIL-P6: dates in local time (audit D17)', () => {
  test('a 02:30 Dhaka email is dated the 25th, not the 24th (UTC)', () => {
    assert.equal(T.localDate('2026-12-24T20:30:00Z'), '2026-12-25');
    assert.equal(T.localDate(''), '');
  });
  test('search results and email-memory answers show the local date', async () => {
    const open = h.src('modules/email/email-open');
    const box = fakeMailbox();
    box.deliver({ id: 'late000001', from: 'Rahim Khan <rahim.k@example.edu>', subject: 'Night mail', internalDate: Date.parse('2026-12-24T20:30:00Z') });
    box.deliver({ id: 'late000002', from: 'Rahim Khan <rahim.k@example.edu>', subject: 'Another', internalDate: Date.parse('2026-12-24T10:00:00Z') });
    const r = await open.handle({ raw_query: 'open the email from Rahim' }, { gmail: box.gmail, keychain: {} });
    assert.match(r.text, /Night mail \(2026-12-25\)/);
    const mem = h.src('modules/email/email-memory');
    const { db } = h.freshDb();
    mem.setEnabled(db, true);
    mem.upsert(db, { id: 'mem0000001', threadId: 't1', direction: 'in', from_name: 'Rahim Khan', from_email: 'rahim.k@example.edu', to: 'teacher@example.edu',
      subject: 'Night mail', date: '2026-12-24T20:30:00.000Z', labels: ['INBOX'], snippet: 'late', text: 'late body', attachmentNames: [] });
    const a = await mem.answerAsk(db, 'what did Rahim write me', { now: Date.parse('2026-12-25T06:00:00Z') });
    assert.match(a.text, /2026-12-25 from Rahim Khan/);
  });
});

describe('EMAIL-P6: the Email screen', () => {
  test('the reader\'s cache has an upper bound', async () => {
    const dom = createDom();
    dom.mount('email-inbox-list'); dom.mount('email-reader-pane');
    const gets = [];
    const ctx = dom.run('src/renderer/js/email.js', { api: { email: {
      onInboxUpdate() {}, onNewCount() {}, profile: async () => ({ ok: false }), focus() {},
      get: async (id) => { gets.push(id); return { ok: true, data: { id, subject: 'S ' + id, text: 'body', attachments: [] } }; },
    } } });
    const M = ctx.window.EmailModule;
    for (let i = 0; i < 30; i++) await M.open('cache' + String(i).padStart(4, '0'));
    gets.length = 0;
    await M.open('cache0029');                                     // recent: still cached
    await M.open('cache0000');                                     // oldest: was dropped
    assert.deepEqual(gets, ['cache0000']);
  });
});

describe('EMAIL-P6: through the email:get IPC handler', () => {
  before(async () => {
    await h.bootMain();
    h.src('modules/ai/model-router').setActiveModel('claude');   // no key saved: the summary is the code-written one
    const box = oneMessage(multi('multipart/mixed', [
      text(CP1252, 'windows-1252'),
      { partId: '1', mimeType: 'text/calendar', filename: '', headers: [hdr('Content-Type', 'text/calendar; method=REQUEST')], body: { attachmentId: 'CAL', size: 900 } },
    ]));
    google.gmail = () => box.gmail;
    for (const [k, v] of Object.entries({ gmail_refresh: 'r1', gmail_access: 'a1', gmail_access_expiry: String(Date.now() + 3600e3), google_client_id: 'cid', google_client_secret: 'sec' })) {
      h.keyStore.set(`facultymind_${k}|${k}`, v);
    }
    backend.resetAuthClient();
  });

  test('email:get returns the decoded body, the named invite and has_attachment', async () => {
    const r = await h.invoke('email:get', 'mimetest01');
    assert.equal(r.ok, true, r.error);
    assert.equal(r.data.text, '“Hello” – café');
    assert.deepEqual(r.data.attachments.map(a => a.filename), ['Calendar invite.ics']);
    assert.equal(r.data.has_attachment, true);
    assert.equal(r.data.received_at, '2026-12-24T20:30:00.000Z');
  });

  test('the summary gets the same text (no UTF-8 garbage)', async () => {
    const s = await h.invoke('email:summarize', 'mimetest01');
    assert.equal(s.ok, true, s.error);
    assert.match(s.text, /“Hello” – café/);
  });
});
