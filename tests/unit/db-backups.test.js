'use strict';
// SHELL-P3: the database layer (src/database/db.js) on the harness's fake Electron, in its temp userData
// (never the real profile): the open-time check, a file that went missing, moving a file aside, and the
// rolling daily backup (one a day, the newest 7, never while a migration runs).

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));

// A migration that tries to take a backup while it runs. Set up before db.js is loaded, so the
// database module calls this version.
const migration9 = h.src('database/migrations/009_email_memory');
const realMigration9 = migration9.runMigration009;
let backupDuringMigration = null;
migration9.runMigration009 = (handle) => {
  realMigration9(handle);
  backupDuringMigration = dbjs.dailyBackup({ db: handle, now: new Date(2026, 10, 30, 9) });
};
const dbjs = h.src('database/db');

const userData = path.join(h.tmpRoot, 'userData');
const backups = path.join(userData, 'backups');
const day = (d, hour = 10) => new Date(2026, 11, d, hour);
let db;

before(() => { db = dbjs.openDatabase(); });   // a first run: created, checked, migrated, seeded
after(() => dbjs.close());

test('no backup is taken while a migration runs', async () => {
  assert.ok(backupDuringMigration, 'the migration asked for a backup');
  assert.deepEqual(await backupDuringMigration, { skipped: 'migration' });
  assert.equal(dbjs.listBackups().length, 0);
  assert.equal(dbjs.isMigrating(), false);
});

test("one backup a day, made with SQLite's backup call: a complete, self-contained file", async () => {
  db.prepare("INSERT INTO settings (key, value) VALUES ('backup_probe', 'written before the backup')").run();
  const made = await dbjs.dailyBackup({ now: day(1) });
  assert.deepEqual(made, { file: 'facultymind-2026-12-01.db', removed: [] });
  assert.deepEqual(await dbjs.dailyBackup({ now: day(1, 18) }), { skipped: 'today' }, 'at most one a day');
  const copy = new Database(path.join(backups, made.file), { readonly: true });
  try {
    assert.equal(copy.pragma('journal_mode', { simple: true }), 'delete', 'no -wal needed to read it');
    assert.equal(copy.pragma('quick_check', { simple: true }), 'ok');
    assert.equal(copy.prepare("SELECT value FROM settings WHERE key='backup_probe'").get().value, 'written before the backup');
    assert.equal(copy.prepare('SELECT COUNT(*) n FROM students').get().n, db.prepare('SELECT COUNT(*) n FROM students').get().n);
  } finally { copy.close(); }
  assert.deepEqual(fs.readdirSync(backups).filter(n => !/^facultymind-\d{4}-\d{2}-\d{2}\.db$/.test(n)), [], 'no half-written file left');
});

test('the newest 7 are kept: the eighth day removes the oldest', async () => {
  for (let d = 2; d <= 7; d++) await dbjs.dailyBackup({ now: day(d) });
  assert.equal(dbjs.listBackups().length, 7);
  const eighth = await dbjs.dailyBackup({ now: day(8) });
  assert.deepEqual(eighth, { file: 'facultymind-2026-12-08.db', removed: ['facultymind-2026-12-01.db'] });
  const names = dbjs.listBackups().map(b => b.name);
  assert.deepEqual(names, [8, 7, 6, 5, 4, 3, 2].map(d => `facultymind-2026-12-0${d}.db`), 'newest first, as the recovery screen lists them');
  assert.ok(dbjs.listBackups().every(b => b.size > 0));
});

test('backups are found by name only: anything else in the folder is not offered', () => {
  fs.writeFileSync(path.join(backups, 'facultymind-2026-12-09.db.part'), 'cut short');
  fs.writeFileSync(path.join(backups, 'notes.txt'), 'x');
  assert.equal(dbjs.listBackups().length, 7);
  assert.equal(dbjs.backupPath('facultymind-2026-12-08.db'), path.join(backups, 'facultymind-2026-12-08.db'));
  assert.equal(dbjs.backupPath('..\\facultymind.db'), null);
  assert.equal(dbjs.backupPath('facultymind-2026-12-09.db.part'), null);
});

test('a damaged file fails its check: DbOpenError damaged/corrupt, no handle kept, the file not changed', () => {
  dbjs.close();
  const file = dbjs.getDbPath();
  const good = fs.readFileSync(file);
  const bad = Buffer.from(good);
  bad.fill(0x55, 4096, Math.min(bad.length, 4096 * 8));   // the header still says SQLite; the pages after it are garbage
  fs.writeFileSync(file, bad);
  try {
    assert.throws(() => dbjs.openDatabase(), (e) => e instanceof dbjs.DbOpenError && e.dbStatus === 'damaged' && e.reason === 'corrupt');
    assert.throws(() => dbjs.getDb(), /not opened/, 'no broken handle is cached');
    assert.ok(fs.readFileSync(file).equals(bad), 'the damaged file is left as it was');
  } finally { fs.writeFileSync(file, good); }
  db = dbjs.openDatabase();
});

test('with backups here, a missing or empty database file is reported, never replaced by a new one', () => {
  dbjs.close();
  const file = dbjs.getDbPath();
  fs.renameSync(file, `${file}.away`);
  try {
    assert.throws(() => dbjs.openDatabase(), (e) => e.dbStatus === 'missing' && e.reason === 'file-missing');
    assert.equal(fs.existsSync(file), false, 'no new database was created in its place');
    fs.writeFileSync(file, '');   // a power cut can leave an empty file
    assert.throws(() => dbjs.openDatabase(), (e) => e.dbStatus === 'damaged' && e.reason === 'empty');
  } finally {
    fs.rmSync(file, { force: true });
    fs.renameSync(`${file}.away`, file);
  }
  db = dbjs.openDatabase();
});

test('moveAside keeps the file and its -wal under facultymind.db.damaged-<date>; restoreAside puts them back', () => {
  dbjs.close();
  const file = dbjs.getDbPath();
  const bytes = fs.readFileSync(file);
  fs.writeFileSync(`${file}-wal`, 'wal bytes');
  const kept = dbjs.moveAside(file, day(25));
  assert.equal(kept, 'facultymind.db.damaged-2026-12-25');
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(`${file}-wal`), false, 'no stale -wal is left for a new database to replay');
  assert.ok(fs.readFileSync(path.join(userData, kept)).equals(bytes));
  assert.equal(fs.readFileSync(path.join(userData, `${kept}-wal`), 'utf8'), 'wal bytes');
  dbjs.restoreAside(kept, file);
  assert.ok(fs.readFileSync(file).equals(bytes));
  fs.rmSync(`${file}-wal`, { force: true });
  db = dbjs.openDatabase();
});

test('a data folder chosen in Settings that is not there is reported, and can be forgotten', () => {
  dbjs.close();
  const away = path.join(h.tmpRoot, 'usb-stick-not-plugged-in', 'facultymind.db');
  dbjs.saveCustomDbPath(away);
  try {
    assert.equal(dbjs.missingCustomDbPath(), away);
    assert.throws(() => dbjs.openDatabase(), (e) => e.dbStatus === 'missing' && e.reason === 'folder-missing');
    assert.equal(dbjs.forgetMissingFolder(), away);
    assert.equal(dbjs.missingCustomDbPath(), null);
  } finally { dbjs.clearCustomDbPath(); }
  db = dbjs.openDatabase();
});
