'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../src/model-policy');
const { createSpendLog } = require('../companion/src/spend-log');

test('a chosen model always wins over the task', () => {
  assert.equal(P.pick({ pref: P.DEEP, feature: 'answer', text: 'hi' }).model, P.DEEP);
  assert.equal(P.pick({ pref: P.FAST, feature: 'solve', text: 'prove the theorem' }).model, P.FAST);
});
test('auto: a short question gets the fast model, a hard one the deepest', () => {
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: 'what is the capital of France?' }).model, P.FAST);
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: 'Prove that the square root of two is irrational and explain why each step is needed. Then derive the general case for any prime. Also compare it with the standard proof by descent in depth.' }).model, P.DEEP);
});
test('auto: screen steps and tasks use the middle model', () => {
  for (const f of ['guide', 'hands', 'page', '']) assert.equal(P.pick({ pref: 'auto', feature: f, text: 'click the button' }).model, P.BALANCED);
});
test('auto: homework is the middle model unless it looks hard', () => {
  assert.equal(P.pick({ pref: 'auto', feature: 'solve', text: 'solve 2x+3=7' }).model, P.BALANCED);
  assert.equal(P.pick({ pref: 'auto', feature: 'solve', text: 'Derive the closed form and prove it by induction. Then analyze the complexity of the algorithm in depth; also compare two approaches step by step.' }).model, P.DEEP);
});
test('Opus off: Auto drops to the middle model, a hand-picked Opus is untouched', () => {
  const hard = 'Prove that the square root of two is irrational and explain why each step is needed. Then derive the general case for any prime. Also compare it with the standard proof by descent in depth.';
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: hard, allowOpus: false }).model, P.BALANCED);
  assert.equal(P.pick({ pref: 'auto', feature: 'solve', text: hard, allowOpus: false }).model, P.BALANCED);
  assert.equal(P.pick({ pref: P.DEEP, feature: 'answer', text: 'hi', allowOpus: false }).model, P.DEEP);
  assert.equal(P.pick({ pref: 'auto', feature: 'answer', text: hard }).model, P.DEEP);   // default for the pure function: allowed
});
test('an unknown saved value behaves like auto', () => assert.equal(P.pick({ pref: 'gpt-4', feature: 'answer', text: 'hi' }).model, P.FAST));
test('cost estimate: cache reads are a tenth, writes 1.25x', () => {
  const c = P.estimateCost('claude-haiku-5-5', { input_tokens: 1000000, output_tokens: 0 });
  assert.equal(c, 1);
  assert.equal(P.estimateCost('claude-haiku-5-5', { cache_read_input_tokens: 1000000 }), 0.1);
  assert.equal(P.estimateCost('mystery', { input_tokens: 5 }), null);
});

test('spend log: rows, tokens, cost from the tool wins over the estimate, totals', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-'));
  const file = path.join(dir, 'spend.jsonl');
  const log = createSpendLog({ file });
  log.record({ feature: 'hands', model: 'claude-sonnet-5-5', via: 'claude-code', usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 1559, cache_creation_input_tokens: 2313 }, costUsd: 0.0094, ms: 1900 });
  log.record({ feature: 'answer', model: 'claude-haiku-5-5', via: 'claude-code', usage: { input_tokens: 10, output_tokens: 20 } });   // no cost reported: estimated
  log.record({ feature: 'answer', model: 'claude-haiku-5-5', ok: false, error: 'cli_failed' });
  const s = log.summary();
  assert.equal(s.all.calls, 3); assert.equal(s.all.failed, 1);
  assert.equal(s.today.calls, 3);
  assert.equal(s.all.in, 12); assert.equal(s.all.out, 24); assert.equal(s.all.cacheRead, 1559); assert.equal(s.all.cacheWrite, 2313);
  assert.equal(s.all.tokens, 12 + 24 + 1559 + 2313);
  assert.ok(s.all.costUsd > 0.0094 && s.all.costUsd < 0.0096);          // 0.0094 + a few millionths
  assert.equal(s.byModel.length, 2);
  assert.equal(s.byDay.length, 1);
  assert.equal(log.read()[0].costKnown, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
