'use strict';
// AI-COMPARE, local half: `npm run compare -- --only local` on a PC with Ollama. This PC has none, so the real
// local backend of eval/compare.js runs through the real model router against an Ollama faked IN-PROCESS
// (http.get / http.request for port 11434 are stubbed, as in pii-leak.test.js): no port is opened, nothing
// leaves the process. Checks the half fills every local cell with the app's own requests, sends the weak-CLO
// explanation and the student-record commands to the local model, and never touches the cloud route.

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { EventEmitter } = require('events');

const bodies = [];
let modelMissing = false;   // Ollama running, but the configured model not installed
const realGet = http.get, realRequest = http.request;
http.get = function (url, opts, cb) {
  if (String(url).includes('11434')) {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => { const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('end'); });
    return req;
  }
  return realGet.apply(this, arguments);
};
http.request = function (opts, cb) {
  if (opts && opts.port === 11434) {
    const req = new EventEmitter(); let raw = '';
    req.write = (b) => { raw += b; }; req.destroy = () => {};
    req.end = () => setImmediate(() => {
      const body = JSON.parse(raw);
      if (modelMissing) {   // what Ollama answers for a model that was never pulled
        const res = new EventEmitter(); res.statusCode = 404;
        cb(res); res.emit('data', JSON.stringify({ error: `model "${body.model}" not found, try pulling it first` })); res.emit('end');
        return;
      }
      bodies.push(body);
      const system = String((body.messages[0] || {}).content || '');
      let content = 'A plain local answer.';
      if (/Bloom's Taxonomy expert/.test(system)) content = '{"clo_mappings":[{"clo_code":"1","bloom_level":"C3"}]}';
      else if (body.format && typeof body.format === 'object') content = '{}';
      else if (body.format === 'json') content = '{"intent":"GENERAL_CHAT","confidence":0.9,"entities":{}}';
      else if (/data-extraction engine/.test(system)) content = '{"course_outcomes":[]}';
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 5 })); res.emit('end');
    });
    return req;
  }
  return realRequest.apply(this, arguments);
};

const { localBackend } = require('../../eval/compare');   // required, not run: no child process, no compare run
const { runCompare, bloomSets } = require('../../eval/compare/tasks');
const router = h.src('modules/ai/model-router');

describe('AI-COMPARE: the local half through the real router (Ollama faked in-process)', () => {
  let run, cloudRuns = 0;
  before(async () => {
    const pool = h.src('modules/ai/claude-pool').getPool();
    pool.run = async () => { cloudRuns++; return { error: 'cli_missing' }; };
    router.setActiveModel('claude-login');   // the app default: the local half must not depend on the chosen provider
    // default caps (as `npm run compare -- --only local` runs): the full local set is 163 calls, over the 160 cloud cap
    run = await runCompare({ sides: ['local'], backends: { local: localBackend(router) },
      machine: { name: 'laptop', cpu: 'x', cores: 4, ramGb: 8, os: 'y' }, commit: 'abc', at: '2026-12-26T08:00:00.000Z' });
  });

  test('every local cell is measured (no call cap on the local half); nothing went to the cloud route', () => {
    for (const c of run.cells.filter(x => x.side === 'local')) { assert.equal(c.status, 'measured', c.task); assert.equal(c.notRun || 0, 0, c.task); }
    assert.equal(run.calls.local, 135);   // 81 Bloom's + 36 intent + 10 plain + 8 explanations; syllabus: the rules read every profile
    assert.equal(cloudRuns, 0);
    assert.equal(bodies[0].messages[bodies[0].messages.length - 1].content, 'hello', 'the model is loaded by a warm-up call first');
  });

  test("Bloom's: the app's lean local request (configured model, num_ctx 4096) for each unsure question", () => {
    const sets = bloomSets();
    const bloom = bodies.filter(b => /Bloom's Taxonomy expert/.test(String(b.messages[0].content)));
    assert.equal(bloom.length, sets.unsure.dev.length + sets.unsure.test.length);
    assert.ok(bloom.every(b => b.model === router.getOllamaModel() && b.options.num_ctx === 4096));
    const c = run.cells.find(x => x.task === 'bloom' && x.side === 'local');
    assert.equal(c.n, sets.unsure.dev.length);
    assert.equal(c.correct, sets.unsure.dev.filter(x => x.it.gold === 'C3').length);
  });

  test('the weak-CLO explanation and the student-record commands are answered locally', () => {
    const ex = run.cells.find(x => x.task === 'explain' && x.side === 'local');
    assert.equal(ex.n, 8);
    assert.equal(bodies.filter(b => b.format && typeof b.format === 'object').length, 8, 'the explanation schema goes with each request');
    const intent = run.cells.find(x => x.task === 'intent' && x.side === 'local');
    assert.equal(intent.n, 36);
    assert.ok(!intent.keptLocal);
    const plain = run.cells.find(x => x.task === 'plain' && x.side === 'local');
    assert.equal(plain.n, 10);
    assert.equal(plain.firstMedianS, undefined, 'no first-text time on the router\'s local route');
  });

  test('Ollama running without the model: the half stops after 3 calls and says how to install it (no empty "measured" table)', async () => {
    modelMissing = true;
    try {
      const r = await runCompare({ sides: ['local'], backends: { local: localBackend(router) }, tasks: ['bloom'],
        machine: { name: 'laptop', cpu: 'x', cores: 4, ramGb: 8, os: 'y' }, commit: 'abc', at: '2026-12-26T08:00:00.000Z' });
      const c = r.cells.find(x => x.side === 'local');
      assert.equal(c.status, 'stopped');
      assert.match(c.note, new RegExp(`ollama pull ${router.getOllamaModel().replace(/[.]/g, '\\.')}`));
      assert.equal(r.calls.local, 3);
    } finally { modelMissing = false; }
  });
});
