'use strict';
// SHELL-P3: the data folder chosen in Settings is not there (a USB drive left at home, a network folder
// offline). FacultyMind used to open, or create, a database in the standard folder without a word; now
// it says so, and a daily backup can be restored with no live database. Through the real main.js on the
// harness's fake Electron, in its temp userData (never the real profile). Own file: the folder setting
// is written before main.js boots.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const userData = path.join(h.tmpRoot, 'userData');
const away = path.join(h.tmpRoot, 'usb-drive', 'FacultyMind', 'facultymind.db');   // never created
const { db: seed, file: seedFile } = h.freshDb();
seed.pragma('journal_mode = DELETE');
seed.close();
fs.mkdirSync(path.join(userData, 'backups'), { recursive: true });
fs.copyFileSync(seedFile, path.join(userData, 'backups', 'facultymind-2026-12-22.db'));
fs.writeFileSync(path.join(userData, 'vault-prefs.json'), JSON.stringify({ dbPath: away }));

before(() => h.bootMain());
after(() => h.src('modules/security/auth').endSession());

test('the missing folder is reported (no new database is made anywhere), and it is not a first launch', async () => {
  const st = await h.invoke('db:status');
  assert.equal(st.status, 'missing');
  assert.equal(st.reason, 'folder-missing');
  assert.equal(st.folder, path.dirname(away), 'the screen names the folder that is missing');
  assert.deepEqual(st.backups.map(b => b.name), ['facultymind-2026-12-22.db']);
  assert.equal(fs.existsSync(path.join(userData, 'facultymind.db')), false, 'no database was created in the standard folder');
  assert.equal(await h.invoke('auth:is-first-launch'), false);
});

test('restoring a daily backup with no live database: the standard folder is used from now on', async () => {
  assert.deepEqual(await h.invoke('db:import', { backup: 'facultymind-2026-12-22.db' }), { ok: true });
  assert.equal((await h.invoke('db:status')).status, 'ok');
  assert.equal(fs.existsSync(path.join(userData, 'facultymind.db')), true);
  assert.equal(fs.existsSync(path.join(userData, 'vault-prefs.json')), false, 'the missing folder is forgotten');
  assert.equal(fs.existsSync(path.dirname(away)), false, 'nothing was made where the drive was');
  const courses = await h.invoke('diu:courses');
  assert.equal(courses.ok, true, courses.error);
  assert.ok(courses.courses.length > 0);
  assert.equal((await h.invoke('vault:get-path')).path, path.join(userData, 'facultymind.db'));
});
