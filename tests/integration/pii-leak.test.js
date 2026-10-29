'use strict';
// BUG-S2: no student name, student ID or enrollment number may appear in any
// request that leaves the machine. Every cloud SDK / HTTPS endpoint is mocked
// and records the exact request it would have sent; realistic prompts go
// through every cloud-bound path (chat, data-add, Bloom's, syllabus, email,
// Cortex rules, Cortex daily training, proactive engine) for every cloud
// provider. Local Ollama calls are allowed to carry real data.

const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

// ── Mock providers: record every outgoing request ───────────────────────────
const sent = [];            // { provider, body }
let replyFor = () => 'OK';  // (provider, bodyText) → reply text

function record(provider, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  sent.push({ provider, body });
  return replyFor(provider, body);
}

const mocks = {
  '@anthropic-ai/sdk': class { constructor() { this.messages = { create: async (p) => ({ content: [{ text: record('claude', p) }], usage: {} }) }; } },
  'openai': class { constructor() { this.chat = { completions: { create: async (p) => ({ choices: [{ message: { content: record('gpt4o', p) } }], usage: {} }) } }; } },
  '@google/generative-ai': {
    GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { startChat: (cfg) => ({ sendMessage: async (parts) => {
          const text = record('gemini', { ...cfg, parts });
          return { response: { text: () => text, usageMetadata: {} } };
        } }) };
      }
    },
  },
};
const prevLoad = Module._load;
Module._load = function (request) {
  if (mocks[request]) return mocks[request];
  return prevLoad.apply(this, arguments);
};

// OpenRouter goes over raw https; Ollama over http to localhost:11434
const https = require('https');
const http = require('http');
const realHttpsRequest = https.request;
https.request = function (opts, cb) {
  if (opts && opts.hostname === 'openrouter.ai') {
    const req = new EventEmitter();
    let body = '';
    req.write = (b) => { body += b; };
    req.end = () => setImmediate(() => {
      const text = record('openrouter', body);
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res);
      res.emit('data', JSON.stringify({ choices: [{ message: { content: text } }], usage: {} }));
      res.emit('end');
    });
    return req;
  }
  return realHttpsRequest.apply(this, arguments);
};
let ollamaUp = false;
const realHttpGet = http.get, realHttpRequest = http.request;
http.get = function (url, opts, cb) {
  if (String(url).includes('11434')) {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => { if (ollamaUp) { const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('end'); } else req.emit('error', new Error('ECONNREFUSED')); });
    return req;
  }
  return realHttpGet.apply(this, arguments);
};
http.request = function (opts, cb) {
  if (opts && opts.port === 11434) {
    const req = new EventEmitter(); let body = '';
    req.write = (b) => { body += b; }; req.destroy = () => {};
    req.end = () => setImmediate(() => {
      if (!ollamaUp) return req.emit('error', new Error('ECONNREFUSED'));
      const text = record('ollama', body);
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', JSON.stringify({ message: { content: text } })); res.emit('end');
    });
    return req;
  }
  return realHttpRequest.apply(this, arguments);
};

// ── Test data: realistic identifiers ─────────────────────────────────────────
const REAL = { name: 'Nusrat Jahan Mim', studentId: '221-15-4821', enrollmentNo: 'ENR-2022-0417' };
const NEW_STUDENT = 'Karim Hossain';          // not in the DB until data-add saves it
const CLOUD = ['claude', 'gpt4o', 'gemini', 'openrouter'];

let db, cid, forbidden, aiRouter, sc;

function leaks(providerFilter = (p) => p !== 'ollama') {
  const out = [];
  // Whole-word, case-insensitive: "Das" is a seed surname, "Dashboard" is not a leak
  const res = forbidden.map(v => [v, new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu')]);
  for (const r of sent.filter(r => providerFilter(r.provider))) {
    for (const [v, re] of res) if (re.test(r.body)) out.push(`${r.provider}: "${v}"`);
  }
  return out;
}

before(async () => {
  await h.bootMain();
  sc = h.src('modules/security/student-crypto');
  aiRouter = h.src('modules/ai/model-router');
  const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));
  db = new Database(path.join(h.tmpRoot, 'userData', 'facultymind.db'));
  cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
  h.src('modules/shadsync/shadsync-queries').saveStudent(db, { courseId: cid, ...REAL });
  for (const p of CLOUD) await h.invoke('keys:save', { service: p, key: `test-key-${p}` });
  // Every real identifier in the DB (seed students + the realistic one)
  forbidden = [...new Set(h.src('modules/security/pii-guard').knownIdentifiers(db).map(i => i.value)), NEW_STUDENT];
  assert.ok(forbidden.includes(REAL.name) && forbidden.includes(REAL.studentId) && forbidden.includes(REAL.enrollmentNo));
  assert.ok(forbidden.length > 30, `expected the seed names too, got ${forbidden.length}`);
});
after(() => { h.src('modules/security/auth').endSession(); db.close(); });

// Echo the placeholders back so the local restore is exercised too
function echoReplies(provider, body) {
  if (body.includes("classify the user's message into exactly one intent")) {
    const m = body.match(/add student [^"\\]*?to ICE301/);
    return JSON.stringify(m
      ? { intent: 'DATA_ADD', confidence: 0.9, entities: {}, raw_query: m[0] }
      : { intent: 'GENERAL_CHAT', confidence: 0.9, entities: {}, raw_query: 'chat' });
  }
  if (body.includes('rule|course|schedule|student|reminder')) {   // data-add prompt
    const name = (body.match(/add student (.*?) to ICE301/) || [null, '?'])[1];
    return JSON.stringify({ target: 'student', summary: 'add', fields: { name, course_code: 'ICE301' } });
  }
  return 'Noted: [STUDENT_1] ([SID_1]).';
}

describe('S2: nothing identifying leaves the machine on any cloud path', () => {
  for (const provider of CLOUD) {
    test(`${provider}: chat, data-add, Bloom's, syllabus, email, Cortex — no identifiers in any request`, async () => {
      sent.length = 0;
      ollamaUp = false;
      replyFor = echoReplies;
      aiRouter.setActiveModel(provider);
      const key = `test-key-${provider}`;
      const keystore = { getKey: async (s) => (s === provider ? key : null) };

      // Chat — first message (intent classifier → module router) and multi-turn with history
      await h.invoke('ai:send', { message: `How is ${REAL.name} (${REAL.studentId}) doing in ICE301?`, context: {} });
      const chat = await h.invoke('ai:send', { message: `And her enrollment ${REAL.enrollmentNo}?`, context: {},
        options: { history: [{ role: 'user', content: `Tell me about ${REAL.name}, ID ${REAL.studentId}` }, { role: 'assistant', content: `Rahman and ${REAL.name} are in ICE301.` }] } });
      assert.equal(chat.ok, true, chat.error);
      assert.match(chat.text, new RegExp(REAL.name), 'reply placeholders are restored locally');

      // Data-add: the new student's name is not in the DB yet
      await h.invoke('ai:send', { message: `add student ${NEW_STUDENT} to ICE301`, context: {} });

      // Bloom's (CLO text pasted from a paper that names a student)
      await h.src('modules/blooms/blooms-engine').mapCLOsToBlooms(
        `CLO1: Explain signal sampling. Feedback from student ${REAL.name} (${REAL.studentId}).`, 'ICE301', db, key, provider, null,
        provider === 'openrouter' ? key : null).catch(() => {});

      // Syllabus (OpenRouter route; Ollama is down)
      await h.src('modules/blooms/syllabus-mapper').analyzeSyllabus(
        Buffer.from(`Week 1: Sampling. Course rep: student ${REAL.name}, ID ${REAL.studentId}.\nWeek 2: Quantisation.`), 'text/plain', null, 'test-key-openrouter').catch(() => {});

      // Email classification
      await h.src('modules/email/email-classifier').classifyBatch(aiRouter, [{
        id: 'm1', from_name: REAL.name, from_email: 'nusrat@diu.edu.bd', subject: `Re-sit request ${REAL.studentId}`,
        body: `Dear sir, I am ${REAL.name}, ID ${REAL.studentId}, enrollment ${REAL.enrollmentNo}. Rahman and I missed the CT.` }], key, provider);

      // Cortex: rule parsing, daily training, proactive engine
      await h.src('modules/cortex/rules-engine').parseAndSaveRule(db, `Alert me whenever student ${REAL.name} misses class`, aiRouter, key, provider).catch(() => {});
      db.prepare("INSERT INTO activity_log (event_type, module, payload_json, session_date) VALUES ('query_sent', 'shadsync', ?, date('now'))")
        .run(JSON.stringify({ note: `Looked up ${REAL.name} ${REAL.studentId}` }));
      await h.src('modules/cortex/daily-trainer').runDailyTraining(db, aiRouter, key, provider).catch(() => {});
      await h.src('modules/ai/proactive-engine').triggerPeriodic(db, aiRouter, keystore).catch(() => {});

      const providers = new Set(sent.map(r => r.provider));
      assert.ok(providers.has(provider), `${provider} received no requests`);
      assert.ok(sent.length >= 6, `only ${sent.length} requests captured`);
      assert.deepEqual(leaks(), []);
    });
  }

  test('data-add still saves the real name locally (restored from the placeholder)', () => {
    const rows = db.prepare('SELECT name_enc FROM students WHERE course_id=?').all(cid);
    assert.ok(rows.some(r => sc.reveal(r.name_enc, null) === NEW_STUDENT), 'Karim Hossain should be stored (encrypted)');
  });

  test('decision is per call: the same request goes to Ollama unredacted, to the cloud redacted', async () => {
    sent.length = 0;
    replyFor = () => 'OK';
    const msg = `Summarise ${REAL.name} (${REAL.studentId})`;
    ollamaUp = true;
    await aiRouter.send(msg, {}, { model: 'claude', apiKey: 'test-key-claude', preferLocal: true, systemPrompt: 'x' });
    ollamaUp = false;
    aiRouter.setActiveModel('claude');  // force a fresh availability check below
    await new Promise(r => setTimeout(r, 0));
    await aiRouter.send(msg, {}, { model: 'claude', apiKey: 'test-key-claude', systemPrompt: 'x' });
    const local = sent.find(r => r.provider === 'ollama');
    const cloud = sent.find(r => r.provider === 'claude');
    assert.ok(local && local.body.includes(REAL.name), 'local call keeps the real name');
    assert.ok(cloud && !cloud.body.includes(REAL.name) && !cloud.body.includes(REAL.studentId), 'cloud call is redacted');
  });
});
