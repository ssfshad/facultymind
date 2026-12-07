'use strict';
// The live path: tasks are on, so a Hands ask runs through the task executor, which wraps the agent's
// actions and its approval card. This runs the new actions through that wrapper and answers the card the
// way the task system does (executor.answer).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HandsAgent } = require('../companion/src/hands/agent');
const { createActions } = require('../companion/src/hands/actions');
const { createSystem, MAX_OUT } = require('../companion/src/hands/system');
const { createHandsExecutor, stepLine } = require('../companion/src/tasks/executors/hands');
const consent = require('../companion/src/hands/consent');

function build(replies) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-exec-'));
  const home = path.join(base, 'Users', 'tester'); const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  const system = createSystem({ home, userData: path.join(home, 'AppData', 'DASH'), getPath: (n) => path.join(home, n[0].toUpperCase() + n.slice(1)), trash: async (p) => fs.renameSync(p, path.join(bin, path.basename(p))), driveKind: async () => 'Fixed' });
  const actions = createActions({ probe: { request: async () => ({}) }, hands: { request: async () => ({ ok: true }) }, shell: {}, launchApp() {}, apps: [], searchFiles: async () => [], openPath: async () => '', system });
  let i = 0;
  const agent = new HandsAgent({
    read: async () => ({ fg: { hwnd: 1, title: 'Terminal', process: 'WindowsTerminal' }, elements: [{ id: 1, name: 'x', type: 'Button', rect: { x: 0, y: 0, w: 10, h: 10 } }], cap: null, originPhys: { x: 0, y: 0 } }),
    llm: () => ({ ready: true, provider: 'fake', complete: async () => replies[Math.min(i++, replies.length - 1)] }),
    actions, consent: { preview: consent.preview, pending: consent.createPending() }, send() {}, maxSteps: 6, sleep: async () => {},
  });
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { agent, home, bin, w };
}

async function runTask(replies, setup, decide) {
  const b = build(replies); setup(b);
  const exec = createHandsExecutor({ agent: () => b.agent });
  const events = [];
  const task = { id: 't1', executor: 'hands', request: 'do the thing', source: 'typed', createdAt: new Date().toISOString() };
  const ctx = { signal: null, resumed: false, emit: (type, data) => { events.push({ type, data }); if (type === 'needs_input' && data.kind === 'consent') setImmediate(() => exec.answer(task, decide(data), 'button')); } };
  await exec.run(task, ctx);
  return { b, events };
}

test('move through the task executor: step line, consent card, answered, then done', async () => {
  const { b, events } = await runTask(['Moving it. [DO:file_move {"from": "Downloads/r.pdf", "to": "Documents"}] Done, it is in Documents. [DONE]'], (x) => x.w('Downloads/r.pdf', 'R'), () => true);
  const types = events.map((e) => e.type);
  assert.ok(types.includes('started') && types.includes('needs_input') && types.includes('answered') && types.includes('done'), types.join(','));
  const card = events.find((e) => e.type === 'needs_input').data;
  assert.match(card.text, /Move "r\.pdf"\?/); assert.equal(card.kind, 'consent');
  assert.equal(events.find((e) => e.type === 'step').data.line, 'Moving a file');
  assert.equal(events.find((e) => e.type === 'answered').data.value, true);
  assert.equal(fs.readFileSync(path.join(b.home, 'Documents', 'r.pdf'), 'utf8'), 'R');
});

test('declined through the executor: the task is cancelled and nothing is touched', async () => {
  const { b, events } = await runTask(['[DO:file_delete {"path": "Documents/keep.txt"}] Done. [DONE]'], (x) => x.w('Documents/keep.txt', 'keep'), () => false);
  assert.ok(events.some((e) => e.type === 'cancelled' && e.data.reason === 'declined'));
  assert.equal(fs.readFileSync(path.join(b.home, 'Documents', 'keep.txt'), 'utf8'), 'keep');
  assert.equal(fs.readdirSync(b.bin).length, 0);
});

test('a command card through the executor is firm and names the exact command', async () => {
  const { events } = await runTask(['[DO:run_command {"command": "Write-Output via-executor"}] Done. [DONE]'], () => {}, () => true);
  const card = events.find((e) => e.type === 'needs_input').data;
  assert.match(card.text, /Run this command\?/); assert.match(card.hint, /Write-Output via-executor/);
  assert.ok(events.some((e) => e.type === 'done'));
});

test('every new action has a readable status line', () => {
  const lines = {
    list_files: 'Looking in a folder', file_mkdir: 'Making a folder', file_copy: 'Copying a file', file_move: 'Moving a file', file_rename: 'Renaming a file',
    file_delete: 'Moving a file to the Recycle Bin', run_command: 'Running a command', clipboard_read: 'Reading the clipboard', clipboard_write: 'Copying to the clipboard', list_windows: 'Checking open windows',
  };
  for (const [name, want] of Object.entries(lines)) assert.equal(stepLine({ name, args: {} }, {}, null), want);
  assert.equal(stepLine({ name: 'window', args: { op: 'snap_left' } }, {}, null), 'Snap left a window');
  assert.ok(MAX_OUT > 0);
});
