'use strict';
/**
 * fake-gmail.js — an in-memory mailbox with the googleapis Gmail client shape (users.getProfile,
 * users.messages.list/get/attachments.get, users.history.list), for testing email-backend and the
 * email monitor without Gmail. Every message in it is invented.
 *
 *   const box = fakeMailbox({ address: 'teacher@example.edu' });
 *   box.deliver({ id: 'm1', from: 'Dean <dean@example.edu>', subject: 'Meeting' });
 *   box.archive('m1');
 *   google.gmail = () => box.gmail;   // in a test: the real backend now talks to this box
 */

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function httpError(status, message, extra = {}) {
  const e = new Error(message);
  e.status = status;
  e.code = status;
  e.response = { status, data: { error: { code: status, message, ...extra } } };
  return e;
}

function fakeMailbox({ address = 'teacher@example.edu', start = Date.parse('2026-12-20T08:00:00Z') } = {}) {
  let historyId = 1000;
  let oldestHistory = 1000;
  let clock = start;
  const messages = [];            // newest last
  const history = [];             // { id, ...record }
  const failGet = new Map();      // id -> how many more gets fail (500, after gaxios gave up)
  const calls = { profile: 0, list: [], get: [], history: [], attachments: [] };
  let throwAll = null;            // () -> Error: every call fails (offline, expired sign-in, ...)
  let historyGone = false;        // history.list answers 404 (expired)

  const find = (id) => messages.find(m => m.id === id);
  const record = (r) => { historyId++; history.push({ id: String(historyId), ...r }); };
  const guard = () => { if (throwAll) throw throwAll(); };

  /** A new message arrives in the inbox. */
  function deliver(o) {
    clock += 60 * 1000;
    const m = {
      id: o.id, threadId: o.threadId || 't-' + o.id,
      internalDate: o.internalDate || clock,
      labelIds: o.labels || ['INBOX', 'UNREAD'],
      from: o.from || 'Colleague <colleague@example.edu>',
      subject: o.subject || 'Subject ' + o.id,
      snippet: o.snippet || 'Preview of ' + o.id,
      contentType: o.contentType || (o.attachment ? 'multipart/mixed; boundary=x' : 'text/plain; charset=UTF-8'),
      attachment: !!o.attachment,
      payload: o.payload || null,
    };
    messages.push(m);
    if (!o.silent) record({ messages: [{ id: m.id }], messagesAdded: [{ message: { id: m.id, threadId: m.threadId, labelIds: m.labelIds.slice() } }] });
    return m;
  }
  function relabel(id, add = [], remove = []) {
    const m = find(id);
    if (!m) return;
    m.labelIds = m.labelIds.filter(l => !remove.includes(l)).concat(add.filter(l => !m.labelIds.includes(l)));
    const r = { messages: [{ id }] };
    if (add.length) r.labelsAdded = [{ message: { id, labelIds: m.labelIds.slice() }, labelIds: add }];
    if (remove.length) r.labelsRemoved = [{ message: { id, labelIds: m.labelIds.slice() }, labelIds: remove }];
    record(r);
  }
  const archive = (id) => relabel(id, [], ['INBOX']);
  const markRead = (id) => relabel(id, [], ['UNREAD']);
  function remove(id) {
    const i = messages.findIndex(m => m.id === id);
    if (i >= 0) messages.splice(i, 1);
    record({ messages: [{ id }], messagesDeleted: [{ message: { id } }] });
  }

  function matches(m, q) {
    const s = String(q || '');
    if (/\bin:inbox\b/.test(s) && !m.labelIds.includes('INBOX')) return false;
    if (/\bhas:attachment\b/.test(s) && !m.attachment) return false;
    if (/\bin:sent\b/.test(s) && !/-in:sent/.test(s) && !m.labelIds.includes('SENT')) return false;
    return true;
  }

  function headersOf(m) {
    return [
      { name: 'From', value: m.from }, { name: 'Subject', value: m.subject },
      { name: 'Date', value: new Date(m.internalDate).toUTCString() }, { name: 'Content-Type', value: m.contentType },
      { name: 'To', value: address }, { name: 'Message-ID', value: `<${m.id}@mail.example.edu>` },
    ];
  }

  const gmail = {
    users: {
      async getProfile() {
        guard(); calls.profile++;
        return { data: { emailAddress: address, historyId: String(historyId), messagesTotal: messages.length } };
      },
      messages: {
        async list({ q, maxResults = 100, pageToken } = {}) {
          guard(); calls.list.push({ q, maxResults, pageToken });
          const hits = messages.filter(m => matches(m, q)).sort((a, b) => b.internalDate - a.internalDate);
          const at = Number(pageToken || 0);
          const page = hits.slice(at, at + maxResults);
          const next = at + maxResults < hits.length ? String(at + maxResults) : undefined;
          return { data: { messages: page.length ? page.map(m => ({ id: m.id, threadId: m.threadId })) : undefined, nextPageToken: next, resultSizeEstimate: hits.length } };
        },
        async get({ id, format } = {}) {
          guard(); calls.get.push({ id, format });
          if (failGet.get(id) > 0) { failGet.set(id, failGet.get(id) - 1); throw httpError(500, 'Backend Error'); }
          const m = find(id);
          if (!m) throw httpError(404, 'Requested entity was not found.');
          const base = { id: m.id, threadId: m.threadId, labelIds: m.labelIds.slice(), snippet: m.snippet, internalDate: String(m.internalDate), historyId: String(historyId) };
          if (format === 'metadata') return { data: { ...base, payload: { mimeType: m.contentType.split(';')[0], headers: headersOf(m) } } };
          const payload = m.payload ? JSON.parse(JSON.stringify(m.payload))
            : { mimeType: 'text/plain', headers: headersOf(m), body: { data: b64url(`Body of ${m.id}`), size: 10 } };
          if (!payload.headers || !payload.headers.length) payload.headers = headersOf(m);
          return { data: { ...base, payload } };
        },
        attachments: {
          async get({ messageId, id } = {}) {
            guard(); calls.attachments.push({ messageId, id });
            const m = find(messageId);
            const data = m && m.attachments && m.attachments[id];
            if (data === undefined) throw httpError(404, 'Requested entity was not found.');
            return { data: { data: b64url(data), size: Buffer.byteLength(data) } };
          },
        },
      },
      history: {
        async list({ startHistoryId, pageToken, maxResults = 500 } = {}) {
          guard(); calls.history.push({ startHistoryId, pageToken });
          const from = Number(startHistoryId);
          if (historyGone || from < oldestHistory) throw httpError(404, 'Requested entity was not found.');
          const recs = history.filter(r => Number(r.id) > from);
          const at = Number(pageToken || 0);
          const page = recs.slice(at, at + maxResults);
          const next = at + maxResults < recs.length ? String(at + maxResults) : undefined;
          return { data: { history: page.length ? JSON.parse(JSON.stringify(page)) : undefined, historyId: String(historyId), nextPageToken: next } };
        },
      },
    },
  };

  return {
    gmail, calls, messages, deliver, archive, markRead, remove, relabel,
    failNextGet: (id, times = 1) => failGet.set(id, times),
    failAll: (fn) => { throwAll = fn; },
    expireHistory: (on = true) => { historyGone = on; },
    forgetHistoryBefore: () => { oldestHistory = historyId; },
    resetCalls: () => { calls.profile = 0; calls.list.length = 0; calls.get.length = 0; calls.history.length = 0; calls.attachments.length = 0; },
    get historyId() { return historyId; },
  };
}

/** A keychain object (getKey/setKey) backed by a plain object; .store shows what was written. */
function keychainWith(values = {}) {
  const store = { ...values };
  return {
    store,
    async getKey(k) { return store[k] ?? null; },
    async setKey(k, v) { store[k] = v; },
  };
}

/** Errors the way google-auth-library / gaxios / node-fetch raise them. */
const errors = {
  invalidGrant: () => Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } }),
  dns: () => Object.assign(new Error('request to https://gmail.googleapis.com/gmail/v1/users/me/history failed, reason: getaddrinfo ENOTFOUND gmail.googleapis.com'), { code: 'ENOTFOUND' }),
  scope: () => httpError(403, 'Request had insufficient authentication scopes.', { status: 'PERMISSION_DENIED', errors: [{ reason: 'insufficientPermissions', message: 'Insufficient Permission' }] }),
  rate: () => httpError(429, 'User-rate limit exceeded.', { status: 'RESOURCE_EXHAUSTED', errors: [{ reason: 'rateLimitExceeded' }] }),
  timeout: () => Object.assign(new Error('The operation was aborted due to timeout'), { code: 'TimeoutError', name: 'TimeoutError' }),
  http: httpError,
};

module.exports = { fakeMailbox, keychainWith, errors, b64url, httpError };
