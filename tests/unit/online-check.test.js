'use strict';
// DASH-OFFLINE-FAST (2026-12-25): with no network a DASH ask waited ~45 s for the Claude CLI to give up before
// the local model answered. online.js finds out first (the OS flag, then a TCP probe with a hard timeout,
// cached), and the host skips straight to the local model, or to one plain line when there is none.
const h = require('../helpers/harness');
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const ROOT = h.ROOT;
const SRC = path.join(ROOT, 'src', 'dash2', 'companion', 'src');
const { createOnlineCheck, tcpProbe } = h.src('modules/ai/online');
const host = h.src('main/dash2-host');
const llmMod = require(path.join(SRC, 'llm'));
const realLocalModel = require(path.join(SRC, 'local-model'));
const { plainAskError, OFFLINE_LINE } = require(path.join(SRC, 'ask-error'));

const FM_MODEL = 'qwen2.5:3b-instruct';

describe('online.js: the check itself', () => {
  test('the OS flag saying offline answers at once, without probing', async () => {
    let probes = 0;
    const online = createOnlineCheck({ isOnline: () => false, probe: async () => { probes++; return true; } });
    assert.equal(await online(), false);
    assert.equal(probes, 0);
  });

  test('a probe that times out, fails or throws is offline; the hard timeout holds whatever the probe does', async () => {
    const hung = createOnlineCheck({ isOnline: () => true, probe: () => new Promise(() => {}), timeoutMs: 40 });
    const t0 = Date.now();
    assert.equal(await hung(), false);
    assert.ok(Date.now() - t0 < 1000, 'answered at the timeout');
    assert.equal(await createOnlineCheck({ isOnline: () => true, probe: async () => false })(), false);
    assert.equal(await createOnlineCheck({ isOnline: () => true, probe: () => { throw new Error('boom'); } })(), false);
    assert.equal(await createOnlineCheck({ isOnline: () => { throw new Error('no flag'); }, probe: async () => true })(), true, 'a broken flag leaves it to the probe');
  });

  test('a reachable answer is kept 30 s, an unreachable one 8 s, then probed again; asks meanwhile share one probe', async () => {
    let clock = 1000, probes = 0, up = true;
    const online = createOnlineCheck({ isOnline: () => true, probe: async () => { probes++; return up; }, now: () => clock });
    assert.deepEqual(await Promise.all([online(), online(), online()]), [true, true, true]);
    assert.equal(probes, 1);
    clock += 29999; assert.equal(await online(), true); assert.equal(probes, 1);
    clock += 2; up = false; assert.equal(await online(), false); assert.equal(probes, 2);
    clock += 7999; up = true; assert.equal(await online(), false, 'offline is remembered up to 8 s'); assert.equal(probes, 2);
    clock += 2; assert.equal(await online(), true, 'and not longer'); assert.equal(probes, 3);
  });

  test('the OS flag going offline forgets a reachable answer, so the way back is probed', async () => {
    let flag = true, probes = 0;
    const online = createOnlineCheck({ isOnline: () => flag, probe: async () => { probes++; return true; }, now: () => 0 });
    assert.equal(await online(), true);
    flag = false; assert.equal(await online(), false);
    flag = true; assert.equal(await online(), true);
    assert.equal(probes, 2);
  });

  test('tcpProbe: a listening port is reachable, a closed one is not; with an HTTPS proxy set, the proxy is what is probed', async () => {
    const server = net.createServer((s) => s.destroy());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
      assert.equal(await tcpProbe({ host: '127.0.0.1', port, env: {} })(2000), true);
      assert.equal(await tcpProbe({ host: 'nowhere.invalid', port: 443, env: { HTTPS_PROXY: 'http://127.0.0.1:' + port } })(2000), true);
    } finally { await new Promise((r) => server.close(r)); }
    assert.equal(await tcpProbe({ host: '127.0.0.1', port, env: {} })(2000), false);
    assert.equal(await tcpProbe({ host: '', env: {} })(2000), false);
  });
});

describe('DASH-OFFLINE-FAST: through the host', () => {
  let tmp, chats, realFetch;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-dash-online-'));
    chats = [];
    realFetch = global.fetch;
    global.fetch = async (url, init) => {
      chats.push(JSON.parse((init && init.body) || '{}').model);
      const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'local answer' } }) + '\n')); c.close(); } });
      return { ok: true, body: stream, text: async () => '' };
    };
  });
  afterEach(() => {
    global.fetch = realFetch;
    llmMod.setSourceTracker(null); llmMod.setLocalModels(null); llmMod.setShield(null);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* temp */ }
  });

  function fakeOllama(models) {
    return { ...realLocalModel, state: async () => ({ running: true, installed: true, models: models.slice() }), start: async () => true, warm: async () => true,
      pulledOnDisk: () => false, stopStarted: () => null, pull: async () => { throw new Error('tests never download'); }, install: async () => { throw new Error('tests never install'); } };
  }
  // Claude through the login; offline it would sit for ~45 s, so a call here is a failure of the check.
  function fakeClaude() {
    const calls = [];
    return { calls, status: async () => ({ cli: true, apiKey: false }), signedOutResting: () => false,
      complete: async (p) => { calls.push(p); return { text: 'claude answer' }; } };
  }
  function setup({ models, network }) {
    const claude = fakeClaude();
    const store = { getSettings: () => ({ apiKeys: {}, models: {} }), setSettings: () => {} };
    const online = createOnlineCheck({ isOnline: () => network.os, probe: async () => network.up, now: () => network.clock });
    const s = host._test.aiSources({ dataRoot: tmp, store, ai: claude, localModel: fakeOllama(models), appLocalModel: () => FM_MODEL, online, askVision: async () => false, installVision: async () => {} });
    return { s, claude };
  }

  test('offline with a local model: the local model answers at once; Claude is never called and shows as not answering', async () => {
    const network = { os: false, up: false, clock: 0 };
    const { s, claude } = setup({ models: [FM_MODEL], network });
    await s.refreshAiReady();
    const r = await s.completeWithFallback('open the vault', {});
    assert.equal(r.text, 'local answer');
    assert.equal(r.via, 'local');
    assert.equal(claude.calls.length, 0);
    assert.deepEqual(chats, [FM_MODEL]);
    const st = JSON.parse(fs.readFileSync(path.join(tmp, 'companion', 'ai-source.json'), 'utf8'));
    assert.equal(st.down['claude-code'].reason, 'unreachable');
  });

  test('offline with no other source: one plain line the person can act on', async () => {
    const network = { os: true, up: false, clock: 0 };
    const { s, claude } = setup({ models: [], network });
    await s.refreshAiReady();
    const r = await s.completeWithFallback('what is a CLO?', {});
    assert.deepEqual(r, { error: 'offline', detail: OFFLINE_LINE });
    assert.equal(claude.calls.length, 0);
    assert.equal(plainAskError('claude (desktop)', new Error(r.error + ': ' + r.detail)), OFFLINE_LINE);
    assert.match(OFFLINE_LINE, /internet is not reachable/);
    assert.match(OFFLINE_LINE, /local model in DASH Settings/);
  });

  test('the network comes back: offline is held no longer than the fail TTL, then Claude is asked again', async () => {
    const network = { os: true, up: false, clock: 0 };
    const { s, claude } = setup({ models: [FM_MODEL], network });
    await s.refreshAiReady();
    assert.equal((await s.completeWithFallback('first', {})).via, 'local');
    network.up = true; network.clock = 5000;
    assert.equal((await s.completeWithFallback('second', {})).via, 'local', 'within 8 s the offline answer stands');
    assert.equal(claude.calls.length, 0);
    network.clock = 8001;
    const r = await s.completeWithFallback('third', {});
    assert.equal(r.text, 'claude answer');
    assert.deepEqual(claude.calls, ['third']);
    const st = JSON.parse(fs.readFileSync(path.join(tmp, 'companion', 'ai-source.json'), 'utf8'));
    assert.equal(st.down['claude-code'], undefined, 'the mark is gone, not left for ai-source\'s 2 min');
  });

  test('a saved local choice never waits on the network check', async () => {
    fs.mkdirSync(path.join(tmp, 'companion'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'companion', 'ai-source.json'), JSON.stringify({ choice: 'local' }));
    let probes = 0;
    const claude = fakeClaude();
    const store = { getSettings: () => ({ apiKeys: {}, models: {} }), setSettings: () => {} };
    const online = createOnlineCheck({ isOnline: () => true, probe: async () => { probes++; return true; } });
    const s = host._test.aiSources({ dataRoot: tmp, store, ai: claude, localModel: fakeOllama([FM_MODEL]), appLocalModel: () => FM_MODEL, online });
    await s.refreshAiReady();
    assert.equal((await s.completeWithFallback('hello', {})).via, 'local');
    assert.equal(probes, 0);
    assert.equal(claude.calls.length, 0);
  });
});
