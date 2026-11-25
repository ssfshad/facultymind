'use strict';
// Shad, 2026-11-25: default provider is the Claude login (claude CLI), local model OFF until enabled.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/model-router');
const apiKey = h.src('modules/ai/api-key');

describe('claude-login provider', () => {
  router.setLocalEnabled(false);   // the harness enables it for the other tests; this file checks the app default
  test('is the default active model and needs no API key', () => {
    assert.equal(router.getActiveModel(), 'claude-login');
    assert.equal(apiKey.needsKey('claude-login'), false);
    assert.equal(apiKey.isUsable('claude-login', null), true);
  });

  test('local model is off by default: Ollama reported unavailable, no auto-routing to it', async () => {
    assert.equal(router.isLocalEnabled(), false);
    assert.equal(await router.isOllamaAvailable(), false);
  });

  test('student-data tasks are still refused (never sent to Claude) while local is off', async () => {
    await assert.rejects(
      router.send('mark Rahim present', {}, { localOnly: true }),
      (e) => e.code === 'LOCAL_ONLY_UNAVAILABLE'
    );
  });

  test('choosing Local AI explicitly turns the local model back on', () => {
    router.setActiveModel('ollama');
    assert.equal(router.isLocalEnabled(), true);
    router.setLocalEnabled(false);
    router.setActiveModel('claude-login');
    assert.equal(router.isLocalEnabled(), false);
  });
});
