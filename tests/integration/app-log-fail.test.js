'use strict';
// SHELL-P9: the log can never throw: not with a read-only crash.log, not when every file call on it
// fails (a full disk), not inside the crash handlers, and not on the way out (a throwing log used to be
// able to stop the quit). Through the real main.js on the harness's fake Electron (temp userData).
// Own file: crash.log is made read-only before main.js boots.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const userData = path.join(h.tmpRoot, 'userData');
const logFile = path.join(userData, 'crash.log');
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(logFile, 'kept as it is\n');
fs.chmodSync(logFile, 0o444);

const electron = require('electron');   // the harness fake
const appEvents = {};
let quitCalls = 0;
before(async () => {
  const on = electron.app.on;
  electron.app.on = function (ev, fn) { (appEvents[ev] = appEvents[ev] || []).push(fn); return on.call(this, ev, fn); };
  electron.app.quit = () => { quitCalls++; };
  await h.bootMain();
});
after(() => {
  try { fs.chmodSync(logFile, 0o666); } catch (_) { /* temp folder */ }
  h.src('modules/security/auth').endSession();
});

const settle = () => new Promise(r => setImmediate(r));
const handler = (event, mark) => process.listeners(event).find(fn => String(fn).includes(mark));

// Every file call on crash.log (or its rotations) fails as on a full disk
function failLogFiles() {
  const names = ['appendFileSync', 'writeFileSync', 'renameSync', 'statSync', 'rmSync', 'existsSync', 'openSync'];
  const saved = {};
  for (const n of names) {
    saved[n] = fs[n];
    fs[n] = function (p, ...rest) {
      if (String(p).includes('crash.log')) { const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; }
      return saved[n].call(this, p, ...rest);
    };
  }
  return () => Object.assign(fs, saved);
}

test('a read-only crash.log: FacultyMind starts and answers, and the file is left as it was', async () => {
  await new Promise(r => setTimeout(r, 300));   // the header's Ollama check has had its time
  assert.equal((await h.invoke('diu:courses')).ok, true);
  assert.equal(await h.invoke('auth:is-first-launch'), true);
  assert.equal(fs.readFileSync(logFile, 'utf8'), 'kept as it is\n');
});

test('every file call on the log throws: the crash handlers, renderer errors and IPC failures do not', async () => {
  const restore = failLogFiles();
  try {
    const onUncaught = handler('uncaughtException', '[UNCAUGHT]');
    const onRejection = handler('unhandledRejection', '[UNHANDLED_REJECTION]');
    assert.ok(onUncaught && onRejection, "main.js's crash handlers are installed");
    assert.doesNotThrow(() => onUncaught(new Error('boom')));
    assert.doesNotThrow(() => onRejection(new Error('boom')));
    assert.doesNotThrow(() => onRejection(undefined));
    const win = electron.BrowserWindow.getAllWindows()[0];
    assert.doesNotThrow(() => win.webContents._events['console-message']({}, 3, 'Uncaught Error: x', 1, 'app.js'));
    const sc = h.src('modules/security/student-crypto');
    const keyStatus = sc.keyStatus;
    sc.keyStatus = () => { throw new TypeError('forced'); };
    try { await assert.rejects(async () => h.invoke('student-key:status'), TypeError, 'the caller gets the error, not a log failure'); }
    finally { sc.keyStatus = keyStatus; }
    assert.equal((await h.invoke('diu:courses')).ok, true, 'FacultyMind still answers');
  } finally { restore(); }
});

test('a console that went away (EPIPE) does not become an uncaught error at every log line', () => {
  // stderr only: the test runner itself talks to its parent over stdout
  const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
  assert.ok(process.stderr.listenerCount('error') > 0, 'main.js listens for console errors');
  assert.doesNotThrow(() => process.stderr.emit('error', epipe));
});

test('quitting with a log that throws still quits (the cleanup runs and ends)', async () => {
  const restore = failLogFiles();
  try {
    let prevented = false;
    for (const fn of appEvents['before-quit'] || []) fn({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    for (let i = 0; i < 100 && quitCalls === 0; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(quitCalls, 1, 'app.quit() was called after the cleanup');
  } finally { restore(); }
  await settle();
});
