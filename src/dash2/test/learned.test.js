'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLearned, parseTeach, parseForget, parseList, parseUndo, normalize } = require('../companion/src/learned');

test('teaching: the natural ways to say it', () => {
  const cases = [
    ['when I say morning, open Brave and Gmail', 'morning', 'open Brave and Gmail'],
    ['When I say "work mode", open VS Code and Brave.', 'work mode', 'open VS Code and Brave'],
    ['hey dash, when i say bravo, open brave', 'bravo', 'open brave'],
    ['whenever I say lunch you should open Spotify', 'lunch', 'open Spotify'],
    ['if I say my mail then open Gmail in Brave', 'my mail', 'open Gmail in Brave'],
    ['teach: bravo means open Brave', 'bravo', 'open Brave'],
    ['remember that standup means open Teams and mute my volume', 'standup', 'open Teams and mute my volume'],
    ['learn this: chat means open WhatsApp', 'chat', 'open WhatsApp'],
    ['teach dash that focus is open notepad', 'focus', 'open notepad'],
  ];
  for (const [text, say, doText] of cases) {
    const p = parseTeach(text);
    assert.ok(p && !p.error, text + ' -> ' + JSON.stringify(p));
    assert.equal(p.say, say, text); assert.equal(p.do, doText, text);
  }
});

test('teaching: ordinary sentences are never taken for teaching', () => {
  for (const t of ['open brave', 'what does this mean', 'when is my next class', 'remember to buy milk', 'I say hello to everyone', 'what is the capital of france',
    'my mother says I should call her', 'open the file that means a lot', 'teach me how to use excel', 'learn spanish']) {
    assert.equal(parseTeach(t), null, t);
  }
});

test('teaching: refuses what would break DASH', () => {
  assert.match(parseTeach('when I say stop, open brave').error, /already use/);
  assert.match(parseTeach('when I say yes, open brave').error, /already use/);
  assert.match(parseTeach('when I say undo, open brave').error, /already use/);
  assert.match(parseTeach('when I say a, open brave').error, /too short/);
  assert.match(parseTeach('when I say morning, ok').error, /too short/);
  assert.match(parseTeach('when I say x'.padEnd(120, 'x') + ', open brave').error, /too short or too long/);
  assert.match(parseTeach('when I say morning, undo that').error, /loop/);                          // a phrase may not trigger undo
  assert.match(parseTeach('when I say morning, when I say night open brave').error, /loop/);        // or teach
  assert.match(parseTeach('when I say open brave, open brave').error, /loop/);                      // or equal itself
});

test('undo: the phrases people say, and not the ones that mean something else', () => {
  for (const t of ['undo', 'undo that', 'Undo it.', 'undo the last task', 'undo everything', 'revert that', 'put it back', 'put everything back', 'take that back',
    'you made a mistake', 'you made a mistake.', 'dash you made a mistake', 'oops, undo that', "that's wrong", 'that was wrong', 'that was a mistake', "that's not what I wanted",
    "I didn't want that", 'no, undo that please', 'hey dash undo']) assert.equal(parseUndo(t), true, t);
  for (const t of ['go back', 'undo the changes in this document and save it', 'that was right', 'that is right', 'open brave', 'what is undo', 'can you undo my last email',
    'I want to undo', 'remember the mistake', 'thanks', 'stop']) assert.equal(parseUndo(t), false, t);
});

test('forget and list', () => {
  assert.deepEqual(parseForget('forget morning'), { phrase: 'morning' });
  assert.deepEqual(parseForget('Forget the phrase work mode.'), { phrase: 'work mode' });
  assert.deepEqual(parseForget('forget what I taught you about bravo'), { phrase: 'bravo' });
  assert.deepEqual(parseForget('forget everything I taught you'), { all: true });
  assert.deepEqual(parseForget('forget all my phrases'), { all: true });
  assert.equal(parseForget('open brave'), null);
  for (const t of ['what have you learned', 'what did I teach you?', 'list my phrases', 'show my shortcuts', 'what phrases have I taught you']) assert.equal(parseList(t), true, t);
  assert.equal(parseList('what is the weather'), false);
});

test('storage: add, replace, match through filler words, forget, persist, cap', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-learned-')); const file = path.join(dir, 'sub', 'learned.json');
  const L = createLearned({ file });
  assert.equal(L.add('morning', 'open Brave and Gmail').say, 'morning');
  assert.equal(L.count(), 1);
  for (const said of ['morning', 'Morning.', 'hey dash, morning', 'please morning', 'ok dash morning please', 'can you morning']) assert.equal(L.match(said).do, 'open Brave and Gmail', said);
  assert.equal(L.match('good morning'), null);                 // whole sentence only: "good morning" is not "morning"
  assert.equal(L.match('morning routine'), null);
  assert.equal(L.match(''), null);
  assert.equal(L.add('Morning!', 'open Spotify').replaced, true); assert.equal(L.count(), 1);   // same phrase replaces
  assert.equal(L.match('morning').do, 'open Spotify');
  assert.ok(L.add('stop', 'open x').error);
  assert.equal(createLearned({ file }).match('morning').do, 'open Spotify');   // survives a restart
  assert.equal(L.forget('MORNING'), true); assert.equal(L.forget('morning'), false); assert.equal(L.count(), 0);
  for (let i = 0; i < 60; i++) L.add('phrase number ' + i, 'open notepad ' + i);
  assert.equal(L.count(), 50); assert.equal(L.match('phrase number 59').do, 'open notepad 59'); assert.equal(L.match('phrase number 0'), null);
  assert.equal(L.forgetAll(), 50); assert.equal(L.count(), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('storage: a missing or damaged file is simply empty, never a crash', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-learned-')); const file = path.join(dir, 'learned.json');
  assert.equal(createLearned({ file }).count(), 0);
  fs.writeFileSync(file, '{ not json'); assert.equal(createLearned({ file }).count(), 0);
  fs.writeFileSync(file, JSON.stringify({ phrases: [null, { x: 1 }, { norm: 'my phrase', do: 'open notepad', say: 'my phrase' }] }));
  const L = createLearned({ file }); assert.equal(L.count(), 1); assert.equal(L.match('my phrase').do, 'open notepad');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('normalize', () => {
  assert.equal(normalize('  Hey Dash, "Work   Mode"!! please '), 'work mode');
  assert.equal(normalize('Could you open brave now'), 'open brave');
});
