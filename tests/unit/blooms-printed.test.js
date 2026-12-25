'use strict';
// BLOOM-P3 (audit 25 Dec 2026): the Bloom's level and CLO a paper prints next to a question are the teacher's
// own labels. They used to be deleted by splitQuestions; now they are captured per question, the printed level
// is the answer by default, and the wording-based level is kept beside it when the two disagree.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const fast = h.src('modules/blooms/clo-mapper-fast');
const dropper = h.src('modules/blooms/document-dropper');
const join = h.src('modules/shadsync/paper-join');
const analyses = h.src('database/queries/blooms-analyses');
const markitdown = h.src('modules/blooms/markitdown-extractor');
const router = h.src('modules/ai/model-router');

const map = (text) => fast.mapDeterministic(text, 'X', null).clo_mappings;
const tags = (q) => [q.printed_level, q.printed_levels, q.printed_clo];

describe('BLOOM-P3: printed level and CLO tags', () => {
  test('every printed format is captured per question and removed from the text', () => {
    const qs = fast.splitQuestions([
      'Q1. Define encapsulation. CLO2 [C1,C3]',
      'Q2. Analyze the given circuit. [CLO2, C4]',
      'Q3. Design a compiler front end. (CO1, C6)',
      'Q4. Explain paging.   [5]',
      '[CLO-3, C/2]',
      'Q5. Compare TCP and UDP. | 7 | CLO1 C/4',
      'Q6. List the OSI layers. [C1]',
      'Q7. Describe a process.',
    ].join('\n'));
    assert.deepEqual(qs.map(tags), [
      ['C1', ['C1', 'C3'], 'CLO2'], ['C4', ['C4'], 'CLO2'], ['C6', ['C6'], 'CO1'], ['C2', ['C2'], 'CLO3'],
      ['C4', ['C4'], 'CLO1'], ['C1', ['C1'], null], [null, [], null]]);
    for (const q of qs) assert.doesNotMatch(q.text, /CLO|\bCO\d|\[C\d|C\//, q.text);
    assert.equal(qs[3].marks, 5, 'Q4: "[5]" is marks; the tag on the next line is not');
    assert.equal(qs[4].marks, 7, 'Q5: a marks cell right before the tag');
  });

  test('a printed level is the answer; when the wording agrees nothing needs confirming', () => {
    const [m] = map('Q1. Design a compiler front end. (CO1, C6)');
    assert.equal(m.bloom_level, 'C6');
    assert.equal(m.level_source, 'printed');
    assert.equal(m.confidence, 'high');
    assert.equal(m.suggested_level, null);
    assert.equal(m.needs_confirm, false);
    assert.equal(m.printed_clo, 'CO1');
  });

  test('when the wording disagrees, the print stays the answer and the wording\'s level is kept beside it', () => {
    const [m] = map('Q1. Analyze the given circuit. [CLO3, C2]');
    assert.deepEqual([m.bloom_level, m.blooms_level, m.bloom_levels, m.level_source, m.suggested_level, m.needs_confirm],
      ['C2', 'C2', ['C2'], 'printed', 'C4', true]);
    assert.equal(m.alignment_issue, true);
    assert.match(m.alignment_note, /prints C2.*suggests C4/);
  });

  test('several printed levels: the first is the level, all of them count', () => {
    const r = fast.mapDeterministic('Q1. Define encapsulation and apply it to a bank account class. CLO2 [C1,C3]', 'X', null);
    const [m] = r.clo_mappings;
    assert.deepEqual([m.bloom_level, m.bloom_levels, m.bloom_levels_display, m.needs_confirm], ['C1', ['C1', 'C3'], 'C1, C3', false]);
    assert.equal(r.level_distribution.C1, 1);
    assert.equal(r.level_distribution.C3, 1);
  });

  test('without a print the rule level stands and the new fields are empty', () => {
    const [m] = map('Q1. Define a deadlock.');
    assert.deepEqual([m.printed_level, m.printed_levels, m.printed_clo, m.level_source, m.suggested_level], [null, [], null, 'rules', null]);
  });

  test('a tag printed for the whole question applies to its parts that have none', () => {
    const qs = fast.splitQuestions('Question-1: [CLO2, C3]\na) Define a class.\nb) Write a class for a bank account. [CLO3, C6]');
    assert.deepEqual(qs.map(q => [q.id, q.printed_level, q.printed_clo]), [['Q1(a)', 'C3', 'CLO2'], ['Q1(b)', 'C6', 'CLO3']]);
  });

  test('the upload path carries the tags (a tag on its own line belongs to the question above it)', async () => {
    const saved = { md: markitdown.isAvailable, up: router.isOllamaAvailable, active: router.getActiveModel };
    markitdown.isAvailable = () => false;
    router.isOllamaAvailable = async () => false;
    router.getActiveModel = () => 'ollama';
    try {
      const r = await dropper.ingestAndMap(Buffer.from('1) Explain paging with an example.   [4]\n[CLO-2, C/2]\n2) Design a memory allocator.   [6]\n[CLO-4, C/6]', 'utf8'), 'text/plain', 'X101', null);
      assert.deepEqual(r.clo_mappings.map(m => [m.question_id, m.bloom_level, m.level_source, m.printed_clo, m.question_marks]),
        [['Q1', 'C2', 'printed', 'CLO2', 4], ['Q2', 'C6', 'printed', 'CLO4', 6]]);
    } finally { markitdown.isAvailable = saved.md; router.isOllamaAvailable = saved.up; router.getActiveModel = saved.active; }
  });
});

describe('BLOOM-P3: the marks join uses a printed CLO instead of guessing one', () => {
  const PAPER = {
    course_code: 'ICE301',
    clo_mappings: [
      { question_id: 'Q1', clo_code: 'CLO-Q1', clo_text: 'Define encapsulation.', bloom_level: 'C1', max_marks: 4, question_marks: 4, printed_clo: 'CLO3' },
      { question_id: 'Q2', clo_code: 'CLO-Q2', clo_text: 'Explain inheritance.', bloom_level: 'C2', max_marks: 6, question_marks: 6, printed_clo: 'CO2' },
    ],
  };

  test('a printed course CLO is the suggestion; a printed "CO2" is not read as "CLO2"', () => {
    const { db } = h.freshDb();
    const id = analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'paper.pdf', result: PAPER });
    const p = join.buildJoinPreview(db, 'ICE301', [1, 2]);
    const clos = p.clos.map(c => c.code);
    assert.ok(clos.includes('CLO3'), JSON.stringify(clos));
    assert.deepEqual(p.paper.questions.map(q => [q.num, q.suggested_clo, q.clo_source]), [['1', 'CLO3', 'printed'], ['2', join.suggestClo({ bloom_level: 'C2', text: 'Explain inheritance.' }, p.clos), 'suggested']]);
    const forImport = join.paperForImport(db, 'ICE301', id);
    assert.deepEqual(forImport.clo['1'], ['CLO3']);
    assert.deepEqual(join.paperForImport(db, 'ICE301', id, { 1: 'CLO1' }).clo['1'], ['CLO1'], 'the teacher\'s choice still wins');
  });
});
