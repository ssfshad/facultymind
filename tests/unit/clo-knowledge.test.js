'use strict';
// BUG-BL8: the knowledge base overrode a question's Bloom's level with an arbitrary verified record that only
// shared the first word ("Define encapsulation…" got C3 from "Define Modulation and describe…").
// Found on a copy of Shad's real profile (975 KB records), 2026-11-27.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const ck = h.src('modules/blooms/clo-knowledge');
const mapper = h.src('modules/blooms/clo-mapper-fast');

function kb() {
  const { db } = h.freshDb();
  for (const [text, level] of [
    ['Define Modulation and describe the necessity of carrier signal for transmission.', 'C3'],
    ['Evaluate the value of V307 + 157 + 91 to 5 significant digits.', 'C3'],
    ['Find the error in the following C program and correct it.', 'C5'],
  ]) {
    const id = ck.addRecord(db, { question_text: text, bloom_level: level, course_code: 'X' });
    ck.verify(db, id);
  }
  return db;
}

describe('BUG-BL8: knowledge-base matches need the same question, not just the same first word', () => {
  test('unrelated questions with the same verb get no KB match', () => {
    const db = kb();
    assert.deepEqual(ck.searchSimilar(db, 'Define encapsulation and list the four pillars of object oriented programming.', 1), []);
    assert.deepEqual(ck.searchSimilar(db, 'Evaluate the suitability of composition versus inheritance for a library management system.', 1), []);
  });

  test('a repeat of a KB question (reworded a little) still matches and keeps the teacher\'s level', () => {
    const db = kb();
    const m = ck.searchSimilar(db, 'Find the error in the following C program and correct it. Show all steps.', 1);
    assert.equal(m.length, 1);
    assert.equal(m[0].bloom_level, 'C5');
  });

  test('the mapper no longer copies the unrelated level: "Define …" stays C1, "Evaluate …" stays C5', () => {
    const db = kb();
    const r = mapper.mapDeterministic(
      'Question-1: Define encapsulation and list the four pillars of object oriented programming. [4 marks]\n' +
      'Question-2: Evaluate the suitability of composition versus inheritance for a library management system, and justify your design choice. [4 marks]',
      'ICE301', db);
    const levels = r.clo_mappings.map(m => m.bloom_level);
    assert.equal(levels[0], 'C1', JSON.stringify(levels));
    assert.equal(levels[1], 'C5', JSON.stringify(levels));
  });

  test('an unchecked record never decides a level, even when fewer than 3 records are checked', () => {
    const { db } = h.freshDb();
    ck.addRecord(db, { question_text: 'Find the error in the following C program and correct it.', bloom_level: 'C1', course_code: 'X' });
    assert.deepEqual(ck.searchSimilar(db, 'Find the error in the following C program and correct it.', 1), []);
  });

  test('questionSimilarity ignores the verb and stop words', () => {
    assert.equal(ck.questionSimilarity('Define modulation.', 'Define encapsulation.'), 0);
    assert.ok(ck.questionSimilarity('Explain the working of a JK flip-flop.', 'Explain why a JK flip-flop works.') >= 0.5);
  });
});
