'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../companion/src/learn/store');
const { createMacros, normGoal, PROMOTE_AFTER } = require('../companion/src/learn/macros');
const { createNames } = require('../companion/src/learn/names');
const FS = require('../companion/src/learn/fileskills');
const { similarity } = require('../companion/src/reflex/soundslike');

const mkMacros = () => createMacros({ store: createStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mac-')), 'm.json'), fallback: () => ({}) }), sensitive: (t) => /password/i.test(t) });

test('goals match across polite wording and punctuation', () => {
  assert.equal(normGoal('Please open Notepad and type hello.'), 'open notepad and type hello');
  assert.equal(normGoal('hey dash, could you open notepad and type hello for me'), 'open notepad and type hello');
});

test('only repeatable steps are kept: no clicks, no deletes, no commands, no private text', () => {
  const m = mkMacros();
  const ok = [{ name: 'open_app', args: { name: 'Notepad' } }, { name: 'type', args: { text: 'hello' }, app: 'notepad' }];
  assert.ok(m.record('open notepad and type hello', ok).ok);
  assert.equal(m.record('click the thing', [{ name: 'click', args: { x: 1, y: 2 } }]).ok, false);
  assert.equal(m.record('delete it', [{ name: 'file_delete', args: { path: 'C:/x' } }]).ok, false);
  assert.equal(m.record('run it', [{ name: 'run_command', args: { command: 'ls' } }]).ok, false);
  assert.equal(m.record('type my secret', [{ name: 'type', args: { text: 'my password is 1' } }]).ok, false);
  assert.equal(m.record('move many', [{ name: 'file_move', args: { from: 'a', to: 'b', kind: 'pdf' } }]).ok, false);
  assert.equal(m.record('had a failure', ok, { clean: false }).ok, false);
  assert.equal(m.count(), 1);
  assert.equal(m.find('Open Notepad and type hello!').steps.length, 2);
  assert.equal(m.find('open notepad and type hello').steps[1].app, 'notepad');
});

test('three clean replays promote it once; two failed replays in a row drop it', () => {
  const m = mkMacros();
  m.record('open brave', [{ name: 'open_app', args: { name: 'Brave' } }]);
  const flags = []; for (let i = 0; i < PROMOTE_AFTER + 1; i++) flags.push(m.replayed('open brave'));
  assert.deepEqual(flags, [false, false, true, false]);
  assert.equal(m.promoted('open brave'), true);
  m.replayFailed('open brave'); assert.equal(m.count(), 1);
  m.replayFailed('open brave'); assert.equal(m.count(), 0);
});

// ---- file skills ----
function tree() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fsk-'));
  const mk = (rel, body) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); if (body !== undefined) fs.writeFileSync(p, body); else fs.mkdirSync(p, { recursive: true }); };
  mk('Documents/Physics Notes'); mk('Documents/Physics Notes/lab report.docx', 'x'); mk('Downloads'); mk('Desktop/budget 2026.xlsx', 'x'); mk('Documents/Taxes');
  return home;
}
async function setup() {
  const home = tree();
  const names = createNames({ store: createStore({ file: path.join(home, 'n.json'), fallback: () => ({}) }), homedir: home, similarity });
  await names.scan();
  return { home, deps: { names, home, isApp: (n) => /^(?:chrome|notepad|word)$/i.test(n) } };
}

test('file skills: grammar', () => {
  assert.deepEqual(FS.parse('open the physics notes folder'), { kind: 'open_folder', name: 'physics notes' });
  assert.deepEqual(FS.parse('rename lab report to final report please'), { kind: 'rename', name: 'lab report', to: 'final report' });
  assert.deepEqual(FS.parse('copy budget to downloads'), { kind: 'copy', name: 'budget', to: 'downloads' });
  assert.deepEqual(FS.parse('make a folder called taxes in documents'), { kind: 'mkdir', name: 'taxes', where: 'documents' });
  assert.equal(FS.parse('select all'), null);
  assert.equal(FS.parse('what is the weather'), null);
});

test('file skills: names resolve to real paths and become file actions', async () => {
  const { home, deps } = await setup();
  const open = FS.plan('open the physics notes folder', deps);
  assert.deepEqual(open.steps, [{ name: 'open_path', args: { path: path.join(home, 'Documents', 'Physics Notes') } }]);
  const ren = FS.plan('rename lab report to final report', deps);
  assert.equal(ren.steps[0].name, 'file_rename'); assert.equal(ren.steps[0].args.new_name, 'final report.docx');   // extension kept
  const cp = FS.plan('copy budget to downloads', deps);
  assert.deepEqual(cp.steps[0], { name: 'file_copy', args: { from: path.join(home, 'Desktop', 'budget 2026.xlsx'), to: path.join(home, 'Downloads') } });
  const mk = FS.plan('make a folder called receipts in documents', deps);
  assert.deepEqual(mk.steps[0], { name: 'file_mkdir', args: { path: path.join(home, 'Documents', 'receipts') } });
  assert.equal(FS.plan('open the budget file', deps).steps[0].name, 'open_path');
});

test('file skills never guess: apps, unknown names and bad names fall through', async () => {
  const { deps } = await setup();
  assert.equal(FS.plan('open chrome', deps), null);                       // an app, not a file
  assert.equal(FS.plan('open the zebra folder', deps), null);
  assert.equal(FS.plan('rename nothing here to x', deps), null);
  assert.equal(FS.plan('make a folder called a/b', deps), null);
});
