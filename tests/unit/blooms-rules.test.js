'use strict';
// BLOOM-P5 (audit 25 Dec 2026): rule hygiene in the level classifier, with general language rules only
// (none is keyed to an eval item), plus D7 (false rejections), D11 (KB CLO code from another course) and
// D19 (KB override on a multi-level answer). Questions are written for the test.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const fast = h.src('modules/blooms/clo-mapper-fast');
const kb = h.src('modules/blooms/clo-knowledge');
const one = (q, course = 'X', db = null) => fast.mapDeterministic(`Q1. ${q}`, course, db).clo_mappings[0];
const level = (q) => one(q).bloom_level;

describe('BLOOM-P5: wording the rules used to misread', () => {
  test('British -ise / -yse spellings are read like -ize / -yze', () => {
    assert.equal(level('Analyse the given circuit and find the output voltage.'), 'C4');
    assert.equal(level('Summarise the main features of the 8086 microprocessor.'), 'C2');
    assert.equal(level('Categorise the following requirements into functional and non-functional.'), 'C4');
    assert.equal(level('Criticise the use of global variables in large programs.'), 'C5');
  });

  test('a leading phrase that ends in a comma is not the task', () => {
    assert.equal(level('With a neat diagram, explain the working of a JK flip-flop.'), 'C2');   // was C4 from "diagram"
    assert.equal(level('With suitable examples, describe the layers of the OSI model.'), 'C2');
    assert.equal(level('In a distributed system, compare two-phase commit with Paxos.'), 'C4');
    assert.equal(level('You are required to design a URL shortener for a small company.'), 'C6');
    assert.equal(level('(ii) Define a stack.'), 'C1');
  });

  test('a wh-question after a scenario sentence is still read as a wh-question', () => {
    assert.equal(level('A university wants to improve its systems. What are the basic building blocks of a Flutter user interface?'), 'C1');
  });

  test('a lexicon noun after a determiner or preposition is not a verb', () => {
    assert.equal(level('Insert the keys 10, 20, 5, 6 into an empty B-tree of order 3.'), 'C3');    // not C1 from "order"
    assert.notEqual(level('What will be the value of x after the loop?'), 'C5');                   // not "value" (C5)
    assert.notEqual(level('Explain how the circuit in the diagram works.'), 'C4');                 // not "diagram" (C4)
  });

  test('missing exam verbs are read, never at high confidence', () => {
    for (const [q, lvl] of [
      ['Derive the expression for the resonant frequency of a series RLC circuit.', 'C3'],
      ['Simplify the Boolean function F = AB + A\'C + BC using a K-map.', 'C3'],
      ['Obtain the transfer function of the given block diagram.', 'C3'],
      ['Represent -25 in 8-bit two\'s complement form.', 'C3'],
      ['Plot the step response of the given second-order system.', 'C3'],
      ['Encrypt the message HELLO using a Caesar cipher with key 3.', 'C3'],
      ['Minimise the following function using the Quine-McCluskey method.', 'C3'],
    ]) {
      const m = one(q);
      assert.equal(m.bloom_level, lvl, q);
      assert.equal(m.confidence, 'medium', q);
    }
  });

  test('"Give …" adds no level next to a real task', () => {
    assert.equal(level('Why is a cache memory faster than main memory? Give examples.'), 'C2');
    assert.equal(level('Explain how paging works. Give examples.'), 'C2');
    assert.equal(level('Give an example of runtime polymorphism.'), 'C1');
  });

  test('verbs whose level depends on the task are never high confidence', () => {
    for (const q of ['Find the shortest path from A to F using Dijkstra\'s algorithm.', 'Draw a DFA that accepts all binary strings ending with 01.',
      'Prove that the sum of the degrees of all vertices of a graph is even.', 'Convert (245.75) base 10 to binary.',
      'Differentiate y = x^3 sin x with respect to x.', 'Trace the execution of insertion sort on the array 5, 2, 9, 1.',
      'Evaluate the suitability of a NoSQL database for a bank.', 'Determine the output voltage of the given amplifier.']) {
      assert.notEqual(one(q).confidence, 'high', q);
    }
    assert.equal(one('Define a deadlock.').confidence, 'high', 'an unambiguous verb still is');
  });

  // HERO-SAME (2026-12-25): question 5 of the demo paper. Its context is settled in the sentence itself, and it
  // was "high" in the rehearsed build; as "medium" it would be sent to the local model, whose answer can differ.
  test('a context-dependent verb is high again when the same sentence settles its sense', () => {
    const q5 = one('Evaluate the two class hierarchies proposed for a university library system and recommend one, justifying your choice.');
    assert.equal(q5.bloom_level, 'C5'); assert.equal(q5.confidence, 'high');
    assert.equal(one('Evaluate the merits and drawbacks of microservices for this system.').confidence, 'high');
    assert.notEqual(one('Evaluate the integral of x squared from 0 to 2.').confidence, 'high', 'an integral is not settled by anything in the sentence');
  });

  test('several imperatives (or a wh-question and an imperative) at different levels give medium, never high', () => {
    const m = one('State the pumping lemma. Use it to prove that L = {a^n b^n} is not regular.');
    assert.equal(m.confidence, 'medium');
    assert.ok(m.bloom_levels.length > 1, JSON.stringify(m.bloom_levels));
    assert.equal(one('Explain the role of the scheduler. Justify your answer.').confidence, 'medium');
    assert.equal(one('What is a primary key? Justify your answer.').confidence, 'medium');
  });
});

describe('BLOOM-P5: needs_confirm on every result (QUALITY rule 5)', () => {
  // BLOOM-CONFIRM-LOW: QUALITY rule 5 is about LOW confidence; a medium row nothing disagrees with is not marked
  test('true for low, flagged and rejected rows; false for high and medium', () => {
    const r = fast.mapDeterministic([
      'Q1. Define a deadlock.',                                   // high
      'Q2. Explain how paging works.',                            // medium
      'Q3. Understand the concept of recursion.',                 // flag
      'Q4. Students will know the fundamentals of electronics.',  // rejected
      'Q5. Fourier series of a square wave.',                     // low
    ].join('\n'), 'X', null);
    assert.deepEqual(r.clo_mappings.map(m => [m.confidence, m.needs_confirm]),
      [['high', false], ['medium', false], ['flag', true], ['rejected', true], ['low', true]]);
    for (const m of r.clo_mappings) assert.equal(typeof m.needs_confirm, 'boolean');
  });
});

describe('D7: the measurability gate is for CLO statements, not exam questions', () => {
  test('measurable exam questions are no longer rejected for a phrase further on', () => {
    assert.equal(level('Using your knowledge of Ohm\'s law, find the current in the circuit.'), 'C3');
    assert.equal(level('Calculate the compound interest in the account after 3 years.'), 'C3');
    assert.equal(level('Design a robot arm capable of lifting 5 kg.'), 'C6');
    assert.equal(level('Explain your understanding of encapsulation with an example.'), 'C2');
  });

  test('CLO statements and non-cognitive leads are still refused', () => {
    for (const q of ['Students will know the fundamentals of electronics.',
      'Students will become thoroughly familiar with the history of the Internet.',
      'Demonstrate professional ethics by respecting the opinions of peers during group work.',
      'Gain familiarity with modern version control tools.',
      'Work in teams and collaborate effectively on the lab project.']) {
      assert.equal(one(q).confidence, 'rejected', q);
    }
  });
});

describe('D11 / D19: knowledge-base matches', () => {
  // the engine side of the KB, with the search stubbed (searchSimilar returns full rows, course_code included)
  function withKb(record, fn) {
    const saved = kb.searchSimilar;
    kb.searchSimilar = () => (record ? [record] : []);
    try { return fn({}); } finally { kb.searchSimilar = saved; }
  }

  test('D11: a verified record from another course lends its level but never its CLO code', () => {
    const m = withKb({ course_code: 'EEE201', clo_code: 'CLO4', bloom_level: 'C4', verified: 1 },
      (db) => one('Explain the working principle of a full-wave bridge rectifier.', 'ICE105', db));
    assert.equal(m.clo_code, 'CLO-Q1');
    assert.equal(m.bloom_level, 'C4');
    assert.equal(m.level_source, 'kb');
  });

  test('D11: the same course\'s record lends its CLO code; a record without a course lends none', () => {
    const same = withKb({ course_code: 'ICE 105', clo_code: 'CLO4', bloom_level: 'C2', verified: 1 },
      (db) => one('Explain the working principle of a full-wave bridge rectifier.', 'ICE105', db));
    assert.equal(same.clo_code, 'CLO4');
    const none = withKb({ clo_code: 'CLO4', bloom_level: 'C2', verified: 1 },
      (db) => one('Explain the working principle of a full-wave bridge rectifier.', 'ICE105', db));
    assert.equal(none.clo_code, 'CLO-Q1');
  });

  test('D11: two rows never share a clo_code (the renderer keys its edits by it)', () => {
    const r = withKb({ course_code: 'ICE105', clo_code: 'CLO2', bloom_level: 'C2', verified: 1 },
      (db) => fast.mapDeterministic('Q1. Explain paging.\nQ2. Explain segmentation.', 'ICE105', db));
    const codes = r.clo_mappings.map(m => m.clo_code);
    assert.equal(new Set(codes).size, 2, JSON.stringify(codes));
    assert.equal(codes[0], 'CLO2');
  });

  test('D19: a KB override on a multi-level answer leaves every level field consistent', () => {
    const r = withKb({ course_code: 'X', clo_code: null, bloom_level: 'C3', verified: 1 },
      (db) => fast.mapDeterministic('Q1. Define a deadlock. Justify why it cannot occur with one process.', 'X', db));
    const [m] = r.clo_mappings;
    assert.deepEqual([m.bloom_level, m.blooms_level, m.bloom_levels, m.bloom_levels_display, m.confidence],
      ['C3', 'C3', ['C3'], 'C3', 'kb-verified']);
    assert.deepEqual([m.level_source, m.suggested_level, m.needs_confirm], ['kb', 'C5', true]);
    assert.deepEqual(r.level_distribution, { C1: 0, C2: 0, C3: 1, C4: 0, C5: 0, C6: 0 });
  });
});
