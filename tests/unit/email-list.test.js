'use strict';
// EMAIL-P3: the Email screen's list updates by key (audit D13, probe P), the open email is never
// replaced by the list (D12, probe O), Back returns to the same place, and a clicked notification
// opens its email. Runs the real src/renderer/js/email.js in a small fake DOM.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const delay = (ms) => new Promise(r => setTimeout(r, ms));
const AN_HOUR_AGO = new Date(Date.now() - 3600e3).toISOString();
const mail = (id, extra = {}) => ({ id, from_name: 'Sender ' + id, from_email: id + '@example.edu', subject: 'Subject ' + id, snippet: 'snippet ' + id, received_at: AN_HOUR_AGO, ...extra });

function screen(apiOver = {}) {
  const dom = createDom();
  const view = dom.mount('view-email');
  const list = dom.mount('email-inbox-list', view);
  const pane = dom.mount('email-reader-pane', view);
  pane.classList.add('hidden');
  let push = null, open = null;
  const full = {};
  const calls = { get: [], fetch: 0, profile: 0 };
  const api = {
    onInboxUpdate: (cb) => { push = cb; }, onNewCount() {}, onOpen: (cb) => { open = cb; },
    profile: async () => { calls.profile++; return { ok: false }; },
    fetch: async () => { calls.fetch++; return { ok: true, data: [] }; },
    get: async (id) => { calls.get.push(id); return full[id] ? { ok: true, data: full[id] } : { ok: false, error: 'gone' }; },
    focus() {}, clearFilter: async () => ({ ok: true }), signout: async () => ({ ok: true }),
    ...apiOver,
  };
  const ctx = dom.run('src/renderer/js/email.js', { api: { email: api } });
  const M = ctx.window.EmailModule;
  return {
    dom, view, list, pane, full, calls, M,
    push: (emails, filter = '') => push({ emails, filter }),
    clickNotification: (id) => open({ id }),
    rows: () => list.children.filter(c => c.classList.contains('email-item')),
    row: (id) => list.children.find(c => c.dataset.id === id),
    // a button the reader drew (innerHTML is not parsed here): put its stand-in inside the pane, click it
    clickInReader: (id) => { const b = dom.el(id); pane.appendChild(b); return b.click(); },
  };
}

describe('EMAIL-P3: keyed list', () => {
  test('an identical push changes nothing on screen (no write, no move)', () => {
    const s = screen();
    s.M.init();
    s.push([mail('aaa111'), mail('bbb222')]);
    const before = s.dom.doc.writes + s.dom.doc.mutations;
    const el = s.row('aaa111');
    s.push([mail('aaa111'), mail('bbb222')]);
    assert.equal(s.dom.doc.writes + s.dom.doc.mutations, before, 'the DOM was not touched');
    assert.equal(s.row('aaa111'), el);
  });

  test('a new email is inserted at the top; other rows keep their element, focus and the scroll position', () => {
    const s = screen();
    s.M.init();
    s.push([mail('aaa111'), mail('bbb222'), mail('ccc333')]);
    const b = s.row('bbb222');
    b.focus();
    s.view.scrollTop = 480;
    s.push([mail('new000'), mail('aaa111'), mail('bbb222'), mail('ccc333')]);
    assert.deepEqual(s.rows().map(r => r.dataset.id), ['new000', 'aaa111', 'bbb222', 'ccc333']);
    assert.equal(s.row('bbb222'), b, 'same element');
    assert.equal(b.writes, 1, 'painted once, never again');
    assert.equal(s.dom.doc.activeElement, b, 'keyboard focus kept');
    assert.equal(s.view.scrollTop, 480, 'scroll position kept');
  });

  test('a changed email is repainted in place; a removed one goes, focus moves to its neighbour', () => {
    const s = screen();
    s.M.init();
    s.push([mail('aaa111'), mail('bbb222', { unread: true }), mail('ccc333')]);
    const b = s.row('bbb222');
    assert.match(b.className, /unread/);
    s.push([mail('aaa111'), mail('bbb222', { unread: false }), mail('ccc333')]);
    assert.equal(s.row('bbb222'), b);
    assert.doesNotMatch(b.className, /unread/);
    s.row('ccc333').focus();
    s.push([mail('aaa111'), mail('bbb222')]);
    assert.equal(s.row('ccc333'), undefined);
    assert.equal(s.dom.doc.activeElement, s.row('bbb222'), 'focus is not lost to the page');
  });

  test('empty inbox and filter banner', () => {
    const s = screen();
    s.M.init();
    s.push([]);
    assert.match(s.list.innerHTML, /Inbox is empty/);
    s.push([mail('stu001', { ai_category: 'Students' })], 'Showing only student emails until tonight.');
    assert.match(s.list.children[0].innerHTML, /Showing only student emails/);
    assert.equal(s.list.children[0].className, 'email-filter-bar');
    assert.doesNotMatch(s.list.innerHTML, /Inbox is empty/);
    s.push([], 'Showing only student emails until tonight.');
    assert.match(s.list.innerHTML, /No emails match the filter/);
  });
});

describe('EMAIL-P3: the reader is never redrawn by the list', () => {
  test('pushes while an email is open leave the reader alone; Back restores scroll and focus', async () => {
    const s = screen();
    s.M.init();
    s.push([mail('aaa111'), mail('bbb222'), mail('ccc333')]);
    s.full.bbb222 = { id: 'bbb222', threadId: 't2', subject: 'Exam routine', from_name: 'Dean', from_email: 'dean@example.edu', text: 'Body text', html: '', attachments: [] };
    s.view.scrollTop = 300;
    await s.row('bbb222').click();
    await delay(10);
    assert.match(s.pane.innerHTML, /Exam routine/);
    assert.ok(s.list.classList.contains('hidden'), 'list hidden while reading');
    const readerWrites = s.pane.writes;
    s.push([mail('new000'), mail('aaa111'), mail('bbb222'), mail('ccc333')]);
    assert.equal(s.pane.writes, readerWrites, 'the reader was not touched');
    assert.match(s.pane.innerHTML, /Exam routine/);
    await s.clickInReader('btn-email-back');
    assert.ok(s.pane.classList.contains('hidden'));
    assert.ok(!s.list.classList.contains('hidden'));
    assert.deepEqual(s.rows().map(r => r.dataset.id), ['new000', 'aaa111', 'bbb222', 'ccc333'], 'the push that came meanwhile is shown');
    assert.equal(s.view.scrollTop, 300, 'back to the same place in the list');
    assert.equal(s.dom.doc.activeElement, s.row('bbb222'), 'the opened row has the focus');
  });

  test('D12 (probe O): "Open in Email" from chat for an email opened before stays on that email', async () => {
    const inbox = [mail('abc123'), mail('def456')];
    const s = screen({
      profile: async () => { await delay(40); return { ok: true, profile: { email: 'me@example.edu' } }; },
      fetch: async () => { await delay(80); return { ok: true, data: inbox }; },
    });
    s.full.abc123 = { id: 'abc123', threadId: 't1', subject: 'Notice', from_name: 'Dean', from_email: 'd@example.edu', text: 'Body text', html: '', attachments: [] };
    s.M.init(); await delay(150);
    s.push(inbox);
    await s.M.open('abc123'); await delay(10);
    await s.clickInReader('btn-email-back');
    await s.M.open('abc123');                    // what the chat button does: nav click + open
    await delay(150);                            // the connection check and fetch finish meanwhile
    assert.match(s.pane.innerHTML, /Notice/);
    assert.ok(!s.pane.classList.contains('hidden'), 'the email stays on screen');
    assert.ok(s.list.classList.contains('hidden'));
  });

  test('clicking a new-mail notification opens that email', async () => {
    const s = screen();
    s.full.zzz999 = { id: 'zzz999', threadId: 't9', subject: 'Committee meeting', from_name: 'Office', from_email: 'office@example.edu', text: 'Thursday 10 am', html: '', attachments: [] };
    s.clickNotification('zzz999');
    await delay(10);
    assert.deepEqual(s.calls.get, ['zzz999']);
    assert.match(s.pane.innerHTML, /Committee meeting/);
  });
});
