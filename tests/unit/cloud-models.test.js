'use strict';
// B10: the cloud providers must not be called with retired model IDs, and the IDs must be
// overridable from settings without a release.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert');

const RETIRED = ['claude-sonnet-4-20250514', 'gemini-1.5-pro', 'gemini-1.5-flash', 'claude-3-5-sonnet-20241022'];

describe('cloud model IDs (B10)', () => {
  const router = h.src('modules/ai/model-router');

  test('defaults are not retired IDs and Claude IDs carry no date suffix', () => {
    for (const p of ['claude', 'gpt4o', 'gemini']) {
      const id = router.getCloudModel(p);
      assert.ok(id && typeof id === 'string', `${p} has a model id`);
      assert.ok(!RETIRED.includes(id), `${p}: ${id} is retired`);
    }
    assert.match(router.getCloudModel('claude'), /^claude-(opus|sonnet|haiku|fable)-\d+(-\d+)?$/);
    assert.match(router.getCloudModel('gemini'), /^gemini-\d/);
  });

  test('setCloudModel overrides, blank restores the default, unknown provider throws', () => {
    const def = router.getCloudModel('gemini');
    router.setCloudModel('gemini', 'gemini-9.9-test');
    assert.equal(router.getCloudModel('gemini'), 'gemini-9.9-test');
    router.setCloudModel('gemini', '');
    assert.equal(router.getCloudModel('gemini'), def);
    assert.throws(() => router.setCloudModel('ollama', 'x'), /Unknown cloud provider/);
  });

  test('the Anthropic call uses the configured ID', async () => {
    const Module = require('module');
    let seen = null;
    const prev = Module._load;
    Module._load = function (request) {
      if (request === '@anthropic-ai/sdk') {
        return class { constructor() { this.messages = { create: async (p) => { seen = p.model; return { content: [{ text: 'ok' }], usage: {} }; } }; } };
      }
      return prev.apply(this, arguments);
    };
    // the cloud path runs the PII redactor first, which needs the student DB and key
    const { db } = h.freshDb();
    const guard = h.src('modules/security/pii-guard');
    const sc = h.src('modules/security/student-crypto');
    guard.setDbSource(() => db);
    sc.useKey(h.TEST_STUDENT_KEY);
    try {
      router.setCloudModel('claude', 'claude-test-id-1');
      await router.send('hello', {}, { model: 'claude', apiKey: 'k', systemPrompt: 'x' });
    } finally {
      Module._load = prev;
      router.setCloudModel('claude', '');
      db.close();
    }
    assert.equal(seen, 'claude-test-id-1');
  });
});
