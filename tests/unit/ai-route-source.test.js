'use strict';
// AI-ROUTE: when a model replaces the rules' Bloom's level, the mapping says so: level_source 'model' and
// level_model, the model that answered as the router names it. Both write-back sites in blooms-engine.js
// (the one-question hybrid and the low-confidence batch fallback) used to leave level_source as the rules'.
// Questions are made up for the test; the router is a stub (no model, no network).

const h = require('../helpers/harness');
const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/model-router');
const engine = h.src('modules/blooms/blooms-engine');
const mapper = h.src('modules/blooms/clo-mapper-fast');

const LOW = 'Signal sampling concepts and their relevance in practice.';   // no Bloom's verb: low confidence, no level
const saved = { send: router.send, isOllamaAvailable: router.isOllamaAvailable, getActiveModel: router.getActiveModel };
afterEach(() => Object.assign(router, saved));

function stub({ ollama, reply = '{"clo_mappings":[{"clo_code":"1","bloom_level":"C4","verb":"analyze"}]}', model }) {
  const calls = [];
  router.isOllamaAvailable = async () => ollama;
  router.send = async (user, _c, opts) => { calls.push({ user, opts }); return { text: reply, tokens: 0, model: model(opts) }; };
  return calls;
}

describe('AI-ROUTE: the Bloom\'s result says what answered', () => {
  test('the rules answer low confidence with no level for the test question (precondition)', () => {
    const m = mapper.mapDeterministic('Q1. ' + LOW, 'X', null).clo_mappings[0];
    assert.equal(m.confidence, 'low');
  });

  test('local hybrid: level_source "model" and the local model\'s name', async () => {
    const calls = stub({ ollama: true, model: () => 'ollama/qwen2.5:3b-instruct' });
    const r = await engine.mapCLOsToBlooms('Q1. ' + LOW, 'EVAL', null, null, 'ollama');
    const m = r.clo_mappings[0];
    assert.equal(calls.length, 1);
    assert.equal(m.bloom_level, 'C4');
    assert.equal(m.level_source, 'model');
    assert.equal(m.level_model, 'ollama/qwen2.5:3b-instruct');
  });

  test('Claude (my login) chosen and online: level_model names it', async () => {
    stub({ ollama: false, model: (o) => o.model });
    engine.setOnlineCheck(async () => true);
    try {
      const r = await engine.mapCLOsToBlooms('Q1. ' + LOW, 'EVAL', null, null, 'claude-login');
      const m = r.clo_mappings[0];
      assert.equal(m.level_source, 'model');
      assert.equal(m.level_model, 'claude-login');
    } finally { engine.setOnlineCheck(null); }
  });

  test('another cloud provider chosen and online: level_source "model" and that provider', async () => {
    stub({ ollama: false, model: () => 'claude' });
    engine.setOnlineCheck(async () => true);
    try {
      const r = await engine.mapCLOsToBlooms('Q1. ' + LOW, 'EVAL', null, 'test-key', 'claude');
      const m = r.clo_mappings[0];
      assert.equal(m._engine, 'ai-hybrid');
      assert.equal(m.level_source, 'model');
      assert.equal(m.level_model, 'claude');
    } finally { engine.setOnlineCheck(null); }
  });

  test('upload path (applyLocalHybrid) marks the model answer too; a failed call leaves the rules\' answer and source', async () => {
    stub({ ollama: true, model: () => 'ollama/qwen2.5:3b-instruct' });
    const ok = await engine.applyLocalHybrid(mapper.mapDeterministic('Q1. ' + LOW, 'EVAL', null), 'EVAL');
    assert.equal(ok.clo_mappings[0].level_source, 'model');
    router.send = async () => { throw new Error('Ollama not reachable'); };
    const kept = await engine.applyLocalHybrid(mapper.mapDeterministic('Q1. Explain how a stack differs from a queue. Signal sampling concepts.', 'EVAL', null), 'EVAL');
    assert.notEqual(kept.clo_mappings[0].level_source, 'model');
  });
});
