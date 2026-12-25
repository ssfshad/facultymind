'use strict';
// TITLEBAR-THEME, renderer side (25 Dec): the preload's window.api.window.setTitleBarTheme('light' | 'dark')
// (tests/unit/titlebar-theme.test.js) was never called, so the native minimise / maximise / close buttons
// stayed dark in the light theme. app.js now calls it where the theme is applied at start-up (initTheme)
// and in the theme toggle. Runs app.js's own theme code (sliced from the file) against small fakes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function themeCode() {
  const start = SRC.indexOf('function applyTitleBarTheme');
  const init = SRC.indexOf('(function initTheme()');
  const initEnd = SRC.indexOf('})();', init) + 5;
  const btnStart = SRC.indexOf('const MOON_SVG');
  const btnEnd = SRC.indexOf('// TIME-FMT');
  assert.ok(start >= 0 && init > start && btnStart > initEnd && btnEnd > btnStart, 'the theme code is where this test expects it');
  return SRC.slice(start, initEnd) + '\n' + SRC.slice(btnStart, btnEnd);
}

function run({ saved = null, api = true } = {}) {
  const calls = [];
  const store = new Map(saved ? [['fm-theme', saved]] : []);
  const attrs = new Map();
  const listeners = {};
  const icon = { innerHTML: '' };
  const btn = { addEventListener: (t, fn) => { listeners[t] = fn; }, querySelector: () => icon };
  const ctx = {
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document: {
      documentElement: {
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
        classList: { add() {}, remove() {} },
      },
      getElementById: (id) => (id === 'btn-theme-toggle' ? btn : null),
    },
    window: { api: api ? { window: { setTitleBarTheme: (t) => calls.push(t) } } : {} },
    setTimeout: () => 0,
  };
  vm.createContext(ctx);
  vm.runInContext(themeCode(), ctx);
  const toggle = () => listeners.click({ stopPropagation() {} });
  return { calls, toggle, theme: () => attrs.get('data-theme') || 'dark' };
}

test('at start-up the caption buttons get the saved theme', () => {
  assert.deepEqual(run({ saved: 'light' }).calls, ['light']);
  assert.deepEqual(run({ saved: 'dark' }).calls, ['dark']);
  assert.deepEqual(run({ saved: null }).calls, ['dark'], 'dark-first: no saved choice means dark');
});

test('the theme toggle switches the caption buttons with the page', () => {
  const r = run({ saved: null });
  r.toggle();
  assert.equal(r.theme(), 'light');
  r.toggle();
  assert.equal(r.theme(), 'dark');
  assert.deepEqual(r.calls, ['dark', 'light', 'dark']);
});

test('a preload without the call (an older build) is not an error', () => {
  const r = run({ saved: 'light', api: false });
  assert.doesNotThrow(() => r.toggle());
  assert.deepEqual(r.calls, []);
});
