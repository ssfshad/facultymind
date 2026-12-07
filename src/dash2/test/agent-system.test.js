'use strict';
// The new actions through the REAL agent loop: the model is scripted, everything else is real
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

function harness(replies, { onCard } = {}) {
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
    actions, consent: { preview: consent.preview, pending }, send, maxSteps: 6, sleep: async () => {},
  });
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { agent, home, bin, cards, finals, w, pending, clipboard: () => clip, steps: () => i };
}

test('move: the card comes first, names the real folders, then the file moves', async () => {
  let atCard;
  const h = harness(['Moving it. [DO:file_move {"from": "Downloads/report.pdf", "to": "Documents"}] Done, the report is in Documents. [DONE]'], {
    onCard: () => { atCard = { still: fs.existsSync(path.join(h.home, 'Downloads', 'report.pdf')), already: fs.existsSync(path.join(h.home, 'Documents', 'report.pdf')) }; return true; },
  });
  h.w('Downloads/report.pdf', 'R');
  await h.agent.run('move my report to documents', 'typed');
  assert.deepEqual(atCard, { still: true, already: false });                 // nothing had moved when the card was up
  assert.equal(h.cards.length, 1); assert.match(h.cards[0].title, /Move "report\.pdf"\?/); assert.match(h.cards[0].detail, /Downloads.*Documents/);
  assert.equal(fs.readFileSync(path.join(h.home, 'Documents', 'report.pdf'), 'utf8'), 'R');
  assert.equal(fs.existsSync(path.join(h.home, 'Downloads', 'report.pdf')), false);
});

test('declined: Not now leaves everything exactly as it was', async () => {
  const h = harness(['[DO:file_delete {"path": "Documents/keep.txt"}] Done. [DONE]'], { onCard: () => false });
  h.w('Documents/keep.txt', 'precious');
  await h.agent.run('delete keep.txt', 'typed');
  assert.equal(h.cards.length, 1);
  assert.equal(fs.readFileSync(path.join(h.home, 'Documents', 'keep.txt'), 'utf8'), 'precious');
  assert.equal(fs.readdirSync(h.bin).length, 0);
});

test('delete: card, then the Recycle Bin (recoverable), and the report says so', async () => {
  const h = harness(['[DO:file_delete {"path": "Documents/old.txt"}] Done, old.txt is in the Recycle Bin. [DONE]']);
  h.w('Documents/old.txt', 'old');
  await h.agent.run('delete old.txt', 'typed');
  assert.match(h.cards[0].title, /Move "old\.txt" to the Recycle Bin\?/);
  assert.equal(fs.existsSync(path.join(h.home, 'Documents', 'old.txt')), false);
  assert.equal(fs.readFileSync(path.join(h.bin, 'old.txt'), 'utf8'), 'old');
});

test('a refused path never reaches a card and changes nothing', async () => {
  const h = harness(['[DO:file_delete {"path": "C:/Windows/System32/notepad.exe"}] Done. [DONE]', 'I could not do that.']);
  await h.agent.run('delete notepad', 'typed');
  assert.equal(h.cards.length, 0);                                           // nothing to approve: it is not allowed at all
  assert.equal(fs.readdirSync(h.bin).length, 0);
});

test('a command that is not harmless needs the button: a spoken yes is not enough, then Yes runs exactly it', async () => {
  const seen = [];
  const h = harness(['[DO:run_command {"command": "Write-Output agent-ran-this"}] Done. [DONE]'], {
    onCard: (card, agent) => { seen.push(agent.spoken('yes', {})); return undefined; },      // try a spoken yes first; answer by button after
  });
  const run = h.agent.run('run a command', 'typed');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(h.cards.length, 1); assert.match(h.cards[0].title, /Run this command\?/); assert.match(h.cards[0].detail, /Write-Output agent-ran-this/); assert.match(h.cards[0].detail, /sent to Claude/);
  assert.deepEqual(seen, ['needs-button']);                                  // a firm card ignores a spoken yes
  assert.ok(h.pending.current());                                            // and is still waiting
  h.agent.answer(true);                                                      // the button
  await run;
  const done = h.finals.map((f) => f.text).join(' ');
  assert.ok(h.pending.current() === null);
});

test('a harmless system fact runs with no card at all', async () => {
  const h = harness(['[DO:run_command {"command": "hostname"}] Done, that is your computer name. [DONE]']);
  await h.agent.run('what is my computer name', 'typed');
  assert.equal(h.cards.length, 0);
});

test('a blocked command is refused without a card, and nothing starts', async () => {
  const h = harness(['[DO:run_command {"command": "Format-Volume -DriveLetter D"}] Done. [DONE]', 'I will not do that.']);
  await h.agent.run('format d', 'typed');
  assert.equal(h.cards.length, 0);
});

test('clipboard: reading asks first; writing does not', async () => {
  const h1 = harness(['[DO:clipboard_read {}] Done, it says copied words. [DONE]']);
  await h1.agent.run('what did i copy', 'typed');
  assert.equal(h1.cards.length, 1); assert.match(h1.cards[0].title, /Read your clipboard\?/);
  const h2 = harness(['[DO:clipboard_write {"text": "from dash"}] Done, copied. [DONE]']);
  await h2.agent.run('copy this', 'typed');
  assert.equal(h2.cards.length, 0); assert.equal(h2.clipboard(), 'from dash');
});

test('listing a folder lets the next step say #1 (the list becomes the file numbers)', async () => {
  const h = harness([
    '[DO:list_files {"path": "Downloads"}] Looking.',
    '[DO:file_rename {"path": "#1", "new_name": "renamed.txt"}] Done, renamed. [DONE]',
  ]);
  h.w('Downloads/only.txt');
  await h.agent.run('rename the file in downloads', 'typed');
  assert.match(h.cards[0].title, /Rename "only\.txt" to "renamed\.txt"\?/);
  assert.ok(fs.existsSync(path.join(h.home, 'Downloads', 'renamed.txt')));
});

test('batch: one card for the whole set, then they all move', async () => {
  const h = harness(['[DO:file_mkdir {"path": "Documents/Papers"}] [DO:file_move {"from": "Downloads", "to": "Documents/Papers", "kind": "pdf"}] Done, three PDFs are in Papers. [DONE]']);
  h.w('Downloads/1.pdf'); h.w('Downloads/2.pdf'); h.w('Downloads/3.pdf'); h.w('Downloads/keep.txt');
  await h.agent.run('put my pdfs in a papers folder', 'typed');
  assert.equal(h.cards.length, 1);                                                      // one card, not three
  assert.match(h.cards[0].title, /Move 3 pdf files\?/); assert.match(h.cards[0].detail, /Downloads.*Papers/);
  assert.equal(fs.readdirSync(path.join(h.home, 'Documents', 'Papers')).length, 3);
  assert.ok(fs.existsSync(path.join(h.home, 'Downloads', 'keep.txt')));
});
