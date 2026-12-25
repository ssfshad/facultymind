'use strict';
// AI-ROUTE, the pass limit (2026-12-25). The cloud pass sends every unsure question in one request, and its
// answer grows with the number of questions. Measured with the request as shipped (eval/tools/bloom-batched.js):
// 3 questions in 2.1 s, 23 in 13.0 s, 30 in 13.2 s. With the first, flat 12-second limit every long paper would
// have timed out: twelve seconds waited, and the rules' answers kept. The limit now grows with the paper.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const engine = h.src('modules/blooms/blooms-engine');

test('12 s up to a dozen questions, half a second more for each one after, never more than 25 s', () => {
  engine.setPassLimitMs(0);                                   // no fixed limit: the real rule
  for (const n of [0, 1, 3, 12]) assert.equal(engine.passLimitFor(n), 12000, n + ' questions');
  assert.equal(engine.passLimitFor(13), 12500);
  assert.equal(engine.passLimitFor(23), 17500);
  assert.equal(engine.passLimitFor(30), 21000);
  assert.equal(engine.passLimitFor(500), 25000);
  // What was measured fits with room to spare.
  assert.ok(engine.passLimitFor(23) > 13000 * 1.25 && engine.passLimitFor(30) > 13200 * 1.25);
});

test('a limit a test sets is used as it is, and clearing it brings the rule back', () => {
  engine.setPassLimitMs(40);
  assert.equal(engine.passLimitFor(30), 40);
  engine.setPassLimitMs(0);
  assert.equal(engine.passLimitFor(30), 21000);
});
