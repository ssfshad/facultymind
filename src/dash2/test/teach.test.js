'use strict';
// DASH-TEACH: what the person taught DASH to do (learn/howtos.js) and the conversation around it (teach.js):
// "I cannot do that yet" -> Teach me -> the steps, in their words -> followed the next time they ask.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../companion/src/learn/store');
const { createHowtos, parseSteps, asksWishList, asksHowtoList, overlap } = require('../companion/src/learn/howtos');
const { createLearning } = require('../companion/src/learn');
const { createTeach, LINES, TEACH_WINDOW_MS, CANT_FRESH_MS, FORGET_WINDOW_MS } = require('../companion/src/teach');

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-teach-'));
  return createStore({ file: path.join(dir, 'howtos.json'), fallback: () => ({}), delayMs: 1 });
}
const STEPS = 'open the DIU portal, click Attendance, pick the section, tick everyone who is here, then press Save';

// ------------------------------------------------------------------------------------------------ the store
test('howtos: kept under the ask it belongs to, found again by the same words and by the same kind of ask', () => {
  const h = createHowtos({ store: store() });
  const r = h.add('take attendance for section A', STEPS);
  assert.equal(r.replaced, false); assert.equal(r.steps, STEPS);
  assert.equal(h.stepsFor('take attendance for section A'), STEPS);
  assert.equal(h.stepsFor('Hey DASH, please take attendance for section A.'), STEPS, 'politeness and punctuation do not matter');
  assert.equal(h.stepsFor('take attendance for section B'), STEPS, 'the same task for another section');
  assert.equal(h.stepsFor('take the attendance of section C today'), STEPS);
});

test('howtos: one shared word is a coincidence, not the same task', () => {
  const h = createHowtos({ store: store() });
  h.add('take attendance for section A', STEPS);
  for (const other of ['open my attendance sheet', 'take a screenshot', 'email section A about the quiz', 'what is the weather', 'attendance', '']) assert.equal(h.stepsFor(other), '', other);
  assert.ok(overlap('take attendance for section A', 'take attendance for section B') >= 0.6);
  assert.ok(overlap('take attendance for section A', 'open my attendance sheet') < 0.6);
});

test('howtos: steps that are no steps, an ask that is no ask, and private words are refused', () => {
  const h = createHowtos({ store: store(), sensitive: (t) => /password/i.test(t) });
  assert.match(h.add('take attendance', 'ok').error, /no steps|too short/);
  assert.match(h.add('a', STEPS).error, /which task/);
  assert.match(h.add('the', STEPS).error, /which task/);
  assert.match(h.add('log in to the portal', 'type my password hunter2 and press enter').error, /private/);
  assert.equal(h.count(), 0);
});

test('howtos: teaching the same ask again replaces it; forgetting removes it; the store survives a reload', () => {
  const s = store(); const h = createHowtos({ store: s });
  h.add('print the class list', 'open the portal and press print twice');
  const again = h.add('Print the class list.', 'open the portal, choose the section, then print');
  assert.equal(again.replaced, true); assert.equal(h.count(), 1);
  assert.match(h.stepsFor('print the class list'), /choose the section/);
  s.flush();
  const reloaded = createHowtos({ store: createStore({ file: s.file, fallback: () => ({}) }) });
  assert.match(reloaded.stepsFor('print the class list'), /choose the section/);
  assert.equal(h.forget('print the class list'), true); assert.equal(h.count(), 0); assert.equal(h.forget('print the class list'), false);
});

test('howtos: using one is counted, and the list never grows past its cap', () => {
  const h = createHowtos({ store: store() });
  h.add('take attendance for section A', STEPS);
  assert.equal(h.used('take attendance for section B'), true); assert.equal(h.list()[0].uses, 1);
  assert.equal(h.used('something else entirely'), false);
  for (let i = 0; i < 80; i++) h.add('do the special thing number ' + i + ' please', 'first open it and then press the number ' + i);
  assert.ok(h.count() <= 60);
  assert.equal(h.stepsFor('take attendance for section A'), STEPS, 'the one that was used is kept');
});

test('wishes: kept once, in the person\'s words, and dropped when that ask is taught', () => {
  const h = createHowtos({ store: store() });
  assert.deepEqual(h.wish('call my mother'), { ok: true, already: false, text: 'call my mother' });
  assert.equal(h.wish('Call my mother.').already, true);
  h.wish('order a pizza');
  assert.deepEqual(h.wishes().map((w) => w.text), ['call my mother', 'order a pizza']);
  h.add('call my mother', 'open WhatsApp on the PC, find Mum and press the call button');
  assert.deepEqual(h.wishes().map((w) => w.text), ['order a pizza']);
  assert.equal(h.forgetWish('order a pizza'), true); assert.equal(h.wishes().length, 0);
  assert.match(h.wish('x').error, /nothing to keep/);
});

test('the words: steps, ways out, and questions about the lists', () => {
  assert.deepEqual(parseSteps('  open the portal   and press save '), { steps: 'open the portal and press save' });
  for (const out of ['never mind', 'Nevermind.', 'cancel', 'no, forget it', 'not now', 'skip it', 'ok, never mind']) assert.deepEqual(parseSteps(out), { cancel: true }, out);
  assert.ok(parseSteps('').error); assert.ok(parseSteps('um').error);
  for (const q of ['what is on my list', "what's on my to-do list?", 'show me my list', 'what did I ask you to learn', "what can't you do yet"]) assert.equal(asksWishList(q), true, q);
  for (const q of ['what did I teach you to do', 'what tasks have I taught you', 'what things have you learned to do?']) assert.equal(asksHowtoList(q), true, q);
  for (const q of ['what is on my schedule', 'list my files', 'what did I ask you earlier', 'teach me python']) { assert.equal(asksWishList(q), false, q); assert.equal(asksHowtoList(q), false, q); }
});

test('the learning store shows, forgets, clears and exports how-tos and wishes with everything else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-learn-'));
  const L = createLearning({ dir, homedir: dir, similarity: () => 0 });
  L.howtos.add('take attendance for section A', STEPS); L.howtos.wish('call my mother');
  const v = L.view();
  assert.deepEqual(v.howtos.map((h) => [h.goal, h.steps, h.uses]), [['take attendance for section A', STEPS, 0]]);
  assert.deepEqual(v.wishes.map((w) => w.text), ['call my mother']);
  assert.ok(L.exportAll().howtos.howtos.length === 1);
  assert.equal(L.forget('wish', v.wishes[0].id), true); assert.equal(L.forget('howto', v.howtos[0].id), true);
  L.howtos.add('take attendance for section A', STEPS); L.howtos.wish('call my mother');
  assert.equal(L.clear('all') >= 2, true);
  assert.equal(L.view().howtos.length, 0); assert.equal(L.view().wishes.length, 0);
});

// ------------------------------------------------------------------------------------------ the conversation
function rig({ stuck = { request: 'take attendance for section A', endedAt: 0 } } = {}) {
  let t = 1000;
  const said = [];
  const howtos = createHowtos({ store: store(), now: () => t });
  const state = { cant: stuck ? Object.assign({}, stuck, { endedAt: t }) : null };
  const teach = createTeach({ howtos, lastCant: () => state.cant, say: (line, source) => said.push([line, source]), now: () => t });
  return { teach, howtos, said, last: () => said[said.length - 1][0], tick: (ms) => { t += ms; }, state };
}

test('Teach me: DASH asks for the steps, takes the next words as the steps, and says them back', () => {
  const r = rig();
  assert.equal(r.teach.start('voice'), true);
  assert.equal(r.last(), LINES.ask); assert.equal(r.said[0][1], 'voice');
  assert.equal(r.teach.pending, 'take attendance for section A');
  assert.equal(r.teach.intercept(STEPS, 'voice'), true);
  assert.match(r.last(), /^Got it: "open the DIU portal, click Attendance/); assert.match(r.last(), /Next time you ask me to take attendance for section A/);
  assert.equal(r.howtos.stepsFor('take attendance for section B'), STEPS);
  assert.equal(r.teach.pending, null);
  // What comes next is an ordinary ask again.
  assert.equal(r.teach.intercept('open chrome', 'voice'), false);
});

test('Teach me with nothing DASH was stuck on says so and waits for nothing', () => {
  const r = rig({ stuck: null });
  assert.equal(r.teach.start('typed'), false); assert.equal(r.last(), LINES.nothing);
  assert.equal(r.teach.intercept(STEPS, 'typed'), false, 'not taken as steps');
  assert.equal(r.howtos.count(), 0);
  // A stuck ask from long ago is not what "teach you" means now.
  const old = rig(); old.tick(CANT_FRESH_MS + 1);
  assert.equal(old.teach.start('typed'), false);
});

test('never mind, words too short to be steps, and a wait that ran out', () => {
  const a = rig(); a.teach.start('typed');
  assert.equal(a.teach.intercept('never mind', 'typed'), true); assert.equal(a.last(), LINES.cancelled); assert.equal(a.howtos.count(), 0);
  assert.equal(a.teach.intercept(STEPS, 'typed'), false, 'after a cancel the next words are an ordinary ask');

  const b = rig(); b.teach.start('typed');
  assert.equal(b.teach.intercept('um', 'typed'), true); assert.match(b.last(), /Tell me the steps/);
  assert.equal(b.teach.intercept(STEPS, 'typed'), true); assert.equal(b.howtos.count(), 1, 'the second try is kept');

  const c = rig(); c.teach.start('typed'); c.tick(TEACH_WINDOW_MS + 1);
  assert.equal(c.teach.intercept(STEPS, 'typed'), false, 'two minutes later the words are not steps any more');
  assert.equal(c.howtos.count(), 0);
});

test('"let me teach you" and "add it to my list" only mean something right after DASH was stuck', () => {
  const r = rig();
  assert.equal(r.teach.intercept("Okay, I'll teach you.", 'voice'), true); assert.equal(r.last(), LINES.ask);
  r.teach.cancel();
  assert.equal(r.teach.intercept('add it to my list', 'voice'), true); assert.equal(r.last(), LINES.kept);
  assert.deepEqual(r.howtos.wishes().map((w) => w.text), ['take attendance for section A']);
  assert.equal(r.teach.keep('voice'), true); assert.equal(r.last(), LINES.alreadyKept);
  const calm = rig({ stuck: null });
  for (const t of ["I'll teach you", 'let me show you how', 'add it to my list', 'here is how you do it']) assert.equal(calm.teach.intercept(t, 'voice'), false, t);
});

test('the lists are read back, newest first; an empty one says so', () => {
  const r = rig();
  assert.equal(r.teach.intercept('what is on my list', 'typed'), true); assert.equal(r.last(), LINES.noWishes);
  assert.equal(r.teach.intercept('what did I teach you to do', 'typed'), true); assert.equal(r.last(), LINES.noHowtos);
  r.howtos.wish('call my mother'); r.howtos.wish('order a pizza');
  r.teach.intercept('what is on my list', 'typed');
  assert.match(r.last(), /^On your list: "order a pizza"; "call my mother"\./);
  r.howtos.add('take attendance for section A', STEPS);
  r.teach.intercept('what did I teach you to do', 'typed');
  assert.match(r.last(), /^You taught me 1 task: "take attendance for section A"\./);
});

test('"forget that" drops what was just taught, and means nothing later', () => {
  const r = rig(); r.teach.start('typed'); r.teach.intercept(STEPS, 'typed');
  assert.equal(r.teach.intercept('forget that', 'typed'), true); assert.equal(r.last(), LINES.forgot); assert.equal(r.howtos.count(), 0);
  assert.equal(r.teach.intercept('forget that', 'typed'), false, 'nothing was just taught: the words go on to the usual routing');
  const late = rig(); late.teach.start('typed'); late.teach.intercept(STEPS, 'typed'); late.tick(FORGET_WINDOW_MS + 1);
  assert.equal(late.teach.intercept('forget that', 'typed'), false); assert.equal(late.howtos.count(), 1);
});
