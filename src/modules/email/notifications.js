'use strict';

const { Notification, BrowserWindow } = require('electron');
const emailBackend = require('./email-backend');
const { fetchEmails } = emailBackend;
const { classifyBatch } = require('./email-classifier');

let pollTimer       = null;
let eodTimer        = null;
let _keychain       = null;
let _aiRouter       = null;
let _isConnected    = false;
let _cachedEmails   = []; // Last synced inbox snapshot

const POLL_INTERVAL = 2 * 60 * 1000; // 2 minutes
const suppressedQueue = [];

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
function pushInbox(emails) {
  const v = visible(emails);
  pushToRenderer('email:inbox-update', { emails: v.emails, filter: v.filter });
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
function quickCategory(e) {
  const t = `${e.subject} ${e.snippet} ${e.from_email}`.toLowerCase();
  if (CODE_WORDS.test(t) && CODE_DIGITS.test(`${e.subject} ${e.snippet}`)) return 'OTP';
  if (/\b(bkash|nagad|rocket|transaction|invoice|receipt|payment|debited|credited|bill|subscription)\b/.test(t)) return 'Payments';
  if (/(@s\.diu\.edu\.bd|@std\.diu\.edu\.bd)/.test(t)) return 'Students';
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
      // EMAIL-CAT: the inbox list carries no body (headers + snippet only), so fetch the body text of the
      // messages being categorised; it goes to the local model only and is not kept in the cache.
      let toClassify = todo;
      try {
        if (typeof emailBackend.fetchBodyTexts === 'function') {
          const bodies = await emailBackend.fetchBodyTexts(_keychain, todo.filter(e => !e.body).map(e => e.id));
          toClassify = todo.map(e => (bodies.get(e.id) ? { ...e, body: bodies.get(e.id) } : e));
        }
      } catch (err) { console.error('[Email] body fetch for categorising failed:', err.message); }
      const { classifyBatch } = require('./email-classifier');
      const done = await classifyBatch(_aiRouter, toClassify, apiKey, activeModel);
      for (const e of done) {
        if (e.ai_category) _classified.set(e.id, { ai_category: e.ai_category, ai_priority: e.ai_priority, ai_summary: e.ai_summary });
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

let _seen   = new Set();   // message ids already known (announced or present at start)
let _seeded = false;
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
  try {
    const first = items[0].mail;
    new Notification(items.length === 1
      ? { title: `📬 New email from ${first.from_name || first.from_email || 'someone'}`, body: first.subject || '' }
      : { title: `📬 ${items.length} new emails`, body: items.slice(0, MAX_LISTED).map(x => x.mail.subject).join('\n') }).show();
  } catch (_) {}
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

// ── Full fetch + push (categories follow in the background) ─────────────────

async function syncEmails() {
  if (!_keychain || !_isConnected) return;
  try {
    let emails = await fetchEmails(_keychain);
    if (!emails) return;
    rememberInBackground();
    if (emails.length === 0) { _seeded = true; return; }
    emails = applyCategories(emails);

    // Push full inbox to renderer (handles both initial load and refresh)
    _cachedEmails = emails;
    pushInbox(emails);
    classifyInBackground(emails);

    // DASH-5 / BUG-E3: new = not seen before. The first fetch only fills the set (the
    // existing inbox is never announced). Ids are marked seen before any await, so an
    // overlapping poll cannot announce the same email twice.
    const firstSync = !_seeded;
    const newEmails = firstSync ? [] : emails.filter(e => e && e.id && !_seen.has(e.id));
    for (const e of emails) if (e && e.id) _seen.add(e.id);
    _seeded = true;
    if (_seen.size > 500) _seen = new Set(emails.map(e => e.id));

    const announce = visible(newEmails.filter(e => !isAdvert(e))).emails;
    if (announce.length > 0) {
      pushToRenderer('email:new-count', { count: announce.filter(e => e.ai_category !== 'OTP').length });
      await announceNewEmails(announce);
      for (const mail of announce) if (mail.ai_category !== 'OTP') suppressedQueue.push(mail);
    }
  } catch (err) {
    if (!err.message.includes('not connected') && !err.message.includes('refresh_token')) {
      console.error('[Email Monitor] Polling error:', err.message);
    }
  }
}

// ── Start the monitor ─────────────────────────────────────────────────────────

let _assistantOn = () => false;

function startEmailMonitor(keychain, aiRouter, opts = {}) {
  _keychain  = keychain;
  _aiRouter  = aiRouter;
  if (typeof opts.assistantOn === 'function') _assistantOn = opts.assistantOn;
  if (typeof opts.getWindow === 'function') _getWindow = opts.getWindow;

  if (pollTimer) clearInterval(pollTimer);
  if (eodTimer)  clearInterval(eodTimer);

  // Check if Gmail is connected before starting
  keychain.getKey('gmail_refresh').then(token => {
    if (!token) return; // not connected — stay silent
    _isConnected = true;

    // Immediate first sync
    syncEmails();

    // Recurring poll every 2 minutes
    pollTimer = setInterval(syncEmails, POLL_INTERVAL);

    // End-of-day snooze summary at 5 PM
    eodTimer = setInterval(() => {
      const now = new Date();
      if (now.getHours() === 17 && suppressedQueue.length > 0) {
        new Notification({
          title: '💤 End of Day Summary',
          body:  `You snoozed ${suppressedQueue.length} emails today. They are in your Smart Inbox.`,
        }).show();
        suppressedQueue.length = 0;
      }
    }, 10 * 60 * 1000);

  }).catch(() => {});
}

// Called after successful OAuth to activate polling without restart
function setConnected(keychain, aiRouter) {
  _keychain    = keychain;
  _aiRouter    = aiRouter;
  _isConnected = true;
  _seeded      = false;   // (re)connected: the next fetch only learns the inbox
  if (!pollTimer) {
    syncEmails();
    pollTimer = setInterval(syncEmails, POLL_INTERVAL);
  }
}

// Called by the email:fetch IPC so the renderer gets the list without waiting for the AI.
function setContext(keychain, aiRouter) {
  if (keychain) _keychain = keychain;
  if (aiRouter) _aiRouter = aiRouter;
}
function rememberInbox(emails) { _cachedEmails = emails; }
function getKeychain() { return _keychain; }   // EMAIL-SEARCH: the DASH search handler reuses the connected keychain

module.exports = { visible, republish, startEmailMonitor, setConnected, syncEmails, getRecentEmails, applyCategories, classifyInBackground, setContext, rememberInbox, quickCategory,
  setFullLoader, emailButtons, buildAlert, announceNewEmails, getKeychain, setLastEmail, getLastEmail, loadAttachments, setMemorySync, categoryFor, classifiedCategories };
