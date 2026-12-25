'use strict';
// SETTINGS-NO-FETCH (25 Dec): Settings asked openrouter.ai for its model list every time it opened, although
// the app is offline-first and Claude is the default provider, and an offline laptop logged an error each time.
// Now the list is fetched only when OpenRouter is the chosen provider or when the teacher opens the
// OpenRouter model picker, at most once per session, and a failed fetch says plainly what to do instead.
// Runs the real settings.js against a small, permissive fake DOM (as settings-wiring.test.js does).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'settings.js'), 'utf8');

function setup({ active = 'claude-login', fetchOk = false, onLine = true } = {}) {
  const els = new Map();
  const groups = new Map();
  function fakeEl(id) {
    const listeners = {};
    const cls = new Set();
    const el = {
      id, dataset: {}, style: {}, value: '', textContent: '', disabled: false, checked: false, innerHTML: '',
      classList: {
        add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
        toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); },
      },
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
      async fire(t, e) { for (const fn of (listeners[t] || []).slice()) await fn(e || { target: el }); },
      querySelector: () => fakeEl(id + '-child'),
      querySelectorAll: () => [],
      closest(sel) { const k = id + ' ' + sel; if (!groups.has(k)) groups.set(k, fakeEl(k)); return groups.get(k); },
      insertAdjacentElement() {}, appendChild() {}, remove() {}, focus() {}, click() {},
    };
    return el;
  }
  const byId = (id) => { if (!els.has(id)) els.set(id, fakeEl(id)); return els.get(id); };
  const modelBtns = ['claude-login', 'openrouter', 'ollama'].map((m) => { const b = fakeEl('model-' + m); b.dataset.model = m; return b; });
  const state = { active, fetches: [], errors: [] };
  const api = {
    ai: {
      checkOllama: async () => ({ available: false }), getOllamaModel: async () => 'qwen2.5:3b-instruct',
      getActiveModel: async () => state.active, switchModel: async (m) => { state.active = m; return { ok: true, model: m }; },
      setOllamaModel: async () => ({ ok: true }), getOpenRouterModel: async () => '', setOpenRouterModel: async () => ({ ok: true }),
    },
    keys: { checkAll: async () => ({}), save: async () => ({ ok: true }) },
    db: { export: async () => ({ ok: false }), import: async () => ({ ok: false }) },
    studentKey: { status: async () => ({ ok: true, loaded: true }) },
    cortex: {
      getRules: async () => ({ ok: true, data: [] }), getThoughts: async () => ({ ok: true, data: [] }),
      addRule: async () => ({ ok: true }), getState: async () => ({ ok: true, data: {} }), setProactive: () => {}, deleteRule: async () => ({ ok: true }),
    },
  };
  const ctx = {
    document: {
      getElementById: byId,
      querySelectorAll: (sel) => (sel === '.model-btn' ? modelBtns : []),
      createElement: (tag) => fakeEl('new-' + tag),
      body: { appendChild() {} },
    },
    window: { api },
    navigator: { onLine },
    fetch: async (url) => {
      state.fetches.push(url);
      if (!fetchOk) throw new Error('getaddrinfo ENOTFOUND openrouter.ai');
      return { ok: true, json: async () => ({ data: [{ id: 'qwen/qwen-2.5-7b:free', name: 'Qwen 7B' }] }) };
    },
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    console: { error: (...a) => state.errors.push(a.join(' ')), log() {}, warn() {} },
    alert: () => {}, confirm: () => false, location: { reload() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nglobalThis.__SM = SettingsModule;', ctx);
  const settle = () => new Promise((r) => setImmediate(r));
  return { init: async () => { await ctx.__SM.init(); await settle(); await settle(); }, byId, state, modelBtns, settle };
}

test('opening Settings with Claude chosen asks openrouter.ai for nothing', async () => {
  const s = setup({ active: 'claude-login' });
  await s.init();
  await s.init();
  assert.deepEqual(s.state.fetches, [], 'no request on opening Settings');
});

test('the list is fetched when OpenRouter is the chosen provider, once per session', async () => {
  const s = setup({ active: 'openrouter', fetchOk: true });
  await s.init();
  assert.equal(s.state.fetches.length, 1);
  assert.match(s.state.fetches[0], /^https:\/\/openrouter\.ai\//);
  await s.init();
  assert.equal(s.state.fetches.length, 1, 'opening Settings again does not fetch again');
  assert.match(s.byId('or-model-select').innerHTML, /pick a model/);
});

test('opening the OpenRouter model picker fetches the list; choosing OpenRouter does too', async () => {
  const s = setup({ active: 'claude-login', fetchOk: true });
  await s.init();
  await s.byId('or-model-select').fire('focus');
  await s.settle();
  assert.equal(s.state.fetches.length, 1, 'the picker asked for the list');
  await s.byId('or-model-select').fire('focus');
  assert.equal(s.state.fetches.length, 1, 'and only once');

  const t = setup({ active: 'claude-login', fetchOk: true });
  await t.init();
  await t.modelBtns[1].fire('click');   // the OpenRouter provider button
  await t.settle(); await t.settle();
  assert.equal(t.state.fetches.length, 1, 'switching to OpenRouter fetched the list');
});

test('offline: no request at all, and the picker says what to do instead, without logging an error', async () => {
  const s = setup({ active: 'openrouter', onLine: false });
  await s.init();
  assert.deepEqual(s.state.fetches, [], 'no request while the laptop is offline');
  assert.match(s.byId('or-model-select').innerHTML, /type a model name/i);

  const f = setup({ active: 'openrouter', fetchOk: false });
  await f.init();
  assert.equal(f.state.fetches.length, 1);
  assert.match(f.byId('or-model-select').innerHTML, /type a model name/i);
  assert.deepEqual(f.state.errors, [], 'a failed fetch is quiet');
  await f.byId('or-model-select').fire('focus');
  await f.settle();
  assert.equal(f.state.fetches.length, 2, 'after a failure, opening the picker tries again');
});
