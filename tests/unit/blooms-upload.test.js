'use strict';
// BLOOM-P2 (audit 25 Dec 2026): the upload path (document-dropper.ingestAndMap, what blooms:map-clos runs
// for a file) must deliver the paper's real questions, parts, sections and max marks. One test per defect,
// with the audit's invented trigger texts. Rules only: no converter.exe, no model call.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const fast = h.src('modules/blooms/clo-mapper-fast');
const dropper = h.src('modules/blooms/document-dropper');
const join = h.src('modules/shadsync/paper-join');
const markitdown = h.src('modules/blooms/markitdown-extractor');
const router = h.src('modules/ai/model-router');

/** What the upload IPC returns for a text file of the paper (Ollama down, no converter: the rules' answers). */
async function upload(text) {
  const saved = { md: markitdown.isAvailable, up: router.isOllamaAvailable, active: router.getActiveModel };
  markitdown.isAvailable = () => false;
  router.isOllamaAvailable = async () => false;
  router.getActiveModel = () => 'ollama';
  try { return (await dropper.ingestAndMap(Buffer.from(text, 'utf8'), 'text/plain', 'X101', null)).clo_mappings; }
  finally { markitdown.isAvailable = saved.md; router.isOllamaAvailable = saved.up; router.getActiveModel = saved.active; }
}
const ids = (maps) => maps.map(m => m.question_id);
const byId = (maps) => Object.fromEntries(maps.map(m => [m.question_id, m]));

describe('BLOOM-P2: upload path keeps the paper\'s questions and marks', () => {
  test('D1: a bare question number and sub-letters on their own lines survive noise stripping', async () => {
    const t = '1\na) Define a binary search tree. 3\nb) Insert 50, 30, 70 into an empty BST and draw the result. 5\n' +
      '2\na) Explain how quicksort partitions an array. 4\nb) Analyze the worst-case time complexity of quicksort. 4';
    const maps = await upload(t);
    assert.deepEqual(ids(maps), ['Q1(a)', 'Q1(b)', 'Q2(a)', 'Q2(b)']);
    assert.deepEqual(ids(maps), fast.splitQuestions(t).map(q => q.id), 'same questions as the direct split');
    assert.match(byId(maps)['Q2(a)'].clo_text, /^Explain how quicksort/);
  });

  test('D1: a page number that breaks the numbering is still dropped', async () => {
    const maps = await upload('1\na) Define a stack.\nb) Explain push and pop.\n2\na) Analyze the cost of push.\n1\nb) Design a queue with two stacks.');
    assert.deepEqual(ids(maps), ['Q1(a)', 'Q1(b)', 'Q2(a)', 'Q2(b)']);
  });

  test('D2: an "N.B." line naming a question number is not a question marker; ids are not duplicated', async () => {
    const maps = await upload('N.B: Answer any one from Question 3.\nQ1. Define a process. [2]\nQ2. Explain paging with an example. [4]\nQ3. Design a memory allocator for an embedded system. [6]');
    assert.deepEqual(maps.map(m => [m.question_id, m.max_marks]), [['Q1', 2], ['Q2', 4], ['Q3', 6]]);
    assert.equal(byId(maps).Q1.clo_text, 'Define a process.');
  });

  test('D3: parts keep their question\'s max marks (and their own), so the marks sheet can be joined', async () => {
    const maps = await upload('Question-1: (a) Define a class. [3 marks] (b) Explain inheritance with an example. [5 marks]\nQuestion-2: Design a parser for arithmetic expressions. [12 marks]');
    assert.deepEqual(maps.map(m => [m.question_id, m.question_marks, m.part_marks]), [['Q1(a)', 8, 3], ['Q1(b)', 8, 5], ['Q2', 12, null]]);
    assert.deepEqual(join.paperQuestions({ clo_mappings: maps }).map(q => [q.num, q.max_marks]), [['1', 8], ['2', 12]]);
  });

  test('D4: sections that restart the numbering stay apart, with unique ids, sections and marks', async () => {
    const maps = await upload('Part A - Short questions\n1. Define entropy. [2 marks]\n2. State the sampling theorem. [2 marks]\n' +
      'Part B - Long questions\n1. Design a Huffman code for the given source. [8 marks]\n2. Evaluate the efficiency of the code you designed. [8 marks]');
    assert.deepEqual(maps.map(m => [m.question_id, m.section, m.question_marks]), [
      ['S1-Q1', 'Part A - Short questions', 2], ['S1-Q2', 'Part A - Short questions', 2],
      ['S2-Q1', 'Part B - Long questions', 8], ['S2-Q2', 'Part B - Long questions', 8]]);
    assert.equal(new Set(maps.map(m => m.clo_code)).size, 4, 'row keys stay unique');
    // the marks join no longer merges Part A Q1 with Part B Q1: four rows in paper order
    assert.deepEqual(join.paperQuestions({ clo_mappings: maps }).map(q => [q.num, q.label, q.max_marks, q.bloom_level]),
      [['1', 'S1-Q1', 2, 'C1'], ['2', 'S1-Q2', 2, 'C1'], ['3', 'S2-Q1', 8, 'C6'], ['4', 'S2-Q2', 8, 'C5']]);
  });

  test('D4: a bare "Part B" heading is a section too; numbering that runs on keeps the paper\'s own ids', async () => {
    const maps = await upload('Part A\n1. Define entropy. [2]\n2. State the sampling theorem. [2]\nPart B\n3. Design a Huffman code for the given source. [8]');
    assert.deepEqual(maps.map(m => [m.question_id, m.section]), [['Q1', 'Part A'], ['Q2', 'Part A'], ['Q3', 'Part B']]);
  });

  test('D5: an array index is not marks and stays in the question text', async () => {
    const maps = await upload('Q1. Given int A[10] = {3, 1, 4}, write a C function that returns the maximum of A[0..9]. [5 marks]\nQ2. Define a pointer. [2 marks]');
    assert.equal(byId(maps).Q1.question_marks, 5);
    assert.match(byId(maps).Q1.clo_text, /int A\[10\] = \{3, 1, 4\}/);
  });

  test('D6: "Or" alternatives count once for marks; each keeps its own level and is marked as an alternative', async () => {
    const maps = await upload('Q3. a) Design a 4-bit up counter using JK flip-flops. [8]\nOr, b) List the types of flip-flops and explain each. [8]');
    assert.deepEqual(maps.map(m => [m.question_id, m.question_marks, m.alternative_group, m.alternative_option, m.bloom_level]),
      [['Q3(a)', 8, 'Q3', 1, 'C6'], ['Q3(b)', 8, 'Q3', 2, 'C2']]);
    assert.doesNotMatch(byId(maps)['Q3(a)'].clo_text, /\bOr\b/, 'the "Or," does not stick to the first alternative');
    const [q3] = join.paperQuestions({ clo_mappings: maps });
    assert.equal(q3.max_marks, 8);
    assert.deepEqual(q3.bloom_levels, ['C6', 'C2']);
    assert.deepEqual(q3.alternatives.map(a => [a.option, a.ids, a.max_marks]), [[1, ['Q3(a)'], 8], [2, ['Q3(b)'], 8]]);
  });

  test('D6: a first alternative printed without "a)" is kept, not dropped', async () => {
    const maps = await upload('Q3. Design a 4-bit up counter using JK flip-flops. [8]\nOr, b) List the types of flip-flops. [8]');
    assert.deepEqual(maps.map(m => [m.question_id, m.question_marks, m.alternative_option]), [['Q3(a)', 8, 1], ['Q3(b)', 8, 2]]);
    assert.match(byId(maps)['Q3(a)'].clo_text, /^Design a 4-bit up counter/);
  });

  test('D6: an OR gate in the text is not an alternative', async () => {
    const maps = await upload('Q1. a) Implement F = AB + C using only AND and OR\nb) Draw the truth table of F. [3+2]');
    assert.ok(maps.every(m => m.alternative_group === null), JSON.stringify(maps.map(m => m.alternative_group)));
    assert.ok(maps.every(m => m.question_marks === 5));
  });

  test('D15: roman sub-parts that are each a task are split, each with its own level', async () => {
    const maps = await upload('Q4. Answer the following: (i) Define a stack. (ii) Implement push and pop in C. (iii) Analyze the time complexity of push. [10 marks]');
    assert.deepEqual(maps.map(m => [m.question_id, m.bloom_level, m.question_marks]),
      [['Q4(i)', 'C1', 10], ['Q4(ii)', 'C3', 10], ['Q4(iii)', 'C4', 10]]);
  });

  test('D15: a list of topics under (i) (ii) is not split', async () => {
    const maps = await upload('Q5. Write short notes on any two of the following: (i) RAID (ii) Paging (iii) Thrashing. [6]');
    assert.deepEqual(ids(maps), ['Q5']);
  });

  test('D17: a Bangla-only question is kept and flagged, not dropped', async () => {
    const maps = await upload('১. ডেটাবেস কী?\n২. Explain normalization with an example.');
    assert.deepEqual(ids(maps), ['Q1', 'Q2']);
    const q1 = byId(maps).Q1;
    assert.equal(q1.bangla_only, true);
    assert.equal(q1.clo_text, 'ডেটাবেস কী?');
    assert.equal(q1.needs_confirm, true);
    assert.equal(q1.bloom_level, null);
    assert.equal(byId(maps).Q2.bangla_only, false);
    assert.equal(byId(maps).Q2.bloom_level, 'C2');
  });
});
