'use strict';
// SHELL-P3: "start fresh" on the recovery screen keeps the damaged file (facultymind.db.damaged-<date>,
// with its -wal) beside a new, working database, and deletes nothing. Through the real main.js on the
// harness's fake Electron, in its temp userData (never the real profile). Own file: the database is
// damaged before main.js boots.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const electron = require('electron');   // the harness fake
const userData = path.join(h.tmpRoot, 'userData');
const dbFile = path.join(userData, 'facultymind.db');
const DAMAGED = Buffer.alloc(16384, 9);
fs.mkdirSync(path.join(userData, 'backups'), { recursive: true });
fs.writeFileSync(dbFile, DAMAGED);
fs.writeFileSync(`${dbFile}-wal`, 'the damaged file\'s last writes');
fs.writeFileSync(path.join(userData, 'backups', 'facultymind-2026-12-24.db'), 'a backup (never opened by this test)');

const opened = [];
before(async () => {
  electron.shell.openPath = async (p) => { opened.push(p); return ''; };   // Explorer is not started in a test
  await h.bootMain();
});
after(() => h.src('modules/security/auth').endSession());

const kept = () => fs.readdirSync(userData).filter(n => n.startsWith('facultymind.db.damaged-')).sort();
let keptBefore = null;

test('the recovery screen opens the data folder', async () => {
  assert.equal((await h.invoke('db:status')).status, 'damaged');
  assert.deepEqual(await h.invoke('db:open-folder'), { ok: true, folder: userData });
  assert.deepEqual(opened, [userData]);
});

test('a backup name that is not on this computer is refused, and nothing changes', async () => {
  const r = await h.invoke('db:import', { backup: '..\\..\\Windows\\win.ini' });
  assert.deepEqual(r, { ok: false, error: 'That backup is no longer on this computer.' });
  assert.ok(fs.readFileSync(dbFile).equals(DAMAGED));
  assert.deepEqual(kept(), []);
});

test('start fresh: the damaged file and its -wal are kept as facultymind.db.damaged-<date>, a new database works', async () => {
  const r = await h.invoke('db:start-fresh');
  assert.equal(r.ok, true, r.error);
  assert.match(r.kept, /^facultymind\.db\.damaged-\d{4}-\d{2}-\d{2}$/);
  assert.ok(kept().includes(r.kept) && kept().includes(`${r.kept}-wal`), kept().join(', '));
  assert.ok(kept().every(n => n === r.kept || /^-(wal|shm)$/.test(n.slice(r.kept.length))), kept().join(', '));
  keptBefore = kept();
  assert.ok(fs.readFileSync(path.join(userData, r.kept)).equals(DAMAGED), 'kept byte for byte');
  assert.equal(fs.readFileSync(path.join(userData, `${r.kept}-wal`), 'utf8'), 'the damaged file\'s last writes');
  assert.equal(fs.existsSync(path.join(userData, 'backups', 'facultymind-2026-12-24.db')), true, 'backups are not touched');
  // a working, new database: status ok, a true first launch, the modules answer
  assert.equal((await h.invoke('db:status')).status, 'ok');
  assert.equal(await h.invoke('auth:is-first-launch'), true);
  assert.deepEqual(await h.invoke('auth:setup-pin', '2468'), { ok: true });
  const courses = await h.invoke('diu:courses');
  assert.equal(courses.ok, true, courses.error);
  assert.equal((await h.invoke('student-key:status')).loaded, true, 'the student data key is loaded for the new database');
});

test('start fresh again with a working database is refused; the kept file stays', async () => {
  const r = await h.invoke('db:start-fresh');
  assert.equal(r.ok, false);
  assert.deepEqual(kept(), keptBefore);
});
