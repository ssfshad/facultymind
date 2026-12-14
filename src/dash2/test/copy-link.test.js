'use strict';
// "copy the link" (live 2026-12-11: said in Brave on a YouTube video, Hands did not do it). Now a built-in
// command: address bar (Ctrl+L), copy (Ctrl+C), leave the bar (Esc). Never Ctrl+A, never a model call.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES } = require('../companion/src/reflex/rules');
const { createExecutor } = require('../companion/src/reflex/executor');
const { INTENTS } = require('../companion/src/reflex/router');

const intentOf = (t) => { for (const [n, re] of RULES) if (re.test(t)) return n; return null; };

test('the phrases people say for the page link, and the ones that are not it', () => {
  for (const s of ['copy the link', 'copy this video link', "copy this video's link", 'hey dash copy the video link', 'copy the url of this page',
    'copy the page link', 'grab the link', 'copy the address', 'please copy the link for me']) assert.equal(intentOf(s), 'copy_link', s);
  assert.equal(intentOf('copy'), 'keys', 'plain copy stays Ctrl+C');
  assert.equal(intentOf('copy that'), 'keys');
  assert.equal(intentOf('copy the text'), null, 'Hands decides what text');
  assert.equal(intentOf('copy the link to the vault'), null, "FacultyMind's vault clip");
  assert.equal(intentOf('copy the link into my vault'), null);
});

test('the classifier knows the intent by name', () => {
  assert.match(INTENTS.copy_link, /link|URL/i);
});

test('the executor presses Ctrl+L, Ctrl+C, Esc in that order and nothing else', async () => {
  const calls = [];
  const hands = { request: async (op, p) => { calls.push([op, p]); return { ok: true }; } };
  const e = createExecutor({ probe: { request: async () => ({ hwnd: 1 }) }, hands, shell: { openExternal: async () => {} }, log: () => {}, spawnFn: () => ({ on() {}, unref() {} }) });
  const r = await e.run({ intent: 'copy_link', clause: 'copy the link', confidence: 0.9, fire: true });
  assert.equal(r.ok, true);
  const chords = calls.filter(([op]) => op === 'keys.chord').map(([, p]) => p.keys);
  assert.deepEqual(chords, [[0x11, 0x4C], [0x11, 0x43], [0x1B]]);
  assert.ok(!chords.some(c => c.includes(0x41)), 'no Ctrl+A: that copies the whole page text');
});
