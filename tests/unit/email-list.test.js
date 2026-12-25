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
  const connectArea = dom.mount('gmail-connect-area', view);
  connectArea.classList.add('hidden');
  const connectBtn = dom.mount('btn-gmail-connect', connectArea);
  connectBtn.innerHTML = 'Connect Gmail Account';
  const banner = dom.mount('email-status-banner', view);
  banner.className = 'email-status-banner hidden';
  const list = dom.mount('email-inbox-list', view);
  const pane = dom.mount('email-reader-pane', view);
  pane.classList.add('hidden');
  let push = null, open = null, status = null;
  const full = {};
  const calls = { get: [], fetch: 0, profile: 0, authenticate: 0 };
  const api = {
    onInboxUpdate: (cb) => { push = cb; }, onNewCount() {}, onOpen: (cb) => { open = cb; }, onStatus: (cb) => { status = cb; },
    profile: async () => { calls.profile++; return { ok: false }; },
    fetch: async () => { calls.fetch++; return { ok: true, data: [] }; },
    get: async (id) => { calls.get.push(id); return full[id] ? { ok: true, data: full[id] } : { ok: false, error: 'gone' }; },
    authenticate: async () => { calls.authenticate++; return { ok: false, error: 'closed' }; },
    focus() {}, clearFilter: async () => ({ ok: true }), signout: async () => ({ ok: true }),
    ...apiOver,
  };
  const ctx = dom.run('src/renderer/js/email.js', { api: { email: api } });
  const M = ctx.window.EmailModule;
  return {
    dom, view, list, pane, full, calls, M, banner, connectArea, connectBtn,
    push: (emails, filter = '') => push({ emails, filter }),
    pushMore: (emails) => push({ emails, filter: '', more: true }),
    pushStatus: (s) => status(s),
    clickNotification: (id) => open({ id }),
    // the banner's button (its innerHTML is not parsed here): a stand-in with the same data attribute
    clickBannerButton: () => { const b = dom.doc.createElement('button'); b.dataset.emailAction = banner.innerHTML.includes('data-email-action="reconnect"') ? 'reconnect' : 'retry'; banner.appendChild(b); return b.click(); },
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

describe('EMAIL-P2: offline and reconnect banners', () => {
  const OFFLINE = { ok: false, code: 'OFFLINE', error: 'Cannot reach Gmail. Check the internet connection; FacultyMind keeps the last list and tries again.' };
  const EXPIRED = { ok: false, code: 'AUTH_EXPIRED', error: 'Google has ended the saved Gmail sign-in. Click Reconnect on the Email screen to sign in again.' };

  test('offline (audit D10): the last list stays, an offline banner with Try again, no Connect', async () => {
    const s = screen({ profile: async () => ({ ...OFFLINE, data: [mail('aaa111'), mail('bbb222')], filter: '' }) });
    s.M.init(); await delay(10);
    assert.deepEqual(s.rows().map(r => r.dataset.id), ['aaa111', 'bbb222'], 'main\'s last list is shown');
    assert.match(s.banner.className, /\boffline\b/);
    assert.doesNotMatch(s.banner.className, /hidden/);
    assert.match(s.banner.innerHTML, /offline, or Gmail cannot be reached/);
    assert.match(s.banner.innerHTML, /data-email-action="retry"/);
    assert.ok(s.connectArea.classList.contains('hidden'), 'offline is not "not connected"');
    assert.equal(s.dom.el('badge-gmail-status').textContent, 'Offline');
    await s.clickBannerButton();
    assert.equal(s.calls.fetch, 1, 'Try again syncs');
  });

  test('a fetch that fails offline keeps the rows already on screen', async () => {
    let online = true;
    const s = screen({
      profile: async () => ({ ok: true, profile: { email: 'teacher@example.edu' } }),
      fetch: async () => (online ? { ok: true, data: [mail('aaa111'), mail('bbb222')] } : { ...OFFLINE, data: [] }),
    });
    s.M.init(); await delay(10);
    const el = s.row('aaa111');
    online = false;
    await s.clickBannerButton();   // (no banner yet: the stand-in asks for a retry, like Refresh)
    await delay(10);
    assert.equal(s.row('aaa111'), el, 'the list is kept as it was');
    assert.match(s.banner.className, /\boffline\b/);
  });

  test('an ended sign-in: one reconnect banner, the Connect area says Reconnect, the button signs in', async () => {
    const s = screen({ profile: async () => EXPIRED });
    s.M.init(); await delay(10);
    assert.match(s.banner.className, /\breconnect\b/);
    assert.match(s.banner.innerHTML, /ended the saved Gmail sign-in/);
    assert.match(s.banner.innerHTML, /data-email-action="reconnect"/);
    assert.ok(!s.connectArea.classList.contains('hidden'));
    assert.equal(s.connectBtn.textContent, 'Reconnect Gmail');
    assert.equal(s.dom.el('badge-gmail-status').textContent, 'Sign-in ended');
    await s.clickBannerButton();
    assert.equal(s.calls.authenticate, 1, 'Reconnect starts the Google sign-in');
  });

  test('the background status push switches offline and back without touching the list', async () => {
    const s = screen({
      profile: async () => ({ ok: true, profile: { email: 'teacher@example.edu' } }),
      fetch: async () => ({ ok: true, data: [mail('aaa111')] }),
    });
    s.M.init(); await delay(10);
    const el = s.row('aaa111');
    const writes = el.writes;
    s.pushStatus({ state: 'offline', message: OFFLINE.error, lastSync: Date.now() - 5 * 60e3 });
    assert.match(s.banner.className, /\boffline\b/);
    assert.match(s.banner.innerHTML, /Showing the list from/);
    s.pushStatus({ state: 'expired', message: EXPIRED.error });
    assert.match(s.banner.className, /\breconnect\b/);
    s.pushStatus({ state: 'ok' });
    assert.match(s.banner.className, /hidden/);
    assert.ok(s.connectArea.classList.contains('hidden'));
    assert.equal(s.row('aaa111'), el);
    assert.equal(el.writes, writes, 'the row was not redrawn');
  });

  test('not connected: Connect, and no banner', async () => {
    const s = screen({ profile: async () => ({ ok: false, code: 'NOT_CONNECTED', error: 'Gmail is not connected.' }) });
    s.M.init(); await delay(10);
    assert.ok(!s.connectArea.classList.contains('hidden'));
    assert.match(s.banner.className, /hidden/);
    assert.equal(s.dom.el('badge-gmail-status').textContent, 'Not connected');
  });
});

describe('EMAIL-P7: list marks and Load more', () => {
  test('an unread dot, a paperclip, and the date itself for mail older than a week', () => {
    const s = screen();
    s.M.init();
    const old = new Date(Date.now() - 10 * 24 * 3600e3).toISOString();
    s.push([mail('new001', { unread: true, has_attachment: true }), mail('old001', { received_at: old })]);
    const fresh = s.row('new001').innerHTML, older = s.row('old001').innerHTML;
    assert.match(fresh, /class="email-unread-dot"[^>]*aria-label="Unread"/);
    assert.match(fresh, /class="email-clip"[^>]*aria-label="Has attachments"/);
    assert.match(fresh, />1h ago</);
    assert.doesNotMatch(older, /email-unread-dot|email-clip/);
    const label = new Date(old).toLocaleDateString([], { day: 'numeric', month: 'short' });
    assert.ok(older.includes(`>${label}<`), `absolute date "${label}" in ${older}`);
  });

  test('Load more appends the older page; the rows already shown stay as they are', async () => {
    const older = [mail('old001'), mail('old002')];
    let calls = 0;
    const s = screen({ more: async () => { calls++; return { ok: true, data: [mail('aaa111'), mail('bbb222'), ...older], filter: '', more: false }; } });
    s.M.init();
    s.push([mail('aaa111'), mail('bbb222')]);
    assert.equal(s.list.querySelector('.email-load-more'), null, 'no button without older mail');
    s.pushMore([mail('aaa111'), mail('bbb222')]);
    const btn = s.list.querySelector('.email-load-more');
    assert.ok(btn, 'Load more after the rows');
    assert.equal(s.list.lastChild, btn);
    const a = s.row('aaa111');
    const writes = a.writes;
    await btn.click();
    await delay(5);
    assert.equal(calls, 1);
    assert.deepEqual(s.rows().map(r => r.dataset.id), ['aaa111', 'bbb222', 'old001', 'old002']);
    assert.equal(s.row('aaa111'), a);
    assert.equal(a.writes, writes, 'not redrawn');
    assert.equal(s.list.querySelector('.email-load-more'), null, 'the end of the inbox: no button');
  });

  test('opening an email corrects the paperclip of its row', async () => {
    const s = screen();
    s.M.init();
    s.push([mail('clip01', { has_attachment: false })]);
    s.full.clip01 = { id: 'clip01', subject: 'Routine', from_name: 'Office', text: 'see attached', attachments: [{ filename: 'routine.pdf', mimeType: 'application/pdf', size: 10 }] };
    await s.M.open('clip01');
    assert.match(s.row('clip01').innerHTML, /email-clip/);
  });
});
