'use strict';
// The built-in fast commands: key combinations (said as phrases or spelled out), side by side, close, the common
// mishearings, reusing a running app, and the "no no" correction suggestions.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../companion/src/reflex/common');
const { RULES, fixHeard } = require('../companion/src/reflex/rules');
const { createExecutor } = require('../companion/src/reflex/executor');
const { suggest, parseChoice } = require('../companion/src/learn/suggest');
const { similarity } = require('../companion/src/reflex/soundslike');
const VK = C.VK;

const intentOf = (t) => { for (const [n, re] of RULES) if (re.test(t)) return n; return null; };

test('"use keyboard ...": the keys are said in words, strictly', () => {
  assert.deepEqual(C.spokenKeys('use keyboard windows d').chord, [VK.WIN, 0x44]);
  assert.deepEqual(C.spokenKeys('Use keyboard shift tab.').chord, [VK.SHIFT, VK.TAB]);
  assert.deepEqual(C.spokenKeys('hey dash press control c').chord, [VK.CTRL, 0x43]);
  assert.deepEqual(C.spokenKeys('use keyboard control alt dee').chord, [VK.CTRL, VK.ALT, 0x44]);      // "dee" is the letter D
  assert.deepEqual(C.spokenKeys('use keyboard windows plus shift s').chord, [VK.WIN, VK.SHIFT, 0x53]);
  assert.deepEqual(C.spokenKeys('use keyboard control page down').chord, [VK.CTRL, VK.PGDN]);
  assert.deepEqual(C.spokenKeys('use keyboard f five').chord, [0x74]);                                 // "f five" is F5
  assert.deepEqual(C.spokenKeys('use keyboard f5').chord, [0x74]);
  assert.deepEqual(C.spokenKeys('press windows key').chord, [VK.WIN]);
  assert.equal(C.spokenKeys('press the submit button'), null);                                        // a task for Hands, not keys
  assert.equal(C.spokenKeys('use keyboard control'), null);                                           // a modifier alone is not a shortcut
  assert.equal(C.spokenKeys('use the keyboard to write my essay'), null);
});

test('chords that cannot be undone are refused', () => {
  assert.match(C.refusedChord(C.spokenKeys('use keyboard shift delete').chord), /deletes for good/);
  assert.match(C.refusedChord(C.spokenKeys('use keyboard control alt delete').chord), /security/);
  assert.equal(C.refusedChord([VK.CTRL, 0x43]), null);
});

test('common one to five word commands map to the right keys, and only as the whole sentence', () => {
  const k = (t) => { const r = C.commonKey(t); return r && r.chord.join(','); };
  assert.equal(k('select all'), [VK.CTRL, 0x41].join(','));
  assert.equal(k('Reload, please.'), '116');
  assert.equal(k('show desktop'), [VK.WIN, 0x44].join(','));
  assert.equal(k('switch window'), [VK.ALT, VK.TAB].join(','));
  assert.equal(k('task manager'), [VK.CTRL, VK.SHIFT, VK.ESC].join(','));
  assert.equal(k('reopen tab'), [VK.CTRL, VK.SHIFT, 0x54].join(','));
  assert.equal(k('previous tab'), [VK.CTRL, VK.SHIFT, VK.TAB].join(','));
  assert.equal(k('redo this'), [VK.CTRL, 0x59].join(','));
  assert.equal(k('i want to select all my files'), null);
  assert.equal(k('delete'), null);                                                                     // never a bare delete
  assert.equal(k('submit'), null);
  assert.equal(k('top'), null);
});

test('the quick-command rules pick the new intents without disturbing the old ones', () => {
  assert.equal(intentOf('use keyboard windows d'), 'keys');
  assert.equal(intentOf('select all'), 'keys');
  assert.equal(intentOf('put brave and notepad side by side'), 'side_by_side');
  assert.equal(intentOf('close brave'), 'close_window');
  assert.equal(intentOf('close this window'), 'close_window');
  assert.equal(intentOf('close tab'), 'close_tab');                                                    // tabs keep Ctrl+W
  assert.equal(intentOf('new tab'), 'new_tab');
  assert.equal(intentOf('switch tab'), 'next_tab');
  assert.equal(intentOf('open brave'), 'open_app');
  assert.equal(intentOf('snap left'), 'snap_left');
  assert.equal(intentOf('minimize'), 'minimize');
});

test('no built-in key phrase is also one of the pill commands of DASH itself (those are answered first and would swallow it)', () => {
  const { selfCommands } = require('../companion/src/knot-moves');
  const { splitClauses } = require('../companion/src/reflex/router');
  const clash = C.allPhrases().filter((p) => selfCommands(p, splitClauses));
  assert.deepEqual(clash, []);
});

test('side by side and close: who is named', () => {
  assert.deepEqual(C.sideBySide('Put Brave and Notepad side by side.'), { a: 'Brave', b: 'Notepad' });
  assert.deepEqual(C.sideBySide('side by side with chrome'), { a: null, b: 'chrome' });
  assert.deepEqual(C.sideBySide('snap brave left and notepad right'), { a: 'brave', b: 'notepad' });
  assert.deepEqual(C.sideBySide('side by side'), { a: null, b: null });
  assert.equal(C.sideBySide('what is a side by side comparison'), null);
  assert.deepEqual(C.closeTarget('close brave'), { target: 'brave' });
  assert.deepEqual(C.closeTarget('close this window'), { target: null });
  assert.equal(C.closeTarget('close tab'), null);
  assert.equal(C.closeTarget('close the document'), null);
});

test('common mishearings are fixed; real words that look similar are not', () => {
  for (const [said, meant] of [['new tap', 'new tab'], ['snack left', 'snap left'], ['opn notepad', 'open notepad'], ['swich tab', 'switch tab'], ['scrol down', 'scroll down'], ['task manger', 'task manager'], ['use key board windows d', 'use keyboard windows d']]) assert.equal(fixHeard(said), meant, said);
  for (const same of ['closer look at this', 'opened the door', 'scrolls are long', 'switched off', 'Maximum volume please', 'a new tab is open']) assert.equal(fixHeard(same), same, same);
});

// ---- the executor ----
function exec(handler, extra = {}) {
  const calls = [];
  const hands = { request: async (op, p) => { calls.push([op, p]); return handler(op, p); } };
  const launched = [];
  const spawnFn = (exe, args) => { launched.push([exe, args]); return { on() {}, unref() {} }; };
  const e = createExecutor({ probe: { request: async () => ({ hwnd: 1 }) }, hands, shell: { openExternal: async () => {} }, log: () => {}, spawnFn, ...extra });
  return { run: (d) => e.run(d), calls, launched };
}
const BRAVE = { key: 'brave', name: 'Brave', appId: 'Brave.App' };

test('"open brave" with Brave already running brings it to the front and launches nothing', async () => {
  const x = exec((op) => (op === 'win.activate' ? { ok: true, found: true } : { ok: true }));
  const r = await x.run({ intent: 'open_app', app: BRAVE, clause: 'open brave' });
  assert.equal(r.ok, true);
  assert.equal(x.calls[0][0], 'win.activate'); assert.equal(x.calls[0][1].name, 'Brave');
});

test('...but not running: it is launched; "new window" asks for a second one even when it runs', async () => {
  let activate = 0;
  const x = exec((op) => { if (op === 'win.activate') { activate++; return { ok: false, found: false }; } return { ok: true }; });
  assert.equal((await x.run({ intent: 'open_app', app: BRAVE, clause: 'open brave' })).ok, true);
  assert.equal(activate, 1);
  const y = exec(() => ({ ok: true, found: true }));
  await y.run({ intent: 'open_app', app: BRAVE, clause: 'open brave new window' });
  assert.equal(y.calls.filter((c) => c[0] === 'win.activate').length, 0);                              // not even asked: a new window was wanted
});

test('keys: sent to the window in front; refused combinations are never sent', async () => {
  const x = exec(() => ({ ok: true }));
  assert.equal((await x.run({ intent: 'keys', clause: 'use keyboard windows d' })).ok, true);
  assert.deepEqual(x.calls[0][1].keys, [VK.WIN, 0x44]); assert.equal(x.calls[0][0], 'keys.press'); assert.ok(x.calls[0][1].selfPid > 0);
  const bad = await x.run({ intent: 'keys', clause: 'use keyboard shift delete' });
  assert.equal(bad.ok, false); assert.equal(x.calls.length, 1);
});

test('side by side: bring the first, snap left, bring the second, snap right', async () => {
  const x = exec((op) => (op === 'win.activate' ? { ok: true } : { ok: true }), { findApp: (n) => ({ Brave: BRAVE, Notepad: { name: 'Notepad', appId: 'N' } }[n[0].toUpperCase() + n.slice(1)] || null) });
  const r = await x.run({ intent: 'side_by_side', clause: 'put brave and notepad side by side' });
  assert.equal(r.ok, true);
  const seq = x.calls.map((c) => c[0] + (c[1].keys ? ':' + c[1].keys.join('+') : '') + (c[1].name ? ':' + c[1].name : ''));
  assert.deepEqual(seq, ['win.activate:Brave', 'keys.press:' + [VK.WIN, VK.LEFT].join('+'), 'keys.press:' + VK.ESC, 'win.activate:Notepad', 'keys.press:' + [VK.WIN, VK.RIGHT].join('+')]);
});

test('close: the window in front or a named app, through the helper', async () => {
  const x = exec(() => ({ ok: true, found: true, title: 'Brave' }), { findApp: () => BRAVE });
  assert.equal((await x.run({ intent: 'close_window', clause: 'close this window' })).ok, true);
  assert.equal(x.calls[0][1].verb, 'close'); assert.equal(x.calls[0][1].name, undefined);
  await x.run({ intent: 'close_window', clause: 'close brave' });
  assert.equal(x.calls[1][1].name, 'Brave');
  const y = exec(() => ({ ok: false, found: false }));
  const miss = await y.run({ intent: 'close_window', clause: 'close zebra' });
  assert.equal(miss.ok, false); assert.match(miss.error, /no open window for zebra/);
});

// ---- "no no" ----
test('suggestions: the retry first, then the command verb and the app it sounds like; never the first guess again', () => {
  const verbs = ['open', 'close', 'minimize', 'maximize', 'switch', 'scroll'];
  const a = suggest({ first: 'cross the file explorer', second: 'close the file explorer', verbs, similarity });
  assert.equal(a[0].text, 'close the file explorer'); assert.ok(a.length <= 3);
  assert.ok(!a.some((c) => /^cross/.test(c.text)));
  const b = suggest({ first: 'open breve', second: '', verbs, apps: ['Brave', 'Notepad'], similarity });
  assert.ok(b.some((c) => c.text === 'open Brave'), JSON.stringify(b));
  const c = suggest({ first: 'show desk top', second: '', phrases: ['show desktop', 'select all', 'task manager'], similarity });
  assert.equal(c[0].text, 'show desktop');
  assert.deepEqual(suggest({ first: '', similarity }), []);
});

test('choosing: numbers, ordinals, the way an engine writes them, and "none"', () => {
  for (const [t, n] of [['one', 1], ['Two.', 2], ['three', 3], ['the second one', 2], ['number 3', 3], ['won', 1], ['to', 2], ['tree', 3], ['first', 1], ['option two', 2], ['none of them', 0], ['neither', 0], ['cancel', 0]]) assert.equal(parseChoice(t), n, t);
  assert.equal(parseChoice('open chrome'), null);
  assert.equal(parseChoice('three', 2), null);
});
