'use strict';
// Shad, 2026-11-25: default provider is the Claude login (claude CLI).
// Shad, 2026-11-27: local model ON by default again (FM_LOCAL_AI=0 turns it off). Student data only ever goes local.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');

const router = h.src('modules/ai/model-router');
const apiKey = h.src('modules/ai/api-key');

/** isLocalEnabled() of a freshly loaded router, with FM_LOCAL_AI as given (undefined = not set). */
function freshDefault(envValue) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.FM_LOCAL_AI;
  if (envValue !== undefined) env.FM_LOCAL_AI = envValue;
  const r = spawnSync(process.execPath, ['-e',
    `process.stdout.write(String(require(${JSON.stringify(path.join(h.ROOT, 'src/modules/ai/model-router.js'))}).isLocalEnabled()))`],
  { env, encoding: 'utf8' });
  return r.stdout.trim().split('\n').pop();
}

describe('claude-login provider', () => {
  test('is the default active model and needs no API key', () => {
    assert.equal(router.getActiveModel(), 'claude-login');
    assert.equal(apiKey.needsKey('claude-login'), false);
    assert.equal(apiKey.isUsable('claude-login', null), true);
  });

  test('local model is ON by default; FM_LOCAL_AI=0 turns it off', () => {
    assert.equal(freshDefault(undefined), 'true');
    assert.equal(freshDefault('0'), 'false');
  });

  test('local off: Ollama reported unavailable, and student-data tasks are refused (never sent to Claude)', async () => {
    const was = router.isLocalEnabled();
    router.setLocalEnabled(false);
    try {
      assert.equal(await router.isOllamaAvailable(), false);
      await assert.rejects(
        router.send('mark Rahim present', {}, { localOnly: true }),
        (e) => e.code === 'LOCAL_ONLY_UNAVAILABLE'
      );
    } finally { router.setLocalEnabled(was); }
  });

  test('choosing Local AI explicitly turns the local model back on', () => {
    const was = router.isLocalEnabled();
    router.setLocalEnabled(false);
    router.setActiveModel('ollama');
    assert.equal(router.isLocalEnabled(), true);
    router.setActiveModel('claude-login');
    router.setLocalEnabled(was);
  });
});

describe('BUG-BL11: the chosen Claude login wins over auto-routing', () => {
  test('structured tasks (preferOpenRouter / preferLocal) go to Claude login, not OpenRouter or the local model', async () => {
    const cp = require('child_process');
    const { EventEmitter } = require('events');
    const origSpawn = cp.spawn;
    const calls = [];
    cp.spawn = (cmd, args) => {
      calls.push(cmd);
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      child.kill = () => {}; child.exitCode = null;
      // DASH2-3: the shared Claude pool speaks stream-json
      child.stdin = { on() {}, write() {}, end: () => setImmediate(() => {
        child.stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'success', result: '{"ok":true}', usage: {} }) + '\n');
        child.emit('close', 0);
      }) };
      return child;
    };
    h.src('modules/ai/claude-pool').resetPool({ cliPath: 'claude', prewarm: false });
    const guard = h.src('modules/security/pii-guard');
    const { db } = h.freshDb();
    guard.setDbSource(() => db);
    const was = router.getActiveModel();
    router.setActiveModel('claude-login');
    try {
      assert.equal(router.keepsAutoRouting('claude-login'), false);
      assert.equal(router.keepsAutoRouting('claude'), true);
      const r1 = await router.send('Make a lesson plan', {}, { preferOpenRouter: true, openrouterApiKey: 'or-key', systemPrompt: 'x' });
      const r2 = await router.send('Classify this', {}, { preferLocal: true, systemPrompt: 'x' });
      assert.equal(r1.model, 'claude-login');
      assert.equal(r2.model, 'claude-login');
      assert.deepEqual(calls, ['claude', 'claude']);
    } finally { cp.spawn = origSpawn; router.setActiveModel(was); }
  });
});
