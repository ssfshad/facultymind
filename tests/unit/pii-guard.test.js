'use strict';
// BUG-S2: the redactor used on every cloud-bound request

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const guard = h.src('modules/security/pii-guard');
const ids = [
  { value: 'Nusrat Jahan Mim', kind: 'STUDENT' },
  { value: 'Nusrat', kind: 'STUDENT' },
  { value: '221-15-4821', kind: 'SID' },
  { value: 'ENR-2022-0417', kind: 'ENR' },
  { value: 'Mr. $& Rahman', kind: 'STUDENT' },
];

describe('pii-guard: redact / restore', () => {
  test('known identifiers become placeholders; longest match wins; restore puts them back', () => {
    const g = guard.createRedactor({ identifiers: ids });
    const out = g.redact('Nusrat Jahan Mim (221-15-4821, ENR-2022-0417) and nusrat again');
    assert.equal(out, '[STUDENT_1] ([SID_1], [ENR_1]) and [STUDENT_2] again');
    assert.equal(g.restore('Reply about [STUDENT_1] / [SID_1]'), 'Reply about Nusrat Jahan Mim / 221-15-4821');
  });

  test('same value → same placeholder across the system prompt, history and message', () => {
    const g = guard.createRedactor({ identifiers: ids });
    assert.equal(g.redact('Nusrat Jahan Mim'), g.redact('NUSRAT JAHAN MIM'));
  });

  test('whole words only: "Dashboard" is not the surname "Das"', () => {
    const g = guard.createRedactor({ identifiers: [{ value: 'Das', kind: 'STUDENT' }] });
    assert.equal(g.redact('Open the Dashboard for Das.'), 'Open the Dashboard for [STUDENT_1].');
  });

  test('unknown DIU-style IDs and names written after "student" are caught', () => {
    const g = guard.createRedactor({ identifiers: [] });
    const out = g.redact('add student Karim Hossain to ICE301, ID 201-15-1234; Student Md. Rakib Hasan got 40');
    assert.ok(!/Karim|Hossain|201-15-1234|Rakib|Hasan/.test(out), out);
    assert.match(out, /ICE301/);
  });

  test('course codes, CLOs and ordinary words after "student(s)" are left alone', () => {
    const g = guard.createRedactor({ identifiers: [] });
    const s = 'List all students in ICE301. Students With low CLO1 marks. The student who failed.';
    assert.equal(g.redact(s), s);
  });

  test('BUG-R1 counterpart: a "$&" name round-trips literally', () => {
    const g = guard.createRedactor({ identifiers: ids });
    const out = g.redact('Mr. $& Rahman passed');
    assert.equal(out, '[STUDENT_1] passed');
    assert.equal(g.restore(out), 'Mr. $& Rahman passed');
  });

  test('stored tokens (S001, Student_S001, E001) are not treated as identifiers', () => {
    const { db } = h.freshDb();
    const vals = guard.knownIdentifiers(db).map(i => i.value);
    assert.ok(vals.length > 0);
    assert.ok(!vals.some(v => /^(Student_)?[SE]\d+$/.test(v)), vals.join(','));
  });
});
