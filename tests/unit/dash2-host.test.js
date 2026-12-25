'use strict';
// DASH2-2: DASH 2.0 hosted inside FacultyMind's main process.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const MAIN = fs.readFileSync(path.join(ROOT, 'src', 'main', 'main.js'), 'utf8');
const HOST = fs.readFileSync(path.join(ROOT, 'src', 'main', 'dash2-host.js'), 'utf8');

describe('DASH2-2: main.js wiring', () => {
  test('the capture-worker check is the first statement, before the single-instance lock', () => {
    const code = MAIN.replace(/^(\s*\/\/[^\n]*\n)+/, '');
    assert.match(code.split('\n')[0], /capture-worker\[\.\]js/);
    assert.ok(MAIN.indexOf('capture-worker[.]js') < MAIN.indexOf('requestSingleInstanceLock'));
    assert.match(MAIN, /app\.on\('second-instance'[\s\S]{0,200}mainWindow\.focus\(\)/);
  });

  test('the DASH home webview is prepared before FacultyMind strips preloads / checks the allow-list', () => {
    const handler = MAIN.slice(MAIN.indexOf("'will-attach-webview'"));
    assert.ok(handler.indexOf('dash2View.prepareWebview') < handler.indexOf('delete webPreferences.preload'));
    assert.ok(handler.indexOf('dash2View.prepareWebview') < handler.indexOf('isAllowedWebviewUrl'));
    assert.match(MAIN, /dash2View\.attach\(win\)/);
  });

  test('DASH starts after ready-to-show, inside setImmediate + try/catch', () => {
    const rts = MAIN.slice(MAIN.indexOf("once('ready-to-show'"));
    const block = rts.slice(0, rts.indexOf("require('./dash2-host').start") + 200);
    assert.match(block, /setImmediate\(\(\) => \{[\s\S]*try \{[\s\S]*require\('\.\/dash2-host'\)\.start/);
    assert.match(block, /\.catch\(/);
  });

  test('one run-once quit: vault temp copies first, DASH + Claude pool closed, 5 s cap; closing the window quits', () => {
    const body = MAIN.slice(MAIN.indexOf('async function quitCleanup'), MAIN.indexOf("app.on('before-quit'"));
    assert.match(body.split('\n')[1], /wipeOpenedCopies\(\)/);
    assert.match(body, /dash2-host'\)\.shutdown\(\)/);
    assert.match(body, /closePool\(\)/);
    assert.match(MAIN, /QUIT_CAP_MS = 5000/);   // SHELL-P9: was 30 s, sized for the quit-time AI call that is gone
    assert.match(MAIN, /mainWindow\.on\('closed'[\s\S]{0,300}app\.quit\(\)/);
  });
});

describe('DASH2-2: dash2-host', () => {
  test('never renames the app, moves userData, sets an AppUserModelId, or runs the exam guard', () => {
    const code = HOST.split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l)).join('\n');
    assert.doesNotMatch(code, /app\.setName\(|app\.setPath\(|setAppUserModelId\(|createExamGuard|crash\.js|helloFirstRun/);
  });

  test('src/dash2 files see FacultyMind userData + dash2; other paths and calls are the real app', () => {
    const host = require(path.join(ROOT, 'src', 'main', 'dash2-host'));
    const calls = [];
    const realApp = { getPath: (n) => 'REAL/' + n, setPath: (...a) => calls.push(['setPath', ...a]), setName: (n) => calls.push(['setName', n]),
      setAppUserModelId: (n) => calls.push(['aumid', n]), quit() { calls.push(['quit']); return this; }, name: 'FacultyMind' };
    const real = { app: realApp, ipcMain: { tag: 'ipc' } };
    host._test.setDataRoot('FM-USERDATA/dash2');
    const e = host._test.electronFor(real);
    assert.equal(e.app.getPath('userData'), 'FM-USERDATA/dash2');
    assert.equal(e.app.getPath('temp'), 'REAL/temp');
    e.app.setPath('userData', 'X'); e.app.setName('DASH'); e.app.setAppUserModelId('com.dash.companion');
    assert.deepEqual(calls, []);
    assert.equal(e.app.quit(), realApp);
    assert.deepEqual(calls, [['quit']]);
    assert.equal(e.app.name, 'FacultyMind');
    assert.equal(e.ipcMain.tag, 'ipc');
  });
});
