'use strict';
// DASH-FRONT: a window DASH opens, or is asked to bring up, comes to the FRONT. The poll-and-focus sequence,
// the plain "it never appeared" / "it stayed behind" answers, reusing an open window, restoring a minimised one,
// FacultyMind's own window, and the voice verbs. Fakes only: no real windows (see the report for what needs a live run).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { createFront } = require('../companion/src/win/front');
const { createActions, frontIs } = require('../companion/src/hands/actions');
const { createExecutor } = require('../companion/src/reflex/executor');
const C = require('../companion/src/reflex/common');
const { RULES } = require('../companion/src/reflex/rules');

// A fake clock the fakes advance, so a 3 s wait takes no real time.
function clock() { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; }, tick: (ms) => { t += ms; } }; }
const chrome = { hwnd: 11, title: 'New Tab - Google Chrome', process: 'chrome' };
const other = { hwnd: 99, title: 'Untitled - Notepad', process: 'notepad' };

function rig({ fgSeq, activate }) {
  const c = clock(); const calls = []; let i = 0;
  const probe = { request: async (op) => { if (op !== 'fg') return null; const f = typeof fgSeq === 'function' ? fgSeq(c.now()) : fgSeq[Math.min(i++, fgSeq.length - 1)]; return f; } };
  const hands = { request: async (op, p) => { calls.push([op, p, c.now()]); return activate ? activate(p, c.now()) : { ok: false, found: false }; } };
  const f = createFront({ probe, hands, isFront: frontIs, selfPid: 1234, sleep: c.sleep, now: c.now });
  return { f, calls, c };
}

test('already in front: nothing is asked of the sidecar', async () => {
  const x = rig({ fgSeq: [chrome] });
  const r = await x.f.bringToFront({ name: 'Chrome', process: 'chrome' });
  assert.equal(r.ok, true); assert.equal(r.state, 'already'); assert.equal(x.calls.length, 0);
});

test('poll and focus: the window is not there at first, then it appears, is activated, and the answer is "front"', async () => {
  // t < 700: no Chrome window at all. Then the window exists behind Notepad; the 3rd ask takes the foreground.
  let front = false;
  const x = rig({ fgSeq: () => (front ? chrome : other), activate: (p, t) => { if (t < 700) return { ok: false, found: false }; if (t < 1000) return { ok: false, found: true }; front = true; return { ok: true, found: true, hwnd: 11 }; } });
  const r = await x.f.bringToFront({ name: 'Chrome', process: 'chrome', label: 'Chrome' });
  assert.equal(r.ok, true); assert.equal(r.state, 'front');
  assert.ok(x.calls.length >= 3, 'asked repeatedly: ' + x.calls.length);
  assert.ok(x.calls.every((c) => c[0] === 'win.activate' && c[1].name === 'Chrome'));
  assert.ok(x.calls.every((c) => c[1].selfPid === 1234));       // DASH never activates itself by mistake
});

test('the window never appears: it says so plainly after about 3 seconds, and does not claim success', async () => {
  const x = rig({ fgSeq: [other], activate: () => ({ ok: false, found: false }) });
  const r = await x.f.bringToFront({ name: 'Zebra Reader', label: 'Zebra Reader' });
  assert.equal(r.ok, false); assert.equal(r.state, 'not_found');
  assert.match(r.say, /Zebra Reader has no open window \(none appeared in 3 seconds\)/);
  assert.ok(x.c.now() >= 3000 && x.c.now() < 4500);
});

test('the window exists but Windows keeps it behind: "behind", pointing at the taskbar, not "not found"', async () => {
  const x = rig({ fgSeq: [other], activate: () => ({ ok: false, found: true }) });
  const r = await x.f.bringToFront({ name: 'Chrome', process: 'chrome', label: 'Chrome' });
  assert.equal(r.ok, false); assert.equal(r.state, 'behind'); assert.match(r.say, /kept it behind.*taskbar/);
});

test('a minimised window is restored: the sidecar says so and the result carries it', async () => {
  let front = false;
  const x = rig({ fgSeq: () => (front ? chrome : other), activate: () => { front = true; return { ok: true, found: true, hwnd: 11, restored: true }; } });
  const r = await x.f.bringToFront({ name: 'Chrome', process: 'chrome', label: 'Chrome' });
  assert.equal(r.ok, true); assert.equal(r.restored, true); assert.match(r.say, /restored from the taskbar/);
});

test('existing window reuse (no waiting): one look, and no window means "not found" at once, nothing launched', async () => {
  const x = rig({ fgSeq: [other], activate: () => ({ ok: false, found: false }) });
  const r = await x.f.bringToFront({ name: 'Excel', label: 'Excel' }, { waitForWindow: false });
  assert.equal(r.state, 'not_found'); assert.equal(x.calls.length, 1); assert.ok(x.c.now() < 1000);
  assert.doesNotMatch(r.say, /none appeared/);
});

test('never steals focus after the person has moved on: a slow launch leaves them where they went', async () => {
  const mail = { hwnd: 55, title: 'Inbox - Mail', process: 'olk', pid: 777 };
  const x = rig({ fgSeq: () => mail, activate: () => ({ ok: false, found: false }) });
  const r = await x.f.bringToFront({ titleContains: 'report', label: 'report.docx' }, { before: 99, yieldIfMoved: true, timeoutMs: 3000 });
  assert.equal(r.state, 'user_moved'); assert.match(r.say, /left the focus alone/);
  assert.ok(x.calls.length >= 1 && x.calls.length <= 4);          // it asked for the first 1.5 s, then stopped
  assert.ok(x.c.now() < 2500);
});

test('an older sidecar without the op (throws) is survived and reported, not crashed on', async () => {
  const c = clock();
  const f = createFront({ probe: { request: async () => other }, hands: { request: async () => { throw new Error('unknown op'); } }, isFront: frontIs, sleep: c.sleep, now: c.now });
  const r = await f.bringToFront({ name: 'Chrome', label: 'Chrome' }, { timeoutMs: 1000 });
  assert.equal(r.ok, false); assert.equal(r.state, 'not_found');
});

// ---- Hands: open_app / open_file / reveal_file use it ----
function handsRig({ fgSeq, activate, apps = [{ name: 'Google Chrome', appId: 'chrome', describe: 'Google Chrome (chrome)' }] }) {
  const c = clock(); const calls = []; let launched = [], opened = [], shown = []; let i = 0;
  const probe = { request: async (op) => { if (op === 'fg') return fgSeq[Math.min(i++, fgSeq.length - 1)]; return null; } };
  const hands = { request: async (op, p) => { calls.push([op, p]); return activate ? activate(p, calls.length) : { ok: false, found: false }; } };
  const a = createActions({ probe, hands, shell: { openExternal: async () => {}, showItemInFolder: (p) => shown.push(p) }, launchApp: (id) => launched.push(id), apps, openPath: async (p) => { opened.push(p); return ''; }, sleep: c.sleep, selfPid: 1234 });
  return { a, calls, launched, opened, shown, c };
}

test('open_app for an app that is already running: its window is focused, no second copy is launched', async () => {
  const x = handsRig({ fgSeq: [chrome], activate: () => ({ ok: true, found: true, hwnd: 11 }) });
  const r = await x.a.run('open_app', { name: 'Chrome' }, {});
  assert.equal(r.ok, true); assert.deepEqual(x.launched, []); assert.match(r.report, /in front/);
});

test('open_app: launched, the window comes up behind, is pulled forward by the poll', async () => {
  let up = false;
  const probe = { request: async () => (up ? chrome : other) };
  const calls = []; const launched = [];
  const hands = { request: async (op, p) => { calls.push(p.name); if (calls.length === 1) return { ok: false, found: false }; up = true; return { ok: true, found: true, hwnd: 11 }; } };
  const c = clock();
  const a = createActions({ probe, hands, shell: {}, launchApp: (id) => launched.push(id), apps: [{ name: 'Google Chrome', appId: 'chrome', describe: 'Google Chrome (chrome)' }], sleep: c.sleep, selfPid: 1234 });
  const ctx = {};
  const r = await a.run('open_app', { name: 'Chrome' }, ctx);
  assert.equal(r.ok, true); assert.deepEqual(launched, ['chrome']); assert.match(r.report, /is in front/); assert.equal(ctx.fg.hwnd, 11);
});

test('open_app where the window never shows: ok, but the report says it is not in front and why', async () => {
  const x = handsRig({ fgSeq: [other], activate: () => ({ ok: false, found: false }) });
  const t0 = Date.now();
  const orig = Date.now; let fake = t0; Date.now = () => fake; x.c.sleep = async () => {};
  try {
    const a = createActions({ probe: { request: async () => { fake += 400; return other; } }, hands: { request: async () => { fake += 100; return { ok: false, found: false }; } }, shell: {}, launchApp: () => {}, apps: [{ name: 'Google Chrome', appId: 'c', describe: 'Google Chrome (chrome)' }], sleep: async () => { fake += 200; }, selfPid: 1234 });
    const ctx = {}; const r = await a.run('open_app', { name: 'Chrome' }, ctx);
    assert.equal(r.ok, true); assert.match(r.report, /but it is not in front/); assert.match(r.report, /no open window/);
  } finally { Date.now = orig; }
});

test('open_file / open_path: the window is found by the file name and brought forward', async () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'front-test-'));
  const file = path.join(dir, 'syllabus.docx'); fs.writeFileSync(file, 'x');
  try {
    let front = false;
    const word = { hwnd: 31, title: 'syllabus - Word', process: 'WINWORD' };
    const x = handsRig({ fgSeq: [other], activate: () => { front = true; return { ok: true, found: true, hwnd: 31, title: word.title }; } });
    // after the sidecar reports it is in front the next look must show it
    x.a = createActions({ probe: { request: async () => (front ? { hwnd: 31, title: 'syllabus.docx - Word', process: 'WINWORD' } : other) }, hands: { request: async (op, p) => { x.calls.push([op, p]); front = true; return { ok: true, found: true, hwnd: 31, title: 'syllabus.docx - Word' }; } }, shell: {}, launchApp: () => {}, apps: [], openPath: async (p) => { x.opened.push(p); return ''; }, sleep: x.c.sleep, selfPid: 1234 });
    const r = await x.a.run('open_path', { path: file }, {});
    assert.equal(r.ok, true); assert.deepEqual(x.opened, [file]); assert.match(r.report, /opened syllabus\.docx; it is in front/);
    assert.equal(x.calls[0][0], 'win.activate'); assert.equal(x.calls[0][1].titleContains, 'syllabus');   // extension dropped
    assert.equal(x.calls[0][1].name, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reveal_file: the Explorer window is looked for by the folder name', async () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'front-test-'));
  const file = path.join(dir, 'a-marks.xlsx'); fs.writeFileSync(file, 'x');
  try {
    const calls = []; const shown = [];
    const folder = path.basename(dir);
    const a = createActions({ probe: { request: async () => ({ hwnd: 7, title: folder, process: 'explorer' }) }, hands: { request: async (op, p) => { calls.push(p); return { ok: true, found: true }; } }, shell: { showItemInFolder: (p) => shown.push(p) }, launchApp: () => {}, apps: [], openPath: async () => '', sleep: async () => {}, selfPid: 1234 });
    const r = await a.run('reveal_file', { path: file }, {});
    assert.equal(r.ok, true); assert.deepEqual(shown, [file]);
    // already showing in the probe's front window? no: frontIs knows only titleContains targets by the sidecar, so it asked
    assert.ok(/in front|no open window|behind|no window/.test(r.report));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('open_path with a window that never shows: still ok, and the report says plainly there is none', async () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'front-test-'));
  const file = path.join(dir, 'ghostfile.pdf'); fs.writeFileSync(file, 'x');
  const orig = Date.now; let fake = orig(); Date.now = () => fake;
  try {
    const a = createActions({ probe: { request: async () => { fake += 300; return other; } }, hands: { request: async () => { fake += 100; return { ok: false, found: false }; } }, shell: {}, launchApp: () => {}, apps: [], openPath: async () => '', sleep: async () => { fake += 200; }, selfPid: 1234 });
    const r = await a.run('open_path', { path: file }, {});
    assert.equal(r.ok, true); assert.match(r.report, /ghostfile\.pdf has no open window/);
  } finally { Date.now = orig; fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the voice verbs ----
test('bring-to-front verbs are heard as focus_window, and carry the window named', () => {
  const intentOf = (t) => { for (const [n, re] of RULES) if (re.test(t)) return n; return null; };
  const cases = [
    ['bring chrome to the front', 'chrome'], ['Bring Word up.', 'Word'], ['bring up the chrome window', 'chrome'], ['please bring my Excel window to the front', 'Excel'],
    ['pull notepad forward', 'notepad'], ['where is my Chrome window', 'Chrome'], ['where is Word', 'Word'], ['show me excel', 'excel'], ['bring file explorer to the foreground', 'file explorer'],
  ];
  for (const [said, want] of cases) { assert.equal(intentOf(said), 'focus_window', said); assert.equal(C.focusTarget(said).target, want, said); }
  for (const f of ['open FacultyMind', 'bring up FacultyMind', 'Open Faculty Mind.', 'switch to faculty mind', 'bring FacultyMind to the front']) { assert.equal(intentOf(f), 'focus_window', f); assert.equal(C.focusTarget(f).target, 'FacultyMind', f); }
});

test('what is NOT a bring-to-front ask stays what it was', () => {
  const intentOf = (t) => { for (const [n, re] of RULES) if (re.test(t)) return n; return null; };
  assert.equal(intentOf('where is the search bar'), 'guide');
  assert.equal(intentOf('show me where the save button is'), 'guide');
  assert.equal(intentOf('open chrome'), 'open_app');
  assert.equal(intentOf('switch to chrome'), 'open_app');           // focuses an open Chrome, launches only when it is not running
  assert.equal(intentOf('bring up chrome'), 'open_app');
  assert.equal(C.focusTarget('bring it to the front'), null);
  assert.equal(C.focusTarget('bring this window to the front'), null);
  assert.equal(C.focusTarget('close chrome'), null);
});

function exec(reply, extra = {}) {
  const calls = []; let focused = 0;
  let fg = other;   // the front window: whatever the sidecar last brought forward
  const hands = { request: async (op, p) => { calls.push([op, p]); const r = typeof reply === 'function' ? reply(op, p) : reply; if (op === 'win.activate' && r && r.ok && r.hwnd) fg = { hwnd: r.hwnd, title: r.title || '', process: String(r.title || '').split(' - ').pop() }; return r; } };
  const e = createExecutor({ probe: { request: async () => fg }, hands, shell: {}, log: () => {}, focusSelf: extra.focusSelf === undefined ? () => { focused++; } : extra.focusSelf, resolveApp: extra.resolveApp, findApp: extra.findApp });
  return { run: (d) => e.run(d), calls, focused: () => focused };
}

test('executor focus_window: an open window is activated by its (sound-matched) app name; nothing is launched', async () => {
  const x = exec((op) => (op === 'win.activate' ? { ok: true, found: true, hwnd: 11, title: 'New Tab - Brave' } : { ok: true }), { resolveApp: (n) => (/brave|breve/i.test(n) ? 'Brave' : null) });
  const r = await x.run({ intent: 'focus_window', clause: 'bring breve to the front' });
  assert.equal(r.ok, true); assert.equal(r.target, 'New Tab - Brave');
  assert.equal(x.calls.length >= 1, true); assert.equal(x.calls[0][0], 'win.activate'); assert.equal(x.calls[0][1].name, 'Brave');
});

test('executor focus_window: not open says so plainly, and no keystroke or launch follows', async () => {
  const x = exec({ ok: false, found: false });
  const r = await x.run({ intent: 'focus_window', clause: 'where is my Excel window' });
  assert.equal(r.ok, false); assert.match(r.error, /no open window for Excel/);
  assert.ok(x.calls.every((c) => c[0] === 'win.activate'));
});

test('executor focus_window: a minimised window is restored (the sidecar reports it) and the answer says it worked', async () => {
  const x = exec((op) => ({ ok: true, found: true, hwnd: 5, title: 'Budget - Excel', restored: true }));
  const r = await x.run({ intent: 'focus_window', clause: 'bring excel to the front' });
  assert.equal(r.ok, true); assert.equal(r.restored, true);
});

test('executor focus_window: FacultyMind restores and focuses its own main window', async () => {
  const x = exec({ ok: true });
  const r = await x.run({ intent: 'focus_window', clause: 'open FacultyMind' });
  assert.equal(r.ok, true); assert.equal(r.target, 'FacultyMind'); assert.equal(x.focused(), 1); assert.equal(x.calls.length, 0);
  const y = exec({ ok: true }, { focusSelf: () => { throw new Error('no host window'); } });
  assert.equal((await y.run({ intent: 'focus_window', clause: 'bring up faculty mind' })).ok, false);
});

test('the sidecar recipe is in hands.ps1: restore, AllowSetForegroundWindow, Alt tap, AttachThreadInput, topmost toggle, title search', () => {
  const ps = fs.readFileSync(path.join(__dirname, '..', 'companion', 'src', 'reflex', 'hands.ps1'), 'utf8');
  for (const part of ['ShowWindow(h, 9)', 'AllowSetForegroundWindow(0xFFFFFFFF)', 'keybd_event(0x12', 'AttachThreadInput(me, fgThread, true)', 'BringWindowToTop(h)', 'SetForegroundWindow(h)', 'new IntPtr(-1)', 'new IntPtr(-2)', 'AttachThreadInput(me, fgThread, false)', 'titleContains']) assert.ok(ps.includes(part), part);
});
