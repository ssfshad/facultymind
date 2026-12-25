'use strict';
// EMAIL-P5 (audit 2026-12-25, D5/D6/D21/D30): sending that cannot go wrong quietly. A late send never swallows a
// newer draft; Reply-To / To / Cc are address lists; a reply to one's own sent mail goes to the original
// recipient; "[date]" / "[your name]" block the send; long headers are folded, never cut (EMAIL-HEADERS), through the
// real email-backend.buildReplyRaw; Gmail errors read as sentences; the edit box replaces the text with a new id.
// Gmail is a fake client; no model is called. Every person, address and message here is invented.

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const draft = h.src('modules/email/email-draft');
const backend = h.src('modules/email/email-backend');
const P = h.src('modules/email/email-send-parse');

const TEACHER = 'teacher@daffodilvarsity.edu.bd';
const mk = (id, extra = {}) => ({ id, threadId: 't' + id, subject: 'Exam notice', from_name: 'Exam Office', from_email: 'exam@daffodilvarsity.edu.bd',
  message_id: `<${id}@mail.example>`, references: '', reply_to: '', to: TEACHER, cc: '', text: 'Please confirm the invigilation list.', ...extra });

/** Raw MIME text of what a fake Gmail client received through the REAL backend.sendReply. */
function gmailCapture() {
  const raws = [];
  const gmail = { users: { messages: { send: async (req) => { raws.push(Buffer.from(req.requestBody.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8')); return { data: { id: 'g1' } }; } } } };
  return { raws, sendReply: (p) => backend.sendReply(null, p, { gmail }) };
}
const headerOf = (mime, name) => (mime.split('\r\n\r\n')[0].split('\r\n').find(l => l.toLowerCase().startsWith(name.toLowerCase() + ':')) || '');
// EMAIL-HEADERS: a folded header as one line (RFC 5322 2.2.3 unfolding: drop each CRLF that comes before a space)
const unfolded = (mime, name) => headerOf(mime.split('\r\n\r\n')[0].replace(/\r\n(?=[ \t])/g, ''), name);

describe('EMAIL-P5: a late send never swallows a newer draft (D5, probe B)', () => {
  test('A in flight, B drafted meanwhile: A is sent, B stays pending and B\'s own button sends B', async () => {
    draft.reset();
    const sent = [], releases = [];
    draft.configure({ sendReply: (p) => { sent.push(p); return new Promise(r => releases.push(r)); } });
    draft.startDraft(mk('msgA1234567'));
    const a = draft.setBody('Reply A').draftId;
    const inFlight = draft.sendPending(a);
    assert.match((await draft.sendPending(a)).error, /being sent right now/, 'a second press on A sends nothing');
    draft.startDraft(mk('msgB7654321', { subject: 'Room change' }));
    const b = draft.setBody('Reply B').draftId;
    releases[0]({ id: 'x' });
    const ra = await inFlight;
    assert.equal(ra.ok, true);
    assert.equal(draft.pending() && draft.pending().draftId, b, 'B is still waiting for approval');
    assert.equal(draft.pending().body, 'Reply B');
    const rbP = draft.sendPending(b);
    releases[1]({ id: 'y' });
    const rb = await rbP;
    assert.equal(rb.ok, true, rb.error);
    assert.deepEqual(sent.map(s => s.body), ['Reply A', 'Reply B']);
    assert.equal(draft.pending(), null);
  });
});

describe('EMAIL-P5: recipients are address lists (D6) and never the teacher (D30)', () => {
  beforeEach(() => draft.reset());

  test('address lists: quoted commas, comments, groups, encoded names, duplicates', () => {
    assert.deepEqual(P.parseAddressList('"Exam Office" <exam@x.edu>, "Dean, FE" <dean@x.edu>'),
      [{ name: 'Exam Office', address: 'exam@x.edu' }, { name: 'Dean, FE', address: 'dean@x.edu' }]);
    assert.deepEqual(P.parseAddressList('a@x.edu (Rahim), B@X.edu, a@x.edu'), [{ name: 'Rahim', address: 'a@x.edu' }, { name: '', address: 'b@x.edu' }]);
    assert.deepEqual(P.parseAddressList('Exam team: one@x.edu, two@x.edu;').map(a => a.address), ['one@x.edu', 'two@x.edu']);
    assert.equal(P.parseAddressList('=?UTF-8?B?4Kaw4Ka54Ka/4KauIOCmieCmpuCnjeCmpuCmv+CmqA==?= <r@x.edu>')[0].name, 'রহিম উদ্দিন');
    assert.deepEqual(P.parseAddressList('undisclosed-recipients:;'), []);
    assert.deepEqual(P.parseAddressList('not an address'), []);
  });

  test('a Reply-To with two addresses: both receive it, through the real MIME writer', async () => {
    const cap = gmailCapture();
    draft.configure({ sendReply: cap.sendReply, selfAddress: async () => TEACHER });
    const d = draft.startDraft(mk('msgR1234567', { reply_to: '"Exam Office" <exam@x.edu>, "Dean, FE" <dean@x.edu>' }), '', { self: new Set([TEACHER]) });
    assert.deepEqual(d.recipients.map(a => a.address), ['exam@x.edu', 'dean@x.edu']);
    assert.match(draft.card(d).text, /\*\*To:\*\* Exam Office <exam@x\.edu>, Dean, FE <dean@x\.edu>/);
    const id = draft.setBody('Dear colleagues,\n\nConfirmed.\n\nBest regards,').draftId;
    const r = await draft.sendPending(id);
    assert.equal(r.ok, true, r.error);
    const toLine = unfolded(cap.raws[0], 'To');
    // EMAIL-HEADERS: the backend reads a list now, so both keep their names (they went out as bare addresses)
    assert.equal(toLine, 'To: "Exam Office" <exam@x.edu>, "Dean, FE" <dean@x.edu>');
    assert.deepEqual(P.parseAddressList(toLine.slice(4)), [{ name: 'Exam Office', address: 'exam@x.edu' }, { name: 'Dean, FE', address: 'dean@x.edu' }]);
  });

  test('one recipient keeps the display name (with a comma, quoted by the backend)', async () => {
    const cap = gmailCapture();
    draft.configure({ sendReply: cap.sendReply });
    draft.startDraft(mk('msgS1234567', { from_name: 'Dean, Faculty of Engineering', from_email: 'dean.fe@daffodilvarsity.edu.bd' }));
    const r = await draft.sendPending(draft.setBody('Noted.').draftId);
    assert.equal(r.ok, true, r.error);
    assert.equal(headerOf(cap.raws[0], 'To'), 'To: "Dean, Faculty of Engineering" <dean.fe@daffodilvarsity.edu.bd>');
  });

  test('a reply to the teacher\'s own sent mail goes to its recipient, never back to the teacher', async () => {
    const own = mk('msgO1234567', { from_name: 'Me', from_email: TEACHER, to: 'Rahim Uddin <rahim.uddin@daffodilvarsity.edu.bd>, ' + TEACHER, subject: 'Lab slots' });
    const sent = [];
    draft.configure({ loadEmail: async () => own, sendReply: async (p) => { sent.push(p); return { id: 'x' }; }, selfAddress: async () => [TEACHER] });
    draft.noteEmail(own.id);
    const ai = h.fakeAiRouter({ active: 'ollama', reply: 'Dear Rahim,\n\nA reminder about the lab slots.\n\nBest regards,' });
    const r = await draft.handleReply({ intent: 'EMAIL_REPLY', raw_query: 'reply to it', entities: {} }, { aiRouter: ai, activeModel: 'ollama' });
    assert.match(r.text, /Reply to Rahim Uddin/);
    assert.match(r.text, /goes to Rahim Uddin, not back to you/);
    assert.equal(draft.pending().to, 'Rahim Uddin <rahim.uddin@daffodilvarsity.edu.bd>');
    await draft.sendPending(draft.pending().draftId);
    assert.doesNotMatch(sent[0].to, /teacher@/);
    // sent to nobody but the teacher: there is no one to reply to
    draft.reset();
    draft.configure({ loadEmail: async () => ({ ...own, to: TEACHER }), sendReply: async () => ({}), selfAddress: async () => TEACHER });
    draft.noteEmail(own.id);
    const none = await draft.handleReply({ intent: 'EMAIL_REPLY', raw_query: 'reply to it', entities: {} }, { aiRouter: ai, activeModel: 'ollama' });
    assert.match(none.text, /no one to reply to/);
    assert.equal(draft.pending(), null);
  });

  test('in the app the teacher\'s address comes from the Gmail profile (once, cached)', async () => {
    const notif = h.src('modules/email/notifications');
    const real = backend.fetchProfile;
    let calls = 0;
    backend.fetchProfile = async () => { calls++; return { email: 'Teacher@DaffodilVarsity.edu.bd' }; };
    try {
      notif.setContext({ getKey: async () => null }, null);
      draft.reset();
      assert.deepEqual([...await draft.selfAddresses()], [TEACHER]);
      await draft.selfAddresses();
      assert.equal(calls, 1);
      assert.equal(draft.replyRecipients(mk('x1', { from_email: TEACHER, to: 'karim@x.edu' }), await draft.selfAddresses()).list[0].address, 'karim@x.edu');
    } finally { backend.fetchProfile = real; }
  });
});

describe('EMAIL-P5: a draft with placeholders is not sent (D21)', () => {
  test('the card says what is left; Send and "send it" refuse; filled in, it sends', async () => {
    draft.reset();
    const sent = [];
    draft.configure({ sendReply: async (p) => { sent.push(p); return { id: 'x' }; } });
    draft.startDraft(mk('msgP1234567'));
    const d = draft.setBody('Dear colleague,\n\nThe meeting is on [date] at [time] in room 301.\n\nBest regards,\n[Your Name]');
    const c = draft.card(d);
    assert.match(c.text, /Fill in before sending: \[date\], \[time\], \[Your Name\]/);
    const r = await draft.sendPending(d.draftId);
    assert.equal(r.ok, false);
    assert.deepEqual(r.placeholders, ['[date]', '[time]', '[Your Name]']);
    assert.match(r.error, /still has \[date\], \[time\] and \[Your Name\] to fill in/);
    const spoken = await draft.handleFollowUp({ intent: 'EMAIL_REPLY_FOLLOWUP', entities: { op: 'send' }, raw_query: 'send it' }, {});
    assert.match(spoken.text, /to fill in/);
    assert.equal(sent.length, 0);
    const u = draft.updatePendingText(d.draftId, 'Dear colleague,\n\nThe meeting is on Sunday at 10:00 in room 301.\n\nBest regards,\nN. Islam');
    assert.equal(u.ok, true);
    assert.doesNotMatch(u.text, /Fill in before sending/);
    assert.equal((await draft.sendPending(u.draftId)).ok, true);
    assert.equal(sent.length, 1);
  });

  test('ordinary brackets are not placeholders; an unrestored redaction token is', () => {
    assert.deepEqual(draft.placeholdersIn('Use arr[i] in the loop, see [1] and [sic], course [ICE301].'), []);
    assert.deepEqual(draft.placeholdersIn('Dear [STUDENT_1], please bring <your ID card>. [your message]'), ['[STUDENT_1]', '[your message]', '<your ID card>']);
    assert.deepEqual(draft.placeholdersIn('Write to "Rahim" <rahim@x.edu>.'), []);
  });
});

describe('EMAIL-HEADERS: long headers are folded, never cut (RFC 5322 2.2.3; was EMAIL-P5 "cut at 998")', () => {
  test('a long References list and a long Bangla subject go out whole, through the real backend.buildReplyRaw', async () => {
    draft.reset();
    const cap = gmailCapture();
    draft.configure({ sendReply: cap.sendReply });
    const ids = Array.from({ length: 40 }, (_, i) => `<CA${String(i).padStart(2, '0')}${'x'.repeat(40)}@mail.gmail.com>`);
    const subject = 'পরীক্ষার রুটিন '.repeat(40).trim();
    const parent = '<CAparent0000000000000000000000000@mail.gmail.com>';
    draft.startDraft(mk('msgL1234567', { subject, message_id: parent, references: ids.join(' ') }));
    const r = await draft.sendPending(draft.setBody('প্রিয় সহকর্মী,\n\nঠিক আছে।').draftId);
    assert.equal(r.ok, true, r.error);
    const mime = cap.raws[0];
    for (const line of mime.split('\r\n\r\n')[0].split('\r\n')) assert.ok(line.length <= 78, `header line of ${line.length} characters`);
    const refs = unfolded(mime, 'References').slice('References: '.length).split(' ');
    assert.deepEqual(refs, [...ids, parent], 'every id in order, the parent id last: nothing cut');
    assert.equal(unfolded(mime, 'In-Reply-To'), `In-Reply-To: ${parent}`);
    const words = unfolded(mime, 'Subject').slice('Subject: '.length).split(' ');
    assert.ok(words.length > 1, 'folded between encoded words');
    for (const w of words) { assert.match(w, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/); assert.ok(w.length <= 75, `encoded word of ${w.length}`); }
    const decoded = words.map(w => Buffer.from(w.slice('=?UTF-8?B?'.length, -2), 'base64').toString('utf-8')).join('');
    assert.equal(decoded, `Re: ${subject}`, 'the whole subject, not shortened');
  });
});

describe('EMAIL-P5: Gmail errors read as sentences a teacher can act on', () => {
  const fail = async (err) => {
    draft.reset();
    draft.configure({ sendReply: async () => { throw err; } });
    draft.startDraft(mk('msgE1234567'));
    const id = draft.setBody('Confirmed.').draftId;
    const r = await draft.sendPending(id);
    assert.equal(r.ok, false);
    assert.equal(draft.pending().status, 'draft', 'a failed send keeps the draft');
    return r.error;
  };
  const gaxios = (status, message, reason) => Object.assign(new Error(message), { status, code: status, errors: reason ? [{ reason, message }] : undefined });

  test('missing send permission, expired sign-in, rate limit, offline, bad recipient, Google outage, unknown', async () => {
    const scope = await fail(gaxios(403, 'Request had insufficient authentication scopes.', 'insufficientPermissions'));
    assert.match(scope, /not given permission to send.*Reconnect Gmail/);
    assert.doesNotMatch(scope, /insufficient authentication scopes/, 'the raw error is not shown');
    assert.match(await fail(Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant' } } })), /sign-in has expired.*Reconnect Gmail/);
    assert.match(await fail(gaxios(429, 'Too many requests', 'rateLimitExceeded')), /limiting how many emails.*Wait a few minutes/);
    assert.match(await fail(Object.assign(new Error('getaddrinfo ENOTFOUND gmail.googleapis.com'), { code: 'ENOTFOUND' })), /could not reach Gmail/);
    assert.match(await fail(gaxios(400, 'Invalid To header', 'invalidArgument')), /recipient address/);
    assert.match(await fail(gaxios(503, 'Backend Error', 'backendError')), /problem on its side/);
    const other = await fail(new Error('Something odd 0x1234'));
    assert.match(other, /^Gmail did not send it: nothing went out/);
    assert.doesNotMatch(other, /0x1234/);
  });
});

describe('EMAIL-P5: the edit box (module and renderer)', () => {
  test('updatePendingText: read, replace with a new id, refuse stale ids, empty or non-text', () => {
    draft.reset();
    draft.configure({ sendReply: async () => ({}) });
    draft.startDraft(mk('msgU1234567'));
    const id1 = draft.setBody('First text').draftId;
    assert.deepEqual(draft.updatePendingText(id1), { ok: true, draftId: id1, to: 'Exam Office <exam@daffodilvarsity.edu.bd>', subject: 'Re: Exam notice', body: 'First text' });
    const u = draft.updatePendingText(id1, 'Second text\r\n');
    assert.equal(u.ok, true);
    assert.notEqual(u.draftId, id1);
    assert.equal(draft.pending().body, 'Second text');
    assert.equal(u.buttons[0].action, `email:send:${u.draftId}`);
    assert.equal(draft.updatePendingText(id1, 'Third').ok, false, 'the old id is stale');
    assert.equal(draft.updatePendingText(u.draftId, '   ').ok, false);
    assert.equal(draft.updatePendingText(u.draftId, { text: 'x' }).ok, false);
  });

  test('dash-actions: ✏️ Edit text opens a box with the pending text; Save shows the new card; Cancel closes it', async () => {
    const calls = [], said = [];
    const mkEl = (tag) => {
      const el = { tagName: String(tag).toUpperCase(), children: [], style: {}, listeners: {}, attrs: {}, parentElement: null, className: '', textContent: '', value: '', disabled: false,
        append(...k) { for (const c of k) { c.parentElement = el; el.children.push(c); } },
        insertBefore(c, ref) { c.parentElement = el; const i = el.children.indexOf(ref); el.children.splice(i < 0 ? el.children.length : i, 0, c); },
        remove() { const p = el.parentElement; if (p) p.children.splice(p.children.indexOf(el), 1); el.parentElement = null; },
        get nextSibling() { const p = el.parentElement; return p ? p.children[p.children.indexOf(el) + 1] || null : null; },
        setAttribute(k, v) { el.attrs[k] = v; }, addEventListener(t, f) { el.listeners[t] = f; }, focus() { el.focused = true; },
        closest(sel) { let n = el; while (n) { if (sel === '.proactive-actions' && n.className === 'proactive-actions') return n; n = n.parentElement; } return null; },
        querySelector(sel) { const want = sel.replace(/^\./, ''); const walk = (n) => { for (const c of n.children) { if (c.className === want || c.tagName === want.toUpperCase()) return c; const f = walk(c); if (f) return f; } return null; }; return walk(el); },
      };
      return el;
    };
    const bubble = mkEl('div'), actions = mkEl('div'), button = mkEl('button');
    actions.className = 'proactive-actions'; bubble.append(actions); actions.append(button);
    button.dataset = { arg: 'email:edit:abc123' };
    const window = { api: { email: { updateDraft: async (id, text) => { calls.push([id, text]); return text === undefined
      ? { ok: true, draftId: id, to: 'Exam Office <exam@x.edu>', subject: 'Re: Exam notice', body: 'Old text' }
      : { ok: true, draftId: 'new456', text: `✉️ Your edited draft.\n\n${text}`, buttons: [{ label: '📤 Send', action: 'email:send:new456' }] }; } } },
      chatSync: { appendAiMsg: (text, buttons) => said.push({ text, buttons }), appendThinking: () => 't', removeThinking() {} },
      dispatchEvent() {}, CustomEvent: function CustomEvent() {} };
    const document = { querySelector: () => null, querySelectorAll: () => [button], createElement: mkEl, getElementById: () => null };
    const ctx = { window, document, console, setTimeout, CustomEvent: window.CustomEvent };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/dash-actions.js'), 'utf8'), ctx);
    await ctx.window.DashActions.run('email:edit:abc123', button);
    assert.deepEqual(calls[0], ['abc123', undefined], 'the text is read from main');
    const box = bubble.children.find(c => c.className === 'email-draft-editor');
    assert.ok(box, 'the box sits under the card buttons');
    const ta = box.children.find(c => c.tagName === 'TEXTAREA');
    assert.equal(ta.value, 'Old text');
    ta.value = 'Edited text';
    const [save, cancel] = box.children.find(c => c.tagName === 'DIV').children;
    await save.listeners.click();
    assert.deepEqual(calls[1], ['abc123', 'Edited text']);
    assert.equal(bubble.children.includes(box), false, 'closed after saving');
    assert.match(said.at(-1).text, /Edited text/);
    assert.equal(said.at(-1).buttons[0].action, 'email:send:new456');
    await ctx.window.DashActions.run('email:edit:abc123', button);
    const box2 = bubble.children.find(c => c.className === 'email-draft-editor');
    box2.children.find(c => c.tagName === 'DIV').children[1].listeners.click();
    assert.equal(bubble.children.includes(box2), false, 'Cancel closes it');
    assert.equal(cancel.textContent, 'Cancel');
  });
});

describe('EMAIL-P5: notes for the backend owner', () => {
  test('a NEW email goes out without "Re:" in its subject (EMAIL-NEW-SUBJECT)', async () => {
    draft.reset();
    const cap = gmailCapture();
    draft.configure({ sendReply: cap.sendReply });
    draft.startNewDraft({ to: 'rahim@x.edu', toName: 'Rahim', subject: 'Viva on Monday', saying: 'the viva is on Monday' });
    await draft.sendPending(draft.setBody('Dear Rahim,\n\nThe viva is on Monday.').draftId);
    assert.equal(headerOf(cap.raws[0], 'Subject'), 'Subject: Viva on Monday');
  });
});
