'use strict';
// EMAIL-P2: a Gmail connection that fails clearly. The real IPC handlers (main.js booted on the fake
// Electron), the real email-backend and email monitor; Google sign-in (OAuth2 client) and Gmail are
// fakes, so nothing here reaches Google. Every address and message is invented.

const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { EventEmitter } = require('events');
const { fakeMailbox, errors } = require('../helpers/fake-gmail');

const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };

const { google } = require(path.join(h.ROOT, 'node_modules', 'googleapis'));
const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const SEND = 'https://www.googleapis.com/auth/gmail.send';

// ── a fake Google sign-in client with the google-auth-library OAuth2Client surface the backend uses ──
const auth = { refreshes: 0, revoked: [], uses: [], exchanges: [], clients: [], scope: `${READ} ${SEND}`, dead: false, exchangeFails: false, revokeFails: null };
class FakeOAuth2 extends EventEmitter {
  constructor(opts = {}) { super(); this.opts = typeof opts === 'object' ? opts : { clientId: opts }; this.credentials = {}; auth.clients.push(this); }
  setCredentials(c) { this.credentials = { ...c }; }
  async generateCodeVerifierAsync() { return { codeVerifier: 'verifier-0123456789', codeChallenge: 'challenge-abcdef' }; }
  generateAuthUrl(o) {
    const u = new URL('https://accounts.example.invalid/o/oauth2/v2/auth');
    const all = { ...o, client_id: this.opts.clientId, redirect_uri: this.opts.redirectUri, response_type: 'code' };
    for (const [k, v] of Object.entries(all)) if (v !== undefined) u.searchParams.set(k, Array.isArray(v) ? v.join(' ') : String(v));
    return u.href;
  }
  async getToken({ code, codeVerifier }) {
    auth.exchanges.push({ code, codeVerifier, redirectUri: this.opts.redirectUri });
    if (auth.exchangeFails) throw errors.invalidGrant();
    const tokens = { access_token: 'acc-signin', refresh_token: 'refresh-1', expiry_date: Date.now() + 3600e3, scope: auth.scope, token_type: 'Bearer' };
    this.emit('tokens', tokens);
    return { tokens };
  }
  async getAccessToken() {
    if (auth.dead) throw errors.invalidGrant();
    const c = this.credentials;
    if (!c.access_token || !c.expiry_date || c.expiry_date <= Date.now() + 60e3) {
      auth.refreshes++;
      const t = { access_token: 'acc-' + auth.refreshes, expiry_date: Date.now() + 3600e3, scope: auth.scope, token_type: 'Bearer' };
      this.credentials = { ...c, ...t };
      this.emit('tokens', t);
    }
    return { token: this.credentials.access_token };
  }
  async revokeToken(token) { if (auth.revokeFails) throw auth.revokeFails(); auth.revoked.push(token); return { data: {} }; }
}

// Gmail: every call first asks the shared sign-in client for a token, as googleapis does
let box = fakeMailbox({ address: 'teacher@example.edu' });
const gmailOpts = [];
function wrap(a) {
  const w = (fn) => async (...args) => { const { token } = await a.getAccessToken(); auth.uses.push(token); return fn(...args); };
  const g = box.gmail.users;
  return { users: {
    getProfile: w(g.getProfile),
    messages: { list: w(g.messages.list), get: w(g.messages.get), attachments: { get: w(g.messages.attachments.get) } },
    history: { list: w(g.history.list) },
  } };
}

const pushes = (ch) => h.sentToRenderer.filter(m => m.channel === ch);
const waitFor = async (fn, ms = 3000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 5)); } };
const get = (url) => new Promise((resolve, reject) => http.get(url, (res) => { let body = ''; res.on('data', d => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, body })); }).on('error', reject));
const key = (name) => h.keyStore.get(`facultymind_${name}|${name}`) ?? null;
const setKeyRaw = (name, v) => h.keyStore.set(`facultymind_${name}|${name}`, v);

let backend, notif, focus;
const servers = [];

before(async () => {
  google.auth.OAuth2 = FakeOAuth2;
  google.gmail = (opts) => { gmailOpts.push(opts); return wrap(opts.auth); };
  const realCreate = http.createServer;
  http.createServer = function (...a) { const s = realCreate.apply(this, a); servers.push(s); return s; };
  await h.bootMain();
  await h.invoke('keys:save', { service: 'google_client_id', key: 'cid-test.apps.example' });
  await h.invoke('keys:save', { service: 'google_client_secret', key: 'secret-test' });
  h.src('modules/ai/model-router').setActiveModel('claude');   // no key saved: background AI categorising stays off
  backend = h.src('modules/email/email-backend');
  notif = h.src('modules/email/notifications');
  focus = h.src('modules/email/email-focus');
  for (let i = 0; i < 5; i++) box.deliver({ id: 'inbox00' + i, subject: 'Department notice ' + i });
});

/** Run Connect Gmail through the IPC handler; answer the browser step with `callback(state, redirect)`. */
async function signIn({ scope = `${READ} ${SEND}`, answer } = {}) {
  auth.scope = scope;
  h.openedExternal.length = 0;
  const result = h.invoke('email:authenticate');
  const u = new URL(await waitFor(() => h.openedExternal.at(-1)));
  const redirect = u.searchParams.get('redirect_uri');
  const state = u.searchParams.get('state');
  const page = answer ? await answer({ redirect, state, url: u }) : await get(`${redirect}?code=good-code&state=${state}`);
  return { result: await result, page, url: u, redirect, state };
}

describe('EMAIL-P2: sign-in', () => {
  test('the listener is on 127.0.0.1 at a free port, with state and PKCE; wrong or missing state is refused', async () => {
    const before = auth.exchanges.length;
    const r = await signIn({ answer: async ({ redirect, state }) => {
      const srv = servers.at(-1);
      assert.equal(srv.address().address, '127.0.0.1', 'bound to this PC only, not every interface');
      const cb = new URL(redirect);
      assert.equal(cb.hostname, '127.0.0.1');
      assert.notEqual(cb.port, '3000');
      assert.ok(state && state.length >= 32, 'a random state');
      const wrong = await get(`${redirect}?code=stolen-code&state=${'0'.repeat(state.length)}`);
      assert.equal(wrong.status, 400);
      assert.match(wrong.body, /not from FacultyMind/);
      const missing = await get(`${redirect}?code=stolen-code`);
      assert.equal(missing.status, 400);
      assert.equal(auth.exchanges.length, before, 'no code was exchanged for a refused callback');
      return get(`${redirect}?code=good-code&state=${state}`);
    } });
    assert.equal(r.url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(r.url.searchParams.get('code_challenge'), 'challenge-abcdef');
    assert.equal(r.url.searchParams.get('access_type'), 'offline');
    assert.match(r.url.searchParams.get('scope'), /gmail\.readonly/);
    const ex = auth.exchanges.at(-1);
    assert.deepEqual([ex.code, ex.codeVerifier, ex.redirectUri], ['good-code', 'verifier-0123456789', r.redirect]);
    assert.equal(r.result.ok, true, r.result.error);
    assert.equal(r.result.canSend, true);
    assert.match(r.page.body, /Gmail connected/);
    assert.equal(key('gmail_refresh'), 'refresh-1');
    assert.ok(Number(key('gmail_access_expiry')) > Date.now(), 'the expiry is kept with the token');
  });

  test('"you can close this tab" appears only after the token exchange worked', async () => {
    auth.exchangeFails = true;
    setKeyRaw('gmail_refresh', '');
    try {
      const r = await signIn();
      assert.equal(r.result.ok, false);
      assert.doesNotMatch(r.page.body, /Gmail connected/);
      assert.match(r.page.body, /not connected/i);
      assert.equal(key('gmail_refresh'), '', 'nothing stored');
    } finally { auth.exchangeFails = false; }
  });

  test('a missing send permission is reported as exactly that; reading still works', async () => {
    const r = await signIn({ scope: READ });
    assert.equal(r.result.ok, true);
    assert.equal(r.result.canSend, false);
    assert.match(r.result.warning, /Sending was not allowed/);
    assert.match(r.page.body, /Sending was not allowed/);
    assert.equal(await backend.canSend(h.src('modules/security/keychain')), false);
  });

  test('without permission to read, the sign-in fails and says why', async () => {
    const r = await signIn({ scope: SEND });
    assert.equal(r.result.ok, false);
    assert.equal(r.result.code, 'SCOPE_MISSING');
    assert.match(r.result.error, /permission to read/);
  });
});

// EMAIL-REDIRECT (2026-12-25): the address the earlier builds used (localhost, port 3000) is tried first, so
// a Google client of the "Web application" type that has it registered keeps working; a free port is the
// fallback. The harness turns the classic address off for every other test (FM_GMAIL_CLASSIC_PORT=0); here a
// free port stands in for 3000.
describe('EMAIL-REDIRECT: the classic address first, a free port when it is taken', () => {
  const freePort = () => new Promise((resolve, reject) => {
    const s = http.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  after(() => backend.setClassicPort(0));

  test('the classic port is 3000; the tests run with it turned off', () => {
    assert.equal(backend.CLASSIC_PORT, 3000);
    assert.equal(process.env.FM_GMAIL_CLASSIC_PORT, '0');
  });

  test('port free: Google is sent back to http://localhost:<port>/oauth2callback, listened on from this PC only', async () => {
    const port = await freePort();
    backend.setClassicPort(port);
    const n = servers.length;
    const r = await signIn({ answer: async ({ redirect, state }) => {
      assert.equal(redirect, `http://localhost:${port}/oauth2callback`);
      const mine = servers.slice(n).filter(s => s.listening);
      assert.ok(mine.length === 1 || mine.length === 2, 'one listener, or two (127.0.0.1 and ::1)');
      for (const s of mine) {
        assert.ok(['127.0.0.1', '::1'].includes(s.address().address), 'this PC only, not every interface: ' + s.address().address);
        assert.equal(s.address().port, port);
      }
      // whichever way the browser reads "localhost", the listener answers; a wrong state is still refused
      if (mine.some(s => s.address().address === '::1')) {
        const wrong = await get(`http://[::1]:${port}/oauth2callback?code=stolen-code&state=${'0'.repeat(state.length)}`);
        assert.equal(wrong.status, 400);
      }
      const byName = await get(`http://localhost:${port}/oauth2callback?code=stolen-code&state=${'0'.repeat(state.length)}`);
      assert.equal(byName.status, 400, 'the name "localhost", as this PC reads it, reaches the listener');
      assert.match(byName.body, /not from FacultyMind/);
      return get(`http://127.0.0.1:${port}/oauth2callback?code=good-code&state=${state}`);
    } });
    assert.equal(r.result.ok, true, r.result.error);
    assert.match(r.page.body, /Gmail connected/);
    assert.equal(auth.exchanges.at(-1).redirectUri, `http://localhost:${port}/oauth2callback`, 'the same address in the token exchange');
    assert.equal(r.url.searchParams.get('code_challenge_method'), 'S256', 'state and PKCE as on a free port');
    await waitFor(() => servers.slice(n).every(s => !s.listening));   // the port is given back
  });

  test('a second Connect Gmail while the first still waits gets the classic address again', async () => {
    const port = await freePort();
    backend.setClassicPort(port);
    h.openedExternal.length = 0;
    const first = h.invoke('email:authenticate');
    await waitFor(() => h.openedExternal.at(-1));
    h.openedExternal.length = 0;
    const second = h.invoke('email:authenticate');
    const u2 = new URL(await waitFor(() => h.openedExternal.at(-1)));
    assert.equal(u2.searchParams.get('redirect_uri'), `http://localhost:${port}/oauth2callback`, 'the first sign-in gave the port back');
    const r1 = await first;
    assert.equal(r1.ok, false);
    assert.match(r1.error, /restarted/);
    assert.doesNotMatch(r1.error, /in use by another program/);
    await get(`http://127.0.0.1:${port}/oauth2callback?code=good-code&state=${u2.searchParams.get('state')}`);
    const r2 = await second;
    assert.equal(r2.ok, true, r2.error);
  });

  test('port taken by another program: a free port on 127.0.0.1 is used, and a sign-in that never returns says what to do', async () => {
    const port = await freePort();
    const other = http.createServer((req, res) => { res.writeHead(200); res.end('another program'); });
    await new Promise((resolve, reject) => { other.once('error', reject); other.listen(port, '127.0.0.1', resolve); });
    try {
      backend.setClassicPort(port);
      h.openedExternal.length = 0;
      const first = h.invoke('email:authenticate');
      const u1 = new URL(await waitFor(() => h.openedExternal.at(-1)));
      const cb = new URL(u1.searchParams.get('redirect_uri'));
      assert.equal(cb.hostname, '127.0.0.1');
      assert.notEqual(Number(cb.port), port);
      assert.equal(other.listening, true, 'the other program was left alone');
      // Google showed its own error page and nothing came back: the person clicks Connect Gmail again
      h.openedExternal.length = 0;
      const second = h.invoke('email:authenticate');
      const r1 = await first;
      assert.equal(r1.ok, false);
      assert.match(r1.error, /restarted/);
      assert.match(r1.error, new RegExp('Port ' + port + ' on this PC is in use by another program'));
      assert.match(r1.error, /redirect_uri_mismatch/);
      // the second sign-in completes on its free port (what a "Desktop app" client accepts)
      const u2 = new URL(await waitFor(() => h.openedExternal.at(-1)));
      await get(`${u2.searchParams.get('redirect_uri')}?code=good-code&state=${u2.searchParams.get('state')}`);
      const r2 = await second;
      assert.equal(r2.ok, true, r2.error);
    } finally { await new Promise((r) => other.close(r)); }
  });
});

describe('EMAIL-P2: one sign-in client, about 20 s per request', () => {
  test('the second call reuses the refreshed token; after a restart the saved token is used', async () => {
    await signIn();
    setKeyRaw('gmail_access', 'stale-legacy');      // saved before expiries were kept: never sent
    setKeyRaw('gmail_access_expiry', '');
    backend.resetAuthClient();
    const refreshesBefore = auth.refreshes;
    auth.uses.length = 0;
    const p = await h.invoke('email:profile');
    assert.equal(p.ok, true, p.error);
    assert.equal(auth.refreshes, refreshesBefore + 1, 'one refresh before the first call');
    const fresh = auth.uses[0];
    assert.ok(!auth.uses.includes('stale-legacy'), 'a token without a known expiry is not sent');
    assert.equal(key('gmail_access'), fresh, 'the refreshed token is saved');
    assert.ok(Number(key('gmail_access_expiry')) > Date.now(), 'with its expiry');
    const clients = auth.clients.length;
    const f = await h.invoke('email:fetch');
    assert.equal(f.ok, true, f.error);
    assert.equal(auth.refreshes, refreshesBefore + 1, 'no second refresh');
    assert.equal(auth.clients.length, clients, 'the same client');
    assert.ok(auth.uses.every(t => t === fresh), 'every call used the refreshed token');
    backend.resetAuthClient();                     // as after a restart
    const g = await h.invoke('email:get', 'inbox001');
    assert.equal(g.ok, true, g.error);
    assert.equal(auth.refreshes, refreshesBefore + 1, 'the saved token is still good: no refresh');
    assert.equal(auth.uses.at(-1), fresh);
  });

  test('Gmail and token requests time out after about 20 seconds, without retrying a dead connection', () => {
    const o = gmailOpts.at(-1);
    assert.equal(o.timeout, 20000);
    assert.equal(o.retryConfig.noResponseRetries, 0);
    assert.equal(auth.clients.at(-1).opts.transporterOptions.timeout, 20000);
  });
});

describe('EMAIL-P2: errors are told by kind', () => {
  test('invalid_grant on a poll: one status push, one DASH message, the poll stops', async () => {
    await signIn();
    await notif.syncEmails();
    assert.equal(notif.getSyncStatus().polling, true);
    h.sentToRenderer.length = 0;
    auth.dead = true;
    try {
      await notif.syncEmails();
      await notif.syncNow();                       // and once more by hand: still only one of each
      const status = pushes('email:status');
      assert.equal(status.length, 1);
      assert.equal(status[0].payload.state, 'expired');
      const dash = pushes('ai:proactive');
      assert.equal(dash.length, 1);
      assert.match(dash[0].payload.text, /sign-in has ended/);
      assert.deepEqual(dash[0].payload.buttons, [{ label: 'Open Email', action: 'nav:email' }]);
      assert.equal(notif.getSyncStatus().polling, false, 'no more failing polls every 2 minutes');
      const p = await h.invoke('email:profile');
      assert.equal(p.code, 'AUTH_EXPIRED');
      assert.match(p.error, /Reconnect/);
    } finally { auth.dead = false; }
  });

  test('a DNS failure is "offline": the last list is kept and returned, no empty push', async () => {
    await signIn();
    await notif.syncNow();
    const listed = notif.getRecentEmails().map(e => e.id);
    assert.ok(listed.length >= 5);
    h.sentToRenderer.length = 0;
    box.failAll(errors.dns);
    try {
      const f = await h.invoke('email:fetch');
      assert.equal(f.ok, false);
      assert.equal(f.code, 'OFFLINE');
      assert.deepEqual(f.data.map(e => e.id), listed, 'the screen gets the last list back');
      const p = await h.invoke('email:profile');
      assert.equal(p.code, 'OFFLINE', 'offline is not "not connected" (audit D10)');
      assert.equal(p.data.length, listed.length);
      assert.deepEqual(pushes('email:status').map(s => s.payload.state), ['offline']);
      assert.equal(pushes('email:inbox-update').length, 0);
      assert.deepEqual(notif.getRecentEmails().map(e => e.id), listed);
      assert.equal(notif.getSyncStatus().polling, true, 'offline keeps polling');
    } finally { box.failAll(null); }
    await notif.syncNow();
    assert.deepEqual(pushes('email:status').map(s => s.payload.state), ['offline', 'ok']);
  });

  test('a 403 for a missing scope is reported as a missing permission', async () => {
    await signIn();
    box.failAll(errors.scope);
    try {
      const p = await h.invoke('email:profile');
      assert.equal(p.ok, false);
      assert.equal(p.code, 'SCOPE_MISSING');
      assert.match(p.error, /permission to read your Gmail/);
      const g = await h.invoke('email:get', 'inbox002');
      assert.equal(g.code, 'SCOPE_MISSING');
    } finally { box.failAll(null); }
  });

  test('a message deleted in Gmail and a rate limit are named as such', async () => {
    await signIn();
    const g = await h.invoke('email:get', 'deleted000');
    assert.equal(g.code, 'NOT_FOUND');
    box.failAll(errors.rate);
    try {
      const f = await h.invoke('email:fetch');
      assert.equal(f.code, 'RATE_LIMIT');
    } finally { box.failAll(null); }
  });
});

describe('EMAIL-P7: Load more through email:fetch', () => {
  test('{ more: true } adds the next older page; the answer says whether more exists', async () => {
    await signIn();
    for (let i = 0; i < 25; i++) box.deliver({ id: 'bulk' + String(i).padStart(4, '0'), subject: 'Circular ' + i });
    const first = await h.invoke('email:fetch');
    assert.equal(first.ok, true, first.error);
    assert.equal(first.data.length, 20);
    assert.equal(first.more, true);
    const next = await h.invoke('email:fetch', { more: true });
    assert.equal(next.ok, true, next.error);
    assert.equal(next.data.length, 30);
    assert.equal(next.more, false);
  });
});

describe('EMAIL-P2: sign-out', () => {
  test('revokes at Google, makes a cached message unavailable, clears the state and stops the poll', async () => {
    await signIn();
    await notif.syncNow();
    const g = await h.invoke('email:get', 'inbox003');
    assert.equal(g.ok, true);
    assert.ok(focus.get(), 'opened email is "it"');
    const getsBefore = box.calls.get.length;
    h.sentToRenderer.length = 0;
    const out = await h.invoke('email:signout');
    assert.equal(out.ok, true);
    assert.equal(out.revoked, true);
    assert.ok(auth.revoked.includes('refresh-1'), 'the permission is revoked at Google');
    const again = await h.invoke('email:get', 'inbox003');
    assert.equal(again.ok, false, 'the cached copy is gone (audit D15)');
    assert.equal(again.code, 'NOT_CONNECTED');
    assert.equal(box.calls.get.length, getsBefore, 'and Gmail was not asked');
    assert.equal((await h.invoke('email:summarize', 'inbox003')).ok, false);
    assert.deepEqual(notif.getRecentEmails(), []);
    assert.equal(notif.getSyncStatus().polling, false);
    assert.equal(focus.get(), null);
    for (const k of ['gmail_refresh', 'gmail_access', 'gmail_access_expiry']) assert.equal(key(k), '', k);
    assert.equal(pushes('email:status').at(-1).payload.state, 'signed-out');
  });

  test('offline: still signed out on this PC, and it says Google was not told', async () => {
    await signIn();
    auth.revokeFails = errors.dns;
    try {
      const out = await h.invoke('email:signout');
      assert.equal(out.ok, true);
      assert.equal(out.revoked, false);
      assert.match(out.warning, /could not be reached/);
      assert.equal(key('gmail_refresh'), '');
    } finally { auth.revokeFails = null; }
  });
});

describe('EMAIL-P2: email memory belongs to one account', () => {
  test('a second account neither adds to nor reads the first one\'s memory', async () => {
    const mem = h.src('modules/email/email-memory');
    const { db } = h.freshDb();
    mem.setEnabled(db, true);
    await signIn();                                         // teacher@example.edu
    await h.invoke('email:profile');
    const first = await mem.syncMemory(db, box.gmail, { delayMs: 0 });
    assert.ok(first.saved > 0);
    assert.equal(mem.stats(db).account, 'teacher@example.edu', 'keyed by the address');
    const count = mem.stats(db).total;

    box = fakeMailbox({ address: 'second.account@example.edu' });
    box.deliver({ id: 'other0001', subject: 'Another mailbox' });
    await h.invoke('email:signout');
    await signIn();
    assert.equal((await h.invoke('email:profile')).profile.email, 'second.account@example.edu');
    const second = await mem.syncMemory(db, box.gmail, { delayMs: 0 });
    assert.equal(second.skipped, 'other account');
    assert.equal(mem.stats(db).total, count, 'nothing of the second mailbox was added');
    const a = await mem.answerAsk(db, 'show emails about the department notice');
    assert.match(a.text, /belongs to another Gmail account \(teacher@example\.edu\)/);
    assert.doesNotMatch(a.text, /Department notice/);
    assert.throws(() => mem.exportMarkdown(db, path.join(h.tmpRoot, 'nope.md')), /belongs to teacher@example\.edu/);
    const d = await mem.answerAsk(db, 'yes, delete my email memory');
    assert.match(d.text, /deleted/, 'deleting the other account\'s memory is allowed');
    const third = await mem.syncMemory(db, box.gmail, { delayMs: 0 });
    assert.equal(third.skipped, undefined);
    assert.equal(mem.stats(db).account, 'second.account@example.edu', 'a fresh memory belongs to the account now connected');
  });
});
