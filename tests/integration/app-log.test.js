'use strict';
// SHELL-P9: crash.log, through the real main.js on the harness's fake Electron (temp userData, never the
// real profile): one header line per run, rotation at about 1 MB keeping 3 files, IPC failures as the
// channel and the error class only, a stack for unhandled rejections, and no student data or secrets on
// any line. Own file: crash.log is prepared before main.js boots.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = path.join(h.tmpRoot, 'userData');
const logFile = path.join(userData, 'crash.log');
const OLD_LINE = '[2026-12-01T00:00:00.000Z] a line from an earlier run\n';
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(logFile, OLD_LINE.repeat(Math.ceil((1024 * 1024) / OLD_LINE.length)));   // just over 1 MB
fs.writeFileSync(`${logFile}.1`, 'the previous rotation\n');
fs.writeFileSync(`${logFile}.2`, 'the oldest rotation\n');

// What must never reach the log: a student's name, ID and email, and an API key
const SECRET = 'Rahim Uddin 221-15-4321 rahim.uddin@diu.edu.bd sk-ant-api03-AbCdEfGhIjKlMnOpQr';
const LEAKS = ['Rahim', 'Uddin', '221-15-4321', 'rahim.uddin@', 'sk-ant-api03'];
const readLog = () => fs.readFileSync(logFile, 'utf8');
const assertNoLeak = (text) => { for (const bit of LEAKS) assert.ok(!text.includes(bit), `"${bit}" reached the log`); };

async function waitFor(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 25)); }
  return false;
}

let win;
before(async () => {
  await h.bootMain();
  win = require('electron').BrowserWindow.getAllWindows()[0];
  assert.ok(await waitFor(() => readLog().includes('==== FacultyMind ')), 'the header line was written');
});
after(() => h.src('modules/security/auth').endSession());

test('rotation at about 1 MB keeps 3 files: the old log becomes .1, .1 becomes .2, the oldest goes', () => {
  assert.ok(fs.statSync(`${logFile}.1`).size >= 1024 * 1024, '.1 holds the old 1 MB log');
  assert.ok(fs.readFileSync(`${logFile}.1`, 'utf8').startsWith(OLD_LINE));
  assert.equal(fs.readFileSync(`${logFile}.2`, 'utf8'), 'the previous rotation\n');
  assert.equal(fs.existsSync(`${logFile}.3`), false, 'never more than 3 files');
  assert.ok(fs.statSync(logFile).size < 64 * 1024, 'the new log starts small');
});

test('each run starts with one header line: version, Windows version, provider, whether Ollama answered', () => {
  const lines = readLog().split('\n');
  const version = require(path.join(h.ROOT, 'package.json')).version;
  assert.match(lines[0], /^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] ==== FacultyMind /, 'the first line of the run');
  assert.ok(lines[0].includes(`FacultyMind ${version} `), lines[0]);
  assert.ok(lines[0].includes(`Windows ${os.release()}`), lines[0]);
  assert.match(lines[0], /provider claude-login/);
  assert.match(lines[0], /Ollama answered: (yes|no)/);
  assert.equal(lines.filter(l => l.includes('==== FacultyMind ')).length, 1, 'one header per run');
});

test('a forced IPC error is one line with the channel and the error class, not the message', async () => {
  const sc = h.src('modules/security/student-crypto');
  const keyStatus = sc.keyStatus;
  sc.keyStatus = () => { throw new TypeError(SECRET); };
  try {
    await assert.rejects(async () => h.invoke('student-key:status'), TypeError);
    await assert.rejects(async () => h.invoke('student-key:status'), TypeError);   // the same failure again
  } finally { sc.keyStatus = keyStatus; }
  const lines = readLog().split('\n').filter(l => l.includes('student-key:status'));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /\[IPC\] student-key:status threw TypeError at [\w.-]+\.js:\d+$/);
  assertNoLeak(readLog());
});

test('a failure a handler returns is logged with its error code, never its text', async () => {
  const engine = h.src('modules/shadsync/shadsync-engine');
  const calc = engine.calculateCourseAttainment;
  engine.calculateCourseAttainment = () => {
    const e = new Error(`ENOENT: no such file or directory, open 'C:\\marks\\${SECRET}.xlsx'`);
    e.code = 'ENOENT';
    throw e;
  };
  let r;
  try { r = await h.invoke('shadsync:attainment', 'ICE301'); } finally { engine.calculateCourseAttainment = calc; }
  assert.equal(r.ok, false);
  const lines = readLog().split('\n').filter(l => l.includes('[IPC] shadsync:attainment'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /\[IPC\] shadsync:attainment returned an error \(ENOENT\)$/);
  assert.ok(!readLog().includes('no such file'), 'the message text is not logged');
  assertNoLeak(readLog());
});

test('an unhandled rejection is logged with its class and its stack, not its message', () => {
  const onRejection = process.listeners('unhandledRejection').find(fn => String(fn).includes('[UNHANDLED_REJECTION]'));
  assert.ok(onRejection, "main.js's handler is installed");
  onRejection(new RangeError(SECRET));
  onRejection(SECRET);   // a bare string as the reason: only its type
  const log = readLog();
  const at = log.indexOf('[UNHANDLED_REJECTION] RangeError');
  assert.ok(at >= 0, log.slice(-600));
  assert.match(log.slice(at), /^\[UNHANDLED_REJECTION\] RangeError\n {4}at .+app-log\.test\.js:\d+:\d+/);
  assert.ok(log.includes('[UNHANDLED_REJECTION] string value'));
  assertNoLeak(log);
});

test('renderer errors and blocked navigations: no screen text, IDs or query strings in the log', () => {
  win.webContents._events['console-message']({}, 3, `Uncaught TypeError: Cannot read ${SECRET}`, 224, 'file:///C:/app/src/renderer/js/chat.js');
  h.ipcListeners.get('cortex:log')({}, { eventType: 'renderer_error', module: 'app',
    payload: { message: `Error: ${SECRET}`, source: 'file:///C:/app/src/renderer/js/app.js', line: 7 } });
  win.webContents._events['will-navigate']({ preventDefault() {} }, 'https://evil.example/p?student=Rahim+Uddin&id=221-15-4321');
  const log = readLog();
  assert.match(log, /\[RENDERER-CONSOLE\] level 3 TypeError at chat\.js:224\n/);
  assert.match(log, /\[RENDERER\] app: Error at app\.js:7\n/);
  assert.match(log, /blocked main-window navigation to https:\/\/evil\.example\/p\?\[…\]\n/);
  assertNoLeak(log);
});

test('counts the app writes as JSON stay readable (keys and numbers are not text)', () => {
  // the first run encrypts the seeded students and logs how many rows it saw
  assert.match(readLog(), /\[student-crypto\] student rows: \{"total":\d+,"alreadyEncrypted":\d+/);
});
