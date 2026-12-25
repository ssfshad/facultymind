'use strict';
// CHAT-KEEP-LOCAL (2026-12-25, a privacy agent's note): DASH's ask() (dash-actions.js, used by "ask:" buttons) flags a
// turn main kept local in the shared chat history, as chat.js and floating-chat.js do, so the next request carries
// the flag (main also recognises such turns without it: this is the belt to its braces). The real dash-actions.js
// in a vm with a fake window; every message here is invented.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function dashActions(replies) {
  const sends = [];
  const window = {
    api: { ai: { send: async (text, ctx, opts) => { sends.push({ text, history: JSON.parse(JSON.stringify(opts.history)) }); return replies.shift(); } } },
    chatSync: { appendUserMsg() {}, appendAiMsg() {}, appendThinking: () => 't', removeThinking() {} },
    dispatchEvent() {}, CustomEvent: function CustomEvent() {},
  };
  const document = { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), getElementById: () => null };
  const ctx = { window, document, console, setTimeout, CustomEvent: window.CustomEvent };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/dash-actions.js'), 'utf8'), ctx);
  return { run: (a) => ctx.window.DashActions.run(a), window, sends };
}

test('a kept-local answer is flagged in the shared history, and the next request carries the flag', async () => {
  const d = dashActions([
    { ok: true, text: 'From: Exam Office. The viva moves to room 404.', intent: 'EMAIL_FOCUS', keepLocal: 'email' },
    { ok: true, text: 'The file lists 12 rows.', intent: 'GENERAL_CHAT', keepLocal: 'student' },
    { ok: true, text: 'You have ICE301 at 10:00.', intent: 'SCHEDULE_QUERY' },
  ]);
  await d.run('ask:open the email from the exam office');
  await d.run('ask:what is in the marks file');
  await d.run('ask:what is my schedule today');
  const hist = d.window.sharedHistory;   // made inside the vm: copied into this realm before deepEqual
  assert.deepEqual(Array.from(hist, e => [e.role, e.keepLocal || null]), [
    ['user', null], ['assistant', 'email'],
    ['user', 'student'], ['assistant', 'student'],
    ['user', null], ['assistant', null],
  ]);
  // the third request went out with the flags on the earlier turns
  assert.deepEqual(d.sends[2].history.map(e => e.keepLocal || null), [null, 'email', 'student', 'student']);
});

test('a failed answer still takes the user turn back out of the history', async () => {
  const d = dashActions([{ ok: false, error: 'The AI is not reachable.' }]);
  await d.run('ask:hello');
  assert.equal(d.window.sharedHistory.length, 0);
});
