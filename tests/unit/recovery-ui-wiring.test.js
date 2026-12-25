'use strict';
// SHELL-P3: static wiring checks for the database recovery screen (no DOM available under test),
// in the pattern of ui-wiring.test.js: every button has a handler, every id it uses exists once,
// and the page, the preload and main.js agree on the channels.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(h.ROOT, 'src/renderer/index.html'), 'utf8');
const js = fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/app.js'), 'utf8');
const preload = fs.readFileSync(path.join(h.ROOT, 'src/main/preload.js'), 'utf8');
const main = fs.readFileSync(path.join(h.ROOT, 'src/main/main.js'), 'utf8');

const screen = html.slice(html.indexOf('<div id="screen-recovery"'), html.indexOf('<!-- ── PIN Lock Screen'));
const code = js.slice(js.indexOf('function initRecovery'), js.indexOf('// ─── PIN Lock'));
const BUTTONS = ['btn-recovery-backup', 'btn-recovery-file', 'btn-recovery-unlock', 'btn-recovery-folder', 'btn-recovery-fresh'];

describe('Database recovery screen wiring (SHELL-P3)', () => {
  test('the screen exists, uses the onboarding layout, and is a screen app.js can show', () => {
    assert.ok(screen.length > 500, 'the recovery screen markup is in index.html');
    for (const cls of ['class="screen hidden"', 'class="onboard-wrap"', 'class="onboard-logo"', 'class="onboard-card"', 'class="error-msg hidden"']) {
      assert.ok(screen.includes(cls), cls);
    }
    assert.match(js, /recovery:\s+document\.getElementById\('screen-recovery'\)/);
  });

  test('every button on it has a click handler in app.js, and each id appears once in the page', () => {
    const ids = [...screen.matchAll(/<button\b[^>]*\bid="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual([...ids].sort(), [...BUTTONS].sort());
    for (const id of ids) {
      assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} must appear once in index.html`);
      assert.match(code, new RegExp(`\\$\\('${id}'\\)\\.addEventListener\\('click'`), `${id} has no click handler`);
    }
  });

  test('every element the recovery code looks up is on the screen', () => {
    const used = [...new Set([...code.matchAll(/\$\('([\w-]+)'\)/g)].map(m => m[1]))];
    assert.ok(used.length >= 12);
    for (const id of used) assert.ok(screen.includes(`id="${id}"`), `${id} is used by app.js but not on the screen`);
  });

  test('no inline handlers, and backup names and messages go in as text, never as HTML', () => {
    assert.ok(!/\son[a-z]+=/i.test(screen), 'inline handler in the recovery markup');
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(code), 'the recovery code must use textContent only');
  });

  test('it comes before onboarding: init() reads db:status first, and the 30 s session poll leaves it alone', () => {
    const init = js.slice(js.indexOf('async function init()'), js.indexOf('// ─── Onboarding'));
    assert.ok(init.indexOf('window.api.db.status()') >= 0);
    assert.ok(init.indexOf('window.api.db.status()') < init.indexOf('isFirstLaunch()'));
    assert.match(js, /if \(window\.__dbRecovery\) return;/);
  });

  test('the preload and main.js agree on the recovery channels; a restore names a backup, never a path', () => {
    for (const [fn, ch] of [['status', 'db:status'], ['openFolder', 'db:open-folder'], ['startFresh', 'db:start-fresh']]) {
      assert.match(preload, new RegExp(`${fn}:\\s*\\(\\) => ipcRenderer\\.invoke\\('${ch}'\\)`), `preload db.${fn}`);
      assert.match(main, new RegExp(`ipcMain\\.handle\\('${ch}'`), `main.js handles ${ch}`);
    }
    assert.match(code, /restore\(\{ backup: list\.value \}\)/);
    assert.match(main, /dbModule\.backupPath\(String\(opts\.backup\)\)/);
  });
});
