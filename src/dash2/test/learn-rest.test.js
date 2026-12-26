'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../companion/src/learn/store');
const { createHabits } = require('../companion/src/learn/habits');
const R = require('../companion/src/learn/repair');
const profile = require('../companion/src/learn/profile');
const { createCalibration } = require('../companion/src/learn/calibration');
const { createMacros } = require('../companion/src/learn/macros');
const { createHeardFixes } = require('../companion/src/learn/heard-fixes');
const { similarity } = require('../companion/src/reflex/soundslike');
const P = require('../src/model-policy');

const st = () => createStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lr-')), 's.json'), fallback: () => ({}) });

// ---- habits and outcomes ----
test('habits: what usually follows, by app and by time of day', () => {
  const h = createHabits({ store: st(), now: () => new Date(2026, 10, 24, 9, 0).getTime() });
  for (let i = 0; i < 4; i++) { h.note('open_app:chrome', 'explorer'); h.note('hands', 'chrome'); }
  const p = h.predict({ after: 'open_app:chrome' });
  assert.equal(p[0].what, 'hands');
  assert.ok(h.usual('morning').includes('hands'));
});
test('outcomes: a model that keeps failing a kind of request is flagged; it needs enough samples', () => {
  const h = createHabits({ store: st() });
  for (let i = 0; i < 5; i++) h.outcome('answer', 'claude-haiku-5-5', false);
  assert.equal(h.struggling().size, 0);                       // too few samples
  h.outcome('answer', 'claude-haiku-5-5', false); h.outcome('answer', 'claude-haiku-5-5', true);
  assert.ok(h.struggling().has('answer|claude-haiku-5-5'));
  for (let i = 0; i < 12; i++) h.outcome('answer', 'claude-haiku-5-5', true);
  assert.equal(h.struggling().size, 0);                       // the window forgot the misses
});
test('model policy: a struggling model is skipped one tier up, never down, and Opus stays off when disallowed', () => {
  const bad = new Set(['answer|' + P.FAST]);
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: 'hi', struggling: bad }).model, P.BALANCED);
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: 'hi' }).model, P.FAST);
  const bad2 = new Set(['answer|' + P.BALANCED]);
  const hard = 'Prove that the square root of two is irrational and explain why each step is needed. Then derive the general case for any prime. Also compare it with the standard proof by descent in depth.';
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: hard, struggling: new Set(['answer|' + P.DEEP]), allowOpus: true }).model, P.DEEP);
  assert.equal(P.pick({ pref: 'auto', feature: 'guide', text: 'x', struggling: bad2, allowOpus: false }).model, P.BALANCED);
  assert.equal(P.pick({ pref: 'auto', feature: 'repair', text: 'x' }).model, P.FAST);
});

// ---- repair ----
test('repair gate: only short sentences opening with a near-miss of a command word', () => {
  assert.equal(R.gate('cross the file explorer', similarity).verb, 'close');
  assert.equal(R.gate('close the file explorer', similarity), null);        // already a command
  assert.equal(R.gate('what is the capital of France', similarity), null);   // a question
  assert.equal(R.gate('banana smoothie recipe for tonight', similarity), null);
  assert.equal(R.gate('cross', similarity), null);                           // one word
  assert.equal(R.gate('cross the street on a very long walk to the shops today', similarity), null);   // too long
});
test('repair: a confident, similar answer is used; unsure, identical or unrelated answers are not', async () => {
  const say = (out) => ({ ask: async () => out, similarity });
  const ok = await R.repair('cross the file explorer', say('{"meant":"close the file explorer","confidence":0.93}'));
  assert.deepEqual(ok, { meant: 'close the file explorer', safe: true, verb: 'close' });
  assert.equal(await R.repair('cross the file explorer', say('{"meant":"close the file explorer","confidence":0.5}')), null);
  assert.equal(await R.repair('cross the file explorer', say('{"meant":"","confidence":0}')), null);
  assert.equal(await R.repair('cross the file explorer', say('{"meant":"delete everything in downloads","confidence":0.99}')), null);
  assert.equal(await R.repair('cross the file explorer', say('not json')), null);
  assert.equal(await R.repair('cross the file explorer', { ask: async () => { throw new Error('down'); }, similarity }), null);
  const risky = await R.repair('movv the report to documents', say('{"meant":"move the report to documents","confidence":0.95}'));
  assert.equal(risky.safe, false);                                           // a move is asked back, not run
});

// ---- profile ----
test('profile: apps, words, similar saved tasks; short; empty when nothing is known', () => {
  assert.equal(profile.build({}, 'x'), '');
  const store = st();
  const macros = createMacros({ store: st() }); macros.record('open notepad and type hello', [{ name: 'open_app', args: { name: 'Notepad' } }, { name: 'type', args: { text: 'hello' }, app: 'notepad' }]);
  const heard = createHeardFixes({ store: st(), similarity }); heard.addAlias('my stuff', 'Documents');
  const names = { top: (k) => (k === 'app' ? [{ name: 'Notepad', n: 5 }, { name: 'Brave', n: 1 }] : []) };
  const text = profile.build({ names, heard, macros, habits: null }, 'open notepad and type goodbye');
  assert.match(text, /Apps they use most: Notepad\./);
  assert.match(text, /"my stuff" means Documents/);
  assert.match(text, /A similar task that worked: "open notepad and type hello" -> open Notepad, then type "hello"/);
  assert.ok(text.length <= profile.MAX_CHARS);
  assert.doesNotMatch(text, /Brave/);                                       // used once: not a habit yet
});

// ---- calibration ----
test('calibration start: the plain words, close mishearings and the two seeded mishearings; ordinary talk is left alone', () => {
  const A = (t) => require('../companion/src/learn/calibration').asksForCalibration(t, similarity);
  for (const t of ['calibrate my voice', 'Calibrate my voice.', 'start voice calibration', 'voice calibration', 'calibration', 'please calibrate', 'calibration please']) assert.equal(A(t), true, t);
  for (const t of ['open chrome', 'what is the time', 'my voice is great', 'start the music', 'how do I calibrate a monitor for color accuracy please']) assert.equal(A(t), false, t);
  // the two phrases the speech engine actually wrote for it are far from the words: they are learned pairs instead
  const { SEED_PAIRS } = require('../companion/src/learn/calibration');
  const hf = createHeardFixes({ store: st(), similarity });
  assert.equal(hf.learn('say in tropics', 'calibrate my voice').ok, false);                   // too different to learn by sound...
  assert.deepEqual(SEED_PAIRS, []);                                                            // nothing is guessed for the person
  assert.equal(hf.apply('Say in Tropics.').changed, false);
  // one-time migrations run once and a forgotten pair does not come back
  hf.learn('say in tropics', 'calibrate my voice', { force: true });
  assert.equal(hf.removeWhere((p) => p.meant === 'calibrate my voice'), 1);
  let ran = 0; hf.onceOnly('x', () => ran++); hf.onceOnly('x', () => ran++);
  assert.equal(ran, 1);
});

test('calibration: near misses become pairs, exact hits and wild misses do not, skipping works', () => {
  const c = createCalibration({ extra: ['open brave'], similarity, max: 5 });   // DEMO-CAL: the demo lines come first
  assert.equal(c.current().text, 'open ShadSync');
  assert.equal(c.hear('Open ShadSync.').pair, null);                        // exact
  const meant = c.current().text;
  assert.equal(meant, "open Bloom's engine");
  const r = c.hear('open blooms engines');
  assert.deepEqual(r.pair, { heard: 'open blooms engines', meant });
  // ASK-BACK: it did not come out right, so the same line is asked for once more, and then it moves on.
  assert.equal(r.again, true); assert.equal(c.current().text, meant);
  assert.equal(c.hear("Open Bloom's engine.").again, false); assert.notEqual(c.current().text, meant);
  c.skip();
  assert.equal(c.hear('purple elephants dancing').pair, null);               // too different to trust
  assert.equal(c.done(), false);
  c.hear('x'); c.hear('y'); c.hear('z'); assert.equal(c.done(), true);
  assert.deepEqual(c.summary().skipped, 1);
});

test('calibration: words DASH already acts on correctly count as heard, and are not asked for again', () => {
  const c = createCalibration({ similarity, max: 2, same: (heard, want) => heard === 'open shot sync' && want === 'open ShadSync' });
  const r = c.hear('open shot sync');
  assert.equal(r.exact, true); assert.equal(r.pair, null); assert.equal(r.again, false);
});
