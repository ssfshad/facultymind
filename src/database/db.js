/**
 * Database initialisation — SQLite via better-sqlite3
 *
 * NOTE: better-sqlite3-sqlcipher has a Windows build bug (invalid path construction
 * on Windows with MSBuild). Using better-sqlite3 (prebuilt binaries) for Sprint 1.
 * All sensitive fields are AES-256-GCM encrypted at the application layer
 * via src/modules/security/encryption.js — data is encrypted at rest.
 * Full SQLCipher file-level encryption is logged as BUG-002 for post-Sprint 1.
 *
 * DB location: Electron app.getPath('userData') + '/facultymind.db'
 *
 * SHELL-P3: the database is opened in its own step and checked (PRAGMA quick_check) before the
 * migrations run. A file that cannot be opened or fails the check throws a DbOpenError (status
 * 'damaged' | 'missing' | 'unreadable', with a reason); no handle is kept for it. A database that was
 * there before is never silently replaced by a new one. A daily backup goes to <userData>\backups.
 */

const path = require('path');
const fs   = require('fs');
const { app } = require('electron');
const Database = require('better-sqlite3');
const { runMigrations } = require('./migrations/001_init');
const { runMigration002 } = require('./migrations/002_cortex');
const { runMigration003 } = require('./migrations/003_identity');
const { runMigration004 } = require('./migrations/004_diu_portal');
const { runMigration005 } = require('./migrations/005_clo_knowledge');
const { runMigration006 } = require('./migrations/006_kb_vectors');
const { runMigration007 } = require('./migrations/007_assessment_columns');
const { runMigration008 } = require('./migrations/008_blooms_analyses');
const { runMigration009 } = require('./migrations/009_email_memory');
const { seedDatabase } = require('./seeds/seeder');

let _db = null;
let _migrating = false;   // SHELL-P3: no backup is taken while a migration runs

const PREFS_PATH = () => path.join(app.getPath('userData'), 'vault-prefs.json');

/** The data folder chosen in Settings (vault:change-path), as saved, whether it is there or not. */
function savedCustomDbPath() {
  try {
    const p = JSON.parse(fs.readFileSync(PREFS_PATH(), 'utf8')).dbPath;
    return typeof p === 'string' && p ? p : null;
  } catch (_) { return null; }
}

function getCustomDbPath() {
  const p = savedCustomDbPath();
  return p && fs.existsSync(p) ? p : null;
}

/** SHELL-P3: a data folder chosen in Settings that is not there now (USB drive out, network folder offline). */
function missingCustomDbPath() {
  const p = savedCustomDbPath();
  return p && !fs.existsSync(p) ? p : null;
}

function saveCustomDbPath(newPath) {
  const prefs = { dbPath: newPath };
  fs.writeFileSync(PREFS_PATH(), JSON.stringify(prefs), 'utf8');
}

function clearCustomDbPath() {
  try { fs.unlinkSync(PREFS_PATH()); } catch (_) {}
}

/** Forget a saved data folder that is not there; returns the folder's database path (or null). */
function forgetMissingFolder() {
  const p = missingCustomDbPath();
  if (p) clearCustomDbPath();
  return p;
}

function getDbPath() {
  return getCustomDbPath() || path.join(app.getPath('userData'), 'facultymind.db');
}

// ─── Opening and checking (SHELL-P3) ──────────────────────────────────────────

class DbOpenError extends Error {
  constructor(status, reason, cause) {
    super(`Database ${status} (${reason})`);
    this.name = 'DbOpenError';
    this.dbStatus = status;   // 'damaged' | 'missing' | 'unreadable'
    this.reason = reason;     // corrupt | empty | migration | file-missing | folder-missing | locked | permission | disk | unknown
    if (cause && cause.code) this.code = cause.code;
  }
}

function classify(e, phase) {
  if (e instanceof DbOpenError) return e;
  const code = String((e && e.code) || '');
  if (/^SQLITE_(CORRUPT|NOTADB)/.test(code)) return new DbOpenError('damaged', 'corrupt', e);
  if (/^SQLITE_(BUSY|LOCKED)/.test(code) || code === 'EBUSY') return new DbOpenError('unreadable', 'locked', e);
  if (/^SQLITE_(CANTOPEN|READONLY|PERM|AUTH)/.test(code) || code === 'EACCES' || code === 'EPERM') return new DbOpenError('unreadable', 'permission', e);
  if (/^SQLITE_(IOERR|FULL)/.test(code) || code === 'ENOSPC' || code === 'EIO') return new DbOpenError('unreadable', 'disk', e);
  if (phase === 'migrate') return new DbOpenError('damaged', 'migration', e);
  return new DbOpenError('unreadable', 'unknown', e);
}

function fileSize(file) {
  try { return fs.statSync(file).size; } catch (_) { return -1; }
}

function open({ allowNew }) {
  if (_db) return _db;
  if (missingCustomDbPath()) throw new DbOpenError('missing', 'folder-missing');
  const dbPath = getDbPath();
  const size = fileSize(dbPath);
  // With backups on this computer, a missing or empty file means the data went missing (an antivirus
  // quarantine, a power cut), not a first run: it is reported, never replaced by a new database.
  if (size <= 0 && !allowNew && listBackups().length) {
    throw size === 0 ? new DbOpenError('damaged', 'empty') : new DbOpenError('missing', 'file-missing');
  }

  let db = null;
  let phase = 'check';
  try {
    if (size > 0) {
      // Checked read-only first: a read-write connection to a damaged file would checkpoint its -wal
      // into it and delete the -wal on close, changing the very file the recovery screen keeps.
      const probe = new Database(dbPath, { readonly: true, fileMustExist: true });
      try {
        if (probe.pragma('quick_check', { simple: true }) !== 'ok') throw new DbOpenError('damaged', 'corrupt');
      } finally { probe.close(); }
    }
    phase = 'open';
    db = new Database(dbPath);
    phase = 'migrate';
    _migrating = true;
    try {
      runMigrations(db);
      runMigration002(db);
      runMigration003(db);
      runMigration004(db);
      runMigration005(db);
      runMigration006(db);
      runMigration007(db);
      runMigration008(db);
      runMigration009(db);
      seedDatabase(db);
    } finally { _migrating = false; }

    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('synchronous = NORMAL');
  } catch (e) {
    try { if (db) db.close(); } catch (_) { /* it never opened */ }
    throw classify(e, phase);
  }

  // NOTE: Full SQLCipher file-level encryption is deferred (BUG-002 — Windows build issue).
  // All sensitive fields (student names, IDs, vault content, passwords) are encrypted
  // at the application layer using AES-256-GCM via src/modules/security/encryption.js.
  // The database file itself is plain SQLite — do not store unencrypted sensitive data
  // directly in any column that isn't routed through encryptField().

  _db = db;   // only a database that opened, passed its check and migrated is kept (SHELL-P3)
  console.log('[db] Opened:', dbPath);
  return _db;
}

/**
 * Open (or create) the database.
 * @param {string} _cipherKey - Reserved for SQLCipher upgrade (ignored for now)
 * @throws {DbOpenError} when the file cannot be opened, fails its check or its migrations.
 */
function openDatabase(_cipherKey) {
  return open({ allowNew: false });
}

function getDb() {
  if (!_db) throw new Error('Database not opened. Call openDatabase() first.');
  return _db;
}

function close() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

function localDay(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The database file and the SQLite files that belong to it. A -wal or -journal left beside a new
// database would be replayed into it, so they always move together.
const DB_FILE_PARTS = ['', '-wal', '-shm', '-journal'];

/**
 * Move the database file (with its -wal/-shm/-journal) aside as <name>.damaged-<date>. Never deletes.
 * Returns the new file name, or null when there was no file. All or nothing: a part that cannot be
 * moved puts the others back and throws.
 */
function moveAside(dbPath = getDbPath(), now = new Date()) {
  if (!fs.existsSync(dbPath)) return null;
  const stamp = localDay(now);
  let target = `${dbPath}.damaged-${stamp}`;
  for (let n = 2; DB_FILE_PARTS.some(ext => fs.existsSync(target + ext)); n++) target = `${dbPath}.damaged-${stamp}-${n}`;
  const moved = [];
  try {
    for (const ext of DB_FILE_PARTS) {
      if (fs.existsSync(dbPath + ext)) { fs.renameSync(dbPath + ext, target + ext); moved.push(ext); }
    }
  } catch (e) {
    for (const ext of moved.reverse()) { try { fs.renameSync(target + ext, dbPath + ext); } catch (_) { /* left beside it */ } }
    throw e;
  }
  return path.basename(target);
}

/** Undo moveAside() (a restore that failed): the kept file goes back to its place. */
function restoreAside(name, dbPath = getDbPath()) {
  if (!name) return;
  const from = path.join(path.dirname(dbPath), path.basename(name));
  for (const ext of DB_FILE_PARTS) {
    if (fs.existsSync(from + ext)) fs.renameSync(from + ext, dbPath + ext);
  }
}

/**
 * SHELL-P3 "start fresh": the file that could not be used moves aside as facultymind.db.damaged-<date>,
 * a saved data folder that is not there is forgotten (the standard folder is used again), and the
 * database opens, new when there is none. Nothing is deleted.
 * @returns {{ kept: string|null, forgotten: string|null }}
 */
function startFresh() {
  close();
  const forgotten = forgetMissingFolder();
  const kept = forgotten ? null : moveAside(getDbPath());
  open({ allowNew: true });
  return { kept, forgotten };
}

// ─── Daily backups (SHELL-P3) ─────────────────────────────────────────────────
// <userData>\backups\facultymind-YYYY-MM-DD.db, made with SQLite's own backup call, at most one a day,
// the newest 7 kept. Self-contained files (journal_mode DELETE) that db:import can restore.

const BACKUP_KEEP = 7;
const BACKUP_NAME = /^facultymind-(\d{4}-\d{2}-\d{2})\.db$/;

function backupsDir() { return path.join(app.getPath('userData'), 'backups'); }

/** Backups on this computer, newest first: [{ name, date, size }]. */
function listBackups(dir = backupsDir()) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names.map(n => BACKUP_NAME.exec(n)).filter(Boolean)
    .map(m => ({ name: m[0], date: m[1], size: Math.max(0, fileSize(path.join(dir, m[0]))) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Full path of a listed backup, from its name only (the renderer never passes a path). */
function backupPath(name, dir = backupsDir()) {
  const found = listBackups(dir).find(b => b.name === name);
  return found ? path.join(dir, found.name) : null;
}

function isMigrating() { return _migrating; }

/**
 * Today's backup, unless there is one already. Skipped while a migration runs or with no database.
 * @returns {Promise<{file: string, removed: string[]} | {skipped: string}>}
 */
async function dailyBackup({ db = _db, dir = backupsDir(), now = new Date(), keep = BACKUP_KEEP } = {}) {
  if (_migrating) return { skipped: 'migration' };
  if (!db || !db.open) return { skipped: 'no-database' };
  const name = `facultymind-${localDay(now)}.db`;
  const file = path.join(dir, name);
  if (fs.existsSync(file)) return { skipped: 'today' };
  fs.mkdirSync(dir, { recursive: true });
  const part = `${file}.part`;   // a backup cut short never looks like a finished one
  try {
    fs.rmSync(part, { force: true });
    await db.backup(part);
    const copy = new Database(part);
    try { copy.pragma('journal_mode = DELETE'); } finally { copy.close(); }
    fs.renameSync(part, file);
  } catch (e) {
    try { fs.rmSync(part, { force: true }); } catch (_) { /* next time */ }
    throw e;
  }
  const removed = [];
  for (const old of listBackups(dir).slice(keep)) {
    try { fs.rmSync(path.join(dir, old.name), { force: true }); removed.push(old.name); } catch (_) { /* next time */ }
  }
  return { file: name, removed };
}

module.exports = {
  openDatabase, getDb, close, getDbPath, saveCustomDbPath, clearCustomDbPath,
  missingCustomDbPath, forgetMissingFolder, moveAside, restoreAside, startFresh,
  listBackups, backupPath, backupsDir, dailyBackup, isMigrating, DbOpenError,
};
