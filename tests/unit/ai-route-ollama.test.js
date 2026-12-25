'use strict';
// AI-ROUTE: model-router sendOllama turns Ollama's refusals into errors. A model that was never pulled answers
// HTTP 404 {"error":"model ... not found"}; the router used to return that as an empty answer, so every caller
// fell back to the rules without saying why. Ollama is faked in-process (no port opened).

const h = require('../helpers/harness');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { EventEmitter } = require('events');

let reply = { status: 200, body: { message: { content: 'ok' } } };
const realRequest = http.request;
http.request = function (opts, cb) {
  if (opts && opts.port === 11434) {
    const req = new EventEmitter();
    req.write = () => {}; req.destroy = () => {};
    req.end = () => setImmediate(() => {
      const res = new EventEmitter(); res.statusCode = reply.status;
      cb(res); res.emit('data', JSON.stringify(reply.body)); res.emit('end');
    });
    return req;
  }
  return realRequest.apply(this, arguments);
};

const router = h.src('modules/ai/model-router');

describe('AI-ROUTE: sendOllama rejects a refusal instead of returning an empty answer', () => {
  beforeEach(() => { reply = { status: 200, body: { message: { content: 'ok' } } }; });

  test('a model that is not installed: a plain error that says how to install it', async () => {
    reply = { status: 404, body: { error: `model "${router.getOllamaModel()}" not found, try pulling it first` } };
    await assert.rejects(router.send('hello', {}, { model: 'ollama' }),
      (e) => /did not answer/.test(e.message) && e.message.includes(`ollama pull ${router.getOllamaModel()}`));
  });

  test('any other error body (even with status 200) is an error too', async () => {
    reply = { status: 200, body: { error: 'out of memory' } };
    await assert.rejects(router.send('hello', {}, { model: 'ollama' }), /did not answer: out of memory/);
    reply = { status: 500, body: {} };
    await assert.rejects(router.send('hello', {}, { model: 'ollama' }), /did not answer: HTTP 500/);
  });

  test('a normal answer is unchanged', async () => {
    const r = await router.send('hello', {}, { model: 'ollama' });
    assert.equal(r.text, 'ok');
  });
});
