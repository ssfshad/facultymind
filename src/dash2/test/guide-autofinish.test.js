'use strict';
// "Show me where the WhatsApp icon is": the answer is one step, flagged last by the model. It used to wait for a
// click or Next every time. Now it ends by itself, and any other way of ending it still wins.
const test = require('node:test');
const assert = require('node:assert/strict');
const { GuideSession, LAST_STEP_DWELL_MS } = require('../companion/src/guide/session');

function session({ lastStep = true, replay = null } = {}) {
  const sent = [], logs = [];
  const g = Object.create(GuideSession.prototype);
  g.d = { log: (m) => logs.push(m), send: (ch, p) => sent.push([ch, p]), probe: null, now: () => Date.now() };
  g.gen = 1; g.state = 'pointing';
  g.session = { id: 's1', task: 'where is whatsapp', source: 'voice', lastStep, replay, steps: [{ confirmed: 'model' }], T: null, startedAt: 0 };
  g.saidThisStep = () => true; g.setState = (st) => { g.state = st; }; g.logTiming = () => {}; g.remember = () => {};
  return { g, sent, logs };
}
const types = (sent) => sent.map((x) => x[0] + (x[1] && x[1].text ? ':' + x[1].text : ''));

test('the dwell is long enough to read and hear it, not forever', () => {
  assert.ok(LAST_STEP_DWELL_MS >= 6000 && LAST_STEP_DWELL_MS <= 15000);
});

test('a final step finishes by itself, quietly: no "Done." bubble over the answer, no keep offer', async () => {
  const { g, sent, logs } = session();
  g.armAutoFinish(30);
  await new Promise((r) => setTimeout(r, 90));
  assert.ok(logs.some((l) => /finishing on its own/.test(l)));
  assert.ok(!sent.some(([ch]) => ch === 'guide:bubble'));                 // nothing painted over the pointer's own bubble
  const done = sent.find(([ch]) => ch === 'guide:done');
  assert.ok(done, 'guide:done clears the pointer'); assert.equal(done[1].offerKeep, false);
  assert.equal(g.state, 'idle'); assert.equal(g.session, null);
});

test('clicking, Next, Esc or anything that stops the watch cancels the timer (no double finish)', async () => {
  const { g, sent } = session();
  g.armAutoFinish(40);
  g.stopWatch();                                                          // what advance(), dismiss() and finish() all call first
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(g.state, 'pointing'); assert.equal(sent.length, 0); assert.equal(g.autoFinishTimer, null);
});

test('it never fires into a different session or a state that has moved on', async () => {
  const a = session(); a.g.armAutoFinish(30); a.g.session = { id: 'other' };                 // a new ask replaced the session
  const b = session(); b.g.armAutoFinish(30); b.g.state = 'reading';                         // the person already went on
  const c = session(); c.g.armAutoFinish(30); c.g.gen = 2;                                   // dismissed (gen moves on dismiss)
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(a.sent.length + b.sent.length + c.sent.length, 0);
});

test('a normal finish (not quiet) still says Done and offers to keep a trusted walkthrough', async () => {
  const { g, sent } = session();
  g.finish('All set.');
  assert.ok(types(sent).includes('guide:bubble:All set.'));
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(sent.find(([ch]) => ch === 'guide:done')[1].offerKeep, true);
});

test('"show me" / "point out" (once): arrival arms the quiet finish, and a click or Next ends it instead of advancing', async () => {
  const { g, sent, logs } = session({ lastStep: false });
  g.session.once = true;
  g.state = 'unwinding'; g.session.seq = 1; g.startWatch = () => {};
  g.onArrived(1);
  assert.ok(g.autoFinishTimer, 'the timer is armed even though the model did not say last step');
  g.clearAutoFinish();
  await g.advance('next');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(logs.some((l) => /point-once: done/.test(l)));
  assert.equal(g.state, 'idle'); assert.equal(g.session, null);
  assert.ok(sent.some(([ch]) => ch === 'guide:done'));
});

test('a normal walkthrough (not once) is unchanged: no timer unless the model said last step', () => {
  const { g } = session({ lastStep: false });
  g.state = 'unwinding'; g.session.seq = 1; g.startWatch = () => {};
  g.onArrived(1);
  assert.equal(g.autoFinishTimer || null, null);
});
