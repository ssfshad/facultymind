'use strict';
// Saved runs and ready-made runs through the REAL agent loop (idea 6, 10). The model is scripted; if it is called at all, the count shows it.
// (copied harness): the model is scripted, everything else is real
// (planning, approval cards, file operations, command runs). What matters here is the ORDER:
// the card appears before anything changes, and a refused or declined step changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HandsAgent } = require('../companion/src/hands/agent');
const { createActions } = require('../companion/src/hands/actions');
const { createSystem } = require('../companion/src/hands/system');
const consent = require('../companion/src/hands/consent');

function harness(replies, { onCard, macros } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-agent-'));
  const home = path.join(base, 'Users', 'tester'); const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  let clip = 'copied words';
  const system = createSystem({
    home, userData: path.join(home, 'AppData', 'DASH'), getPath: (n) => path.join(home, n[0].toUpperCase() + n.slice(1)),
    trash: async (p) => fs.renameSync(p, path.join(bin, path.basename(p))), driveKind: async () => 'Fixed',
    clipboard: { readText: () => clip, writeText: (t) => { clip = t; } },
  });
  const actions = createActions({ probe: { request: async () => ({}) }, hands: { request: async () => ({ ok: true }) }, shell: {}, launchApp() {}, apps: [], searchFiles: async () => [], openPath: async () => '', system });
  const pending = consent.createPending();
  const cards = [], finals = [];
  let agent;
  const send = (channel, p) => {
    if (channel === 'guide:bubble' && p && p.kicker === 'ask first') {
      const card = { title: p.text, detail: p.hint };
      cards.push(card);
      setImmediate(() => { const decision = onCard ? onCard(card, agent, cards.length) : true; if (decision !== undefined) agent.answer(decision); });
    } else if (channel === 'guide:bubble' && p && p.kicker !== 'ask first') finals.push(p);
  };
  let i = 0;
  agent = new HandsAgent({
    read: async () => ({ fg: { hwnd: 1, title: 'Terminal', process: 'WindowsTerminal' }, elements: [{ id: 1, name: 'x', type: 'Button', rect: { x: 0, y: 0, w: 10, h: 10 } }], cap: null, originPhys: { x: 0, y: 0 } }),
    llm: () => ({ ready: true, provider: 'fake', complete: async () => replies[Math.min(i++, replies.length - 1)] }),
    actions, consent: { preview: consent.preview, pending }, send, maxSteps: 6, sleep: async () => {}, macros,
  });
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { agent, home, bin, cards, finals, w, pending, clipboard: () => clip, steps: () => i };
}


const { createStore } = require('../companion/src/learn/store');
const { createMacros } = require('../companion/src/learn/macros');
const mkMacros = () => createMacros({ store: createStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mac-')), 'm.json'), fallback: () => ({}) }) });
const MOVE = 'Moving it. [DO:file_move {"from": "Downloads/report.pdf", "to": "Documents"}] Done, the report is in Documents. [DONE]';

test('a finished task is saved, and the same words next time replay it with no model call and the same card', async () => {
  const macros = mkMacros();
  const a = harness([MOVE], { macros });
  a.w('Downloads/report.pdf', 'R');
  await a.agent.run('move my report to documents', 'typed');
  assert.equal(a.steps(), 1);                                   // the model was asked once
  assert.equal(macros.count(), 1);
  // a fresh world, the same words
  const b = harness(['SHOULD NOT BE ASKED [DONE]'], { macros });
  b.w('Downloads/report.pdf', 'R2');
  await b.agent.run('Please move my report to documents.', 'typed');
  assert.equal(b.steps(), 0);                                   // no model call
  assert.equal(b.cards.length, 1);                              // the approval card still came first
  assert.match(b.cards[0].title, /Move "report.pdf"?/);
  assert.equal(fs.readFileSync(path.join(b.home, 'Documents', 'report.pdf'), 'utf8'), 'R2');
  assert.equal(macros.list()[0].uses, 1);
});

test('declining the card on a replay changes nothing and does not count as a use', async () => {
  const macros = mkMacros();
  const a = harness([MOVE], { macros }); a.w('Downloads/report.pdf'); await a.agent.run('move my report to documents', 'typed');
  const b = harness(['x [DONE]'], { macros, onCard: () => false }); b.w('Downloads/report.pdf');
  await b.agent.run('move my report to documents', 'typed');
  assert.equal(fs.existsSync(path.join(b.home, 'Downloads', 'report.pdf')), true);
  assert.equal(macros.list()[0].uses, 0);
});

test('a replay that cannot work (the file is gone) hands over to the model, and two such failures drop it', async () => {
  const macros = mkMacros();
  const a = harness([MOVE], { macros }); a.w('Downloads/report.pdf'); await a.agent.run('move my report to documents', 'typed');
  const b = harness(['I could not find it. [DONE]'], { macros });            // no report.pdf in this world
  await b.agent.run('move my report to documents', 'typed');
  assert.equal(b.steps(), 1);                                                  // the model took over
  assert.equal(macros.list()[0].fails, 1);
  const c = harness(['still nothing [DONE]'], { macros });
  await c.agent.run('move my report to documents', 'typed');
  assert.equal(macros.count(), 0);                                             // dropped after the second failure
});

test('a task that clicked is never saved', async () => {
  const macros = mkMacros();
  const a = harness(['Clicking. [DO:click {"id": 1}] Done. [DONE]'], { macros });
  await a.agent.run('click the thing', 'typed');
  assert.equal(macros.count(), 0);
});

test('prebaked steps (spoken file skills) run through the same card and action, with no model', async () => {
  const h = harness(['SHOULD NOT BE ASKED [DONE]'], { macros: mkMacros() });
  h.w('Desktop/budget.xlsx', 'B');
  await h.agent.run('copy budget to downloads', 'typed', { prebaked: [{ name: 'file_copy', args: { from: path.join(h.home, 'Desktop', 'budget.xlsx'), to: path.join(h.home, 'Downloads') } }], say: 'Copying budget.' });
  assert.equal(h.steps(), 0);
  assert.equal(h.cards.length, 0);                                             // a copy needs no card
  assert.equal(fs.readFileSync(path.join(h.home, 'Downloads', 'budget.xlsx'), 'utf8'), 'B');
  assert.equal(fs.readFileSync(path.join(h.home, 'Desktop', 'budget.xlsx'), 'utf8'), 'B');
});
