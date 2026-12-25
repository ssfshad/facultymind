'use strict';
// SWEEP-ONBOARD (B-4): the default AI is "Claude (my login)", which needs no key, but the first-launch
// keys step refused to go on without an Anthropic sk-ant- key ("Claude API key is required to use AI
// features"), and the key it forced was never used. Runs the real initOnboarding (app.js) against a
// small fake DOM: no keys launches the app, a typed key is still checked for its shape.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const APP = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const HTML = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
const m = APP.match(/\nfunction initOnboarding\(\) \{[\s\S]*?\n\}\n/);
assert.ok(m, 'initOnboarding not found');

function setup(keys) {
  const els = {};
  const mk = (id) => {
    const cls = new Set(); const listeners = {};
    return {
      id, value: '', textContent: '',
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
      async fire(t) { for (const fn of listeners[t] || []) await fn({}); },
      querySelector: () => mk(id + '-child'), focus() {},
    };
  };
  const byId = (id) => (els[id] = els[id] || mk(id));
  Object.assign(byId('key-claude'), { value: keys.claude || '' });
  Object.assign(byId('key-openai'), { value: keys.openai || '' });
  Object.assign(byId('key-gemini'), { value: keys.gemini || '' });
  const calls = { saved: [], screens: [], errors: [], main: 0 };
  const ctx = {
    document: { getElementById: byId },
    window: { api: { keys: { save: async (s) => { calls.saved.push(s); return { ok: true }; } }, auth: {} } },
    setupPinInputs() {}, getPinValue: () => '', showError: (_el, msg) => calls.errors.push(msg),
    showScreen: (s) => calls.screens.push(s), initMainApp: () => { calls.main++; },
  };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\ninitOnboarding();', ctx);
  return { press: () => byId('btn-save-keys').fire('click'), calls };
}

test('Save & Launch with no keys starts FacultyMind on the Claude login', async () => {
  const s = setup({});
  await s.press();
  assert.deepEqual(s.calls.errors, []);
  assert.deepEqual(s.calls.saved, []);
  assert.deepEqual(s.calls.screens, ['main']);
  assert.equal(s.calls.main, 1);
});

test('a typed key is still checked for its shape, and a good one is saved', async () => {
  const bad = setup({ claude: 'not-a-key' });
  await bad.press();
  assert.match(bad.calls.errors[0] || '', /sk-ant-/);
  assert.deepEqual(bad.calls.screens, []);

  const good = setup({ claude: 'sk-ant-test-0000', gemini: 'AIza-test' });
  await good.press();
  assert.deepEqual(good.calls.saved, ['claude', 'gemini']);
  assert.deepEqual(good.calls.screens, ['main']);
});

test('the keys step says the keys are optional', () => {
  assert.doesNotMatch(APP, /Claude API key is required/);
  assert.doesNotMatch(HTML, /limited functionality/);
  assert.match(HTML, /uses your Claude login on this computer by default, so these keys are optional/);
});
