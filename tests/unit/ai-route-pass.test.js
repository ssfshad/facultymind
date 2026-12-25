'use strict';
// AI-ROUTE (2026-12-25): the Bloom's model pass follows the teacher's chosen provider, with the local model as
// backup. Questions the rules rate medium/low/flag: the chosen cloud provider when online (one request, 12 s for
// the pass, through the REAL model router so the PII guard redacts), else the local model (low/flag), else rules.
// Transports are faked in-process: the Claude pool's run(), Ollama on port 11434 (http), OpenRouter (https).
// No network, no CLI, no quota. Student names come from the seeded demo database only.

const h = require('../helpers/harness');
const { test, describe, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawnSync } = require('child_process');
const { EventEmitter } = require('events');

const LEAN = (levels) => JSON.stringify({ clo_mappings: levels.map((l, i) => ({ clo_code: String(i + 1), bloom_level: l, verb: 'x' })) });
const seen = { cloud: [], ollama: [], openrouter: [] };
let ollamaUp = false, cloudHang = false, cloudReply = () => LEAN(['C2']);

// Ollama (local), in-process
const realGet = http.get, realRequest = http.request;
http.get = function (url, opts, cb) {
  if (String(url).includes('11434')) {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => { if (!ollamaUp) return req.emit('error', new Error('ECONNREFUSED')); const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('end'); });
    return req;
  }
  return realGet.apply(this, arguments);
};
http.request = function (opts, cb) {
  if (opts && opts.port === 11434) {
    const req = new EventEmitter(); let raw = '';
    req.write = (b) => { raw += b; }; req.destroy = () => {};
    req.end = () => setImmediate(() => {
      if (!ollamaUp) return req.emit('error', new Error('ECONNREFUSED'));
      seen.ollama.push(JSON.parse(raw));
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', JSON.stringify({ message: { content: LEAN(['C3']) } })); res.emit('end');
    });
    return req;
  }
  return realRequest.apply(this, arguments);
};
// OpenRouter, in-process
const realHttps = https.request;
https.request = function (opts, cb) {
  if (opts && opts.hostname === 'openrouter.ai') {
    const req = new EventEmitter(); let body = '';
    req.write = (b) => { body += b; };
    req.end = () => setImmediate(() => {
      seen.openrouter.push(body);
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', JSON.stringify({ choices: [{ message: { content: LEAN(['C2', 'C3']) } }], usage: {} })); res.emit('end');
    });
    return req;
  }
  return realHttps.apply(this, arguments);
};

const router = h.src('modules/ai/model-router');
const engine = h.src('modules/blooms/blooms-engine');
const mapper = h.src('modules/blooms/clo-mapper-fast');
const piiGuard = h.src('modules/security/pii-guard');
const pool = h.src('modules/ai/claude-pool').getPool();
pool.run = async (o) => {
  const text = (o.content || []).map(b => b.text || '').join('');
  seen.cloud.push({ system: o.system, text });
  if (cloudHang) return new Promise(() => {});        // Claude never answers
  return { text: cloudReply(text), usage: {} };
};

let db, NAME;
const paper = () => ['Q1. Define a deadlock.', `Q2. Explain how paging works, as ${NAME} asked in class.`, 'Q3. Fourier series of a square wave.'].join('\n');
const run = (active, { apiKey = null, orKey = null } = {}) => engine.mapCLOsToBlooms(paper(), 'ICE301', null, apiKey, active, null, orKey);

before(() => {
  ({ db } = h.freshDb());
  piiGuard.setDbSource(() => db);
  // a made-up student added to the seeded demo database (as pii-leak.test.js does), so the guard knows the name
  const cid = db.prepare("SELECT id FROM courses WHERE lower(code) = 'ice301'").get().id;
  h.src('modules/shadsync/shadsync-queries').saveStudent(db, { courseId: cid, name: 'Tahmina Rahman Ruma', studentId: '221-15-7731' });
  NAME = 'Tahmina Rahman Ruma';
  assert.ok(piiGuard.knownIdentifiers(db).some(i => i.value === NAME));
});
beforeEach(() => {
  for (const k of Object.keys(seen)) seen[k].length = 0;
  ollamaUp = false; cloudHang = false; cloudReply = () => LEAN(['C2', 'C3']);
  router.resetOllamaCheck(); engine.setPassLimitMs(12000); engine.setOnlineCheck(async () => true);
});
after(() => { engine.setOnlineCheck(null); engine.setPassLimitMs(12000); router.setActiveModel('claude-login'); });

describe('AI-ROUTE: the Bloom\'s model pass follows the chosen provider, the local model is the backup', () => {
  test('precondition: the rules rate the three questions high, medium and low', () => {
    assert.deepEqual(mapper.mapDeterministic(paper(), 'X', null).clo_mappings.map(m => m.confidence), ['high', 'medium', 'low']);
  });

  test('Claude chosen and online: one request with the medium and low questions; the student name is redacted', async () => {
    const r = await run('claude-login');
    assert.equal(seen.cloud.length, 1, 'one request for the whole pass');
    const sent = seen.cloud[0].text;
    assert.ok(sent.includes('paging') && sent.includes('Fourier') && !sent.includes('deadlock'));
    assert.ok(!sent.includes(NAME), 'the planted student name never leaves the computer');
    assert.match(sent, /\[STUDENT_\d+\]/);
    assert.equal(seen.ollama.length + seen.openrouter.length, 0);
    assert.equal(r.model_pass, 'done');
    assert.equal(r.model_pass_by, 'claude-login');
    const [q1, q2, q3] = r.clo_mappings;
    assert.equal(q1.bloom_level, 'C1');
    assert.deepEqual([q2.bloom_level, q2.needs_confirm, q2.model_agreed, q2.level_source], ['C2', false, true, 'rules'], 'agrees: stays, no longer in doubt');
    assert.deepEqual([q3.bloom_level, q3.needs_confirm, q3.level_source, q3.level_model, q3.suggested_level], ['C3', true, 'model', 'claude-login', null]);
  });

  test('a model that disagrees: its level is shown, the rules\' level is the suggestion, needs_confirm', async () => {
    cloudReply = () => LEAN(['C4', 'C3']);
    const q2 = (await run('claude-login')).clo_mappings[1];
    assert.deepEqual([q2.bloom_level, q2.suggested_level, q2.needs_confirm, q2.level_source, q2.level_model], ['C4', 'C2', true, 'model', 'claude-login']);
  });

  test('offline: no cloud request, no wait; the local model answers the low question', async () => {
    engine.setOnlineCheck(async () => false);
    ollamaUp = true;
    const r = await run('claude-login');
    assert.equal(seen.cloud.length, 0);
    assert.equal(seen.ollama.length, 1, 'low/flag only on the local model (BUG-BL9)');
    assert.ok(!JSON.stringify(seen.ollama).includes('paging'), 'the medium question is never sent to the local model');
    assert.equal(r.clo_mappings[1].bloom_level, 'C2');
    assert.notEqual(r.clo_mappings[1].level_source, 'model');
    assert.equal(r.model_pass, 'done');
    assert.match(r.model_pass_by, /^ollama\//);
    assert.match(r.model_pass_note, /offline/i);
    assert.equal(r.clo_mappings[2].bloom_level, 'C3');
  });

  test('offline and no local model: the rules\' answers stand and the result says why', async () => {
    engine.setOnlineCheck(async () => false);
    const r = await run('claude-login');
    assert.equal(seen.cloud.length + seen.ollama.length + seen.openrouter.length, 0);
    assert.equal(r.model_pass, 'no_model');
    assert.match(r.model_pass_note, /offline/i);
    assert.deepEqual(r.clo_mappings.map(m => m.bloom_level), ['C1', 'C2', null]);
  });

  test('Claude does not answer: the pass gives up at the time limit and the rules\' answers stand', async () => {
    cloudHang = true;
    engine.setPassLimitMs(300);
    const t0 = Date.now();
    const r = await run('claude-login');
    assert.ok(Date.now() - t0 < 2000, `waited ${Date.now() - t0} ms`);
    assert.equal(r.model_pass, 'timed_out');
    assert.deepEqual(r.clo_mappings.map(m => m.bloom_level), ['C1', 'C2', null]);
  });

  test('Claude times out and the local model is up: today\'s local behaviour, medium stays with the rules', async () => {
    cloudHang = true;
    engine.setPassLimitMs(300);
    ollamaUp = true;
    const r = await run('claude-login');
    assert.equal(seen.ollama.length, 1);
    assert.ok(!JSON.stringify(seen.ollama).includes('paging'), 'no medium question on the local model');
    assert.equal(r.clo_mappings[1].bloom_level, 'C2');
    assert.equal(r.clo_mappings[2].bloom_level, 'C3');
    assert.match(r.model_pass_note, /did not answer within/);
  });

  test('OpenRouter only when it is the chosen provider, whatever key is passed', async () => {
    await run('claude-login', { orKey: 'or-key' });
    assert.equal(seen.openrouter.length, 0); assert.equal(seen.cloud.length, 1);
    seen.cloud.length = 0;
    const g = await run('gpt4o', { orKey: 'or-key' });            // GPT-4o chosen, no key for it: fails, no OpenRouter
    assert.equal(seen.openrouter.length, 0); assert.equal(seen.cloud.length, 0);
    assert.equal(g.model_pass, 'failed');
    const o = await run('openrouter', { orKey: 'or-key' });
    assert.equal(seen.openrouter.length, 1); assert.equal(seen.cloud.length, 0);
    assert.ok(!seen.openrouter[0].includes(NAME), 'redacted for OpenRouter too');
    assert.equal(o.model_pass, 'done');
  });
});

describe('AI-ROUTE: the demo paper through the upload path with Claude chosen', () => {
  let out, dropper;
  const pdf = () => fs.readFileSync(path.join(out, 'ICE301_Midterm_Question_Paper.pdf'));
  before(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-route-demo-'));
    const made = spawnSync(process.execPath, [path.join(h.ROOT, 'scripts', 'make-demo-files.js'), '--out', out], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 120000 });
    assert.equal(made.status, 0, String(made.stderr || made.stdout).slice(0, 300));
    dropper = h.src('modules/blooms/document-dropper');
    router.setActiveModel('claude-login');
  });

  test('Claude agrees: C1, C2, C3 for the first three, none needs confirming; levels and confidences as rehearsed', async () => {
    cloudReply = () => LEAN(['C1', 'C2', 'C3']);
    const r = await dropper.ingestAndMap(pdf(), 'application/pdf', 'ICE301', db, () => {});
    assert.equal(seen.cloud.length, 1);
    assert.deepEqual(r.clo_mappings.map(m => m.bloom_level), ['C1', 'C2', 'C3', 'C4', 'C5']);
    assert.deepEqual(r.clo_mappings.map(m => m.confidence), ['medium', 'medium', 'medium', 'high', 'high']);
    assert.deepEqual(r.clo_mappings.slice(0, 3).map(m => [m.needs_confirm, m.model_agreed]), [[false, true], [false, true], [false, true]]);
  });

  test('Claude disagrees on question 2: that row shows both levels and asks to confirm', async () => {
    cloudReply = () => LEAN(['C1', 'C4', 'C3']);
    const r = await dropper.ingestAndMap(pdf(), 'application/pdf', 'ICE301', db, () => {});
    const q2 = r.clo_mappings[1];
    assert.deepEqual([q2.bloom_level, q2.suggested_level, q2.needs_confirm, q2.level_source, q2.level_model], ['C4', 'C2', true, 'model', 'claude-login']);
    assert.deepEqual([r.clo_mappings[0].needs_confirm, r.clo_mappings[2].needs_confirm], [false, false]);
  });
});

// AI-ROUTE-SWITCH (2026-12-25): the owner can keep the Bloom's check on rules and the local model (no question
// text to a cloud model), for one start of the app (FM_BLOOMS_CLOUD_PASS=0) or by the setting main.js reads.
describe('AI-ROUTE-SWITCH: the cloud pass can be switched off', () => {
  after(() => { engine.setCloudPassSwitch(null); delete process.env.FM_BLOOMS_CLOUD_PASS; });

  test('switched off by the setting: Claude chosen and online, yet nothing is sent; behaviour as before AI-ROUTE', async () => {
    engine.setCloudPassSwitch(() => false);
    ollamaUp = true;
    const r = await run('claude-login');
    assert.equal(seen.cloud.length, 0, 'no question text leaves the PC');
    assert.equal(seen.ollama.length, 1, 'the low-confidence question still goes to the local model');
    assert.equal(r.clo_mappings[1].bloom_level, 'C2');
    assert.notEqual(r.clo_mappings[1].level_source, 'model');
    assert.ok(String(r.model_pass_note || '').includes('switched off'), r.model_pass_note);
    engine.setCloudPassSwitch(() => true);
    await run('claude-login');
    assert.equal(seen.cloud.length, 1, 'on again: the pass runs');
  });

  test('switched off for one start by the environment variable; a switch that throws counts as on', async () => {
    engine.setCloudPassSwitch(null);
    process.env.FM_BLOOMS_CLOUD_PASS = '0';
    await run('claude-login');
    assert.equal(seen.cloud.length, 0);
    delete process.env.FM_BLOOMS_CLOUD_PASS;
    engine.setCloudPassSwitch(() => { throw new Error('settings table missing'); });
    await run('claude-login');
    assert.equal(seen.cloud.length, 1);
  });

  test('main.js reads the setting at every analysis', () => {
    const main = fs.readFileSync(path.join(h.ROOT, 'src', 'main', 'main.js'), 'utf8');
    assert.ok(main.includes("setCloudPassSwitch(() => {"));
    assert.ok(main.includes("WHERE key = 'blooms_cloud_pass'"));
  });
});
