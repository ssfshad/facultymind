'use strict';
// "maximize" / "minimize": the window in front when nothing is named, a named app when one is, the real minimize
// (not Win+Down, which only restores a maximized window), and the ways a speech engine garbles these two words.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createExecutor, windowTarget } = require('../companion/src/reflex/executor');
const { fixHeard } = require('../companion/src/reflex/rules');
const { isAntonymPair, createHeardFixes } = require('../companion/src/learn/heard-fixes');
const { createStore } = require('../companion/src/learn/store');
const { soundsLike, similarity } = require('../companion/src/reflex/soundslike');
const fs = require('fs'), os = require('os'), path = require('path');

function exec(reply, { resolveApp } = {}) {
  const calls = [];
  const hands = { request: async (op, p) => { calls.push([op, p]); return typeof reply === 'function' ? reply(op, p) : reply; } };
  const e = createExecutor({ probe: { request: async () => ({ hwnd: 1 }) }, hands, shell: {}, log: () => {}, resolveApp });
  return { run: (d) => e.run(d), calls };
}

test('no name: the window in front is minimized or maximized through the helper by handle, never with Win+Down', async () => {
  const x = exec({ ok: true, found: true, title: 'Brave' });
  assert.equal((await x.run({ intent: 'minimize', clause: 'Minimize.' })).ok, true);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0][0], 'win.state');
  assert.equal(x.calls[0][1].verb, 'minimize');
  assert.equal(x.calls[0][1].name, undefined);                 // nothing named: the window in front
  assert.ok(x.calls[0][1].selfPid > 0);                        // so DASH never minimizes itself
  await x.run({ intent: 'maximize', clause: 'maximize this window' });
  assert.equal(x.calls[1][1].verb, 'maximize');
});

test('a named app is looked up by the sound of the name, and said as the real app name', async () => {
  const apps = [{ name: 'Brave', describe: 'Brave (brave, brave browser)' }, { name: 'Notepad', describe: 'Notepad (notepad)' }];
  const x = exec({ ok: true, found: true, title: 'Brave' }, { resolveApp: (n) => { const h = soundsLike('open ' + n, apps); return h ? h.app.name : null; } });
  await x.run({ intent: 'minimize', clause: 'Minimize Breve Browser.' });
  assert.equal(x.calls[0][1].name, 'Brave');                   // "Breve" heard, Brave meant
});

test('a named app that is not open says so, and nothing else is pressed', async () => {
  const x = exec({ ok: false, found: false });
  const r = await x.run({ intent: 'minimize', clause: 'minimize chrome' });
  assert.equal(r.ok, false); assert.match(r.error, /no open window for chrome/);
  assert.equal(x.calls.length, 1);                              // no fallback keystroke
});

test('refused (the desktop, the taskbar or DASH itself): reported, no fallback keystroke', async () => {
  const x = exec({ ok: false, found: true, refused: 'that is the desktop or the taskbar' });
  const r = await x.run({ intent: 'maximize', clause: 'maximize' });
  assert.equal(r.ok, false); assert.equal(x.calls.length, 1);
});

test('an older helper without the new op still works for the front window (the old keys)', async () => {
  const x = exec((op) => { if (op === 'win.state') throw new Error('unknown op'); return { ok: true }; });
  assert.equal((await x.run({ intent: 'minimize', clause: 'minimize' })).ok, true);
  assert.equal(x.calls[1][0], 'keys.chord');
});

test('who is named: nothing, "this", "it", "the window", "the browser" mean the window in front', () => {
  for (const c of ['maximize', 'Maximize.', 'minimize this window', 'minimize it', 'maximize the window', 'minimize the browser', 'please minimize now']) assert.equal(windowTarget(c, /max/i.test(c) ? 'maximize' : 'minimize'), null, c);
  assert.equal(windowTarget('Minimize Breve Browser.', 'minimize'), 'Breve');
  assert.equal(windowTarget('maximize the brave browser', 'maximize'), 'brave');
  assert.equal(windowTarget('please minimize chrome', 'minimize'), 'chrome');
  assert.equal(windowTarget('minimize file explorer', 'minimize'), 'file explorer');
});

test('speech-engine garbles of maximize and minimize are fixed, ordinary words are not', () => {
  assert.equal(fixHeard('Maxima is breve.'), 'maximize breve.');
  assert.equal(fixHeard('Maxima is breath.'), 'maximize breath.');
  assert.equal(fixHeard('Maximized.'), 'maximize.');
  assert.equal(fixHeard('Maximum.'), 'maximize.');
  assert.equal(fixHeard('Minimized.'), 'minimize.');
  assert.equal(fixHeard('Maximize Breve.'), 'Maximize Breve.');
  assert.equal(fixHeard('maximum volume please'), 'maximum volume please');
  assert.equal(fixHeard('what is the maximum speed'), 'what is the maximum speed');
});

test('opposites are never learned as a mishearing of each other, and the ones already learned are dropped', () => {
  assert.equal(isAntonymPair('Minimize this window', 'maximize this window'), true);
  assert.equal(isAntonymPair('close the tab', 'open the tab'), true);
  assert.equal(isAntonymPair('opn calculator', 'open calculator'), false);
  assert.equal(isAntonymPair('cross the file explorer', 'close the file explorer'), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-'));
  const hf = createHeardFixes({ store: createStore({ file: path.join(dir, 'h.json'), fallback: () => ({}) }), similarity });
  assert.equal(hf.learn('Minimize this window', 'maximize this window').ok, false);
  assert.equal(hf.learn('Minimize this window', 'maximize this window', { force: true }).ok, false);   // not even when forced
  hf.learn('Maxim is this window', 'maximize this window');
  assert.equal(hf.removeWhere((p) => isAntonymPair(p.heard, p.meant)), 0);
});
