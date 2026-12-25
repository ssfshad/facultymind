'use strict';
// CHAT-HISTORY-ERR (2026-12-25): when a handler fails (for example on a broken chat-history entry), the teacher gets a
// plain sentence that says what to do, never the raw error text; the log gets the error's class and code, never its
// message (it can quote what was asked). Policy refusals still go through as written. Every message here is invented.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/module-router');

async function quietly(fn) {
  const logged = [];
  const real = console.error;
  console.error = (...a) => logged.push(a.map(String).join(' '));
  try { return { r: await fn(), logged }; } finally { console.error = real; }
}

test('a chat turn that fails on its history: a plain sentence, no raw error for the teacher or in the log', async () => {
  const ai = h.fakeAiRouter({ active: 'ollama', reply: () => { throw new TypeError("Cannot read properties of undefined (reading 'content') near Rahim's marks"); } });
  const { r, logged } = await quietly(() => router.route({ intent: 'GENERAL_CHAT', raw_query: 'and what about the second one?', history: [null] },
    { aiRouter: ai, activeModel: 'ollama', apiKey: null }));
  assert.doesNotMatch(r.text, /Cannot read|undefined|TypeError|Rahim/);
  assert.match(r.text, /^Sorry, that did not work/);
  assert.match(r.text, /Please ask again/);
  assert.match(r.text, /restart FacultyMind/);
  assert.ok(logged.length >= 1);
  for (const line of logged) assert.doesNotMatch(line, /Cannot read|Rahim|second one/, line);
  assert.match(logged.join('\n'), /TypeError/);
});

test('an email handler failure is still marked as email text (kept out of cloud history)', async () => {
  const intent = { intent: 'EMAIL_DRAFT', get raw_query() { throw new Error('boom: secret words'); } };   // the handler fails on reading it
  const { r, logged } = await quietly(() => router.route(intent, {}));
  assert.match(r.text, /^Sorry, that did not work/);
  assert.doesNotMatch(r.text, /boom|secret/);
  assert.equal(r.emailDerived, true);
  for (const line of logged) assert.doesNotMatch(line, /boom|secret/);
});

test('a local-only refusal still reaches the teacher as written', async () => {
  const ai = h.fakeAiRouter({ active: 'ollama', reply: () => { const e = new Error('This needs the local AI, which is not running. Start Ollama and ask again.'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; } });
  const { r } = await quietly(() => router.route({ intent: 'GENERAL_CHAT', raw_query: 'hello' }, { aiRouter: ai, activeModel: 'ollama', apiKey: null }));
  assert.equal(r.text, 'This needs the local AI, which is not running. Start Ollama and ask again.');
  assert.equal(r.data.code, 'LOCAL_ONLY_UNAVAILABLE');
});
