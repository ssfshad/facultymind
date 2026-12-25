'use strict';

const { Notification, BrowserWindow } = require('electron');
const emailBackend = require('./email-backend');

let pollTimer       = null;
let _keychain       = null;
let _aiRouter       = null;
let _isConnected    = false;
let _cachedEmails   = []; // Last synced inbox snapshot

const POLL_INTERVAL = 2 * 60 * 1000; // 2 minutes
const PAGE_SIZE     = 20;

function getRecentEmails() { return _cachedEmails; }

// ── Push email update to renderer window ─────────────────────────────────────

// DASH2-2: FacultyMind's main window, passed in by main.js (startEmailMonitor opts.getWindow).
// getAllWindows()[0] could be one of DASH 2.0's overlay windows.
let _getWindow = () => BrowserWindow.getAllWindows()[0];

function pushToRenderer(channel, payload) {
  const win = _getWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// EMAIL-FILTER: what the person asked to see ("only student mails today", "no advertisements
// today"). The cached inbox stays complete; only what is listed or announced is filtered.
function visible(emails) {
  try {
    const R = require('./rule-engine'); const EF = require('./email-filter');
    const fs = R.activeFilters();
    return { emails: EF.applyFilters(emails, fs), filter: EF.describeFilters(fs) };
  } catch (_) { return { emails, filter: '' }; }
}

// EMAIL-P3 (audit D13): the list is pushed only when what the person sees changed. A poll that changed
// nothing, or an inbox that stays empty, sends nothing, so the screen never redraws for no reason.
let _lastPushed = null;
function listSignature(emails, filter, more) {
  return JSON.stringify([filter || '', !!more, (emails || []).map(e => (e ? [e.id, e.subject, e.from_name, e.from_email, e.snippet, e.received_at,
    !!e.unread, !!e.has_attachment, e.ai_category || '', e.ai_priority || '', e.ai_summary || '', (e.labels || []).join(',')] : null))]);
}
function pushInbox(emails) {
  const v = visible(emails);
  const more = hasMore();
  const sig = listSignature(v.emails, v.filter, more);
  if (sig === _lastPushed) return false;
  _lastPushed = sig;
  pushToRenderer('email:inbox-update', { emails: v.emails, filter: v.filter, more });
  return true;
}
// A filter was just set or cleared: re-list the cached inbox at once.
function republish() { pushInbox(_cachedEmails); }

// ── Categories: instant rules first, AI in the background, cached per message ──
// BUG-EM2: the inbox is shown at once; AI categories arrive later and are never
// computed twice for the same message.
const _classified = new Map(); // message id -> { ai_category, ai_priority, ai_summary }
let _classifying = null;

// EMAIL-CAT (Shad, 2026-12-11: "not every Google email is an OTP"): a code email names a code AND shows
// one. Account notices ("new sign-in", "2-Step Verification is on", "password changed") get no instant
// category; the model reads the body and decides.
const CODE_WORDS = /\b(otp|one[- ]time (password|passcode|code|pin)|verification code|security code|login code|sign[- ]in code|confirmation code|authentication code|verification pin|your code is|code to (sign in|log in|verify|confirm))\b/;
const CODE_DIGITS = /\b\d{4,8}\b|\b\d{3}[ -]\d{3}\b/;
// EMAIL-TRIAGE-ORDER: the address-shaped words of a text (a trailing full stop dropped)
const addressesIn = (s) => (String(s || '').match(/[^\s<>()[\]"',;:]+@[^\s<>()[\]"',;:]+/g) || []).map(a => a.replace(/\.+$/, ''));
function quickCategory(e) {
  const t = `${e.subject} ${e.snippet} ${e.from_email}`.toLowerCase();
  if (CODE_WORDS.test(t) && CODE_DIGITS.test(`${e.subject} ${e.snippet}`)) return 'OTP';
  if (/\b(bkash|nagad|rocket|transaction|invoice|receipt|payment|debited|credited|bill|subscription)\b/.test(t)) return 'Payments';
  // EMAIL-TRIAGE-ORDER: the one rule for a student's address (student-mail.js: also @diu.edu.bd with a digit in the
  // name part), for the sender and for any address written in the subject or snippet
  const SM = require('./student-mail');
  if (SM.isStudentAddress(e.from_email) || addressesIn(`${e.subject} ${e.snippet}`).some(SM.isStudentAddress)) return 'Students';
  if (/@daffodilvarsity\.edu\.bd/.test(t)) return 'Work';   // staff domain; @diu.edu.bd is shared with students → AI decides
  if (/\b(unsubscribe|newsletter|% off|discount|sale|offer|deal|webinar|promo)\b/.test(t) || (e.labels || []).includes('CATEGORY_PROMOTIONS')) return 'Advertisement';
  return null;
}

function applyCategories(emails) {
  return emails.map(e => {
    const c = _classified.get(e.id);
    if (c) return { ...e, ...c };
    const q = quickCategory(e);
    return q ? { ...e, ai_category: q, ai_priority: 'NORMAL', ai_summary: '' } : e;
  });
}

// Classify the messages not seen before, then push the updated inbox.
function classifyInBackground(emails) {
  if (!_aiRouter || !_keychain || _classifying) return;
  const todo = emails.filter(e => !_classified.has(e.id));
  if (!todo.length) return;
  _classifying = (async () => {
    try {
      const activeModel = _aiRouter.getActiveModel();
      const { getApiKey, isUsable } = require('../ai/api-key');
      const apiKey = await getApiKey(_keychain, activeModel);
      if (!isUsable(activeModel, apiKey)) return;
      // EMAIL-TRIAGE-ORDER (audit D8): ask the classifier first. While it backs off (no local model) nothing
      // would be classified, so no message body is downloaded either.
      const { classifyBatch, shouldClassify } = require('./email-classifier');
      if (!await shouldClassify(_aiRouter)) return;
      // EMAIL-CAT: the inbox list carries no body (headers + snippet only), so fetch the body text of the
      // messages being categorised; it goes to the local model only and is not kept in the cache.
      let toClassify = todo;
      try {
        if (typeof emailBackend.fetchBodyTexts === 'function') {
          const bodies = await emailBackend.fetchBodyTexts(_keychain, todo.filter(e => !e.body).map(e => e.id));
          toClassify = todo.map(e => (bodies.get(e.id) ? { ...e, body: bodies.get(e.id) } : e));
        }
      } catch (err) { console.error('[Email] body fetch for categorising failed:', err.message); }
      const done = await classifyBatch(_aiRouter, toClassify, apiKey, activeModel);
      for (const e of done) {
        // EMAIL-TRIAGE-ORDER: only what the model decided is kept for good; an instant category handed back
        // untouched (model down, garbled reply) is shown, and the email is tried again on a later sync
        if (e.ai_classified && e.ai_category) _classified.set(e.id, { ai_category: e.ai_category, ai_priority: e.ai_priority, ai_summary: e.ai_summary });
      }
      _cachedEmails = applyCategories(_cachedEmails.length ? _cachedEmails : emails);
      pushInbox(_cachedEmails);
    } catch (err) {
      console.error('[Email] background categorising failed:', err.message);
    } finally { _classifying = null; }
  })();
}

// ── New-email alerts (DASH-5) ────────────────────────────────────────────────
// Written by code (instant, no model). Buttons: summarise / show whole email, and
// open-or-vault for the first 2 attachments. Attachment index i is the index in
// getEmail(id).attachments, the same array 'email:attachment-at' reads.

let _fullLoader = null;    // main.js getEmailCached (shared cache → same attachment order)

// FILE-OPS / EMAIL-FOCUS: the email the person last opened or DASH announced ("that attachment" = its attachment).
// One shared state in email-focus.js; getLastEmail is null when there is no fresh focus (then DASH asks which).
const focus = require('./email-focus');
function setLastEmail(idOrEmail, source = 'open') { focus.set(idOrEmail, source); }
function getLastEmail() { const f = focus.get(); return f ? f.id : null; }

function setFullLoader(fn) { _fullLoader = typeof fn === 'function' ? fn : null; }

function isAdvert(e) {
  const labels = e.labels || [];
  return e.ai_category === 'Advertisement' || labels.includes('CATEGORY_PROMOTIONS') || labels.includes('CATEGORY_SOCIAL');
}

async function loadAttachments(id) {
  try {
    let full;
    if (_fullLoader) full = await _fullLoader(id);
    else {
      const backend = require('./email-backend');
      if (typeof backend.getEmail !== 'function') return [];
      full = await backend.getEmail(_keychain, id);
    }
    return Array.isArray(full && full.attachments) ? full.attachments : [];
  } catch (_) { return []; }
}

function shortName(f) {
  const s = String(f || 'file');
  return s.length > 28 ? s.slice(0, 25) + '…' : s;
}

function emailButtons(id, attachments = []) {
  const b = [{ label: 'Summarise', action: `email:summary:${id}` },
             { label: 'Show whole email', action: `email:full:${id}` }];
  attachments.slice(0, 2).forEach((a, i) => {
    b.push({ label: `Open ${shortName(a.filename)}`, action: `email:att:${id}:${i}:open` });
    b.push({ label: `${shortName(a.filename)} → Vault`, action: `email:att:${id}:${i}:vault` });
    b.push({ label: 'Save to folder…', action: `email:att:${id}:${i}:pick` });
  });
  return b;
}

const MAX_LISTED = 5;

/** Build the chat alert for the emails of one poll (newest first). */
function buildAlert(items) {
  const who = m => m.from_name || m.from_email || 'Someone';
  const clip = s => { s = String(s || '(no subject)'); return s.length > 90 ? s.slice(0, 87) + '…' : s; };
  const attNote = n => (n ? ` 📎 ${n} attachment${n > 1 ? 's' : ''}` : '');
  const main = items.find(x => x.mail.ai_category !== 'OTP');   // OTP: short alert, no summary
  let text;
  if (items.length === 1) {
    const { mail, attachments } = items[0];
    text = mail.ai_category === 'OTP'
      ? `🔐 Code email from ${who(mail)}: ${clip(mail.subject)}`
      : `📧 New email from ${who(mail)}: ${clip(mail.subject)}` + (attachments.length ? `\n${attNote(attachments.length).trim()}` : '');
  } else {
    const lines = items.slice(0, MAX_LISTED).map(({ mail, attachments }) =>
      `• ${mail.ai_category === 'OTP' ? '🔐 ' : ''}${who(mail)}: ${clip(mail.subject)}${attNote(attachments.length)}`);
    if (items.length > MAX_LISTED) lines.push(`+ ${items.length - MAX_LISTED} more in the Email screen`);
    text = `📧 ${items.length} new emails:\n${lines.join('\n')}`;
  }
  return { text, buttons: main ? emailButtons(main.mail.id, main.attachments) : [] };
}

// EMAIL-P3: clicking the Windows notification brings FacultyMind forward and opens that email
// (several new emails: the inbox). The renderer listens on 'email:open'.
function openFromNotification(id) {
  const win = _getWindow();
  if (win && !win.isDestroyed()) {
    try { if (typeof win.isMinimized === 'function' && win.isMinimized() && typeof win.restore === 'function') win.restore(); } catch (_) { /* best effort */ }
    try { if (typeof win.show === 'function') win.show(); } catch (_) { /* best effort */ }
    try { if (typeof win.focus === 'function') win.focus(); } catch (_) { /* best effort */ }
  }
  pushToRenderer('email:open', { id: id || null });
}

function showNotification(opts, onClick) {
  try {
    const n = new Notification(opts);
    if (onClick && typeof n.on === 'function') n.on('click', onClick);
    n.show();
  } catch (_) { /* notifications unavailable */ }
}

async function announceNewEmails(mails) {
  // Attachments are looked up only for the few listed non-OTP emails
  const items = await Promise.all(mails.map(async (mail, i) => ({
    mail,
    attachments: i < MAX_LISTED && mail.ai_category !== 'OTP' ? await loadAttachments(mail.id) : [],
  })));
  const alert = buildAlert(items);
  { // EMAIL-FOCUS: one new email is "it"; several are a numbered list ("reply to the second one"). Never replaces an email the person chose lately.
    const real = items.filter(x => x.mail.ai_category !== 'OTP').map(x => x.mail);
    if (real.length === 1) focus.set(real[0], 'alert');
    else if (real.length > 1) focus.setList(real.slice(0, MAX_LISTED), { source: 'alert' });
  }
  pushToRenderer('ai:proactive', { text: alert.text, buttons: alert.buttons, source: 'email' });
  const first = items[0].mail;
  showNotification(items.length === 1
    ? { title: `📬 New email from ${first.from_name || first.from_email || 'someone'}`, body: first.subject || '' }
    : { title: `📬 ${items.length} new emails`, body: items.slice(0, MAX_LISTED).map(x => x.mail.subject).join('\n') },
  () => openFromNotification(items.length === 1 ? first.id : null));
}

// ── EMAIL-MEMORY: save mail to the local memory after each poll ─────────────
// main.js passes the sync step (it has the db); a failure never touches the inbox.
let _memorySync = null;
let _memoryRunning = false;
function setMemorySync(fn) { _memorySync = typeof fn === 'function' ? fn : null; }
/** AI categories known this session: [[gmail id, category]] (the memory refreshes its rows from them). */
function classifiedCategories() { return [..._classified].filter(([, c]) => c && c.ai_category).map(([id, c]) => [id, c.ai_category]); }
function categoryFor(rec) {
  const c = _classified.get(rec && rec.id);
  if (c && c.ai_category) return c.ai_category;
  return rec && rec.direction !== 'out' ? quickCategory({ subject: rec.subject || '', snippet: rec.snippet || '', from_email: rec.from_email || '', labels: rec.labels }) : null;
}
function rememberInBackground() {
  if (!_memorySync || _memoryRunning) return;
  _memoryRunning = true;
  Promise.resolve().then(() => _memorySync())
    .catch(err => console.error('[Email memory] sync failed:', err && err.code ? err.code : 'error'))
    .finally(() => { _memoryRunning = false; });
}

// ── EMAIL-P3: incremental sync ──────────────────────────────────────────────
// Gmail says what changed since the last sync (users.history.list from the stored historyId): when nothing
// changed, no list call is made and nothing is pushed. New mail is mail that ARRIVED: added to the inbox
// according to the history or, without history, received after the newest mail already known (internalDate
// high-water mark). Archiving or deleting mail never makes older mail look new (audit D2), and an old message
// whose headers failed to load once is not announced when it loads later.
const sync = {
  seeded: false,         // the first list only learns the inbox (it is never announced)
  historyId: null,       // where the next users.history.list starts
  highWater: 0,          // newest internalDate (ms) seen in the inbox
  known: new Set(),      // ids listed or announced: never announced (again)
  pendingNew: new Map(), // id -> when: new mail whose headers could not be read yet, announced once they load
  meta: new Map(),       // id -> list row, reused while the history says the message did not change
  incomplete: false,     // the last list missed some messages: list again even when the history is quiet
  window: PAGE_SIZE,     // EMAIL-P7: how many of the newest inbox emails are kept in sync ("Load more" adds a page)
  nextPageToken: null,   // where the next older page starts (Gmail's pageToken), null at the end of the inbox
};
const MAX_WINDOW = 500;  // Gmail lists at most 500 ids in one call
const PENDING_MS = 30 * 60 * 1000;
let _syncing = null;
let _account = null;     // EMAIL-P2: the mailbox the snapshot and categories belong to

function resetSync() {
  sync.seeded = false; sync.historyId = null; sync.highWater = 0; sync.known = new Set();
  sync.pendingNew = new Map(); sync.meta = new Map(); sync.incomplete = false;
  sync.window = PAGE_SIZE; sync.nextPageToken = null;
}
function hasMore() { return !!sync.nextPageToken && sync.window < MAX_WINDOW; }

/** Everything that belongs to the mailbox that was connected: list, categories, sync marks, "it". */
function forgetMailbox() {
  _cachedEmails = [];
  _classified.clear();
  _lastPushed = null;
  resetSync();
  try { focus.reset(); } catch (_) { /* focus is memory only */ }
}

// ── EMAIL-P2: connection status ─────────────────────────────────────────────
// 'ok' | 'offline' (Gmail unreachable or failing: the last list stays) | 'rate' | 'expired' (Google ended
// the sign-in) | 'scope' (reading not allowed) | 'signed-out' | 'error'. The Email screen gets a push
// when the state changes; an expired sign-in also gets ONE DASH message and stops the poll (audit D11).
const STATE_FOR_CODE = { OFFLINE: 'offline', SERVER: 'offline', RATE_LIMIT: 'rate', AUTH_EXPIRED: 'expired', SCOPE_MISSING: 'scope', NOT_CONNECTED: 'signed-out', CLIENT: 'error', SETUP: 'error' };
let _status = { state: 'idle', message: '', lastSync: null };

function setStatus(state, message = '') {
  const prev = _status.state;
  _status = { state, message, lastSync: state === 'ok' ? Date.now() : _status.lastSync };
  if (prev === state) return false;
  pushToRenderer('email:status', { state, message, lastSync: _status.lastSync });
  return true;
}

function onSyncError(err) {
  const c = typeof emailBackend.classifyGmailError === 'function'
    ? emailBackend.classifyGmailError(err)
    : { code: (err && err.code) || 'UNKNOWN', message: String((err && err.message) || err) };
  const state = STATE_FOR_CODE[c.code] || 'error';
  const changed = setStatus(state, c.message);
  if (state === 'expired' || state === 'scope' || state === 'signed-out') {
    stopPoll();   // nothing works until the person signs in again; polling would only fail every 2 minutes
    if (changed && state !== 'signed-out') {
      pushToRenderer('ai:proactive', {
        text: state === 'expired'
          ? '📭 Your Gmail sign-in has ended, so I stopped checking your email. Open the Email screen and click Reconnect.'
          : '📭 FacultyMind is no longer allowed to read your Gmail, so I stopped checking your email. Open the Email screen and click Reconnect.',
        buttons: [{ label: 'Open Email', action: 'nav:email' }],
        source: 'email',
      });
    }
  }
  return c;
}

/** For DASH and the screen: how fresh the inbox snapshot is. */
function getSyncStatus() {
  return { state: _status.state, message: _status.message, lastSync: _status.lastSync, polling: !!pollTimer, account: _account };
}

const dateOf = (e) => Number(e && e.internal_date) || 0;

/** The new mail among this sync's rows (newest first). page: { order, failed, added } from fetchChanges. */
function pickNew(rows, { order = [], failed = [], added = null } = {}) {
  const now = Date.now();
  const list = rows.filter(e => e && e.id);
  const newest = list.reduce((m, e) => Math.max(m, dateOf(e)), 0);
  if (!sync.seeded) {
    for (const e of list) sync.known.add(e.id);
    sync.highWater = Math.max(sync.highWater, newest);
    sync.seeded = true;
    return [];
  }
  const byId = new Map(list.map(e => [e.id, e]));
  const firstKnown = order.findIndex(id => sync.known.has(id));   // the newest mail already known
  const aboveKnown = (id) => { const i = order.indexOf(id); return i >= 0 && firstKnown >= 0 && i < firstKnown; };
  const isNew = (e) => {
    if (sync.pendingNew.has(e.id)) return true;
    if (added) return added.has(e.id);
    if (dateOf(e)) return dateOf(e) > sync.highWater;
    return aboveKnown(e.id) || (firstKnown < 0 && order.includes(e.id));   // no date (older backends): by position
  };
  const fresh = list.filter(e => !sync.known.has(e.id) && isNew(e));
  // New mail whose headers could not be read this time is announced when it loads.
  for (const id of failed) {
    if (sync.known.has(id) || sync.pendingNew.has(id)) continue;
    const i = order.indexOf(id);
    const olderIsNew = order.slice(i + 1).some(x => byId.has(x) && dateOf(byId.get(x)) > sync.highWater);
    if (added ? added.has(id) : (olderIsNew || aboveKnown(id))) sync.pendingNew.set(id, now);
  }
  for (const e of list) { sync.known.add(e.id); sync.pendingNew.delete(e.id); }
  sync.highWater = Math.max(sync.highWater, newest);
  for (const [id, t] of sync.pendingNew) if (now - t > PENDING_MS) sync.pendingNew.delete(id);
  if (sync.known.size > 2000) sync.known = new Set([...[...sync.known].slice(-500), ...list.map(e => e.id)]);
  return fresh;
}

/** What to show and announce now: { unchanged } or { rows, order, failed, added }. */
async function fetchChanges(gmail) {
  const be = emailBackend;
  let added = null, nextHistoryId = null, touched = null;
  if (sync.seeded && sync.historyId && typeof be.listHistory === 'function') {
    try {
      const h = await be.listHistory(gmail, sync.historyId);
      if (!h.tooMany) {
        if (!h.records && !sync.incomplete) {
          if (h.historyId) sync.historyId = h.historyId;
          return { unchanged: true };
        }
        added = new Set(h.added || []);
        touched = h.touched || new Set();
        nextHistoryId = h.historyId || sync.historyId;
      }
    } catch (err) {
      if (err.code !== 'HISTORY_EXPIRED') throw err;   // expired: list in full below
    }
  }
  if (!nextHistoryId) {
    // first sync, history expired or too many changes: start from the mailbox's current point (read
    // BEFORE the list, so nothing that arrives in between is missed)
    if (typeof be.getProfileInfo === 'function') {
      const p = await be.getProfileInfo(gmail);
      if (p.email && _account && p.email !== _account) forgetMailbox();   // EMAIL-P2: another account
      if (p.email) _account = p.email;
      nextHistoryId = p.historyId || null;
    }
    sync.meta.clear();
  } else {
    for (const id of touched) sync.meta.delete(id);
  }
  // the whole window in one list (the newest page plus any older pages the person loaded), so rows that
  // shift between pages when mail arrives or goes stay in the list
  const page = await be.listInbox(gmail, { max: sync.window, reuse: added ? sync.meta : null });
  sync.meta = new Map(page.rows.map(e => [e.id, e]));
  sync.historyId = nextHistoryId;
  sync.incomplete = page.failed.length > 0;
  sync.nextPageToken = page.nextPageToken || null;
  return { rows: page.rows, order: page.order, failed: page.failed, added };
}

/**
 * EMAIL-P7 "Load more": the next older page (Gmail's pageToken) joins the list and the synced window.
 * Older mail is never announced as new. -> { ok, added, more } or { ok: false, code, error }
 */
async function loadMore() {
  const be = emailBackend;
  if (typeof be.getGmailClient !== 'function' || typeof be.listInbox !== 'function') return { ok: false, code: 'UNKNOWN', error: 'Loading more is not available.' };
  while (_syncing) await _syncing.catch(() => {});   // after the sync that is running, never beside it
  if (!hasMore()) return { ok: true, added: 0, more: false };
  _syncing = runLoadMore().finally(() => { _syncing = null; });   // a poll meanwhile waits for it
  return _syncing;
}

async function runLoadMore() {
  const be = emailBackend;
  try {
    const gmail = await be.getGmailClient(_keychain);
    if (!gmail) { const e = new Error('Gmail not connected'); e.code = 'NOT_CONNECTED'; throw e; }
    const have = new Set(_cachedEmails.map(e => e.id));
    const page = await be.listInbox(gmail, { max: PAGE_SIZE, pageToken: sync.nextPageToken, offset: _cachedEmails.length });
    const rows = applyCategories(page.rows.filter(e => !have.has(e.id)));
    for (const e of rows) { sync.known.add(e.id); sync.meta.set(e.id, page.rows.find(r => r.id === e.id)); }
    sync.window = Math.min(MAX_WINDOW, sync.window + page.order.length);
    sync.nextPageToken = page.nextPageToken || null;
    if (page.failed.length) sync.incomplete = true;
    _cachedEmails = _cachedEmails.concat(rows);
    pushInbox(_cachedEmails);
    classifyInBackground(_cachedEmails);
    return { ok: true, added: rows.length, more: hasMore() };
  } catch (err) {
    const c = onSyncError(err);
    return { ok: false, code: c.code, error: c.message };
  }
}

/** One sync: list what changed, push it if the screen would change, announce new mail. */
async function runSync() {
  const be = emailBackend;
  try {
    let page;
    if (typeof be.getGmailClient === 'function' && typeof be.listInbox === 'function') {
      const gmail = await be.getGmailClient(_keychain);
      if (!gmail) { const e = new Error('Gmail not connected'); e.code = 'NOT_CONNECTED'; throw e; }
      page = await fetchChanges(gmail);
    } else {
      // older backends and test doubles: the plain list, new mail by position
      const rows = await be.fetchEmails(_keychain);
      page = rows ? { rows, order: rows.map(e => e && e.id), failed: [], added: null } : { unchanged: true };
    }
    setStatus('ok');
    rememberInBackground();
    if (page.unchanged) return { ok: true, changed: false };

    const emails = applyCategories(page.rows);
    const fresh = pickNew(emails, page);
    _cachedEmails = emails;
    const changed = pushInbox(emails);
    classifyInBackground(emails);

    const announce = visible(fresh.filter(e => !isAdvert(e))).emails;
    if (announce.length > 0) {
      pushToRenderer('email:new-count', { count: announce.filter(e => e.ai_category !== 'OTP').length });
      await announceNewEmails(announce);
    }
    return { ok: true, changed };
  } catch (err) {
    // EMAIL-P2: the snapshot is kept (offline shows the last list); the screen and DASH hear the kind once
    const c = onSyncError(err);
    if (!['NOT_CONNECTED', 'AUTH_EXPIRED', 'OFFLINE'].includes(c.code)) console.error('[Email Monitor] Polling error:', c.code);
    return { ok: false, error: c.message, code: c.code };
  }
}

/** The 2-minute poll (only while connected). Two at once never run: the second joins the first. */
function syncEmails() {
  if (_syncing) return _syncing;
  if (!_keychain || !_isConnected) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED', error: 'Gmail not connected' });
  _syncing = runSync().finally(() => { _syncing = null; });
  return _syncing;
}

/** A sync the person asked for (Email screen opened, Refresh, DASH): runs even before the poll started. */
function syncNow() {
  if (_syncing) return _syncing;
  if (!_keychain) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED', error: 'Gmail not connected' });
  _syncing = runSync().finally(() => { _syncing = null; });
  return _syncing;
}

// ── Start the monitor ─────────────────────────────────────────────────────────

function startPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(syncEmails, POLL_INTERVAL);
}
function stopPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

/**
 * EMAIL-P2 (audit D15): signed out. The poll stops and nothing of the old mailbox stays in memory: the
 * inbox snapshot, AI categories, new-mail marks and the focus ("it"). main.js clears the message cache.
 */
function signOut() {
  stopPoll();
  _isConnected = false;
  _account = null;
  forgetMailbox();
  setStatus('signed-out', '');
}

function startEmailMonitor(keychain, aiRouter, opts = {}) {
  _keychain  = keychain;
  _aiRouter  = aiRouter;
  if (typeof opts.getWindow === 'function') _getWindow = opts.getWindow;

  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }

  // Check if Gmail is connected before starting
  keychain.getKey('gmail_refresh').then(token => {
    if (!token) return; // not connected — stay silent
    _isConnected = true;
    syncEmails();       // immediate first sync
    startPoll();        // then every 2 minutes
  }).catch(() => {});
}

// Called after successful OAuth to activate polling without restart
function setConnected(keychain, aiRouter) {
  _keychain    = keychain;
  _aiRouter    = aiRouter;
  _isConnected = true;
  resetSync();          // (re)connected: the next fetch only learns the inbox
  if (!pollTimer) {
    syncEmails();
    startPoll();
  }
}

// Called by the email:fetch IPC so the renderer gets the list without waiting for the AI.
function setContext(keychain, aiRouter) {
  if (keychain) _keychain = keychain;
  if (aiRouter) _aiRouter = aiRouter;
}
function rememberInbox(emails) { _cachedEmails = emails; }
function getKeychain() { return _keychain; }   // EMAIL-SEARCH: the DASH search handler reuses the connected keychain

module.exports = { visible, republish, startEmailMonitor, setConnected, syncEmails, syncNow, getRecentEmails, applyCategories, classifyInBackground, setContext, rememberInbox, quickCategory,
  setFullLoader, emailButtons, buildAlert, announceNewEmails, getKeychain, setLastEmail, getLastEmail, loadAttachments, setMemorySync, categoryFor, classifiedCategories,
  signOut, getSyncStatus, loadMore, hasMore };
