'use strict';
// BUG-MR1: a small local model often wraps the JSON it was asked for in prose or a code fence.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert');

const { parseJsonLoose } = h.src('utils/json-loose');

describe('parseJsonLoose', () => {
  test('plain JSON', () => {
    assert.deepEqual(parseJsonLoose('{"a":1}'), { a: 1 });
  });

  test('code fence with language tag', () => {
    assert.deepEqual(parseJsonLoose('```json\n{"a":1,"b":[1,2]}\n```'), { a: 1, b: [1, 2] });
  });

  test('prose before and after', () => {
    const out = parseJsonLoose('Sure! Here is the JSON:\n{"target":"course","fields":{"course_code":"CSE401"}}\nLet me know if you need anything else.');
    assert.equal(out.target, 'course');
    assert.equal(out.fields.course_code, 'CSE401');
  });

  test('braces inside strings do not end the object early', () => {
    assert.deepEqual(parseJsonLoose('Answer: {"text":"use {curly} braces","n":2} done'), { text: 'use {curly} braces', n: 2 });
  });

  test('nested objects', () => {
    assert.deepEqual(parseJsonLoose('x {"a":{"b":{"c":3}}} y'), { a: { b: { c: 3 } } });
  });

  test('no object at all throws a plain Error', () => {
    assert.throws(() => parseJsonLoose('I cannot do that.'), /No JSON object/);
    assert.throws(() => parseJsonLoose(''), /No JSON object/);
    assert.throws(() => parseJsonLoose(null), /No JSON object/);
  });

  test('broken JSON throws, not returns garbage', () => {
    assert.throws(() => parseJsonLoose('{"a":1,'), /valid JSON/);
  });
});
