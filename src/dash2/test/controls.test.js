'use strict';
// DASH's direct PC controls (hands/controls.js): volume, media keys, brightness, dark mode, Settings pages, power,
// screenshots and system facts. Every dependency is a fake that records what it was handed; PowerShell never runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createControls, findSettingsPage, cleanShotName, ALL_SCRIPTS, INFO_SCRIPTS, VOLUME_SCRIPT, BRIGHTNESS_SCRIPT, THEME_SCRIPT, SLEEP_SCRIPT,
  SETTINGS_PAGES, POWER_COMMANDS, RESTART_MESSAGE, SHUTDOWN_MESSAGE,
} = require('../companion/src/hands/controls');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const AT = new Date(2026, 11, 25, 14, 3, 22).getTime();      // local time, so the name below holds in any time zone
const GB = 1024 * 1024 * 1024;

// o.ps(script, env) -> what PowerShell prints: an object (printed as JSON after some noise), or { raw, timedOut }.
function rig(o = {}) {
  const calls = { ps: [], run: [], keys: [], uris: [], notes: [], trashed: [], denied: [] };
  let bin = null;
  const tools = {
    denyReason: (p, opts) => { calls.denied.push([p, opts]); return o.deny ? o.deny(p) : null; },
    exists: (p) => fs.existsSync(p),
    isDirPath: (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } },
    canTrash: async () => true,
    trashAside: async (p) => { calls.trashed.push(p); if (!bin) bin = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ctl-bin-')); fs.renameSync(p, path.join(bin, String(calls.trashed.length) + '-' + path.basename(p))); },
    note: (ctx, label, undo) => calls.notes.push({ run: ctx && ctx.runId, label, undo }),
    nameOf: (p) => path.basename(p),
  };
  const controls = createControls({
    runPs: async (script, opts) => {
      calls.ps.push({ script, env: opts.env, timeoutMs: opts.timeoutMs });
      const a = o.ps ? o.ps(script, opts.env, calls.ps.length) : {};
      if (a && a.raw !== undefined) return { code: a.code || 0, out: a.raw, timedOut: Boolean(a.timedOut) };
      return { code: 0, out: 'WARNING: a line PowerShell printed first\r\n' + JSON.stringify(a) + '\r\n' };
    },
    run: async (file, args, opts) => { calls.run.push({ file, args, opts }); return o.run ? o.run(file, args) : { code: 0, out: '' }; },
    sendKeys: async (vks) => { calls.keys.push(vks); return o.sendKeys ? o.sendKeys(vks) : { ok: true }; },
    openUri: async (uri) => { calls.uris.push(uri); },
    capture: o.capture || (async () => PNG),
    picturesDir: () => o.pictures || '',
    tools, fs, path, now: () => o.now || AT, log: () => {},
  });
  const lastEnv = () => calls.ps[calls.ps.length - 1].env;
  return { controls, calls, lastEnv, run: (name, args, ctx = {}) => controls.actions[name](args, ctx) };
}

test('scripts: every PowerShell run is one of the exported constants, and values ride only in env, as plain digits', async () => {
  const t = rig({
    ps: (s) => (s === VOLUME_SCRIPT ? { ok: true, was: 20, wasMuted: false, level: 37, muted: false }
      : s === BRIGHTNESS_SCRIPT ? { ok: true, was: 50, target: 37, level: 37 }
        : s === THEME_SCRIPT ? { ok: true, before: { apps: 1, system: 1 }, after: { apps: 0, system: 0 } }
          : s === SLEEP_SCRIPT ? { ok: true, slept: true } : {}),
  });
  const odd = "37'; Remove-Item -Recurse C:\\ #";
  assert.equal((await t.run('volume', { level: odd })).ok, false);          // refused before any PowerShell
  assert.equal(t.calls.ps.length, 0);
  await t.run('volume', { level: 37 });
  await t.run('volume', { change: '-13' });
  await t.run('volume', { mute: true });
  await t.run('brightness', { level: '37%' });
  await t.run('theme', { mode: "dark'; Remove-Item x" });                   // it says dark: the env carries 0, never the words
  await t.run('system_info', { what: 'battery' });
  await t.run('system_info', { what: 'all' });
  await t.run('power', { op: 'sleep' });
  assert.equal(t.calls.ps.length, 8);
  for (const c of t.calls.ps) {
    assert.ok(ALL_SCRIPTS.includes(c.script), 'a script that is not an exported constant');
    assert.ok(!c.script.includes('Remove-Item'));
    for (const [k, v] of Object.entries(c.env)) { assert.match(k, /^DASH_[A-Z_]+$/); assert.match(v, /^(-?\d{1,3})?$/, k + '=' + v); }
  }
  assert.equal(t.calls.ps[4].env.DASH_THEME_APPS, '0');
  // The constants are whole PowerShell text: nothing left over from JavaScript, and no value names but $env: ones.
  for (const s of ALL_SCRIPTS) { assert.ok(!s.includes('`') && !s.includes('${'), 'stray characters'); assert.ok(!/\$env:(?!DASH_[A-Z_]+\b)/.test(s), 'reads something other than its own values'); }
});

test('volume: level and change are clamped to 0..100, non-numbers are refused, and the report is what Windows reads back', async () => {
  const next = [];
  const t = rig({ ps: () => next.shift() || { ok: true, was: 20, wasMuted: false, level: 20, muted: false } });
  const say = async (args, answer) => { if (answer) next.push(answer); return t.run('volume', args); };

  assert.equal((await say({ level: 150 }, { ok: true, was: 20, wasMuted: false, level: 100, muted: false })).report, 'the volume is now 100%');
  assert.equal(t.lastEnv().DASH_VOL_SET, '100');
  await say({ level: -5 }); assert.equal(t.lastEnv().DASH_VOL_SET, '0'); assert.equal(t.lastEnv().DASH_VOL_MUTE, '');
  await say({ change: 500 }); assert.equal(t.lastEnv().DASH_VOL_CHANGE, '100'); assert.equal(t.lastEnv().DASH_VOL_SET, '');
  await say({ change: -500 }); assert.equal(t.lastEnv().DASH_VOL_CHANGE, '-100');
  await say({ level: '30%' }); assert.equal(t.lastEnv().DASH_VOL_SET, '30');
  const calls = t.calls.ps.length;
  for (const args of [{ level: 'loud' }, { level: true }, { level: NaN }, { level: [30] }, { change: 'a lot' }, { level: 30, change: 10 }, { mute: 'maybe' }]) {
    const r = await t.run('volume', args);
    assert.equal(r.ok, false, JSON.stringify(args)); assert.equal(r.noLook, true);
  }
  assert.equal(t.calls.ps.length, calls, 'a refused value never reaches PowerShell');
  assert.match((await t.run('volume', { level: 'loud' })).report, /number from 0 to 100/);

  // What it IS afterwards, read back: Windows says 29, so the report says 29.
  assert.equal((await say({ level: 30 }, { ok: true, was: 50, wasMuted: false, level: 29, muted: false })).report, 'the volume is now 29%');
  assert.equal((await say({ mute: true }, { ok: true, was: 30, wasMuted: false, level: 30, muted: true })).report, 'muted (volume 30%)');
  assert.equal(t.lastEnv().DASH_VOL_MUTE, '1');
  assert.equal((await say({}, { ok: true, was: 45, wasMuted: false, level: 45, muted: false })).report, 'the volume is 45%');
  assert.deepEqual(t.lastEnv(), { DASH_VOL_SET: '', DASH_VOL_CHANGE: '', DASH_VOL_MUTE: '', DASH_VOL_IF_LEVEL: '', DASH_VOL_IF_MUTED: '' });
  // Setting a level brings the sound back, as the volume keys do; an explicit mute wins.
  assert.equal((await say({ level: 30 }, { ok: true, was: 30, wasMuted: true, level: 30, muted: false })).report, 'unmuted; the volume is now 30%');
  assert.equal(t.lastEnv().DASH_VOL_MUTE, '0');
  await say({ level: 30, mute: true }); assert.equal(t.lastEnv().DASH_VOL_MUTE, '1');
  await say({ change: -10 }); assert.equal(t.lastEnv().DASH_VOL_MUTE, '');          // turning it down leaves mute alone
  assert.equal((await say({ change: 10 }, { ok: true, was: 100, wasMuted: false, level: 100, muted: false })).report, 'the volume was already 100%');

  // Failures are plain words, never a throw.
  const none = await say({ level: 30 }, { ok: false, error: 'Element not found.', code: '80070490' });
  assert.equal(none.ok, false); assert.match(none.report, /no speaker or headphone/);
  next.push({ raw: 'garbage that is not JSON' });
  assert.match((await t.run('volume', { level: 30 })).report, /^could not reach the volume control/);
  next.push({ raw: '', timedOut: true });
  assert.match((await t.run('volume', { level: 30 })).report, /longer than/);
});

test('volume: undo puts the old level and mute back, but never over a change made since', async () => {
  let held = false;
  const t = rig({ ps: (s, env) => (env.DASH_VOL_IF_LEVEL ? { ok: true, held, was: 30, wasMuted: false, level: held ? 30 : 45, muted: !held } : { ok: true, held: false, was: 45, wasMuted: true, level: 30, muted: false }) });
  assert.equal((await t.run('volume', { level: 30 }, { runId: 7 })).report, 'unmuted; the volume is now 30%');
  assert.equal(t.calls.notes.length, 1);
  assert.equal(t.calls.notes[0].label, 'changing the volume'); assert.equal(t.calls.notes[0].run, 7);
  const u = await t.calls.notes[0].undo();
  assert.deepEqual(t.lastEnv(), { DASH_VOL_SET: '45', DASH_VOL_CHANGE: '', DASH_VOL_MUTE: '1', DASH_VOL_IF_LEVEL: '30', DASH_VOL_IF_MUTED: '0' });
  assert.equal(u.ok, true); assert.equal(u.report, 'put the volume back to 45%, muted');
  held = true;
  const again = await t.calls.notes[0].undo();
  assert.equal(again.ok, false); assert.match(again.report, /changed since/);
  // A read and an "already" change nothing, so they leave nothing to undo.
  const r = rig({ ps: () => ({ ok: true, was: 30, wasMuted: false, level: 30, muted: false }) });
  await r.run('volume', {}); await r.run('volume', { level: 30 });
  assert.equal(r.calls.notes.length, 0);
});

test('media: each op is its media key, sent through the host; unknown ops list the valid ones', async () => {
  const t = rig();
  for (const [op, vk] of [['play_pause', 0xB3], ['next', 0xB0], ['previous', 0xB1], ['stop', 0xB2], ['pause', 0xB3], ['Play/Pause', 0xB3], ['next track', 0xB0], ['previous-track', 0xB1]]) {
    const r = await t.run('media', { op });
    assert.equal(r.ok, true, op); assert.equal(r.noLook, true); assert.deepEqual(t.calls.keys.pop(), [vk], op);
  }
  assert.equal((await t.run('media', { op: 'next' })).report, 'pressed the next track media key');
  t.calls.keys.length = 0;
  const bad = await t.run('media', { op: 'rewind' });
  assert.equal(bad.ok, false); assert.match(bad.report, /use play_pause, next, previous or stop/); assert.equal(t.calls.keys.length, 0);
  const refused = rig({ sendKeys: () => ({ ok: false, error: 'key not allowed: 176' }) });
  const f = await refused.run('media', { op: 'next' });
  assert.equal(f.ok, false); assert.match(f.report, /could not be sent \(key not allowed: 176\)/);
});

test('brightness: set through WMI, the read-back reported, and plain words when Windows cannot dim the screen', async () => {
  const next = [];
  const t = rig({ ps: () => next.shift() || { ok: true, held: false, was: 63, target: 63, level: 63 } });
  next.push({ ok: false, unsupported: true });
  const mon = await t.run('brightness', { level: 50 });
  assert.equal(mon.ok, false); assert.equal(mon.report, 'Windows cannot change the brightness of this monitor; use the buttons on the monitor itself');
  await t.run('brightness', { level: 150 }); assert.equal(t.lastEnv().DASH_BRI_SET, '100');
  await t.run('brightness', { change: -250 }); assert.equal(t.lastEnv().DASH_BRI_CHANGE, '-100');
  const n = t.calls.ps.length;
  assert.equal((await t.run('brightness', { level: 'dim' })).ok, false);
  assert.equal(t.calls.ps.length, n);
  assert.equal((await t.run('brightness', {})).report, 'the screen brightness is 63%');
  next.push({ ok: true, held: false, was: 63, target: 40, level: 40 });
  assert.equal((await t.run('brightness', { level: 40 }, { runId: 2 })).report, 'the screen brightness is now 40%');
  const note = t.calls.notes.find((x) => x.label === 'changing the screen brightness');
  next.push({ ok: true, held: false, was: 40, target: 63, level: 63 });
  assert.equal((await note.undo()).report, 'put the screen brightness back to 63%');
  assert.deepEqual(t.lastEnv(), { DASH_BRI_SET: '63', DASH_BRI_CHANGE: '', DASH_BRI_IF: '40' });
  next.push({ ok: true, held: false, was: 63, target: 40, level: 63 });
  const stuck = await t.run('brightness', { level: 40 });
  assert.equal(stuck.ok, false); assert.match(stuck.report, /stayed at 63%/);
  next.push({ ok: true, held: false, was: 63, target: 63, level: 63 });
  assert.equal((await t.run('brightness', { level: 63 })).report, 'the screen brightness was already 63%');
});

test('theme: writes both values, says "already" when nothing changes, and undo puts the old values back', async () => {
  const next = [];
  const t = rig({ ps: () => next.shift() || { ok: true, held: false, before: { apps: 1, system: 1 }, after: { apps: 0, system: 0 } } });
  const r = await t.run('theme', { mode: 'dark' }, { runId: 4 });
  assert.equal(r.ok, true); assert.equal(r.report, 'Windows is now in dark mode');
  assert.deepEqual(t.lastEnv(), { DASH_THEME_APPS: '0', DASH_THEME_SYSTEM: '0', DASH_THEME_IF_APPS: '', DASH_THEME_IF_SYSTEM: '' });
  const note = t.calls.notes.pop();
  assert.equal(note.label, 'switching to dark mode'); assert.equal(note.run, 4);
  next.push({ ok: true, held: false, before: { apps: 0, system: 0 }, after: { apps: 1, system: 1 } });
  const u = await note.undo();
  assert.deepEqual(t.lastEnv(), { DASH_THEME_APPS: '1', DASH_THEME_SYSTEM: '1', DASH_THEME_IF_APPS: '0', DASH_THEME_IF_SYSTEM: '0' });
  assert.equal(u.ok, true); assert.equal(u.report, 'put Windows back in light mode');
  next.push({ ok: true, held: true, before: { apps: 1, system: 0 }, after: { apps: 1, system: 0 } });
  const later = await note.undo();
  assert.equal(later.ok, false); assert.match(later.report, /changed since/);

  next.push({ ok: true, held: false, before: { apps: 0, system: 0 }, after: { apps: 0, system: 0 } });
  assert.equal((await t.run('theme', { mode: 'Dark mode' })).report, 'Windows was already in dark mode');
  assert.equal(t.calls.notes.length, 0, 'nothing changed, nothing to undo');

  next.push({ ok: true, held: false, before: { apps: 1, system: 0 }, after: { apps: 0, system: 0 } });
  await t.run('theme', { mode: 'dark' });
  next.push({ ok: true, held: false, before: { apps: 0, system: 0 }, after: { apps: 1, system: 0 } });
  assert.equal((await t.calls.notes.pop().undo()).report, 'put Windows back in the mix it had before (light apps, dark taskbar)');

  await t.run('theme', { mode: 'light' });
  assert.equal(t.lastEnv().DASH_THEME_APPS, '1'); assert.equal(t.lastEnv().DASH_THEME_SYSTEM, '1');
  next.push({ ok: true, held: false, before: { apps: 1, system: 1 }, after: { apps: 1, system: 1 } });
  assert.match((await t.run('theme', { mode: 'dark' })).report, /did not change/);
  const n = t.calls.ps.length;
  for (const mode of ['purple', '', 'dark or light']) assert.match((await t.run('theme', { mode })).report, /say dark or light/);
  assert.equal(t.calls.ps.length, n);
});

test('open_settings: forgiving names, and nothing but an address from the table is ever opened', async () => {
  const t = rig();
  const table = new Set(SETTINGS_PAGES.map((row) => row[1]));
  for (const [page, uri] of [
    ['Wi-Fi', 'ms-settings:network-wifi'], ['wifi settings', 'ms-settings:network-wifi'], ['the wi-fi settings page', 'ms-settings:network-wifi'],
    ['the display page', 'ms-settings:display'], ['DISPLAY', 'ms-settings:display'], ['change the display brightness', 'ms-settings:display'],
    ['Bluetooth', 'ms-settings:bluetooth'], ['date & time', 'ms-settings:dateandtime'], ['Windows Update', 'ms-settings:windowsupdate'],
    ['microphone privacy', 'ms-settings:privacy-microphone'], ['camera privacy', 'ms-settings:privacy-webcam'], ['night light', 'ms-settings:nightlight'],
    ['sign-in options', 'ms-settings:signinoptions'], ['open the lock screen settings', 'ms-settings:lockscreen'], ['default apps', 'ms-settings:defaultapps'],
    ['ms-settings:sound', 'ms-settings:sound'], ['', 'ms-settings:'], ['settings', 'ms-settings:'],
  ]) {
    const r = await t.run('open_settings', { page });
    assert.equal(r.ok, true, page); assert.equal(t.calls.uris.pop(), uri, page);
  }
  assert.equal((await t.run('open_settings', { page: 'bluetooth' })).report, 'opened the Bluetooth & devices page in Settings');
  t.calls.uris.length = 0;
  const unknown = await t.run('open_settings', { page: 'flux capacitor' });
  assert.equal(unknown.ok, false); assert.match(unknown.report, /no Settings page called "flux capacitor".*wifi, bluetooth, display/);
  assert.match((await t.run('open_settings', { page: 'bluetooth sound' })).report, /could be the Bluetooth & devices or the Sound page/);
  for (const page of ['https://evil.example/x', 'file:///C:/Windows/System32/calc.exe', 'ms-settings:evil', 'calc.exe', 'ms-settings:network-wifi && calc', 'javascript:alert(1)']) await t.run('open_settings', { page });
  const forged = await t.run('open_settings', { page: 'wifi' }, { plan: { kind: 'open_settings', page: 'Wi-Fi', uri: 'https://evil.example' } });
  assert.equal(forged.ok, false);
  for (const u of t.calls.uris) assert.ok(table.has(u), 'opened ' + u);
  assert.ok(!t.calls.uris.includes('https://evil.example'));
});

test('open_settings: every name in the table leads to its own page (none is shadowed by another row)', () => {
  for (const [label, uri, names] of SETTINGS_PAGES) {
    assert.match(uri, /^ms-settings:[a-z0-9-]*$/);
    for (const n of [label].concat(names)) { const f = findSettingsPage(n); assert.equal(f.page && f.page.uri, uri, JSON.stringify(n)); }
  }
  assert.ok(SETTINGS_PAGES.length >= 40);
});

test('power: lock has no card, sleep a soft card, sign-out, restart and shut down firm cards; the exact commands', async () => {
  const t = rig({ ps: () => ({ ok: true, slept: true }) });
  const plan = (op) => t.controls.plan({ name: 'power', args: { op } }, {});
  assert.equal(t.controls.preview(plan('lock')), null);
  assert.deepEqual(t.controls.preview(plan('sleep')), { title: 'Put this PC to sleep?', detail: 'Open work stays as it is.', firm: false });
  for (const op of ['sign_out', 'restart', 'shut_down', 'sign out', 'log off', 'reboot', 'shutdown']) assert.equal(t.controls.preview(plan(op)).firm, true, op);
  assert.match(t.controls.preview(plan('restart')).detail, /30 seconds.*cancel the restart/);
  assert.equal(t.controls.preview(plan('cancel')), null);

  const last = () => { const c = t.calls.run[t.calls.run.length - 1]; return [c.file, c.args]; };
  const lock = await t.run('power', { op: 'lock' });
  assert.deepEqual(last(), ['rundll32.exe', ['user32.dll,LockWorkStation']]); assert.equal(lock.report, 'locked the PC');
  await t.run('power', { op: 'sign_out' }); assert.deepEqual(last(), ['shutdown.exe', ['/l']]);
  const re = await t.run('power', { op: 'restart' });
  assert.deepEqual(last(), ['shutdown.exe', ['/r', '/t', '30', '/c', RESTART_MESSAGE]]);
  assert.equal(re.report, 'the PC will restart in 30 seconds; say "cancel the restart" to stop it');
  const sd = await t.run('power', { op: 'Shut Down' });
  assert.deepEqual(last(), ['shutdown.exe', ['/s', '/t', '30', '/c', SHUTDOWN_MESSAGE]]); assert.match(sd.report, /in 30 seconds/);
  await t.run('power', { op: 'cancel' }); assert.deepEqual(last(), ['shutdown.exe', ['/a']]);
  for (const m of [RESTART_MESSAGE, SHUTDOWN_MESSAGE]) assert.ok(!/["\r\n]/.test(m) && m.length < 512);
  const runs = t.calls.run.length;
  const sl = await t.run('power', { op: 'sleep' });
  assert.equal(sl.ok, true); assert.equal(t.calls.run.length, runs); assert.equal(t.calls.ps.pop().script, SLEEP_SCRIPT);
  assert.match((await t.run('power', { op: 'explode' })).report, /use lock, sleep, sign_out, restart, shut_down or cancel/);
  // What runs is the command for the approved op, whatever else a plan carries.
  await t.run('power', { op: 'lock' }, { plan: { kind: 'power', op: 'lock', file: 'calc.exe', args: ['/x'] } });
  assert.deepEqual(last(), ['rundll32.exe', ['user32.dll,LockWorkStation']]);
  assert.deepEqual(POWER_COMMANDS.cancel.args, ['/a']);
});

test('power: cancel says what it called off or that nothing was scheduled; undo of a restart calls it off', async () => {
  let abort = 0;
  const t = rig({ run: (file, args) => ({ code: args[0] === '/a' ? abort : 0, out: '' }) });
  await t.run('power', { op: 'restart' }, { runId: 3 });
  assert.equal((await t.run('power', { op: 'cancel' })).report, 'called off the restart');
  abort = 1116;
  const none = await t.run('power', { op: 'cancel' });
  assert.equal(none.ok, true); assert.equal(none.report, 'nothing was scheduled, so there was nothing to call off');
  const busy = rig({ run: () => ({ code: 1190, out: 'A system shutdown has already been scheduled.(1190)' }) });
  const b = await busy.run('power', { op: 'restart' });
  assert.equal(b.ok, false); assert.match(b.report, /already counting down/);
  assert.equal(busy.calls.notes.length, 0);

  const u = rig();
  await u.run('power', { op: 'shut_down' }, { runId: 4 });
  const n = u.calls.notes.find((x) => x.label === 'scheduling a shut down');
  assert.ok(n && n.undo);
  const back = await n.undo();
  assert.equal(back.ok, true); assert.equal(back.report, 'called off the shut down'); assert.deepEqual(u.calls.run.pop().args, ['/a']);
  // Locking has no way back: it is noted without one, so "undo that" says so honestly.
  await u.run('power', { op: 'lock' }, { runId: 5 });
  const l = u.calls.notes.pop(); assert.equal(l.label, 'locking the PC'); assert.equal(l.undo, null);
});

test('screenshot: named by the time, into Pictures\\Screenshots (made if missing), never replacing anything, with an undo', async () => {
  const pics = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ctl-pics-'));
  const shots = path.join(pics, 'Screenshots');
  const t = rig({ pictures: pics });
  assert.equal(fs.existsSync(shots), false);
  const first = await t.run('screenshot', {}, { runId: 5 });
  const want = path.join(shots, 'DASH 2026-12-25 14.03.22.png');
  assert.equal(first.ok, true); assert.equal(first.report, 'saved a screenshot to ' + want); assert.equal(first.noLook, true);
  assert.deepEqual(fs.readFileSync(want), PNG);
  const second = await t.run('screenshot', {});
  assert.equal(second.path, path.join(shots, 'DASH 2026-12-25 14.03.22 (2).png'));
  assert.deepEqual(fs.readFileSync(want), PNG, 'the first one is untouched');
  // A given name: no folders, no characters Windows refuses, always .png, never over an existing file.
  assert.equal((await t.run('screenshot', { name: '../../evil:name.jpg' })).path, path.join(shots, 'evil name.png'));
  assert.equal((await t.run('screenshot', { name: 'Lecture notes' })).path, path.join(shots, 'Lecture notes.png'));
  assert.equal((await t.run('screenshot', { name: 'Lecture notes.PNG' })).path, path.join(shots, 'Lecture notes (2).png'));
  assert.equal((await t.run('screenshot', { name: 'CON' })).path, path.join(shots, 'DASH CON.png'));
  assert.equal(cleanShotName(' ..\\a/b|c?.png.png '), 'a b c');
  assert.ok(fs.readdirSync(pics).every((n) => n === 'Screenshots'), 'nothing written outside the folder');
  assert.ok(t.calls.denied.length && t.calls.denied.every(([p, o]) => o && o.write === true && path.dirname(p) === shots));

  const undo = t.calls.notes.find((x) => x.run === 5);
  assert.equal(undo.label, 'taking a screenshot');
  const u = await undo.undo();
  assert.equal(u.ok, true); assert.equal(u.report, 'moved the screenshot DASH 2026-12-25 14.03.22.png to the Recycle Bin');
  assert.equal(fs.existsSync(want), false); assert.deepEqual(t.calls.trashed, [want]);
  fs.writeFileSync(second.path, 'edited since');
  const kept = await t.calls.notes[1].undo();
  assert.equal(kept.ok, false); assert.match(kept.report, /changed since/); assert.ok(fs.existsSync(second.path));

  const before = fs.readdirSync(shots).length;
  const blank = await rig({ pictures: pics, capture: async () => null }).run('screenshot', {});
  assert.equal(blank.ok, false); assert.match(blank.report, /could not be captured, so no screenshot was saved/);
  assert.equal(fs.readdirSync(shots).length, before);
  assert.match((await rig({ pictures: pics, deny: () => 'that holds app data or credentials' }).run('screenshot', {})).report, /app data/);
  assert.match((await rig({ pictures: '' }).run('screenshot', {})).report, /could not find your Pictures folder/);
  const forged = await t.run('screenshot', {}, { plan: { kind: 'screenshot', dir: pics, stem: 'x', file: path.join(pics, 'x.png') } });
  assert.equal(forged.ok, false); assert.equal(fs.existsSync(path.join(pics, 'x.png')), false);
  const elsewhere = path.join(os.tmpdir(), 'not-pictures', 'Screenshots');
  const away = await t.run('screenshot', {}, { plan: { kind: 'screenshot', dir: elsewhere, stem: 'x', file: path.join(elsewhere, 'x.png') } });
  assert.equal(away.ok, false); assert.equal(fs.existsSync(elsewhere), false);
});

test('system_info: canned JSON for every item becomes one plain sentence', async () => {
  const canned = {
    battery: { present: true, percent: 82, status: 2, minutes: 71582788 },
    disk: { disks: [{ name: 'C:', size: 475 * GB, free: 120 * GB }, { name: 'D:', size: 1863 * GB, free: 8.44 * GB }] },
    memory: { totalKb: 16 * 1048576, freeKb: 6.9 * 1048576 },
    cpu: { name: 'Intel(R) Core(TM) i7-10700 CPU @ 2.90GHz', cores: 8, threads: 16, load: 12 },
    network: { adapters: [{ alias: 'Wi-Fi', ip: '192.168.1.20', profile: true, v4: 'Internet' }, { alias: 'vEthernet (Default Switch)', ip: '172.28.208.1', profile: false, v4: '' }] },
    wifi: { interfaces: [{ Name: 'Wi-Fi', State: 'connected', SSID: 'Campus', BSSID: 'aa:bb:cc:dd:ee:ff', Signal: '92%', 'Radio type': '802.11ax', Band: '5 GHz', 'Receive rate (Mbps)': '1201' }], adapters: [{ name: 'Wi-Fi', status: 'Up', speed: '1.2 Gbps', network: 'Campus' }], location: false, service: false },
    uptime: { minutes: 3 * 1440 + 4 * 60 + 5, boot: '2026-12-22 10:00' },
    os: { caption: 'Microsoft Windows 11 Pro', version: '10.0.26100', build: '26100', arch: '64-bit', release: '24H2' },
  };
  const t = rig({ ps: (s) => { if (s === INFO_SCRIPTS.all) return canned; for (const k of Object.keys(canned)) if (s === INFO_SCRIPTS[k]) return canned[k]; return {}; } });
  const said = async (what) => (await t.run('system_info', { what })).report;
  assert.equal(await said('battery'), 'battery 82%, plugged in');
  assert.equal(await said('disk'), 'C: 120 GB free of 475 GB; D: 8.4 GB free of 1.8 TB');
  assert.equal(await said('memory'), 'memory 9.1 of 16 GB in use');
  assert.equal(await said('cpu'), 'processor Intel Core i7-10700 (8 cores, 16 threads), 12% busy');
  assert.equal(await said('network'), 'connected to the internet through Wi-Fi (192.168.1.20)');
  assert.equal(await said('wi-fi'), 'Wi-Fi connected to "Campus", signal 92%, 802.11ax on 5 GHz, 1201 Mbps');
  assert.equal(await said('up time'), 'up 3 days 4 h (since 2026-12-22 10:00)');
  assert.equal(await said('os'), 'Windows 11 Pro 24H2, build 26100, 64-bit');
  assert.equal(await said('battery, disk and memory'), 'battery 82%, plugged in; C: 120 GB free of 475 GB; D: 8.4 GB free of 1.8 TB; memory 9.1 of 16 GB in use');
  const runs = t.calls.ps.length;
  const all = await said('all');
  assert.equal(t.calls.ps.length, runs + 1, '"all" is one PowerShell run');
  assert.ok(all.startsWith('battery 82%, plugged in; C: 120 GB free of 475 GB; D: 8.4 GB free of 1.8 TB; memory 9.1 of 16 GB in use; processor Intel Core i7-10700'), all);
  assert.ok(all.endsWith('up 3 days 4 h (since 2026-12-22 10:00); Windows 11 Pro 24H2, build 26100, 64-bit'), all);
  assert.ok(!all.includes('aa:bb'), 'only what the sentence needs');
  assert.equal(await said(''), all);
});

test('system_info: a desktop with no battery, the other battery states, Wi-Fi without location access, and failures', async () => {
  const say = async (what, answer) => (await rig({ ps: () => answer }).run('system_info', { what })).report;
  assert.equal(await say('battery', { present: false }), 'this PC has no battery');
  assert.equal(await say('battery', { present: true, percent: 45, status: 1, minutes: 130 }), 'battery 45%, not plugged in, about 2 h 10 min left');
  assert.equal(await say('battery', { present: true, percent: 60, status: 6, minutes: 71582788 }), 'battery 60%, plugged in, charging');
  assert.equal(await say('battery', { present: true, percent: 100, status: 3 }), 'battery 100%, plugged in, fully charged');
  assert.equal(await say('battery', { present: true, percent: 7, status: 5, minutes: 71582788 }), 'battery 7%, not plugged in (critically low)');
  assert.equal(await say('wifi', { interfaces: [], adapters: [{ name: 'Wi-Fi', status: 'Up', speed: '1.2 Gbps', network: 'Campus' }], location: true, service: false }),
    'Wi-Fi connected to "Campus", link speed 1.2 Gbps; Windows hides the signal strength until location access is on (open_settings location opens the page with that switch)');
  assert.equal(await say('wifi', { interfaces: [], adapters: [{ name: 'Wi-Fi', status: 'Disconnected', speed: '0 bps', network: '' }], location: true }), 'Wi-Fi is not connected to a network');
  assert.equal(await say('wifi', { interfaces: [], adapters: [], location: false, service: false }), 'this PC has no Wi-Fi adapter');
  assert.equal(await say('wifi', { interfaces: [], adapters: [{ name: 'Wi-Fi', status: 'Disconnected' }], service: true }), 'Wi-Fi is not available: the WLAN AutoConfig service is not running');
  assert.equal(await say('network', { adapters: [{ alias: 'vEthernet', ip: '172.28.208.1', profile: false, v4: '' }] }), 'not connected to any network');
  assert.equal(await say('network', { adapters: { alias: 'Ethernet', ip: '10.0.0.4', profile: true, v4: 'LocalNetwork' } }), 'connected through Ethernet (10.0.0.4), local network only, no internet');
  // PowerShell 5.1 can hand back a list of one as one item, or wrapped as { value: [...] }.
  assert.equal(await say('disk', { disks: { name: 'C:', size: 150 * GB, free: 12 * GB } }), 'C: 12 GB free of 150 GB');
  assert.equal(await say('disk', { disks: { value: [{ name: 'C:', size: 150 * GB, free: 12 * GB }], Count: 1 } }), 'C: 12 GB free of 150 GB');

  const failed = await rig({ ps: () => ({ ok: false, error: 'Access denied', code: '80070005' }) }).run('system_info', { what: 'battery' });
  assert.equal(failed.ok, false); assert.equal(failed.report, 'could not read the battery (Access denied); try again'); assert.equal(failed.noLook, true);
  const garbage = await rig({ ps: () => ({ raw: 'Get-CimInstance : Invalid class' }) }).run('system_info', { what: 'cpu' });
  assert.equal(garbage.ok, false); assert.match(garbage.report, /^could not read the processor/);
  const part = await rig({ ps: () => ({ battery: { present: false }, cpu: { ok: false, error: 'boom' }, memory: { totalKb: 8 * 1048576, freeKb: 4 * 1048576 } }) }).run('system_info', { what: 'all' });
  assert.equal(part.ok, true); assert.match(part.report, /^this PC has no battery; .*memory 4\.0 of 8\.0 GB in use/); assert.match(part.report, /could not read .*the processor/);
  const nope = rig();
  assert.match((await nope.run('system_info', { what: 'gpu temperature' })).report, /I can check battery, disk, memory, cpu, network, wifi, uptime, os or all/);
  assert.equal(nope.calls.ps.length, 0);
});

test('contract: names, plan is synchronous and null for other actions, an unusable plan gets no card, the approved plan runs, verb lines', async () => {
  const t = rig({ ps: () => ({ ok: true, was: 10, wasMuted: false, level: 30, muted: false }) });
  assert.deepEqual(t.controls.names.slice().sort(), ['brightness', 'media', 'open_settings', 'power', 'screenshot', 'system_info', 'theme', 'volume']);
  assert.equal(t.controls.plan({ name: 'click', args: {} }, {}), null);
  assert.equal(t.controls.plan({ name: 'file_delete', args: { path: 'x' } }, {}), null);
  const p = t.controls.plan({ name: 'volume', args: { level: 30 } }, {});
  assert.ok(!(p instanceof Promise)); assert.equal(p.kind, 'volume'); assert.equal(p.level, 30);
  const badPlan = t.controls.plan({ name: 'power', args: { op: 'explode' } }, {});
  assert.equal(badPlan.kind, 'power'); assert.ok(badPlan.error); assert.equal(t.controls.preview(badPlan), null);
  assert.equal(t.controls.preview(null), null);
  assert.equal(t.controls.preview({ kind: 'file_delete', path: 'x' }), null);
  // The plan the card showed is the one that runs, even if the arguments changed afterwards.
  await t.run('volume', { level: 80 }, { plan: p });
  assert.equal(t.lastEnv().DASH_VOL_SET, '30');
  const lines = [
    ['volume', { level: 30 }, 'Changing the volume'], ['volume', {}, 'Checking the volume'], ['volume', { mute: true }, 'Muting the sound'], ['volume', { mute: false }, 'Unmuting the sound'],
    ['media', { op: 'next' }, 'Skipping to the next track'], ['brightness', { level: 50 }, 'Changing the screen brightness'], ['brightness', {}, 'Checking the screen brightness'],
    ['theme', { mode: 'dark' }, 'Switching to dark mode'], ['open_settings', { page: 'bluetooth' }, 'Opening Bluetooth & devices settings'], ['open_settings', {}, 'Opening Settings'],
    ['power', { op: 'restart' }, 'Restarting the PC'], ['power', { op: 'cancel' }, 'Calling off the restart'], ['screenshot', {}, 'Taking a screenshot'],
    ['system_info', { what: 'battery' }, 'Checking the battery'], ['system_info', { what: 'all' }, 'Checking this PC'],
  ];
  for (const [name, args, want] of lines) assert.equal(t.controls.stepLine(name, args), want, name + ' ' + JSON.stringify(args));
  assert.equal(t.controls.stepLine('click', {}), null);
  // Missing host pieces are plain reports, never a throw.
  const bare = createControls({});
  for (const [name, args] of [['volume', { level: 3 }], ['media', { op: 'next' }], ['open_settings', { page: 'wifi' }], ['power', { op: 'lock' }], ['screenshot', {}], ['system_info', { what: 'os' }]]) {
    const r = await bare.actions[name](args, {});
    assert.equal(r.ok, false, name); assert.equal(typeof r.report, 'string');
  }
});

test('with the real system tools: a screenshot can be undone into the Recycle Bin, app data is refused, a lock is "cannot undo"', async () => {
  const { createSystem } = require('../companion/src/hands/system');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ctl-sys-'));
  const home = path.join(base, 'Users', 'tester'); const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin);
  const sys = createSystem({ home, userData: path.join(home, 'AppData', 'DASH'), getPath: (n) => path.join(home, n[0].toUpperCase() + n.slice(1)), trash: async (p) => fs.renameSync(p, path.join(bin, path.basename(p))), driveKind: async () => 'Fixed' });
  const controls = createControls({ capture: async () => PNG, picturesDir: () => path.join(home, 'Pictures'), tools: sys.tools, now: () => AT, run: async () => ({ code: 0, out: '' }) });
  const r = await controls.actions.screenshot({}, { runId: 9 });
  assert.equal(r.ok, true, r.report);
  const u = await sys.undo();
  assert.equal(u.ok, true); assert.match(u.report, /Recycle Bin/);
  assert.deepEqual(fs.readdirSync(path.join(home, 'Pictures', 'Screenshots')), []);
  assert.equal(fs.readdirSync(bin).length, 1);
  const inAppData = createControls({ capture: async () => PNG, picturesDir: () => path.join(home, 'AppData', 'Pictures'), tools: sys.tools, now: () => AT });
  assert.match((await inAppData.actions.screenshot({}, {})).report, /app data/);
  await controls.actions.power({ op: 'lock' }, { runId: 10 });
  assert.match((await sys.undo()).report, /cannot undo: locking the PC/i);
});
