'use strict';
// DASH-W6 (Shad, 2026-12-08): DASH's offline fallback. Claude first; when Claude is signed out,
// offline or failing, FacultyMind's own local model (qwen2.5:3b by default) answers commands and
// text. A screenshot never goes to that text model: with no vision model installed, DASH asks ONCE
// whether to download one (qwen3-vl:4b), and a "no" is remembered in DASH's data folder.
// Ollama and Claude are faked: the network edge is global.fetch, the CLI is an object.
const h = require('../helpers/harness');
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src', 'dash2', 'companion', 'src');
const host = require(path.join(ROOT, 'src', 'main', 'dash2-host'));
const offline = require(path.join(SRC, 'offline-fallback'));
const llmMod = require(path.join(SRC, 'llm'));
const realLocalModel = require(path.join(SRC, 'local-model'));
const { plainAskError } = require(path.join(SRC, 'ask-error'));

const FM_MODEL = 'qwen2.5:3b-instruct';
const VISION = 'qwen3-vl:4b-instruct';
const IMG = 'data:image/png;base64,iVBORw0KGgo=';
const tick = () => new Promise((r) => setTimeout(r, 20));

let tmp, chats, realFetch;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-dash-w6-'));
  chats = [];
  realFetch = global.fetch;
  // Ollama's /api/chat: record which model got the ask and whether it carried an image.
  global.fetch = async (url, init) => {
    const body = JSON.parse((init && init.body) || '{}');
    chats.push({ url: String(url), model: body.model, images: (body.messages || []).some((m) => Array.isArray(m.images) && m.images.length) });
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'local answer' } }) + '\n')); c.close(); } });
    return { ok: true, body: stream, text: async () => '' };
  };
});
afterEach(() => {
  global.fetch = realFetch;
  llmMod.setSourceTracker(null);
  llmMod.setLocalModels(null);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* temp */ }
});

function fakeOllama(models) {
  return { ...realLocalModel, state: async () => ({ running: true, installed: true, models: models.slice() }), start: async () => true, warm: async () => true,
    pulledOnDisk: () => false, stopStarted: () => null,
    pull: async () => { throw new Error('tests never download'); }, install: async () => { throw new Error('tests never install'); } };
}
// Ollama installed but stopped; models on disk. start() brings it up with those models.
function stoppedOllama(onDisk) {
  const calls = { start: 0, warm: 0 };
  let running = false;
  const lm = { ...fakeOllama([]), calls,
    state: async () => ({ running, installed: true, models: running ? onDisk.slice() : [] }),
    start: async () => { calls.start++; running = true; return true; },
    warm: async () => { calls.warm++; return true; },
    pulledOnDisk: (tag) => onDisk.includes(tag) };
  return lm;
}
function fakeClaude({ cli = true, error = 'cli_not_logged_in' } = {}) {
  const calls = [];
  return { calls, status: async () => ({ cli, apiKey: false }), signedOutResting: () => false,
    complete: async (p, o) => { calls.push({ p, o }); return error ? { error } : { text: 'claude answer' }; } };
}
function sources({ models = [FM_MODEL], claude = fakeClaude(), settings = {}, askVision, installVision } = {}) {
  const store = { getSettings: () => ({ apiKeys: {}, models: {}, ...settings }), setSettings: () => {} };
  const asks = { n: 0 }, installs = { n: 0 };
  const s = host._test.aiSources({ dataRoot: tmp, store, ai: claude, localModel: fakeOllama(models), appLocalModel: () => FM_MODEL,
    askVision: askVision || (async () => { asks.n++; return false; }), installVision: installVision || (async () => { installs.n++; }) });
  return { s, claude, asks, installs };
}

describe('DASH-W6: the fallback uses FacultyMind\'s local model', () => {
  test("FacultyMind's model comes from model-router (Settings > Local Model), and none when local AI is off", () => {
    const router = h.src('modules/ai/model-router');
    const before = router.getOllamaModel(), on = router.isLocalEnabled();
    try {
      router.setOllamaModel('some-model:1b');
      router.setLocalEnabled(true);
      assert.equal(host._test.appLocalModel(), 'some-model:1b');
      router.setLocalEnabled(false);
      assert.equal(host._test.appLocalModel(), '');
    } finally { router.setOllamaModel(before); router.setLocalEnabled(on); }
  });

  test('Claude fails (signed out): Claude is asked first, then FacultyMind\'s qwen answers', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    const r = await s.completeWithFallback('open the vault', {});
    assert.equal(claude.calls.length, 1, 'Claude was tried first');
    assert.equal(r.text, 'local answer');
    assert.equal(r.via, 'local');
    assert.equal(r.model, FM_MODEL);
    assert.deepEqual(chats.map((c) => c.model), [FM_MODEL]);
  });

  test('no Claude login at all: the local model answers straight away; the saved choice stays empty', async () => {
    const { s, claude } = sources({ claude: fakeClaude({ cli: false, error: 'no_ai' }) });
    await s.refreshAiReady();
    const r = await s.completeWithFallback('what is a CLO?', {});
    assert.equal(claude.calls.length, 0);
    assert.equal(r.text, 'local answer');
    assert.equal(chats[0].model, FM_MODEL);
    const st = JSON.parse(fs.readFileSync(path.join(tmp, 'companion', 'ai-source.json'), 'utf8'));
    assert.equal(st.choice, null, 'Claude stays first: nothing was chosen for the person');
  });

  test('Claude answering: the local model is never asked', async () => {
    const { s } = sources({ claude: fakeClaude({ error: null }) });
    await s.refreshAiReady();
    const r = await s.completeWithFallback('hello', {});
    assert.equal(r.text, 'claude answer');
    assert.equal(chats.length, 0);
  });

  test("DASH's own Settings model still wins over FacultyMind's", async () => {
    const { s } = sources({ models: [FM_MODEL, 'llama3.2:latest'], settings: { localModel: 'llama3.2' } });
    await s.refreshAiReady();
    await s.completeWithFallback('hi', {});
    assert.equal(chats[0].model, 'llama3.2');
  });
});

describe('DASH-W6: a screenshot never goes to the text model', () => {
  test('no vision model: no Ollama call at all, and the one plain line comes back', async () => {
    const { s } = sources();
    await s.refreshAiReady();
    const r = await s.completeWithFallback('what is on my screen?', { image: IMG });
    assert.equal(chats.length, 0, 'nothing was sent to Ollama');
    assert.equal(r.error, 'no_vision');
    assert.equal(r.detail, offline.NO_VISION_LINE);
    // The guide throws code + ': ' + detail; the bubble shows the line itself.
    assert.equal(plainAskError('claude (desktop)', new Error(r.error + ': ' + r.detail)), offline.NO_VISION_LINE);
    assert.equal(offline.NO_VISION_LINE, 'Screen help needs Claude or a local vision model; you can add one in DASH Settings.');
  });

  test('a solve screenshot named by file path is a screen ask too', async () => {
    const { s } = sources();
    await s.refreshAiReady();
    const file = path.join(tmp, 'solve.jpg');
    fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const r = await s.completeWithFallback('read the image file at ' + file, { imagePath: file });
    assert.equal(chats.length, 0);
    assert.equal(r.error, 'no_vision');
  });

  test('with a vision model installed: images go to it, text stays on FacultyMind\'s model', async () => {
    const { s } = sources({ models: [FM_MODEL, VISION] });
    await s.refreshAiReady();
    await s.completeWithFallback('guide me', { image: IMG });
    await s.completeWithFallback('open the vault', {});
    assert.deepEqual(chats.map((c) => [c.model, c.images]), [[VISION, true], [FM_MODEL, false]]);
  });

  test('the local LLM itself (DASH\'s own callers) refuses an image for a text model', async () => {
    llmMod.setLocalModels(() => ({ text: FM_MODEL, vision: '' }));
    const llm = llmMod.createLocalLLM({ apiKeys: {}, models: {} });
    assert.equal(llm.model, FM_MODEL);
    await assert.rejects(llm.complete({ system: 's', turns: [{ role: 'user', text: 'x' }], imageDataUrl: IMG }), (e) => e.code === 'no_vision');
    await assert.rejects(llm.stream({ system: 's', turns: [{ role: 'user', text: 'x' }], imageDataUrl: IMG }), (e) => e.code === 'no_vision');
    assert.equal(chats.length, 0);
    assert.equal(await llm.complete({ system: 's', turns: [{ role: 'user', text: 'x' }] }), 'local answer');
    assert.equal(chats[0].model, FM_MODEL);
  });

  test('which tags count as vision models', () => {
    for (const t of ['qwen3-vl:4b-instruct', 'qwen3-vl:2b-instruct', 'qwen2.5vl:3b', 'llava:7b', 'llama3.2-vision']) assert.equal(offline.isVisionModel(t), true, t);
    for (const t of ['qwen2.5:3b-instruct', 'gemma4:e2b', 'llama3.2', '', null]) assert.equal(offline.isVisionModel(t), false, String(t));
    assert.equal(realLocalModel.MODELS.some((m) => m.tag === offline.VISION_TAG), true, 'the offered tag is one DASH Settings can download');
  });
});

describe('DASH-W6: the vision download is offered once', () => {
  const file = () => path.join(tmp, 'companion', 'vision-offer.json');

  test('"no": asked once even for two quick screen asks, remembered on disk, never asked again', async () => {
    let asked = 0;
    const offer = offline.createVisionOffer({ file: file(), ask: async () => { asked++; return false; }, install: async () => { throw new Error('no install on no'); } });
    assert.equal(offer.noVision(), offline.NO_VISION_LINE);
    assert.equal(offer.noVision(), offline.NO_VISION_LINE);
    await tick();
    assert.equal(asked, 1);
    assert.equal(JSON.parse(fs.readFileSync(file(), 'utf8')).answer, 'no');
    // After a restart (a new offer on the same file): the line, no question.
    const again = offline.createVisionOffer({ file: file(), ask: async () => { asked++; return true; }, install: async () => {} });
    assert.equal(again.noVision(), offline.NO_VISION_LINE);
    await tick();
    assert.equal(asked, 1);
    assert.equal(again.state().answer, 'no');
  });

  test('"yes": the download starts once, the answer is kept, and the next ask is not a second question', async () => {
    let asked = 0, installs = 0, finish;
    const offer = offline.createVisionOffer({ file: file(), ask: async () => { asked++; return true; }, install: () => { installs++; return new Promise((r) => { finish = r; }); } });
    offer.noVision();
    await tick();
    assert.equal(installs, 1);
    assert.equal(offer.state().installing, true);
    assert.equal(offer.noVision(), offline.DOWNLOADING_LINE);
    finish();
    await tick();
    assert.equal(offer.state().installing, false);
    assert.equal(offer.noVision(), offline.NO_VISION_LINE);
    await tick();
    assert.equal(asked, 1);
    assert.equal(JSON.parse(fs.readFileSync(file(), 'utf8')).answer, 'yes');
  });

  test('through DASH: a screen ask with no vision model asks once; "no" is kept in DASH\'s data folder', async () => {
    const { s, asks, installs } = sources();
    await s.refreshAiReady();
    await s.completeWithFallback('look at my screen', { image: IMG });
    await s.completeWithFallback('look again', { image: IMG });
    await tick();
    assert.equal(asks.n, 1);
    assert.equal(installs.n, 0);
    assert.equal(JSON.parse(fs.readFileSync(file(), 'utf8')).answer, 'no');
    // A fresh start of DASH on the same data folder: still no question; text still answers on qwen.
    const second = sources();
    await second.s.refreshAiReady();
    const r = await second.s.completeWithFallback('look', { image: IMG });
    assert.equal(r.detail, offline.NO_VISION_LINE);
    const t = await second.s.completeWithFallback('open the vault', {});
    assert.equal(t.text, 'local answer');
    await tick();
    assert.equal(second.asks.n, 0);
  });

  test('through DASH: "yes" starts the install', async () => {
    const { s, installs } = sources({ askVision: async () => true });
    await s.refreshAiReady();
    await s.completeWithFallback('look at my screen', { image: IMG });
    await tick();
    assert.equal(installs.n, 1);
  });
});

describe('DASH-W6: an Ollama this app started stops at quit, by its PID only', () => {
  const lm = realLocalModel;
  let env, deps;
  beforeEach(() => { env = process.env.LOCALAPPDATA; deps = { ...lm._test.deps }; });
  afterEach(() => { process.env.LOCALAPPDATA = env; Object.assign(lm._test.deps, deps); lm.stopStarted(); });
  // A fake ollama.exe on disk, and Ollama answering /api/tags once "serve" has been spawned.
  function fakeInstall(upFromStart) {
    const dir = path.join(tmp, 'Programs', 'Ollama');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ollama.exe'), '');
    process.env.LOCALAPPDATA = tmp;
    let up = upFromStart;
    global.fetch = async () => (up ? { ok: true, json: async () => ({ models: [] }) } : { ok: false, json: async () => ({}) });
    const spawned = [], killed = [];
    lm._test.deps.spawn = (exe, args) => { spawned.push(args.join(' ')); up = true; return { pid: 4242, unref() {} }; };
    lm._test.deps.kill = (pid) => killed.push(pid);
    return { spawned, killed };
  }

  test('started by DASH: shutdown kills exactly that PID, once', async () => {
    const f = fakeInstall(false);
    assert.equal(await lm.start(), true);
    assert.deepEqual(f.spawned, ['serve']);
    host._test.aiSources({ dataRoot: tmp, store: { getSettings: () => ({}) }, ai: fakeClaude(), localModel: lm });
    host._test.stopLocalModel();
    host._test.stopLocalModel();
    assert.deepEqual(f.killed, [4242]);
  });

  test('already running before: nothing is spawned and nothing is killed', async () => {
    const f = fakeInstall(true);
    assert.equal(await lm.start(), true);
    host._test.aiSources({ dataRoot: tmp, store: { getSettings: () => ({}) }, ai: fakeClaude(), localModel: lm });
    host._test.stopLocalModel();
    assert.deepEqual(f.spawned, []);
    assert.deepEqual(f.killed, []);
  });

  test('the stop is by PID (taskkill /PID), never by image name, and runs in shutdown()', () => {
    const src = fs.readFileSync(path.join(SRC, 'local-model.js'), 'utf8');
    assert.match(src, /'taskkill', \['\/PID', String\(pid\)/);
    assert.doesNotMatch(src, /\/IM\b|taskkill[^\n]*ollama\.exe/i);
    const hostSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'dash2-host.js'), 'utf8');
    const body = hostSrc.slice(hostSrc.indexOf('function shutdown()'), hostSrc.indexOf('function setAppRouter'));
    assert.match(body, /stopLocalModel\(\)/);
  });
});

describe('DASH-W6 B5: Ollama starts on demand, never from the readiness timer', () => {
  function withOllama(lm, claude) {
    const store = { getSettings: () => ({ apiKeys: {}, models: {} }), setSettings: () => {} };
    return host._test.aiSources({ dataRoot: tmp, store, ai: claude || fakeClaude({ cli: false, error: 'no_ai' }), localModel: lm, appLocalModel: () => FM_MODEL,
      askVision: async () => false, installVision: async () => {} });
  }

  test('readiness: stopped Ollama with the model on disk is available, and nothing is started or warmed', async () => {
    const lm = stoppedOllama([FM_MODEL]);
    const s = withOllama(lm);
    await s.refreshAiReady();
    await s.refreshAiReady();
    assert.deepEqual(lm.calls, { start: 0, warm: 0 });
    // The first ask that needs it starts Ollama, once, and answers on FacultyMind's model; no warm-up.
    const r = await s.completeWithFallback('open the vault', {});
    assert.equal(r.text, 'local answer');
    assert.equal(lm.calls.start, 1);
    assert.equal(lm.calls.warm, 0);
    assert.deepEqual(chats.map((c) => c.model), [FM_MODEL]);
  });

  test('model not on disk: not available, Ollama is never started', async () => {
    const lm = stoppedOllama([]);
    const s = withOllama(lm);
    await s.refreshAiReady();
    const r = await s.completeWithFallback('open the vault', {});
    assert.equal(r.error, 'no_ai');
    assert.equal(lm.calls.start, 0);
    assert.equal(chats.length, 0);
  });

  test('a vision model on disk is found once the on-demand start lists it', async () => {
    const lm = stoppedOllama([FM_MODEL, VISION]);
    const s = withOllama(lm);
    await s.refreshAiReady();
    await s.completeWithFallback('guide me', { image: IMG });
    assert.deepEqual(chats.map((c) => [c.model, c.images]), [[VISION, true]]);
  });

  test('warm() never loads a model that is already in memory', async () => {
    const urls = [];
    global.fetch = async (url) => { urls.push(String(url)); return { ok: true, json: async () => ({ models: [{ name: FM_MODEL }] }) }; };
    assert.equal(await realLocalModel.warm(FM_MODEL), true);
    assert.equal(urls.some((u) => /api\/generate/.test(u)), false);
    await realLocalModel.warm(VISION);
    assert.equal(urls.some((u) => /api\/generate/.test(u)), true);
  });

  test('the host never calls start() or warm() from refreshAiReady', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'main', 'dash2-host.js'), 'utf8');
    const body = src.slice(src.indexOf('async function refreshAiReady'), src.indexOf('async function setupLocal'));
    assert.doesNotMatch(body.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'), /\.start\(|\.warm\(/);
  });
});

describe('DASH-W6 B5b: the Ollama installer runs only when signed by Ollama', () => {
  const lm = realLocalModel;
  let deps;
  beforeEach(() => { deps = { ...lm._test.deps }; });
  afterEach(() => { Object.assign(lm._test.deps, deps); });

  test('the signature verdict: Valid and signed by Ollama, nothing else', () => {
    assert.equal(lm.judgeSignature('Valid|CN=Ollama Inc., O=Ollama Inc., C=CA').ok, true);
    assert.equal(lm.judgeSignature('Valid|CN=Someone Else Ltd').ok, false);
    assert.equal(lm.judgeSignature('NotSigned|').ok, false);
    assert.equal(lm.judgeSignature('HashMismatch|CN=Ollama Inc.').ok, false);
    assert.equal(lm.judgeSignature('').ok, false);
  });

  test('an unsigned download is deleted and never run', async () => {
    global.fetch = async () => ({ ok: true, status: 200, headers: { get: () => '4' }, body: (async function* () { yield Buffer.from('MZ!!'); })() });
    const spawned = [];
    lm._test.deps.spawn = (...a) => { spawned.push(a); return { on() {} }; };
    lm._test.deps.readSignature = async () => 'NotSigned|';
    const dir = path.join(tmp, 'downloads');
    await assert.rejects(lm.install(dir), /not signed by Ollama \(signature NotSigned\)/);
    assert.equal(spawned.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'OllamaSetup.exe')), false);
  });

  test('the check is Windows Authenticode (Get-AuthenticodeSignature), before the silent run', () => {
    const src = fs.readFileSync(path.join(SRC, 'local-model.js'), 'utf8');
    assert.match(src, /Get-AuthenticodeSignature -LiteralPath \$env:FM_SIG_FILE/);
    const body = src.slice(src.indexOf('async function install'), src.indexOf('async function pull'));
    assert.ok(body.indexOf('deps.verify(file)') < body.indexOf('/VERYSILENT'));
  });
});

describe('DASH-W6 B4: Claude spares on an 8 GB PC', () => {
  test('one spare at 8.5 GB or less, two above', () => {
    const pool = h.src('modules/ai/claude-pool');
    const GB = 2 ** 30;
    assert.equal(pool.defaultMaxSpares(7.8 * GB), 1);
    assert.equal(pool.defaultMaxSpares(8.5 * GB), 1);
    assert.equal(pool.defaultMaxSpares(16 * GB), 2);
  });
});
