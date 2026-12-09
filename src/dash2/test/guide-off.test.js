'use strict';
// GUIDE-OFF (Shad, 2026-12-09): the tutorial / Guide / pointing feature is off for good.
// Every entry point is proven off here. The gated code is still in the tree (never delete working code).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../companion/src/features');
const { GuideSession } = require('../companion/src/guide/session');
const Tour = require('../companion/src/tour');
const { createProactive } = require('../companion/src/proactive');

const INDEX = fs.readFileSync(path.join(__dirname, '../companion/index.js'), 'utf8').replace(/\r\n/g, '\n');   // checkouts differ in line endings

test('the master switch is a plain constant, off, not read from settings or env', () => {
  assert.equal(F.GUIDE_ENABLED, false);
  const src = fs.readFileSync(path.join(__dirname, '../companion/src/features.js'), 'utf8');
  assert.ok(!/process\.env|getSettings/.test(src.replace(/\/\/.*$/gm, '')), 'not toggleable at runtime');
});

test('Guide is not an offered mode, and a saved guide mode falls back to Answer or Hands', () => {
  assert.deepEqual([...F.MODES], ['answer', 'hands']);
  assert.equal(F.modeAllowed('guide'), false);
  assert.equal(F.normalizeMode('guide', false), 'answer');
  assert.equal(F.normalizeMode('guide', true), 'hands');
  assert.equal(F.normalizeMode('hands', false), 'hands');
});

test('pointer channels are dropped; Hands own marker and plain bubbles are not', () => {
  assert.equal(F.dropsChannel('guide:target', { task: 'guide' }), true);
  assert.equal(F.dropsChannel('guide:target', { task: 'ask' }), true);
  assert.equal(F.dropsChannel('guide:circle', {}), true);
  assert.equal(F.dropsChannel('guide:update', { step: 2 }), true);
  assert.equal(F.dropsChannel('guide:target', { task: 'hands' }), false);
  assert.equal(F.dropsChannel('guide:bubble', { text: 'hi' }), false);
  assert.equal(F.dropsChannel('guide:say', { text: 'hi' }), false);
});

function bareSession() {
  const sent = [], logs = [];
  const g = Object.create(GuideSession.prototype);
  g.d = { log: (m) => logs.push(m), send: (c, p) => sent.push([c, p]), now: () => Date.now() };
  g.gen = 0; g.state = 'idle'; g.session = null;
  g.active = () => false;
  g.begin = async () => { g.began = true; };
  return { g, sent, logs };
}

test('GuideSession.start refuses a pointing ask (where is / show me where / guide me) and draws nothing', async () => {
  for (const ask of ['where is the settings icon', 'show me where to click', 'guide me', 'how do I export step by step on screen']) {
    for (const source of ['voice', 'typed']) {
      const { g, sent } = bareSession();
      assert.equal(await g.start(ask, source, { askedAt: 1 }), false);
      assert.equal(g.began, undefined); assert.equal(g.session, null); assert.equal(sent.length, 0);
    }
  }
});

test('a screen answer in words (opts.answer) is NOT removed: it still starts', async () => {
  const { g } = bareSession();
  assert.equal(await g.start('what is on my screen', 'voice', { answer: 'ask' }), true);
  assert.equal(g.began, true);
  assert.equal(g.session.answer, 'ask');
});

test('first-run tour and get-started tour never show', () => {
  assert.equal(Tour.shouldShow({ tour_pending: true }), false);
  assert.equal(Tour.shouldShow(Tour.onFirstWindow({})), false);
  assert.match(INDEX, /function tourStart\(from\) \{\n  if \(!Features\.GUIDE_ENABLED\) return;/);
  assert.match(INDEX, /helloFirstRun: \(\) => \{ if \(!Features\.GUIDE_ENABLED\) return false;/);
  assert.match(INDEX, /show: Features\.GUIDE_ENABLED && Tour\.shouldShow\(p\)/);
});

test('proactive tips: the "walkthroughs saved here" nudge is off; due-date plan nudges still work', () => {
  const p = createProactive({ now: () => new Date(2026, 11, 9, 10, 0, 0).getTime() });
  const wt = { forApp: () => [{ task: 'export marks' }] };
  p.tick({ fgWindow: { process: 'a.exe', title: 'A' }, walkthroughs: wt, snapshot: {}, quiet: false });
  const trig = p.tick({ fgWindow: { process: 'b.exe', title: 'B' }, walkthroughs: wt, snapshot: {}, quiet: false });
  assert.equal(trig, null);
  const due = createProactive({ now: () => new Date(2026, 11, 9, 10, 0, 0).getTime() })
    .tick({ snapshot: { tasks: [{ id: 1, title: 'Grade quiz', due_date: '2026-12-09' }] }, walkthroughs: wt, quiet: false });
  assert.ok(due && due.kind === 'plan');
});

test('index.js gates every other entry point', () => {
  const must = [
    /function send\(channel, data\) \{\n  if \(Features\.dropsChannel\(channel, data\)\) return;/,
    /async function selectAtCursor\(\) \{\n  if \(!Features\.GUIDE_ENABLED\) return;/,
    /function harnessStep\(\) \{\n  if \(!Features\.GUIDE_ENABLED\) return;/,
    /function walkFromSelection\(\) \{\n  if \(!Features\.GUIDE_ENABLED\)/,
    /async function assignmentRoute\(text, source\) \{\n  if \(!Features\.GUIDE_ENABLED\) return false;/,
    /function assignmentOn\(source, opts\) \{\n  if \(!Features\.GUIDE_ENABLED\) return Promise\.resolve\(\);/,
    /guide\.start = \(text, source, opts\) => \{ if \(!Features\.GUIDE_ENABLED && !\(opts && opts\.answer\)\) return answerStepsInWords/,
    /if \(!Features\.GUIDE_ENABLED\) \{ routeLog\('-> steps in words/,
    /\.\.\.\(Features\.GUIDE_ENABLED \? \[\{ id: 'walk'/,
    /Features\.GUIDE_ENABLED && process\.env\.DASH_ASSIGNMENT_BENCH/,
  ];
  for (const re of must) assert.match(INDEX, re);
});

test('how-do-I asks get words: the steps-in-words prompt forbids pointing and the answer path is Answer (no guide session)', () => {
  assert.match(F.STEPS_IN_WORDS_SYSTEM, /never point/);
  assert.match(INDEX, /function answerStepsInWords\(text, source, opts\) \{[\s\S]{0,300}answerPlain\(/);
});
