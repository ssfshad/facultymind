'use strict';
// BUG-BL9: on 257 real DIU questions (2026-11-28) the hybrid's local model (qwen2.5:3b) made medium
// answers worse (94 right → 76, 54 moved to C1), and a few verb defaults were wrong for calculation
// questions. Questions here are written for the test (the real ones are private exam content).

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const mapper = h.src('modules/blooms/clo-mapper-fast');
const engine = h.src('modules/blooms/blooms-engine');
const level = (q) => mapper.mapDeterministic('Q1. ' + q, 'X', null).clo_mappings[0].bloom_level;

describe('BUG-BL9: routing and calculation-context rules', () => {
  test('only low-confidence and flagged answers go to the local model; medium stays with the rules', () => {
    assert.equal(engine.isRoutedLocal('medium'), false);
    assert.equal(engine.isRoutedLocal('high'), false);
    assert.equal(engine.isRoutedLocal('low'), true);
    assert.equal(engine.isRoutedLocal('flag'), true);
  });

  test('"Evaluate" a value, integral or norm is a calculation (C3), a judgement stays C5', () => {
    assert.equal(level('Evaluate the value of 12.5 x 3.1 to 4 significant digits.'), 'C3');
    assert.equal(level('Evaluate the integral of x squared from 0 to 2.'), 'C3');
    assert.equal(level('Evaluate S-Norm between the fuzzy sets A and B.'), 'C3');
    assert.equal(level('Evaluate the effectiveness of agile methods for a small startup team.'), 'C5');
  });

  test('"Explain how X works for input A=1 and B=0" traces given values (C3); plain "explain" stays C2', () => {
    assert.equal(level('Explain how a CMOS NOR gate works for input A=1 and B=0.'), 'C3');
    assert.equal(level('Explain how a CMOS NOR gate works.'), 'C2');
  });

  test('"Interpret … to find" applies a method (C3); plain "interpret" stays C2', () => {
    assert.equal(level('Interpret the given mesh equations to find I1 and I2.'), 'C3');
    assert.equal(level('Interpret the meaning of the policy statement.'), 'C2');
  });

  test('"… are selected at random, find the probability that …" is a calculation (C3)', () => {
    assert.equal(level('If 3 bulbs are selected at random from a box, find the probability that exactly one is faulty.'), 'C3');
  });
});
