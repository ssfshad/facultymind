const { google } = require('googleapis');
const http = require('http');
const crypto = require('crypto');
const { shell } = require('electron');

// EMAIL-P2: reading mail is required; sending is optional (a sign-in without it still reads mail)
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const SCOPES = [READ_SCOPE, SEND_SCOPE];

// EMAIL-P2 (audit D26): every Gmail and Google sign-in request gives up after about 20 s. Google's own
// 5xx/429 answers get two quick retries; a request with no answer at all (offline, a stalled captive
// portal) is not retried, so a dead connection costs one timeout, not three.
const REQUEST_TIMEOUT_MS = 20 * 1000;
const gmailOptions = (auth) => ({ version: 'v1', auth, timeout: REQUEST_TIMEOUT_MS, retryConfig: { retry: 2, noResponseRetries: 0 } });

/**
 * Resolve Google OAuth credentials from keychain.
 * Falls back to .env for backward compatibility during first-time setup.
 * After first save, credentials live in keytar only.
 */
async function getOAuthCredentials(keychain) {
  // Try keytar first (preferred — same pattern as all other API keys)
  let clientId     = null;
  let clientSecret = null;
  try { clientId     = await keychain.getKey('google_client_id');     } catch (_) {}
  try { clientSecret = await keychain.getKey('google_client_secret'); } catch (_) {}

  // Fallback: .env (for backward compat — will be migrated to keytar on next save)
  if (!clientId || !clientSecret) {
    try {
      const path = require('path');
      require('dotenv').config({ path: path.join(__dirname, '../../../.env') });
    } catch (_) {}
    clientId     = clientId     || process.env.GOOGLE_CLIENT_ID     || '';
    clientSecret = clientSecret || process.env.GOOGLE_CLIENT_SECRET || '';

    // Auto-migrate to keytar if found in .env
    if (clientId && clientSecret) {
      try { await keychain.setKey('google_client_id',     clientId);     } catch (_) {}
      try { await keychain.setKey('google_client_secret', clientSecret); } catch (_) {}
    }
  }

  return { clientId, clientSecret };
}

// ── EMAIL-P2: errors in words the Email screen and DASH can use ─────────────
// Every Gmail call that fails throws an Error whose .code is one of these and whose message can be shown
// as it is. The original error is kept as .cause (never logged with content).

const MESSAGES = {
  NOT_CONNECTED: 'Gmail is not connected. Connect it on the Email screen.',
  AUTH_EXPIRED:  'Google has ended the saved Gmail sign-in. Click Reconnect on the Email screen to sign in again.',
  SCOPE_MISSING: 'FacultyMind does not have permission to read your Gmail. Click Reconnect and allow FacultyMind to read your email.',
  OFFLINE:       'Cannot reach Gmail. Check the internet connection; FacultyMind keeps the last list and tries again.',
  RATE_LIMIT:    'Gmail asked FacultyMind to slow down. It will try again in a few minutes.',
  NOT_FOUND:     'That email is no longer in Gmail (it may have been deleted or moved).',
  SERVER:        'Gmail is having a problem right now. FacultyMind will try again.',
  SETUP:         'The Gmail API is not switched on for this Google sign-in client. Turn it on in the Google Cloud console (APIs & Services, Library, Gmail API).',
  CLIENT:        'Google does not accept the Google Client ID and Secret saved in Settings. Check them in Settings, API Keys.',
};
const SEND_MISSING = 'Gmail is connected for reading. Sending was not allowed, so replies cannot be sent from FacultyMind. To send, click Reconnect and allow FacultyMind to send email.';
const READ_MISSING = 'Google did not give FacultyMind permission to read your Gmail. Click Connect again and allow FacultyMind to read your email.';

const OFFLINE_CODE = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|ESOCKETTIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EHOSTDOWN|EPIPE|TimeoutError|AbortError|ERR_NETWORK|UND_ERR_\w+)$/;

/** Statuses, system codes and texts found anywhere in an error and its causes (gaxios, node-fetch, google-auth-library). */
function errorFacts(err) {
  const statuses = new Set(), codes = new Set(), texts = [];
  const seen = new Set();
  const reason = (x) => { if (x && x.reason) texts.push(String(x.reason)); if (x && x.message) texts.push(String(x.message)); };
  const visit = (e, depth) => {
    if (!e || typeof e !== 'object' || seen.has(e) || depth > 5) return;
    seen.add(e);
    if (typeof e.status === 'number') statuses.add(e.status);
    if (typeof e.code === 'number') statuses.add(e.code);
    else if (typeof e.code === 'string') codes.add(e.code);
    if (typeof e.name === 'string' && e.name !== 'Error' && /Error$/.test(e.name)) codes.add(e.name);
    if (typeof e.message === 'string') texts.push(e.message);
    const r = e.response;
    if (r && typeof r === 'object') {
      if (typeof r.status === 'number') statuses.add(r.status);
      const d = r.data;
      if (typeof d === 'string') texts.push(d);
      else if (d && typeof d === 'object') {
        if (typeof d.error === 'string') texts.push(d.error);
        if (typeof d.error_description === 'string') texts.push(d.error_description);
        if (d.error && typeof d.error === 'object') {
          if (typeof d.error.code === 'number') statuses.add(d.error.code);
          if (d.error.message) texts.push(String(d.error.message));
          if (d.error.status) texts.push(String(d.error.status));
          (d.error.errors || []).forEach(reason);
        }
      }
    }
    if (Array.isArray(e.errors)) e.errors.forEach(reason);
    visit(e.cause, depth + 1);
    visit(e.error, depth + 1);
  };
  visit(err, 0);
  return { statuses, codes, text: texts.join(' | ') };
}

/** { code, message } for an error from Gmail or from Google sign-in. */
function classifyGmailError(err) {
  if (err && err.gmailCode) return { code: err.gmailCode, message: err.message };
  const { statuses, codes, text } = errorFacts(err);
  const has = (n) => statuses.has(n);
  let code = 'UNKNOWN';
  if (/invalid_grant|token has been (expired|revoked)|invalid_rapt|reauth/i.test(text)) code = 'AUTH_EXPIRED';
  else if (codes.has('NOT_CONNECTED') || /gmail not connected|gmail is not connected|no refresh token/i.test(text)) code = 'NOT_CONNECTED';
  else if (/invalid_client|unauthorized_client|OAuth client was not found/i.test(text)) code = 'CLIENT';
  else if (has(403) && /insufficient ?permission|insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(text)) code = 'SCOPE_MISSING';
  else if (has(429) || /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|RESOURCE_EXHAUSTED|rate limit/i.test(text)) code = 'RATE_LIMIT';
  else if (has(403) && /accessNotConfigured|has not been used|is disabled|SERVICE_DISABLED/i.test(text)) code = 'SETUP';
  else if (has(401)) code = 'AUTH_EXPIRED';
  else if ([...codes].some(c => OFFLINE_CODE.test(c)) || /getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|socket hang up|network|timed? ?out|timeout|fetch failed|aborted/i.test(text)) code = 'OFFLINE';
  else if (has(404)) code = 'NOT_FOUND';
  else if ([...statuses].some(s => s >= 500 && s < 600)) code = 'SERVER';
  const short = text.replace(/\s+/g, ' ').trim().slice(0, 140);
  return { code, message: MESSAGES[code] || `Gmail did not answer as expected${short ? ` (${short})` : ''}.` };
}

/** The error as FacultyMind reports it: .code from classifyGmailError, a message that can be shown, .cause. */
function gmailError(err) {
  if (err && err.gmailCode) return err;
  const c = classifyGmailError(err);
  const e = new Error(c.message);
  e.code = c.code;
  e.gmailCode = c.code;
  e.cause = err;
  if (err && typeof err.status === 'number') e.status = err.status;
  return e;
}
const notConnected = () => gmailError(Object.assign(new Error('Gmail not connected'), { code: 'NOT_CONNECTED' }));

/** Run one Gmail call; a failure comes out classified. */
async function call(fn) {
  try { return await fn(); } catch (err) { throw gmailError(err); }
}

// ── EMAIL-P2: one Google sign-in client for every Gmail call ────────────────
// Built once from the keychain and reused, so a refreshed access token and its expiry stay with it; they
// are saved too (gmail_access, gmail_access_expiry), so the first call after a restart does not start with
// a rejected token (audit D9). Rebuilt when the saved sign-in or the client id changes.

let _auth = null;      // { client, clientId, clientSecret, refresh, keychain }
let _account = null;   // the connected Gmail address, once Gmail has told it (lower case)

function newOAuthClient(clientId, clientSecret, redirectUri) {
  return new google.auth.OAuth2({ clientId, clientSecret, redirectUri, transporterOptions: { timeout: REQUEST_TIMEOUT_MS } });
}
async function keyOf(keychain, name) {
  try { return (await keychain.getKey(name)) || null; } catch (_) { return null; }
}
function saveKey(keychain, name, value) {
  try { return Promise.resolve(keychain.setKey(name, value)).catch(() => {}); } catch (_) { return Promise.resolve(); }
}

/**
 * The shared OAuth2 client for the saved Gmail sign-in, or null when there is none.
 */
async function getAuthClient(keychain) {
  if (!keychain) return null;
  const refresh = await keyOf(keychain, 'gmail_refresh');
  if (!refresh) { _auth = null; return null; }
  const { clientId, clientSecret } = await getOAuthCredentials(keychain);
  if (!clientId || !clientSecret) return null;
  if (_auth && _auth.refresh === refresh && _auth.clientId === clientId && _auth.clientSecret === clientSecret && _auth.keychain === keychain) return _auth.client;

  const access = await keyOf(keychain, 'gmail_access');
  const expiry = Number(await keyOf(keychain, 'gmail_access_expiry')) || 0;
  const client = newOAuthClient(clientId, clientSecret);
  // a saved access token whose expiry is unknown is not used: the library gets a fresh one first
  client.setCredentials({ refresh_token: refresh, ...(access && expiry ? { access_token: access, expiry_date: expiry } : {}) });
  const entry = { client, clientId, clientSecret, refresh, keychain };
  client.on('tokens', (t) => {
    if (!t) return;
    if (t.access_token) saveKey(keychain, 'gmail_access', t.access_token);
    if (t.expiry_date) saveKey(keychain, 'gmail_access_expiry', String(t.expiry_date));
    if (t.scope) saveKey(keychain, 'gmail_scopes', t.scope);
    if (t.refresh_token && t.refresh_token !== entry.refresh) { entry.refresh = t.refresh_token; saveKey(keychain, 'gmail_refresh', t.refresh_token); }
  });
  if (_auth && _auth.refresh !== refresh) _account = null;   // a different sign-in
  _auth = entry;
  return client;
}

/** Forget the shared client (sign-in, sign-out): the next call builds it from the keychain again. */
function resetAuthClient() { _auth = null; _account = null; }

/** The connected Gmail address (lower case) once known this session, else null. EMAIL-P2: keys email memory. */
function getAccount() { return _account; }
function noteAccount(email) { if (email) _account = String(email).toLowerCase(); return _account; }

/** A Gmail API client for the saved sign-in (shared auth, 20 s timeout), or null when not connected. */
async function getGmailClient(keychain) {
  const auth = await getAuthClient(keychain);
  return auth ? google.gmail(gmailOptions(auth)) : null;
}
async function requireGmail(keychain) {
  const gmail = await getGmailClient(keychain);
  if (!gmail) throw notConnected();
  return gmail;
}

// ── EMAIL-P2: sign-in ────────────────────────────────────────────────────────

function signInPage(title, text, ok) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>FacultyMind</title></head>
    <body style="font-family:Segoe UI,Arial,sans-serif;background:#0f1117;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
    <div style="text-align:center;max-width:520px;padding:24px"><div style="font-size:44px">${ok ? '✓' : '!'}</div>
    <h2 style="color:${ok ? '#34d399' : '#f87171'}">${esc(title)}</h2><p style="color:#ccc;line-height:1.5">${esc(text)}</p></div></body></html>`;
}
function sameText(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Sign in to Gmail. The browser opens Google's consent page; Google sends the person back to a one-time
 * listener on 127.0.0.1 (a free port, reachable from this PC only) with a code. The callback must carry the
 * random `state` of this sign-in (anything else is refused and the real one is still awaited), and the code
 * is exchanged with this sign-in's PKCE verifier. The "you can close this tab" page shows only after the
 * exchange worked. Reading mail must be granted; a sign-in without the send permission succeeds and says so.
 * -> { ok: true, canSend, scopes, warning }
 */
async function authenticate(keychain) {
  const { clientId, clientSecret } = await getOAuthCredentials(keychain);

  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth credentials not configured. Go to Settings → API Keys and add your Google Client ID and Secret, or add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to your .env file.');
  }

  const state = crypto.randomBytes(24).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false, exchanging = false, timer = null;
    let client = null, codeVerifier = null;
    // BUG-B12: a new sign-in cancels a previous one still waiting, and a sign-in nobody completes times out.
    const finish = () => {
      settled = true;
      if (timer) clearTimeout(timer);
      if (_pendingAuth && _pendingAuth.server === server) _pendingAuth = null;
      try { if (server.closeAllConnections) server.closeAllConnections(); } catch (_) { /* ignore */ }
      try { server.close(); } catch (_) { /* ignore */ }
    };
    const page = (res, status, title, text, ok) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(signInPage(title, text, ok));
    };

    const server = http.createServer(async (req, res) => {
      if (settled || exchanging) { page(res, 409, 'This sign-in is already finished', 'You can close this tab.', false); return; }
      let u;
      try { u = new URL(req.url, 'http://127.0.0.1'); } catch (_) { res.writeHead(400); res.end(); return; }
      if (u.pathname !== '/oauth2callback') { res.writeHead(404); res.end(); return; }
      const q = u.searchParams;
      if (!sameText(q.get('state'), state)) {   // not this sign-in (a stale tab, another program): refused
        page(res, 400, 'This sign-in link is not from FacultyMind', 'Go back to FacultyMind and click Connect Gmail again.', false);
        return;
      }
      if (q.get('error')) {
        page(res, 200, 'Gmail was not connected', 'Access was not given. You can close this tab.', false);
        finish();
        reject(new Error(`OAuth error: ${q.get('error')}`));
        return;
      }
      const code = q.get('code');
      if (!code) { page(res, 400, 'No sign-in code', 'Go back to FacultyMind and click Connect Gmail again.', false); return; }

      exchanging = true;
      try {
        const { tokens } = await client.getToken({ code, codeVerifier });
        const granted = new Set(String(tokens.scope || '').split(/\s+/).filter(Boolean));
        const known = granted.size > 0;   // Google lists the granted scopes; without the list, assume what was asked
        if (known && !granted.has(READ_SCOPE)) {
          throw Object.assign(new Error(READ_MISSING), { gmailCode: 'SCOPE_MISSING', code: 'SCOPE_MISSING' });
        }
        if (!tokens.refresh_token) throw new Error('Google did not return a lasting sign-in. Click Connect Gmail again.');
        await keychain.setKey('gmail_refresh', tokens.refresh_token);
        if (tokens.access_token) await keychain.setKey('gmail_access', tokens.access_token);
        if (tokens.expiry_date) await keychain.setKey('gmail_access_expiry', String(tokens.expiry_date));
        await keychain.setKey('gmail_scopes', known ? [...granted].join(' ') : SCOPES.join(' '));
        resetAuthClient();
        const canSend = !known || granted.has(SEND_SCOPE);
        page(res, 200, 'Gmail connected', canSend ? 'You can close this tab and return to FacultyMind.' : SEND_MISSING, true);
        finish();
        resolve({ ok: true, canSend, scopes: known ? [...granted] : SCOPES.slice(), warning: canSend ? null : SEND_MISSING });
      } catch (err) {
        const e = gmailError(err);
        page(res, 200, 'Gmail was not connected', e.message, false);
        finish();
        reject(e);
      }
    });

    server.on('error', (err) => { finish(); reject(err); });

    const prev = _pendingAuth;
    _pendingAuth = { server, cancel: (err) => { if (settled) return; finish(); reject(err); } };
    if (prev && prev.server !== server) prev.cancel(new Error('Gmail sign-in restarted.'));
    timer = setTimeout(() => {
      if (settled) return;
      finish();
      reject(new Error('Gmail sign-in timed out. Click "Connect Gmail" to try again.'));
    }, AUTH_TIMEOUT_MS);
    if (timer.unref) timer.unref();

    // 127.0.0.1 and port 0: this PC only, a free port (no Windows Firewall prompt, no clash with port 3000)
    server.listen(0, '127.0.0.1', async () => {
      try {
        const redirectUri = `http://127.0.0.1:${server.address().port}/oauth2callback`;
        client = newOAuthClient(clientId, clientSecret, redirectUri);
        const pkce = await client.generateCodeVerifierAsync();
        codeVerifier = pkce.codeVerifier;
        const authUrl = client.generateAuthUrl({
          access_type: 'offline',
          prompt: 'consent',   // force consent screen so refresh_token is always returned
          scope: SCOPES,
          state,
          code_challenge_method: 'S256',
          code_challenge: pkce.codeChallenge,
        });
        if (!settled) await shell.openExternal(authUrl);
      } catch (err) { if (!settled) { finish(); reject(err); } }
    });
  });
}

// BUG-B12: the one sign-in that may be waiting ({ server, cancel(err) }), and how long it waits.
let _pendingAuth = null;
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

/** EMAIL-P2: may FacultyMind send mail for this sign-in? (false when the person did not allow it) */
async function canSend(keychain) {
  const s = await keyOf(keychain, 'gmail_scopes');
  return !s || String(s).split(/\s+/).includes(SEND_SCOPE);
}

/**
 * The connected Gmail account (address, message count). Throws a classified error (EMAIL-P2, audit D10:
 * offline is no longer reported as "not connected").
 */
async function fetchProfile(keychain) {
  const gmail = await requireGmail(keychain);
  const p = await call(() => getProfileInfo(gmail));
  return { email: p.email, messagesTotal: p.messagesTotal };
}

/**
 * Fetch the inbox list (latest 20). BUG-EM2: headers + snippet only (format=metadata),
 * which is much lighter than format=full; the whole message is loaded on click (getEmail).
 */
async function fetchEmails(keychain, max = 20) {
  const gmail = await requireGmail(keychain);
  return call(() => listMessages(gmail, 'in:inbox', max));
}

/**
 * EMAIL-SEARCH: search with a Gmail q string (from:, subject:, newer_than:, has:attachment, in:sent, plain words).
 * Same lightweight shape as fetchEmails. opts.gmail lets tests inject a fake client. The query is never logged.
 */
async function searchEmails(keychain, query, opts = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const gmail = opts.gmail || await requireGmail(keychain);
  return call(() => listMessages(gmail, q, Math.max(1, Math.min(50, opts.max || 10))));
}

async function listMessages(gmail, q, max) {
  return (await listPage(gmail, q, max)).rows;
}

/** One list row from a format=metadata message (no body; the whole message is loaded on click). */
function rowFrom(id, data) {
  const headers = data.payload?.headers || [];
  const from = parseFrom(header(headers, 'From'));
  const labels = data.labelIds || [];
  return {
    id,
    threadId:    data.threadId,
    snippet:     decodeEntities(data.snippet || ''),
    subject:     header(headers, 'Subject') || '(no subject)',
    body:        '',
    from_name:   from.name || 'Unknown',
    from_email:  from.email,
    received_at: toIso(header(headers, 'Date'), data.internalDate),
    internal_date: Number(data.internalDate) || null,   // EMAIL-P3: Gmail's receive time, the "is it new" mark
    labels,
    unread:      labels.includes('UNREAD'),
    // a multipart/mixed message carries attachments; listInbox replaces this with Gmail's own has:attachment
    has_attachment: /^\s*multipart\/mixed/i.test(header(headers, 'Content-Type')),
  };
}

/**
 * A message that cannot be read because of the connection or the sign-in stops the whole list: an empty
 * or half list would look like mail that is gone. A message deleted meanwhile (404) or one broken
 * response is skipped, and the caller retries it on the next sync.
 */
function stopsTheList(err) {
  const status = err && (err.status || err.code || (err.response && err.response.status));
  if (status === 401 || status === 403 || status === 429) return true;
  if (err && err.response) return false;                     // an HTTP answer about this one message
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|invalid_grant|refresh token/i
    .test(`${err && err.code} ${err && err.message}`);
}

/**
 * One page of a Gmail search with each message's headers.
 * opts.reuse: Map id -> row known to be unchanged (EMAIL-P3: history said so); those are not fetched again.
 * -> { rows, order (ids as Gmail listed them, newest first), failed (ids whose headers could not be read), nextPageToken }
 */
async function listPage(gmail, q, max, { pageToken = null, reuse = null } = {}) {
  const res = await gmail.users.messages.list({ userId: 'me', maxResults: max, q, ...(pageToken ? { pageToken } : {}) });
  const d = (res && res.data) || {};
  const messages = (d.messages || []).filter(m => m && m.id);
  const failed = [];
  const rows = await Promise.all(messages.map(async (msg) => {
    if (reuse && reuse.has(msg.id)) return reuse.get(msg.id);
    try {
      const detail = await gmail.users.messages.get({
        userId: 'me', id: msg.id, format: 'metadata',
        metadataHeaders: ['From', 'Subject', 'Date', 'Content-Type'],
      });
      return rowFrom(msg.id, detail.data || {});
    } catch (err) {
      if (stopsTheList(err)) throw err;
      failed.push(msg.id);
      return null;
    }
  }));
  return { rows: rows.filter(Boolean), order: messages.map(m => m.id), failed, nextPageToken: d.nextPageToken || null };
}

/**
 * EMAIL-P3: the inbox list for the screen and the background sync. Same rows as fetchEmails, plus
 * has_attachment by Gmail's own rule (the paperclip): one extra list call over the same window.
 * offset: rows already shown above this page ("Load more").
 */
async function listInbox(gmail, { max = 20, pageToken = null, reuse = null, offset = 0 } = {}) {
  const page = await listPage(gmail, 'in:inbox', max, { pageToken, reuse });
  const span = offset + max;
  if (page.rows.length && span <= 500) {
    try {
      const r = await gmail.users.messages.list({ userId: 'me', q: 'in:inbox has:attachment', maxResults: span });
      const withFiles = new Set(((r && r.data && r.data.messages) || []).map(m => m.id));
      page.rows = page.rows.map(e => (e.has_attachment === withFiles.has(e.id) ? e : { ...e, has_attachment: withFiles.has(e.id) }));
    } catch (err) { if (stopsTheList(err)) throw err; /* keep the Content-Type guess */ }
  }
  return page;
}

/** The mailbox's address and current history id (where an incremental sync starts). Remembers the address. */
async function getProfileInfo(gmail) {
  const res = await gmail.users.getProfile({ userId: 'me' });
  const d = (res && res.data) || {};
  const email = String(d.emailAddress || '').toLowerCase() || null;
  noteAccount(email);
  return { email, historyId: d.historyId ? String(d.historyId) : null, messagesTotal: d.messagesTotal };
}

/**
 * EMAIL-P3: what changed in the mailbox since startHistoryId (users.history.list).
 * -> { historyId, records, added: [ids that arrived in the inbox], touched: Set(ids changed in any way), tooMany }
 * An expired or unknown start id throws an error with code 'HISTORY_EXPIRED' (the caller lists in full).
 */
async function listHistory(gmail, startHistoryId, { maxPages = 5 } = {}) {
  let pageToken = null, historyId = null, records = 0;
  const added = new Set(), touched = new Set();
  for (let i = 0; i < maxPages; i++) {
    let res;
    try {
      res = await gmail.users.history.list({ userId: 'me', startHistoryId: String(startHistoryId), maxResults: 500, ...(pageToken ? { pageToken } : {}) });
    } catch (err) {
      const status = err && (err.status || err.code || (err.response && err.response.status));
      if (status === 404 || status === 400) { const e = new Error('Gmail history is no longer available'); e.code = 'HISTORY_EXPIRED'; throw e; }
      throw err;
    }
    const d = (res && res.data) || {};
    if (d.historyId) historyId = String(d.historyId);
    for (const h of d.history || []) {
      records++;
      for (const m of h.messagesAdded || []) {
        const msg = m && m.message;
        if (!msg || !msg.id) continue;
        touched.add(msg.id);
        if ((msg.labelIds || []).includes('INBOX')) added.add(msg.id);
      }
      for (const k of ['messagesDeleted', 'labelsAdded', 'labelsRemoved']) {
        for (const m of h[k] || []) if (m && m.message && m.message.id) touched.add(m.message.id);
      }
      for (const m of h.messages || []) if (m && m.id) touched.add(m.id);
    }
    pageToken = d.nextPageToken || null;
    if (!pageToken) return { historyId, records, added: [...added], touched, tooMany: false };
  }
  return { historyId, records, added: [...added], touched, tooMany: true };
}

/**
 * BUG-EM1: one whole message: text, HTML (inline cid: images turned into data: URLs),
 * and the attachment list. Content is untrusted; the renderer shows HTML in a sandboxed frame.
 */
async function getEmail(keychain, id, opts = {}) {
  const gmail = opts.gmail || await requireGmail(keychain);
  return call(() => readEmail(gmail, id));
}

async function readEmail(gmail, id) {
  const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });

  const headers = data.payload?.headers || [];
  const parts = flattenParts(data.payload);
  const texts = [], htmls = [], attachments = [], inline = [];
  for (const p of parts) {
    const disp = (header(p.headers || [], 'Content-Disposition') || '').toLowerCase();
    const cid = (header(p.headers || [], 'Content-ID') || '').replace(/[<>]/g, '');
    const isFile = !!p.filename || disp.startsWith('attachment');
    if (!isFile && p.mimeType === 'text/plain' && p.body?.data) texts.push(b64(p.body.data));
    else if (!isFile && p.mimeType === 'text/html' && p.body?.data) htmls.push(b64(p.body.data));
    else if (p.body?.attachmentId || p.body?.data) {
      const item = {
        attachmentId: p.body.attachmentId || null,
        partId:       p.partId,
        filename:     p.filename || (cid ? cid : 'attachment'),
        mimeType:     p.mimeType || 'application/octet-stream',
        size:         p.body.size || 0,
      };
      if (cid && item.mimeType.startsWith('image/') && !disp.startsWith('attachment')) inline.push({ cid, part: p, item });
      else attachments.push(item);
    }
  }

  let html = htmls.join('\n');
  // Inline images referenced as cid: in the HTML (logos, signatures, pasted screenshots)
  if (html && inline.length) {
    await Promise.all(inline.map(async ({ cid, part, item }) => {
      if (!html.includes('cid:' + cid)) { attachments.push(item); return; }
      try {
        let raw = part.body.data;
        if (!raw && part.body.attachmentId && (part.body.size || 0) < 3 * 1024 * 1024) {
          const r = await gmail.users.messages.attachments.get({ userId: 'me', messageId: id, id: part.body.attachmentId });
          raw = r.data.data;
        }
        if (raw) html = html.split('cid:' + cid).join(`data:${item.mimeType};base64,${toStdB64(raw)}`);
      } catch (_) { attachments.push(item); }
    }));
  } else {
    inline.forEach(x => attachments.push(x.item));
  }

  const from = parseFrom(header(headers, 'From'));
  return {
    id,
    threadId:    data.threadId,
    subject:     header(headers, 'Subject') || '(no subject)',
    from_name:   from.name || from.email || 'Unknown',
    from_email:  from.email,
    to:          header(headers, 'To'),
    cc:          header(headers, 'Cc'),
    // EMAIL-REPLY: threading headers (RFC 5322 ids, not Gmail ids) and where a reply goes
    message_id:  header(headers, 'Message-ID'),
    references:  header(headers, 'References'),
    reply_to:    header(headers, 'Reply-To'),
    received_at: toIso(header(headers, 'Date'), data.internalDate),
    text:        texts.join('\n\n'),
    html,
    snippet:     decodeEntities(data.snippet || ''),
    attachments,
  };
}

/** Raw bytes of one attachment (Buffer). opts.gmail: a client for tests. */
async function getAttachment(keychain, messageId, attachmentId, partId, opts = {}) {
  const gmail = opts.gmail || await requireGmail(keychain);
  return call(async () => {
    if (attachmentId) {
      const r = await gmail.users.messages.attachments.get({ userId: 'me', messageId, id: attachmentId });
      return Buffer.from(toStdB64(r.data.data || ''), 'base64');
    }
    // Small parts carry their data inline
    const { data } = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
    const p = flattenParts(data.payload).find(x => x.partId === partId);
    if (!p?.body?.data) throw Object.assign(new Error('That attachment is no longer in the email.'), { gmailCode: 'NOT_FOUND', code: 'NOT_FOUND' });
    return Buffer.from(toStdB64(p.body.data), 'base64');
  });
}

function flattenParts(payload, out = []) {
  if (!payload) return out;
  if (payload.parts && payload.parts.length) payload.parts.forEach(p => flattenParts(p, out));
  else out.push(payload);
  return out;
}
function header(headers, name) {
  const h = headers.find(x => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}
function parseFrom(fromHeader) {
  const m = (fromHeader || '').match(/<([^>]+)>/);
  const email = m ? m[1] : (fromHeader || '');
  const name = m ? fromHeader.replace(/<[^>]+>/, '').trim().replace(/^"|"$/g, '') : '';
  return { name: name || email, email };
}
function toIso(dateHeader, internalDate) {
  try { if (internalDate) return new Date(Number(internalDate)).toISOString(); } catch (_) {}
  try { return dateHeader ? new Date(dateHeader).toISOString() : null; } catch (_) { return null; }
}
function toStdB64(s) { return String(s).replace(/-/g, '+').replace(/_/g, '/'); }
function b64(s) { return Buffer.from(toStdB64(s), 'base64').toString('utf-8'); }
function decodeEntities(s) {
  return s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/**
 * Plain text body from a Gmail MIME payload (kept for callers that classify by body).
 */
function extractBody(payload) {
  const parts = flattenParts(payload);
  const t = parts.find(p => p.mimeType === 'text/plain' && p.body?.data && !p.filename);
  return t ? b64(t.body.data).replace(/\s+/g, ' ').trim().slice(0, 2000) : '';
}

// ── EMAIL-REPLY: send one plain-text reply in the same thread ────────────────

const oneLine = (v) => String(v || '').replace(/[\r\n]+/g, ' ').trim();   // header injection guard
const ASCII = /^[\x20-\x7e]*$/;

/** "Re: <subject>" once; RFC 2047 encoded word when the subject is not plain ASCII (Bangla). */
function replySubject(subject) {
  const s = oneLine(subject) || '(no subject)';
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}
function encodeHeader(v) {
  const s = oneLine(v);
  return ASCII.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf-8').toString('base64')}?=`;
}
// A display name in Bangla is encoded; the <address> part stays as it is.
function encodeAddress(addr) {
  const m = /^(.*?)\s*<([^>]+)>$/.exec(addr);
  if (!m || !m[1]) return addr;
  const name = m[1].replace(/^"|"$/g, '');
  return ASCII.test(name) ? `"${name.replace(/"/g, '')}" <${m[2]}>` : `${encodeHeader(name)} <${m[2]}>`;
}

/**
 * The RFC 822 message for a reply: UTF-8 plain text, base64 body (Bangla safe), threading headers.
 * Returns the raw string (CRLF line ends); sendReply base64url-encodes it for Gmail.
 */
function buildReplyRaw({ to, subject, body, inReplyTo, references }) {
  const dest = oneLine(to);
  if (!dest) throw new Error('No recipient for the reply.');
  const parent = oneLine(inReplyTo);
  const refs = [...new Set([...oneLine(references).split(/\s+/), parent].filter(Boolean))].join(' ');
  const text = String(body || '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
  const b64body = (Buffer.from(text, 'utf-8').toString('base64').match(/.{1,76}/g) || []).join('\r\n');
  const lines = [
    `To: ${encodeAddress(dest)}`,
    `Subject: ${encodeHeader(replySubject(subject))}`,
    ...(parent ? [`In-Reply-To: ${parent}`] : []),
    ...(refs ? [`References: ${refs}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  return lines.join('\r\n') + '\r\n\r\n' + b64body + '\r\n';
}
function toBase64Url(s) {
  return Buffer.from(s, 'utf-8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Send a reply with users.messages.send. Only called after the teacher approved the draft
 * (email-draft.js sendPending). opts.gmail: a client for tests; the real one needs gmail.send.
 */
async function sendReply(keychain, { threadId, inReplyToMessageId, references, to, subject, body }, opts = {}) {
  let gmail = opts.gmail;
  if (!gmail) {
    const auth = await getAuthClient(keychain);
    if (!auth) throw new Error('Gmail not connected');
    gmail = google.gmail({ version: 'v1', auth });
  }
  const raw = toBase64Url(buildReplyRaw({ to, subject, body, inReplyTo: inReplyToMessageId, references }));
  const requestBody = threadId ? { raw, threadId } : { raw };
  const res = await gmail.users.messages.send({ userId: 'me', requestBody });
  return { id: res && res.data ? res.data.id : null, threadId: res && res.data ? res.data.threadId : threadId || null };
}

// ── EMAIL-MEMORY: full messages for the local memory ──────────────────────────
// These take a gmail client (google.gmail(...) or a test fake with the same
// users.messages.list/get shape) so they can be tested without Gmail.

const MEMORY_BODY_CAP = 20000;   // characters of body text kept per message
// (getGmailClient, the real client for the connected account, is defined with the shared sign-in above)

/** One page of message ids for a Gmail search. -> { ids, nextPageToken } */
async function listMessageIds(gmail, { q = '', pageToken, max = 50 } = {}) {
  const res = await gmail.users.messages.list({ userId: 'me', q, maxResults: max, ...(pageToken ? { pageToken } : {}) });
  const d = (res && res.data) || {};
  return { ids: (d.messages || []).map(m => m.id).filter(Boolean), nextPageToken: d.nextPageToken || null };
}

/** One page of SENT mail ids (q 'in:sent'), optionally only the last `days` days. */
function listSent(gmail, { days, pageToken, max = 50 } = {}) {
  return listMessageIds(gmail, { q: 'in:sent' + (days ? ` newer_than:${Math.ceil(days)}d` : ''), pageToken, max });
}

function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

/** A format=full Gmail message -> the record email-memory stores. */
function toMemoryRecord(data) {
  const headers = data.payload?.headers || [];
  const parts = flattenParts(data.payload);
  const texts = [], htmls = [], attachmentNames = [];
  for (const p of parts) {
    const disp = (header(p.headers || [], 'Content-Disposition') || '').toLowerCase();
    if (p.filename || disp.startsWith('attachment')) { if (p.filename) attachmentNames.push(p.filename); continue; }
    if (p.mimeType === 'text/plain' && p.body?.data) texts.push(b64(p.body.data));
    else if (p.mimeType === 'text/html' && p.body?.data) htmls.push(b64(p.body.data));
  }
  const text = (texts.length ? texts.join('\n\n') : htmlToText(htmls.join('\n'))).slice(0, MEMORY_BODY_CAP);
  const from = parseFrom(header(headers, 'From'));
  const labels = data.labelIds || [];
  return {
    id:          data.id,
    threadId:    data.threadId || null,
    direction:   labels.includes('SENT') ? 'out' : 'in',   // self-sent mail (SENT + INBOX) counts as sent
    from_name:   from.name || from.email || '',
    from_email:  String(from.email || '').toLowerCase(),
    to:          [header(headers, 'To'), header(headers, 'Cc')].filter(Boolean).join(', '),
    subject:     header(headers, 'Subject') || '(no subject)',
    date:        toIso(header(headers, 'Date'), data.internalDate),
    labels,
    snippet:     decodeEntities(data.snippet || ''),
    text,
    attachmentNames,
  };
}

/**
 * Full messages for ids, a few at a time (Gmail quota: messages.get = 5 units; 5 in flight with a
 * pause between batches stays far below the per-user limit). Failed ids are skipped, never thrown.
 */
async function fetchFullMessages(gmail, ids, { concurrency = 5, delayMs = 200 } = {}) {
  const out = [];
  for (let i = 0; i < ids.length; i += concurrency) {
    const batch = ids.slice(i, i + concurrency);
    const got = await Promise.all(batch.map(async (id) => {
      try {
        const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
        return data ? toMemoryRecord({ id, ...data }) : null;
      } catch (_) { return null; }
    }));
    out.push(...got.filter(Boolean));
    if (delayMs && i + concurrency < ids.length) await new Promise(r => setTimeout(r, delayMs));
  }
  return out;
}

/**
 * EMAIL-CAT: plain body text (capped) of a few messages, for categorising. -> Map id -> text.
 * Uses the same throttled full fetch as email memory; failed ids are simply missing.
 */
async function fetchBodyTexts(keychain, ids, cap = 1500) {
  const out = new Map();
  if (!Array.isArray(ids) || !ids.length) return out;
  const gmail = await getGmailClient(keychain);
  if (!gmail) return out;
  const recs = await fetchFullMessages(gmail, ids, { concurrency: 5, delayMs: 100 });
  for (const r of recs) {
    const text = String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, cap);
    if (text) out.set(r.id, text);
  }
  return out;
}

/**
 * Sign out (EMAIL-P2, audit D15): the permission is revoked at Google (revoking the refresh token ends
 * every token of this sign-in), then the saved tokens are wiped and the shared client forgotten. Offline,
 * the sign-in is still removed from this PC and the result says Google could not be told.
 * -> { revoked, message }
 */
async function signOut(keychain) {
  const refresh = await keyOf(keychain, 'gmail_refresh');
  let revoked = false, message = null;
  if (refresh) {
    try {
      const { clientId, clientSecret } = await getOAuthCredentials(keychain);
      await newOAuthClient(clientId, clientSecret).revokeToken(refresh);
      revoked = true;
    } catch (err) {
      const c = classifyGmailError(err);
      // Google answers 400 invalid_token for a sign-in that already ended: nothing left to revoke
      if (c.code === 'AUTH_EXPIRED' || /invalid_token/i.test(errorFacts(err).text)) revoked = true;
      else message = 'Signed out on this PC. Google could not be reached to remove FacultyMind\'s permission; you can remove it at myaccount.google.com/permissions.';
    }
  } else revoked = true;
  for (const k of ['gmail_refresh', 'gmail_access', 'gmail_access_expiry', 'gmail_scopes']) {
    try { await keychain.setKey(k, ''); } catch (_) {}
  }
  resetAuthClient();
  return { revoked, message };
}

module.exports = {
  authenticate,
  fetchEmails,
  fetchBodyTexts,
  listInbox, listHistory, getProfileInfo,   // EMAIL-P3: incremental sync
  searchEmails,
  getEmail,
  getAttachment,
  extractBody,
  fetchProfile,
  getAuthClient,
  signOut,
  // EMAIL-P2: one sign-in client, errors by kind, the connected account
  classifyGmailError, gmailError, resetAuthClient, getAccount, canSend, REQUEST_TIMEOUT_MS, SCOPES,
  sendReply,        // EMAIL-REPLY
  buildReplyRaw,
  replySubject,
  // EMAIL-MEMORY
  getGmailClient, listMessageIds, listSent, fetchFullMessages, toMemoryRecord, htmlToText,
};
