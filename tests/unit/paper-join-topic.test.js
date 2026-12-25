'use strict';
// BLOOM-P8 / D14 (audit 25 Dec 2026): the question → CLO suggestion ranks by topic first (content words the
// question shares with the CLO description), with the Bloom's level only as a tie-break. Plus the marks-join
// side of D4 (sections that restart numbering) and D6 ("Or" alternatives). Synthetic data only.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const join = h.src('modules/shadsync/paper-join');

describe('BLOOM-P8 / D14: CLO suggestion by topic first', () => {
  const CLOS = [
    { code: 'CLO1', description: 'Explain sorting algorithms such as bubble sort, merge sort and quicksort', bloom_level: 'C2' },
    { code: 'CLO2', description: 'Apply graph algorithms to solve shortest path problems', bloom_level: 'C3' },
  ];

  test('D14: a C3 bubble-sort question goes to the sorting CLO, not to the C3 graph CLO', () => {
    assert.equal(join.suggestClo({ bloom_level: 'C3', text: 'Implement bubble sort on the array 5 1 4 2 8 and show every pass of the sorting' }, CLOS), 'CLO1');
    assert.equal(join.suggestClo({ bloom_level: 'C2', text: 'Find the shortest path from A to F in the given graph.' }, CLOS), 'CLO2');
  });

  test('task verbs are not topic words', () => {
    const clos = [
      { code: 'CLO1', description: 'Explain operating system concepts', bloom_level: 'C2' },
      { code: 'CLO2', description: 'Analyze deadlock and scheduling problems', bloom_level: 'C4' },
    ];
    // "explain" is shared with CLO1, "deadlock" with CLO2: the topic wins
    assert.equal(join.suggestClo({ bloom_level: 'C2', text: 'Explain how a deadlock can occur.' }, clos), 'CLO2');
  });

  test('with no word in common the level decides: a CLO at or above the question\'s level, nearest first, then order', () => {
    const clos = [
      { code: 'CLO1', description: 'Explain OOP concepts', bloom_level: 'C2' },
      { code: 'CLO2', description: 'Apply design patterns', bloom_level: 'C4' },
      { code: 'CLO3', description: 'Create software architectures', bloom_level: 'C6' },
    ];
    assert.equal(join.suggestClo({ bloom_level: 'C1', text: 'State Ohm\'s law.' }, clos), 'CLO1');
    assert.equal(join.suggestClo({ bloom_level: 'C3', text: 'Solve for x.' }, clos), 'CLO2');
    assert.equal(join.suggestClo({ bloom_level: 'C2' }, []), null);
  });
});

describe('D4 / D6: the marks join keeps sections and alternatives apart', () => {
  test('D4: questions of a section that restarts the numbering are not merged with the first section\'s', () => {
    const result = { clo_mappings: [
      { question_id: 'S1-Q1', clo_text: 'Define entropy.', bloom_level: 'C1', question_marks: 2, section: 'Part A' },
      { question_id: 'S1-Q2', clo_text: 'State the sampling theorem.', bloom_level: 'C1', question_marks: 2, section: 'Part A' },
      { question_id: 'S2-Q1', clo_text: 'Design a Huffman code.', bloom_level: 'C6', question_marks: 8, section: 'Part B' },
    ] };
    assert.deepEqual(join.paperQuestions(result).map(q => [q.num, q.label, q.section, q.max_marks, q.bloom_level]),
      [['1', 'S1-Q1', 'Part A', 2, 'C1'], ['2', 'S1-Q2', 'Part A', 2, 'C1'], ['3', 'S2-Q1', 'Part B', 8, 'C6']]);
  });

  test('D4: section-prefixed ids that do not restart keep their own numbers', () => {
    const result = { clo_mappings: [
      { question_id: 'S1-Q1', clo_text: 'Define entropy.', bloom_level: 'C1', question_marks: 2 },
      { question_id: 'S2-Q2', clo_text: 'Design a Huffman code.', bloom_level: 'C6', question_marks: 8 },
    ] };
    assert.deepEqual(join.paperQuestions(result).map(q => [q.num, q.max_marks]), [['1', 2], ['2', 8]]);
  });

  test('D6: alternatives give the max of one alternative, even for an analysis saved with the sum', () => {
    const result = { clo_mappings: [
      { question_id: 'Q3(a)', clo_text: 'Design a 4-bit up counter.', bloom_level: 'C6', question_marks: 16, part_marks: 8, alternative_group: 'Q3', alternative_option: 1 },
      { question_id: 'Q3(b)', clo_text: 'List the types of flip-flops.', bloom_level: 'C1', question_marks: 16, part_marks: 8, alternative_group: 'Q3', alternative_option: 2 },
    ] };
    const [q] = join.paperQuestions(result);
    assert.equal(q.max_marks, 8);
    assert.deepEqual(q.bloom_levels, ['C6', 'C1']);
    assert.deepEqual(q.alternatives.map(a => [a.option, a.bloom_level, a.max_marks]), [[1, 'C6', 8], [2, 'C1', 8]]);
  });

  test('D6: parts that are not alternatives still add up, with the highest level', () => {
    const result = { clo_mappings: [
      { question_id: 'Q2(a)', clo_text: 'Explain inheritance.', bloom_level: 'C2', question_marks: 6, part_marks: 2, alternative_group: null, alternative_option: null },
      { question_id: 'Q2(b)', clo_text: 'Apply polymorphism.', bloom_level: 'C3', question_marks: 6, part_marks: 4, alternative_group: null, alternative_option: null },
    ] };
    const [q] = join.paperQuestions(result);
    assert.deepEqual([q.max_marks, q.bloom_level, q.alternatives], [6, 'C3', null]);
  });
});
