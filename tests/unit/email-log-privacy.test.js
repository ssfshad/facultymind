'use strict';
// DASH-UI8: Shad's real inbox content must never reach a log line. When the AI's
// email triage reply is not JSON, the classifier used to print the raw reply
// (summaries of real emails) to stderr. JSON.parse's own error message also quotes
// the start of its input under V8, so even err.message leaks: log name + length only.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const SECRET = 'SECRETSUBJ Dean wants marks by Friday';

function captureLogs(fn) {
  const lines = [];
  const orig = { error: console.error, warn: console.warn, log: console.log };
  const grab = (...a) => lines.push(a.map(x => (x && x.stack) ? x.stack : String(x)).join(' '));
  console.error = grab; console.warn = grab; console.log = grab;
  return Promise.resolve().then(fn).finally(() => Object.assign(console, orig)).then(r => ({ r, lines }));
}

describe('email logs are content-free (DASH-UI8)', () => {
  test('classifier parse error logs no AI output', async () => {
    const { classifyBatch } = h.src('modules/email/email-classifier');
    const router = { send: async () => ({ text: SECRET + ' is not JSON at all' }) };
    const emails = [{ id: 'm1', from_name: 'A', from_email: 'a@x', subject: 'S', body: 'B', ai_category: 'Work' }];
    const { r, lines } = await captureLogs(() => classifyBatch(router, emails, 'k', 'ollama'));
    assert.equal(r.length, 1);
    assert.ok(lines.length >= 1, 'the parse failure is still logged');
    for (const l of lines) assert.ok(!l.includes('SECRETSUBJ') && !l.includes('Dean'), 'log leaked content: ' + l);
    assert.ok(lines.some(l => /\d+/.test(l) && /Parse error/.test(l)), 'logs the output length');
  });

  test('classifier router error logs no email content', async () => {
    const { classifyBatch } = h.src('modules/email/email-classifier');
    const router = { send: async () => { throw new Error('ollama down'); } };
    const emails = [{ id: 'm1', from_name: 'A', from_email: 'a@x', subject: SECRET, body: SECRET }];
    const { lines } = await captureLogs(() => classifyBatch(router, emails, 'k', 'ollama'));
    for (const l of lines) assert.ok(!l.includes('SECRETSUBJ'), 'log leaked content: ' + l);
  });

  // EMAIL-P9: the AI rule parser is gone; a rule sentence is read by code, calls no model and logs no words,
  // even when the database is not there (the reply says nothing was saved).
  test('rule sentences call no model and log no content, even when saving fails', async () => {
    const mr = h.src('modules/ai/module-router');
    const router = { send: async () => { throw new Error('a model was called'); } };
    const { r, lines } = await captureLogs(() => mr.route({ intent: 'EMAIL_RULE', raw_query: 'only show me emails from SECRETSUBJ Dean today', entities: {} },
      { aiRouter: router, apiKey: 'k', activeModel: 'claude' }));
    assert.doesNotMatch(r.text, /a model was called/);
    assert.match(r.text, /could not be read or saved|Saved/);
    for (const l of lines) assert.ok(!l.includes('SECRETSUBJ') && !l.includes('Dean'), 'log leaked content: ' + l);
  });
});
