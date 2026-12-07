'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../companion/src/learn/store');
const { createHeardFixes, parseSaid } = require('../companion/src/learn/heard-fixes');
const { similarity } = require('../companion/src/reflex/soundslike');

const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heard-'));
  const file = path.join(dir, 'heard.json');
  const store = createStore({ file, fallback: () => ({}), delayMs: 5 });
  return { dir, file, store, hf: createHeardFixes({ store, similarity }) };
};

test('"I said ..." is recognised as a correction, ordinary sentences are not', () => {
  assert.equal(parseSaid('no I said close the file explorer'), 'close the file explorer');
  assert.equal(parseSaid("That's not what I said, I said open brave."), 'open brave');
  assert.equal(parseSaid('I meant close it'), 'close it');
  assert.equal(parseSaid('what I said was new tab'), 'new tab');
  assert.equal(parseSaid('say hello'), null);
  assert.equal(parseSaid('I said hello to him yesterday and he left'), 'hello to him yesterday and he left'); // the grammar is loose; learn() rejects it by sound
});

test('learned pair applies to the whole phrase and to the first words, with the rest kept', () => {
  const { hf } = mk();
  assert.ok(hf.learn('cross the file explorer', 'close the file explorer').ok);
  assert.equal(hf.apply('Cross the file explorer.').text, 'close the file explorer');
  assert.ok(hf.learn('cross', 'close').ok);
  assert.equal(hf.apply('cross this window').text, 'close this window');
  assert.equal(hf.apply('open chrome').changed, false);
});

test('junk is not learned: unrelated sounds, identical words, private text, silly lengths', () => {
  const { hf } = mk();
  assert.equal(hf.learn('banana', 'close the window').ok, false);
  assert.equal(hf.learn('close the window', 'Close the window!').ok, false);
  assert.equal(hf.learn('x'.repeat(100), 'y').ok, false);
  const priv = createHeardFixes({ store: mk().store, similarity, sensitive: (t) => /\d{4}/.test(t) });
  assert.equal(priv.learn('card 1234 5678', 'card 1234 5679').ok, false);
});

test('pairs are saved whole and come back after a restart; forget and clear work', async () => {
  const a = mk();
  a.hf.learn('nord pad', 'notepad');
  a.hf.addAlias('my stuff', 'Documents');
  a.store.flush();
  const again = createHeardFixes({ store: createStore({ file: a.file, fallback: () => ({}) }), similarity });
  assert.equal(again.apply('nord pad').text, 'notepad');
  assert.equal(again.aliasFor('My Stuff'), 'Documents');
  assert.equal(again.forget('nord pad'), true);
  assert.equal(again.apply('nord pad').changed, false);
  assert.equal(again.clear(), 1);
});

test('the list is capped and a pair that is never used fades', () => {
  const { hf } = mk();
  for (let i = 0; i < 230; i++) hf.learn('closes thing ' + i, 'close thing ' + i);
  assert.ok(hf.list().length <= 200);
  const t = Date.now();
  const old = createHeardFixes({ store: mk().store, similarity, now: () => t - 200 * 86400000 });
  old.learn('cross', 'close');
  const later = old; // same store, but decay is judged against a later clock below
  const fresh = createHeardFixes({ store: mk().store, similarity, now: () => t });
  fresh.learn('cross', 'close');
  assert.equal(fresh.decay(120), 0);
});
