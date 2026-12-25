'use strict';
// OFFLINE-1 (GitHub issue #6; SHELL-P5, 2026-12-25): a typed chat ask with Wi-Fi off waited 45 to 90 seconds
// for the cloud call to give up and then showed an error. The model router now asks a quick "is the internet
// reachable" check first (main.js installs it): offline, the local model answers at once when it is running,
// and when it is not, one plain sentence comes back at once. No network is touched here: the cloud SDK and
// Ollama are stand-ins, and the check is a function the test sets.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const http = require('http');
const { EventEmitter } = require('events');

const cloud = [];          // every request that would have gone to a cloud model
const local = [];          // every request to the local model
let ollamaUp = false;

const prevLoad = Module._load;
Module._load = function (request) {
  if (request === '@anthropic-ai/sdk') return class { constructor() { this.messages = { create: async (p) => { cloud.push(p); return { content: [{ text: 'from the cloud' }], usage: {} }; } }; } };
  return prevLoad.apply(this, arguments);
};
const realGet = http.get, realRequest = http.request;
http.get = function (url, opts, cb) {
  if (!String(url).includes('11434')) return realGet.apply(this, arguments);
  const req = new EventEmitter(); req.destroy = () => {};
  setImmediate(() => { if (ollamaUp) { const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('end'); } else req.emit('error', new Error('ECONNREFUSED')); });
  return req;
};
http.request = function (opts, cb) {
  if (!(opts && opts.port === 11434)) return realRequest.apply(this, arguments);
  const req = new EventEmitter(); let body = '';
  req.write = (b) => { body += b; }; req.destroy = () => {}; req.setTimeout = () => {};
  req.end = () => setImmediate(() => {
    if (!ollamaUp) return req.emit('error', new Error('ECONNREFUSED'));
    local.push(body);
    const res = new EventEmitter(); res.statusCode = 200;
    cb(res); res.emit('data', JSON.stringify({ message: { content: 'from this PC' } })); res.emit('end');
  });
  return req;
};
after(() => { Module._load = prevLoad; http.get = realGet; http.request = realRequest; });

const router = h.src('modules/ai/model-router');
const ask = (opts = {}) => router.send('What is a pivot table?', {}, { model: 'claude', apiKey: 'test-key-claude', systemPrompt: 'Answer briefly.', ...opts });

// A cloud call is refused unless the student list can be read (the privacy guard fails closed): the seeded demo database.
const guard = h.src('modules/security/pii-guard');
let db = null;
before(() => { ({ db } = h.freshDb()); guard.setDbSource(() => db); });
after(() => { guard.setDbSource(null); if (db) db.close(); });

beforeEach(() => { cloud.length = 0; local.length = 0; ollamaUp = false; router.resetOllamaCheck(); router.setOnlineCheck(null); });

describe('OFFLINE-1: a cloud ask with no internet', () => {
  test('no check installed (tests, tools): the router behaves as it always did', async () => {
    const r = await ask();
    assert.equal(r.text, 'from the cloud'); assert.equal(cloud.length, 1);
  });

  test('online: the cloud model answers; the check was asked once', async () => {
    let asked = 0;
    router.setOnlineCheck(async () => { asked++; return true; });
    const r = await ask();
    assert.equal(r.text, 'from the cloud'); assert.equal(asked, 1); assert.equal(r.fallback, undefined);
  });

  test('offline, local model running: it answers at once, the reply says so, nothing is sent to the cloud', async () => {
    router.setOnlineCheck(async () => false);
    ollamaUp = true; router.resetOllamaCheck();
    const t0 = Date.now();
    const r = await ask();
    assert.equal(r.text, 'from this PC'); assert.equal(r.fallback, 'offline');
    assert.equal(cloud.length, 0); assert.equal(local.length, 1);
    assert.ok(Date.now() - t0 < 2000, 'no waiting on a cloud call');
  });

  test('offline, no local model: one plain sentence at once, nothing sent anywhere', async () => {
    router.setOnlineCheck(async () => false);
    const t0 = Date.now();
    await assert.rejects(ask(), (e) => e.code === 'OFFLINE' && /internet is not reachable/.test(e.message) && /local AI/.test(e.message) && !/ECONN|ENOTFOUND|timeout/i.test(e.message));
    assert.equal(cloud.length, 0); assert.equal(local.length, 0);
    assert.ok(Date.now() - t0 < 2000);
  });

  test('offline with a picture: not handed to the local model (it may not see pictures); the plain sentence', async () => {
    router.setOnlineCheck(async () => false);
    ollamaUp = true; router.resetOllamaCheck();
    await assert.rejects(ask({ imageBase64: 'AAAA' }), (e) => e.code === 'OFFLINE');
    assert.equal(local.length, 0); assert.equal(cloud.length, 0);
  });

  test('the local model as the chosen model, and student-data asks, never wait on the check', async () => {
    let asked = 0;
    router.setOnlineCheck(async () => { asked++; return false; });
    ollamaUp = true; router.resetOllamaCheck();
    assert.equal((await router.send('hello', {}, { model: 'ollama', systemPrompt: 's' })).text, 'from this PC');
    assert.equal((await ask({ localOnly: true })).text, 'from this PC');
    assert.equal(asked, 0);
  });

  test('a check that throws is treated as "online": the app never gets worse because of it', async () => {
    router.setOnlineCheck(async () => { throw new Error('probe broke'); });
    assert.equal((await ask()).text, 'from the cloud');
  });

  test('main.js installs the real check, and not under the test harness', () => {
    const main = fs.readFileSync(path.join(h.ROOT, 'src', 'main', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(main, /if \(process\.env\.FM_NO_ONLINE_CHECK !== '1'\) \{[\s\S]{0,400}aiRouter\.setOnlineCheck\(createOnlineCheck\(/);
    assert.equal(process.env.FM_NO_ONLINE_CHECK, '1');
  });
});
