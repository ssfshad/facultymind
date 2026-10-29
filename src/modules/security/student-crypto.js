/**
 * student-crypto.js — real at-rest encryption for student identifiers (BUG-S1)
 *
 * students.name_enc / student_id_enc / enrollment_no_enc hold AES-256-GCM
 * ciphertext ("iv:tag:ct" hex, see encryption.js). The *_anon columns only ever
 * hold tokens (S001 / Student_S001 / E001).
 *
 * Key: 32 random bytes per install, stored in the OS keychain under
 * "student_field_key". It is loaded once at startup (keytar is async, the DB
 * layer is sync) and kept in memory. A fingerprint in settings
 * ('student_key_fp') makes sure we never encrypt with — or silently replace —
 * the wrong key, e.g. after importing a DB from another machine.
 */

const crypto = require('crypto');
const { encryptField, decryptField } = require('./encryption');

const KEY_SERVICE = 'student_field_key';
const FP_SETTING  = 'student_key_fp';
const CIPHERTEXT  = /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]*$/;
const NAME_TOKEN  = /^Student_S\d+$/;

let _key = null;

function fingerprint(key) {
  return crypto.createHmac('sha256', key).update('facultymind-student-key-check').digest('hex').slice(0, 16);
}

function getSetting(db, key) {
  return db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? null;
}

function hasCiphertext(db) {
  return db.prepare('SELECT name_enc, student_id_enc FROM students').all()
    .some(r => CIPHERTEXT.test(r.name_enc || '') || CIPHERTEXT.test(r.student_id_enc || ''));
}

/** Use an explicit key (tests, tools). Pass null to unload. */
function useKey(key) {
  _key = key ? (Buffer.isBuffer(key) ? key : Buffer.from(key, 'hex')) : null;
}

function isReady() { return !!_key; }

/**
 * Load the per-install key from the keystore, creating it on first run.
 * Refuses to create a new key when the DB already holds ciphertext, and
 * refuses a key whose fingerprint doesn't match the DB.
 * @returns {{ ok: boolean, created?: boolean, error?: string }}
 */
async function loadKey(db, keystore) {
  _key = null;
  const storedFp = getSetting(db, FP_SETTING);
  let hex = null;
  try { hex = await keystore.getKey(KEY_SERVICE); } catch (_) {}

  if (!hex) {
    if (storedFp || hasCiphertext(db)) {
      return { ok: false, error: 'Student data is encrypted but its key is not in this computer\'s keychain' };
    }
    hex = crypto.randomBytes(32).toString('hex');
    try { await keystore.setKey(KEY_SERVICE, hex); }
    catch (e) { return { ok: false, error: `Could not store the student data key: ${e.message}` }; }
    useKey(hex);
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FP_SETTING, fingerprint(_key));
    return { ok: true, created: true };
  }

  const key = Buffer.from(hex, 'hex');
  if (storedFp && storedFp !== fingerprint(key)) {
    return { ok: false, error: 'The student data key in the keychain does not match this database' };
  }
  useKey(key);
  if (!storedFp) db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FP_SETTING, fingerprint(_key));
  return { ok: true, created: false };
}

function encrypt(value) {
  if (!_key) throw new Error('Student data key is not loaded — student records cannot be saved');
  return encryptField(String(value ?? ''), _key);
}

/** Legacy pre-S1 value → the plaintext it stood for ("Rahman_enc" → "Rahman"). */
function legacyPlain(value) {
  return String(value).replace(/_enc$/, '');
}

/**
 * Value to show for an *_enc column. Falls back to the anon token when the
 * column is empty or can't be decrypted (missing/wrong key) — never throws.
 */
function reveal(encValue, fallback) {
  if (encValue == null || encValue === '') return fallback;
  if (!CIPHERTEXT.test(encValue)) return legacyPlain(encValue);
  if (!_key) return fallback;
  try { return decryptField(encValue, _key); } catch (_) { return fallback; }
}

/** Next free S### token for a course (max + 1, so deletions never cause reuse). */
function nextSeq(db, courseId) {
  const rows = db.prepare('SELECT student_id_anon FROM students WHERE course_id=?').all(courseId);
  const max = rows.reduce((m, r) => {
    const t = /^S(\d+)$/.exec(r.student_id_anon || '');
    return t ? Math.max(m, parseInt(t[1], 10)) : m;
  }, 0);
  return String(max + 1).padStart(3, '0');
}

/**
 * Column values for a new student. Real identifiers go only into *_enc.
 * When no real ID / enrollment number is given, the token is stored instead
 * (same as the seed data).
 */
function newStudentColumns(db, courseId, { name, studentId, enrollmentNo }) {
  const seq = nextSeq(db, courseId);
  const token = `S${seq}`;
  return {
    course_id:          courseId,
    student_id_anon:    token,
    name_anon:          `Student_${token}`,
    enrollment_no_anon: `E${seq}`,
    name_enc:           encrypt(name),
    student_id_enc:     encrypt(studentId || token),
    enrollment_no_enc:  encrypt(enrollmentNo || `E${seq}`),
  };
}

/**
 * Migration: encrypt every student row that isn't ciphertext yet.
 *  - "X_enc" rows (seeder, ShadSync form)      → encrypt "X"
 *  - plaintext rows (chat "add student" path)   → encrypt as-is
 *  - rows whose *_anon columns hold real values (ShadSync form typed the real
 *    name/ID into name_anon/student_id_anon)    → move them into *_enc, give
 *    the row fresh tokens
 * Idempotent. Old plaintext is overwritten on disk (secure_delete, WAL
 * truncated, VACUUM). Returns a report with counts only — no identifiers.
 */
function migrateStudents(db) {
  if (!_key) throw new Error('Student data key is not loaded');
  const report = { total: 0, alreadyEncrypted: 0, legacySuffix: 0, plaintext: 0, realValuesInAnon: 0, retokened: 0 };
  const rows = db.prepare('SELECT * FROM students ORDER BY course_id, id').all();
  report.total = rows.length;

  const update = db.prepare(`
    UPDATE students SET student_id_anon=?, name_anon=?, enrollment_no_anon=?,
                        name_enc=?, student_id_enc=?, enrollment_no_enc=?
    WHERE id=?`);

  const prevSecureDelete = db.pragma('secure_delete', { simple: true });
  db.pragma('secure_delete = ON');
  try {
    db.transaction(() => {
      for (const r of rows) {
        const encCols = ['name_enc', 'student_id_enc', 'enrollment_no_enc'];
        const anonIsReal = !NAME_TOKEN.test(r.name_anon || '');
        if (!anonIsReal && encCols.every(c => CIPHERTEXT.test(r[c] || ''))) { report.alreadyEncrypted++; continue; }

        let { student_id_anon: idAnon, name_anon: nameAnon, enrollment_no_anon: enrAnon } = r;
        let name, sid, enr;
        if (anonIsReal) {
          // ShadSync form path: the *_anon columns hold what the teacher typed.
          report.realValuesInAnon++;
          name = nameAnon; sid = idAnon; enr = enrAnon;
          const seq = nextSeq(db, r.course_id);
          idAnon = `S${seq}`; nameAnon = `Student_S${seq}`; enrAnon = `E${seq}`;
          report.retokened++;
        } else {
          const plain = (c) => {
            const v = r[c];
            if (v == null || v === '') return null;
            if (CIPHERTEXT.test(v)) return decryptField(v, _key);
            if (/_enc$/.test(v)) { report.legacySuffix++; return legacyPlain(v); }
            report.plaintext++; return v;
          };
          name = plain('name_enc'); sid = plain('student_id_enc'); enr = plain('enrollment_no_enc');
        }
        update.run(idAnon, nameAnon, enrAnon,
          name == null ? null : encrypt(name),
          encrypt(sid ?? idAnon),
          encrypt(enr ?? enrAnon),
          r.id);
      }
    })();
  } finally {
    db.pragma(`secure_delete = ${prevSecureDelete ? 'ON' : 'OFF'}`);
  }

  if (report.total !== report.alreadyEncrypted) {
    // Drop old plaintext still sitting in the WAL / free pages.
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.exec('VACUUM');
  }
  return report;
}

module.exports = {
  KEY_SERVICE, CIPHERTEXT,
  useKey, isReady, loadKey, fingerprint,
  encrypt, reveal, nextSeq, newStudentColumns, migrateStudents,
};
