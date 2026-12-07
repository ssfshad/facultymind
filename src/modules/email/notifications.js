'use strict';

const { Notification, BrowserWindow } = require('electron');
const { fetchEmails } = require('./email-backend');
const { classifyBatch } = require('./email-classifier');
const { triggerEmailAlert } = require('../ai/proactive-engine');

let latestSeenId    = null;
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

function pushToRenderer(channel, payload) {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// ── Categories: instant rules first, AI in the background, cached per message ──
// BUG-EM2: the inbox is shown at once; AI categories arrive later and are never
// computed twice for the same message.
const _classified = new Map(); // message id -> { ai_category, ai_priority, ai_summary }
let _classifying = null;

function quickCategory(e) {
  const t = `${e.subject} ${e.snippet} ${e.from_email}`.toLowerCase();
  if (/\b(otp|verification code|one[- ]time|security code|login code|2-step|two-factor)\b/.test(t)) return 'OTP';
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
      const { classifyBatch } = require('./email-classifier');
      const done = await classifyBatch(_aiRouter, todo, apiKey, activeModel);
      for (const e of done) {
        if (e.ai_category) _classified.set(e.id, { ai_category: e.ai_category, ai_priority: e.ai_priority, ai_summary: e.ai_summary });
      }
      _cachedEmails = applyCategories(_cachedEmails.length ? _cachedEmails : emails);
      pushToRenderer('email:inbox-update', { emails: _cachedEmails });
    } catch (err) {
      console.error('[Email] background categorising failed:', err.message);
    } finally { _classifying = null; }
  })();
}

// ── Full fetch + push (categories follow in the background) ─────────────────

async function syncEmails() {
  if (!_keychain || !_isConnected) return;
  try {
    let emails = await fetchEmails(_keychain);
    if (!emails || emails.length === 0) return;
    emails = applyCategories(emails);

    // Push full inbox to renderer (handles both initial load and refresh)
    _cachedEmails = emails;
    pushToRenderer('email:inbox-update', { emails });
    classifyInBackground(emails);

    // Detect genuinely new emails (arrived since last poll)
    if (latestSeenId) {
      const newEmails = [];
      for (const e of emails) {
        if (e.id === latestSeenId) break;
        newEmails.push(e);
      }

      if (newEmails.length > 0) {
        pushToRenderer('email:new-count', { count: newEmails.filter(e => !['Advertisement','OTP'].includes(e.ai_category)).length });

        for (const mail of newEmails) {
          // Let the proactive AI announce each email in chat (background assistant only)
          try {
            if (!_assistantOn()) throw new Error('assistant off');
            const alert = await triggerEmailAlert(null, _aiRouter, _keychain, mail);
            if (alert && alert.text) {
              pushToRenderer('ai:proactive', { text: alert.text, buttons: alert.buttons || [] });
            }
          } catch (_) {
            // Fallback: OS notification for important emails
            if (!['Advertisement'].includes(mail.ai_category)) {
              new Notification({
                title: `📬 ${mail.ai_category}: ${mail.subject}`,
                body:  `${mail.from_name}: ${mail.ai_summary || mail.snippet}`,
              }).show();
            }
          }

          if (!['Advertisement', 'OTP'].includes(mail.ai_category)) {
            suppressedQueue.push(mail);
          }
        }
      }
    }

    latestSeenId = emails[0]?.id || null;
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

module.exports = { startEmailMonitor, setConnected, syncEmails, getRecentEmails, applyCategories, classifyInBackground, setContext, rememberInbox, quickCategory };
