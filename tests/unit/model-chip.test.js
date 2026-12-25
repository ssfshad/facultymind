'use strict';
// SWEEP-CHIP (UI crawl 2026-12-25): the AI chip in DASH's top bar ("Claude (my login)") has a pointer
// cursor and a hover colour but no click handler: a button that does nothing on the main screen.
// It now opens Settings at "AI & keys". Runs the real setupModelBadge (chat.js) against a fake DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'chat.js'), 'utf8').replace(/\r\n/g, '\n');
const m = SRC.match(/ {2}function setupModelBadge\(\) \{[\s\S]*?\n {2}\}\n/);
assert.ok(m, 'setupModelBadge not found');

test('clicking the AI chip opens Settings at "AI & keys", and it is wired once', async () => {
  const clicks = [];
  const listeners = [];
  const chip = { dataset: {}, title: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener: (t, fn) => listeners.push([t, fn]) };
  const ctx = {
    window: { api: { ai: { getActiveModel: async () => 'claude-login' } } },
    updateModelBadge() {},
    document: {
      getElementById: (id) => (id === 'model-badge' ? chip : null),
      querySelector: (sel) => ({ click: () => clicks.push(sel) }),
    },
    setTimeout: (fn) => fn(),
  };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\nsetupModelBadge(); setupModelBadge();', ctx);
  assert.equal(listeners.length, 1, 'one click listener after two set-ups');
  assert.equal(chip.attrs.role, 'button');
  listeners[0][1]();
  assert.deepEqual(clicks, ['.nav-item[data-view="settings"]', '#settings-nav a[data-target="set-ai"]']);
});
