'use strict';
// DASH-TOOLS: the one action that hands a request to FacultyMind itself. It passes plain words through
// and gets back one bit; nothing FacultyMind knows returns to the model. Checked on its own and through
// the real agent loop (the model is scripted).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppBridge } = require('../companion/src/hands/app-bridge');
const { HandsAgent } = require('../companion/src/hands/agent');
const { createActions } = require('../companion/src/hands/actions');
const { systemFor } = require('../companion/src/hands/prompt');
const consent = require('../companion/src/hands/consent');

test('app: the words go through as they are, and only "took it" or "did not" comes back', async () => {
  const seen = [];
  const b = createAppBridge({ route: async (text, meta) => { seen.push([text, meta]); return /remind/.test(text); } });
  const yes = await b.actions.app({ ask: '  remind me at 4 to   call the dean ' });
  assert.equal(yes.ok, true); assert.equal(yes.noLook, true);
  assert.match(yes.report, /FacultyMind took "remind me at 4 to call the dean"/);
  assert.match(yes.report, /what it found stays there/);
  assert.deepEqual(seen[0], ['remind me at 4 to call the dean', { source: 'typed', fromAgent: true }]);
  const no = await b.actions.app({ ask: 'paint my house' });
  assert.equal(no.ok, false); assert.match(no.report, /did not recognise "paint my house"/);
});

test('app: nothing to hand over, no way to reach FacultyMind, and a router that throws', async () => {
  const b = createAppBridge({ route: async () => { throw new Error('window gone'); } });
  assert.match((await b.actions.app({})).report, /nothing to hand to FacultyMind/);
  const thrown = await b.actions.app({ ask: 'open my schedule' });
  assert.equal(thrown.ok, false); assert.match(thrown.report, /could not take that just now \(window gone\)/);
  const alone = createAppBridge({});
  assert.match((await alone.actions.app({ ask: 'open my schedule' })).report, /not reachable/);
  // Anything FacultyMind's router returns that is not exactly true is "did not take it".
  for (const v of [false, null, undefined, 'yes', 1, {}]) { const x = createAppBridge({ route: async () => v }); assert.equal((await x.actions.app({ ask: 'open my schedule' })).ok, false, String(v)); }
});

test('app: a very long ask is cut, it has no card of its own, and the task list names the step', async () => {
  let got = '';
  const b = createAppBridge({ route: async (t) => { got = t; return true; } });
  await b.actions.app({ ask: 'x'.repeat(2000) });
  assert.ok(got.length <= 300);
  assert.equal(await b.plan({ name: 'app', args: {} }), null);
  assert.equal(b.preview({ kind: 'app' }), null);
  assert.equal(b.stepLine('app'), 'Asking FacultyMind'); assert.equal(b.stepLine('click'), null);
});

test('through the agent: one step of a longer task goes to FacultyMind, with no screenshot taken', async () => {
  const asked = [];
  const bridge = createAppBridge({ route: async (t) => { asked.push(t); return true; } });
  const actions = createActions({ probe: { request: async () => ({}) }, hands: { request: async () => ({ ok: true }) }, shell: {}, launchApp() {}, apps: [], searchFiles: async () => [], openPath: async () => '', extras: [bridge], sleep: async () => {} });
  const replies = ['Setting the reminder. [DO:app {"ask": "remind me at 4 to send the syllabus to the dean"}]', 'Done, FacultyMind has the reminder. [DONE]'];
  const prompts = []; let i = 0, reads = 0;
  const agent = new HandsAgent({
    read: async () => { reads++; return { fg: null, elements: [], cap: null, originPhys: { x: 0, y: 0 } }; },
    glance: async () => ({ fg: { hwnd: 1, title: 'FacultyMind', process: 'electron' } }), needsLook: () => false,
    llm: () => ({ ready: true, provider: 'fake', complete: async (p) => { prompts.push(p); return replies[Math.min(i++, replies.length - 1)]; } }),
    actions, consent: { preview: consent.preview, pending: consent.createPending() }, send() {}, maxSteps: 4, sleep: async () => {}, system: systemFor(actions.names),
  });
  await agent.run('remind me at four to send the syllabus to the dean', 'typed');
  assert.deepEqual(asked, ['remind me at 4 to send the syllabus to the dean']);
  assert.equal(reads, 0, 'FacultyMind coming to the front is not a reason to photograph it');
  assert.match(prompts[0].system, /\[DO:app \{"ask"/);
  assert.match(prompts[1].turns[0].text, /app: FacultyMind took "remind me at 4/);
  assert.equal(agent.last.outcome, 'ok');
});
