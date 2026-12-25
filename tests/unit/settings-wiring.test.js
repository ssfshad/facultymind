'use strict';
// SWEEP-SETTINGS (UI crawl 2026-12-25):
// - SettingsModule.init() runs at start-up and again on every visit to Settings, and every run added
//   another listener to every button: after a few visits Export opened several save dialogs, Add Rule
//   sent the rule several times and "Update API Keys" stacked dialogs.
// - "Add Rule" did nothing at all with an empty box, and said nothing when adding failed.
// - Portable Mode asked for the PIN with window.prompt (Electron shows nothing) and then claimed
//   "enabled" without calling anything; the preload has no call for it, so it stays hidden.
// Runs the real settings.js against a small, permissive fake DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'settings.js'), 'utf8');

function setup({ addRuleOk = true } = {}) {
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
      count: (t) => (listeners[t] || []).length,
      types: () => Object.keys(listeners),
      async fire(t, e) { for (const fn of (listeners[t] || []).slice()) await fn(e || { key: 'Enter', target: el }); },
      querySelector: () => fakeEl(id + '-child'),
      querySelectorAll: () => [],
      closest(sel) { const k = id + ' ' + sel; if (!groups.has(k)) groups.set(k, fakeEl(k)); return groups.get(k); },
      insertAdjacentElement() {}, appendChild() {}, remove() {}, focus() {}, click() {},
    };
    return el;
  }
  const byId = (id) => { if (!els.has(id)) els.set(id, fakeEl(id)); return els.get(id); };
  const modelBtns = ['claude-login', 'claude', 'ollama'].map((m) => { const b = fakeEl('model-' + m); b.dataset.model = m; return b; });
  const navs = ['chat', 'settings'].map((v) => { const n = fakeEl('nav-' + v); n.dataset.view = v; return n; });
  const calls = { export: 0, addRule: 0, switchModel: 0 };
  const api = {
    ai: {
      checkOllama: async () => ({ available: false }), getOllamaModel: async () => 'qwen2.5:3b-instruct',
      getActiveModel: async () => 'claude-login', switchModel: async (m) => { calls.switchModel++; return { ok: true, model: m }; },
      setOllamaModel: async () => ({ ok: true }), getOpenRouterModel: async () => '', setOpenRouterModel: async () => ({ ok: true }),
    },
    keys: { checkAll: async () => ({}), save: async () => ({ ok: true }) },
    db: { export: async () => { calls.export++; return { ok: false, error: 'Cancelled' }; }, import: async () => ({ ok: false, error: 'Cancelled' }) },
    studentKey: { status: async () => ({ ok: true, loaded: true }), saveRecovery: async () => ({ ok: false, error: 'Cancelled' }), restore: async () => ({ ok: false, error: 'Cancelled' }) },
    cortex: {
      getRules: async () => ({ ok: true, data: [] }), getThoughts: async () => ({ ok: true, data: [] }),
      addRule: async () => { calls.addRule++; return addRuleOk ? { ok: true, id: 1 } : { ok: false, error: 'model said no' }; },
      getState: async () => ({ ok: true, data: {} }), setProactive: () => {}, deleteRule: async () => ({ ok: true }),
    },
  };
  const ctx = {
    document: {
      getElementById: byId,
      querySelectorAll: (sel) => (sel === '.model-btn' ? modelBtns : sel === '.nav-item' ? navs : []),
      createElement: (tag) => fakeEl('new-' + tag),
      body: { appendChild() {} },
    },
    window: { api },
    fetch: async () => { throw new Error('offline in the test'); },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    console: { error() {}, log() {}, warn() {} },
    alert: () => {}, confirm: () => false, location: { reload() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nglobalThis.__SM = SettingsModule;', ctx);
  const all = () => [...els.values(), ...modelBtns, ...navs];
  const counts = () => Object.fromEntries(all().flatMap((e) => e.types().map((t) => [e.id + ':' + t, e.count(t)])));
  return { init: () => ctx.__SM.init(), byId, groups, calls, counts, modelBtns };
}

test('opening Settings again does not wire the buttons again', async () => {
  const s = setup();
  await s.init();
  const first = s.counts();
  assert.ok(first['btn-db-export:click'] === 1, 'Export is wired');
  await s.init();
  await s.init();
  assert.deepEqual(s.counts(), first, 'the same listeners after three visits as after one');
  await s.byId('btn-db-export').fire('click');
  assert.equal(s.calls.export, 1, 'one press, one export');
  await s.modelBtns[2].fire('click');
  assert.equal(s.calls.switchModel, 1, 'one press, one provider switch');
});

test('Add Rule with an empty box says what to do; a failed add says so and keeps the text', async () => {
  const s = setup();
  await s.init();
  await s.byId('btn-add-rule').fire('click');
  assert.match(s.byId('rule-status').textContent, /Type a rule in the box first/);
  assert.equal(s.calls.addRule, 0);

  const f = setup({ addRuleOk: false });
  await f.init();
  f.byId('rule-input').value = 'Never interrupt me during class hours';
  await f.byId('btn-add-rule').fire('click');
  assert.equal(f.calls.addRule, 1);
  assert.match(f.byId('rule-status').textContent, /not added/);
  assert.equal(f.byId('rule-input').value, 'Never interrupt me during class hours');
});

test('Portable Mode stays hidden while the preload offers no call for it, and nothing uses window.prompt', async () => {
  const s = setup();
  await s.init();
  const group = s.groups.get('toggle-portable .settings-group');
  assert.ok(group && group.classList.contains('hidden'), 'the Portable Mode group is hidden');
  assert.doesNotMatch(SRC, /\bprompt\(/);
});
