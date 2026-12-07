'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createChordTracker, modifierChord, MOD_VKS } = require('../companion/src/voice/ptt-chord');

test('Ctrl+Win is a modifier chord', () => { assert.deepEqual(modifierChord('Control+Win'), ['control', 'win']); assert.ok(MOD_VKS.includes(91) && MOD_VKS.includes(92)); });
test('Ctrl+Win goes down and up, and Ctrl+Alt does not trigger it', () => {
  const t = createChordTracker('Control+Win');
  assert.equal(t.onKey(162, true), null);
  assert.equal(t.onKey(91, true), 'down');
  assert.equal(t.onKey(91, false), 'up');
  const u = createChordTracker('Control+Win');
  u.onKey(162, true); assert.equal(u.onKey(164, true), null);
});
test('Ctrl+Alt still works and ignores the Win key', () => {
  const t = createChordTracker('Control+Alt');
  t.onKey(162, true); t.onKey(91, true);
  assert.equal(t.onKey(164, true), 'down');
});
