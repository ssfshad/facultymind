'use strict';
// Safety net + bug repros for src/modules/security (encryption, auth, portable config)

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const enc  = h.src('modules/security/encryption');
const auth = h.src('modules/security/auth');

describe('encryption: field encryption', () => {
  test('round-trips text including unicode', () => {
    for (const s of ['hello', '', 'বাংলা নাম', 'a:b:c', 'x'.repeat(10_000)]) {
      assert.equal(enc.decryptField(enc.encryptField(s)), s);
    }
  });

  test('uses a fresh IV every call (same input → different ciphertext)', () => {
    assert.notEqual(enc.encryptField('same'), enc.encryptField('same'));
  });

  test('detects tampering (GCM auth tag)', () => {
    const c = enc.encryptField('secret');
    const [iv, tag, data] = c.split(':');
    const flipped = (data[0] === 'a' ? 'b' : 'a') + data.slice(1);
    assert.throws(() => enc.decryptField(`${iv}:${tag}:${flipped}`));
  });

  test('null/undefined plaintext encrypts to empty string', () => {
    assert.equal(enc.decryptField(enc.encryptField(null)), '');
    assert.equal(enc.decryptField(enc.encryptField(undefined)), '');
  });

  test('explicit hex key works and wrong key fails', () => {
    const k1 = 'a'.repeat(64), k2 = 'b'.repeat(64);
    const c = enc.encryptField('x', k1);
    assert.equal(enc.decryptField(c, k1), 'x');
    assert.throws(() => enc.decryptField(c, k2));
  });

  test('BUG-S3: default key is a constant baked into source', { todo: 'BUG-S3 hard-coded APP_FIELD_KEY' }, () => {
    // Any copy of the source can decrypt any install's vault: decrypting with a
    // key re-derived from the literal in encryption.js:16 must NOT work.
    const c = enc.encryptField('vault password');
    const leaked = Buffer.from('facultymind_shadsync_vault_aes256_key_v1_2026!!'.slice(0, 32), 'utf8');
    assert.throws(() => enc.decryptField(c, leaked), 'ciphertext must not be decryptable with the key printed in source');
  });
});

describe('encryption: anonymise / reAssociate', () => {
  const students = [
    { id: 1, name: 'Alice Akter',  student_id: '221-15-0001', enrollment_no: 'EN-1' },
    { id: 2, name: 'Bashir Uddin', student_id: '221-15-0002', enrollment_no: 'EN-2' },
  ];

  test('anonymise replaces every identifier', () => {
    const { anonymised } = enc.anonymise(students);
    const blob = JSON.stringify(anonymised);
    for (const s of students) {
      assert.ok(!blob.includes(s.name));
      assert.ok(!blob.includes(s.student_id));
    }
  });

  test('reAssociate restores names and IDs', () => {
    const { mapping } = enc.anonymise(students);
    const out = enc.reAssociate('Student_S002 (S002, E002) beat Student_S001.', mapping);
    assert.equal(out, 'Bashir Uddin (221-15-0002, EN-2) beat Alice Akter.');
  });

  test('BUG-R1: names containing "$" corrupt the restored text', { todo: 'BUG-R1 String.replace special patterns' }, () => {
    const { mapping } = enc.anonymise([{ id: 1, name: "Mr. $& Rahman", student_id: 'X1', enrollment_no: 'E' }]);
    assert.equal(enc.reAssociate('Student_S001 passed', mapping), 'Mr. $& Rahman passed');
  });

  test('BUG-S2: anonymise() has no callers in src/', { todo: 'BUG-S2 anonymisation never wired in' }, () => {
    const { execFileSync } = require('child_process');
    const path = require('path');
    const fs = require('fs');
    const hits = [];
    (function walk(dir) {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.js') && !p.endsWith('encryption.js') && !p.endsWith('anonymise.js')
                 && /\banonymise\(/.test(fs.readFileSync(p, 'utf8'))) hits.push(p);
      }
    })(path.join(h.ROOT, 'src'));
    assert.ok(hits.length > 0, 'expected at least one module to call anonymise() before an AI call');
  });
});

describe('auth: PIN', () => {
  function freshAuth() {
    // auth.js keeps lockout state in module scope — reload for isolation
    delete require.cache[require.resolve(require('path').join(h.ROOT, 'src/modules/security/auth'))];
    return h.src('modules/security/auth');
  }

  test('setup → verify correct / incorrect', () => {
    const a = freshAuth();
    const { db } = h.freshDb();
    assert.equal(a.isFirstLaunch(db), true);
    a.setupPin(db, '4321');
    assert.equal(a.isFirstLaunch(db), false);
    assert.equal(a.verifyPin(db, '4321'), true);
    assert.equal(a.verifyPin(db, '0000'), false);
  });

  test('rejects PINs shorter than 4', () => {
    const a = freshAuth();
    const { db } = h.freshDb();
    assert.throws(() => a.setupPin(db, '12'), /at least 4/);
    assert.throws(() => a.setupPin(db, ''), /at least 4/);
  });

  test('locks out after 3 wrong attempts', () => {
    const a = freshAuth();
    const { db } = h.freshDb();
    a.setupPin(db, '4321');
    assert.equal(a.verifyPin(db, '1111'), false);
    assert.equal(a.verifyPin(db, '2222'), false);
    assert.throws(() => a.verifyPin(db, '3333'), /Too many wrong attempts/);
    assert.throws(() => a.verifyPin(db, '4321'), /Too many wrong attempts/, 'correct PIN is refused while locked');
  });

  test('BUG-A1: lockout is forgotten when the app restarts', { todo: 'BUG-A1 in-memory lockout' }, () => {
    const { db } = h.freshDb();
    let a = freshAuth();
    a.setupPin(db, '4321');
    a.verifyPin(db, '1111'); a.verifyPin(db, '2222');
    assert.throws(() => a.verifyPin(db, '3333'));
    a = freshAuth(); // simulates app restart
    assert.throws(() => a.verifyPin(db, '4321'), /Too many/, 'lockout should survive restart');
  });

  test('BUG-A2: numeric PIN bypasses the length check and crashes', { todo: 'BUG-A2 no type validation' }, () => {
    const a = freshAuth();
    const { db } = h.freshDb();
    // IPC payloads are untyped; a number has no .length so the guard passes,
    // then pbkdf2Sync throws a raw TypeError instead of a friendly validation error.
    assert.throws(() => a.setupPin(db, 12), /at least 4/);
  });

  test('session starts inactive, becomes active after startSession, ends on endSession', () => {
    const a = freshAuth();
    const { db } = h.freshDb();
    assert.equal(a.isSessionActive(), false);
    a.startSession(db);
    assert.equal(a.isSessionActive(), true);
    a.endSession();
    assert.equal(a.isSessionActive(), false);
  });
});
