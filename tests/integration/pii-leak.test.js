'use strict';
// BUG-S2: no student name, student ID or enrollment number may appear in any
// request that reaches a cloud model. Every cloud SDK / HTTPS endpoint is
// mocked and records the exact request it would have sent.
//   1. Cloud-allowed paths (general chat, Bloom's, syllabus, Cortex, document
//      routing) are redacted, for every cloud provider.
//   2. Local-only paths (data-add, marks/attendance, email classification,
//      dropped rosters/marks sheets) never reach a cloud model: Ollama when it
//      runs, otherwise refused with a message to the user.
//   3. Fail closed: no DB, no key, or a redactor error blocks the cloud call.
//   4. Bangla-script, ALL-CAPS and first-name-only mentions are caught.
//   5. PRIV-ATTACH: a student file in the floating chat is read by the local model only.
//   6. PRIV-IMAGE: a picture goes to a cloud model only after a yes for that picture.
//   7. PRIV-AGGREGATES: a cloud-bound system prompt carries no grade statistics.
//   8. PRIV-PATTERNS: email addresses, phone numbers and roll numbers never reach a cloud model.

const h = require('../helpers/harness');
const { test, describe, before, after, beforeEach } = require('node:test');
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
const cloudSent = () => sent.filter(r => r.provider !== 'ollama');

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
const REAL    = { name: 'Nusrat Jahan Mim', studentId: '221-15-4821', enrollmentNo: 'ENR-2022-0417' };
const BANGLA  = { name: 'তানজিলা আক্তার', studentId: '221-15-4822' };
const CAPS    = { name: 'RAFIQUL ISLAM', studentId: '221-15-4823' };
const KARIM   = { name: 'Karim Hossain', studentId: '221-15-4824' };
const NEW_STUDENT = 'Tanvir Ahmed Rony';          // never in the DB
const SHEET_NAMES = ['Sadia Afrin Lima', 'Mehedi Hasan Shuvo', 'Fatema Tuz Zohra', 'Arif Mahmud'];  // dropped sheet, not in DB
const CLOUD = ['claude', 'gpt4o', 'gemini', 'openrouter'];

let db, cid, forbidden, aiRouter, sc, guard, router;

function wordRe(v) {
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu');
}
// Whole-word, case-insensitive: "Das" is a seed surname, "Dashboard" is not a leak
function leaks(values = forbidden) {
  const res = values.map(v => [v, wordRe(v)]);
  const out = [];
  for (const r of cloudSent()) for (const [v, re] of res) if (re.test(r.body)) out.push(`${r.provider}: "${v}"`);
  return out;
}

before(async () => {
  await h.bootMain();
  sc = h.src('modules/security/student-crypto');
  guard = h.src('modules/security/pii-guard');
  aiRouter = h.src('modules/ai/model-router');
  router = h.src('modules/ai/module-router');
  const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));
  db = new Database(path.join(h.tmpRoot, 'userData', 'facultymind.db'));
  cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
  const q = h.src('modules/shadsync/shadsync-queries');
  for (const s of [REAL, BANGLA, CAPS, KARIM]) q.saveStudent(db, { courseId: cid, ...s });
  for (const p of CLOUD) await h.invoke('keys:save', { service: p, key: `test-key-${p}` });
  forbidden = [...new Set(guard.knownIdentifiers(db).map(i => i.value)), NEW_STUDENT, ...SHEET_NAMES];
  assert.ok(forbidden.includes(REAL.name) && forbidden.includes(BANGLA.name) && forbidden.includes(CAPS.name));
});
after(() => { h.src('modules/security/auth').endSession(); db.close(); });
beforeEach(() => { sent.length = 0; replyFor = () => 'Noted: [STUDENT_1] ([SID_1]).'; ollamaUp = false; aiRouter.resetOllamaCheck(); });

// ── 1. Cloud-allowed paths are redacted ──────────────────────────────────────
describe('S2: cloud-allowed paths carry no identifiers', () => {
  for (const provider of CLOUD) {
    test(`${provider}: chat, Bloom's, syllabus, Cortex`, async () => {
      aiRouter.setActiveModel(provider);
      const key = `test-key-${provider}`;
      const keystore = { getKey: async (s) => (s === provider ? key : null) };

      // Multi-turn chat (goes straight to the model)
      const chat = await h.invoke('ai:send', { message: `And her enrollment ${REAL.enrollmentNo}? Also ${BANGLA.name} and ${CAPS.name}.`, context: {},
        options: { history: [{ role: 'user', content: `Tell me about ${REAL.name}, ID ${REAL.studentId}. How are Karim's marks?` },
                             { role: 'assistant', content: `Rahman and ${REAL.name} are in ICE301.` }] } });
      assert.equal(chat.ok, true, chat.error);
      assert.match(chat.text, new RegExp(REAL.name), 'reply placeholders are restored locally');

      const count = () => cloudSent().length;
      const made = {};
      made.chat = count();

      // Bloom's / CLO mapping. AI-ROUTE (2026-12-25): the model pass goes to the chosen cloud provider when the
      // PC is online (tests are offline unless they say otherwise), so the PC is online for this call.
      const blooms = h.src('modules/blooms/blooms-engine');
      blooms.setOnlineCheck(async () => true);
      await blooms.mapCLOsToBlooms(
        // no Bloom's verb, so the AI pass runs
        `CLO1: Signal sampling concepts and their relevance, with feedback from student ${REAL.name} (${REAL.studentId}).`, 'ICE301', db, key, provider, null,
        'test-key-openrouter').catch(() => {}).finally(() => blooms.setOnlineCheck(null));
      made.blooms = count() - made.chat;
      // Syllabus (Ollama is down). S12, 2026-12-25: a stored OpenRouter key used to take the course profile to
      // OpenRouter whatever provider the teacher had chosen. It now goes there only when OpenRouter IS the
      // chosen provider; with any other choice the profile is read by rules and nothing is sent.
      await h.src('modules/blooms/syllabus-mapper').analyzeSyllabus(
        Buffer.from(`Week 1: Sampling. Course rep: student ${REAL.name}, ID ${REAL.studentId}.\nWeek 2: Quantisation.`), 'text/plain', null, 'test-key-openrouter').catch(() => {});
      made.syllabus = count() - made.chat - made.blooms;
      if (provider !== 'openrouter') {
        assert.equal(made.syllabus, 0, `syllabus: a course profile went to a cloud model the teacher did not choose (${provider} active)`);
        delete made.syllabus;
      }
      // Cortex: rule parsing, daily training (needs >= 3 logged events), proactive engine (may be gated by quiet hours)
      let c0 = count();
      await h.src('modules/cortex/rules-engine').parseAndSaveRule(db, `Remind me before ICE301 if ${REAL.name} has a re-sit`, aiRouter, key, provider).catch(() => {});
      for (let i = 0; i < 3; i++) {
        db.prepare("INSERT INTO activity_log (event_type, module, payload_json, session_date) VALUES ('query_sent', 'shadsync', ?, date('now'))")
          .run(JSON.stringify({ note: `Looked up ${REAL.name} ${REAL.studentId}` }));
      }
      db.prepare("DELETE FROM settings WHERE key LIKE 'cortex_last_train%'").run();
      await h.src('modules/cortex/daily-trainer').runDailyTraining(db, aiRouter, key, provider).catch(() => {});
      await h.src('modules/ai/proactive-engine').triggerPeriodic(db, aiRouter, keystore).catch(() => {});
      made.cortex = count() - c0;

      assert.ok(cloudSent().some(r => r.provider === provider), `${provider} received no requests`);
      for (const [p, n] of Object.entries(made)) assert.ok(n >= 1, `${p}: no cloud request captured (${JSON.stringify(made)})`);
      assert.deepEqual(leaks(), []);
    });
  }
});

// ── 2. Local-only policy ─────────────────────────────────────────────────────
const MARKS_CSV = 'Student ID,Name,CT1,CT2,Mid\n' + SHEET_NAMES.map((n, i) => `221-15-90${10 + i},${n},${12 + i},${13 + i},${20 + i}`).join('\n');
const MARKS_TSV = 'Roll\tStudent Name\tAttendance\n' + SHEET_NAMES.map((n, i) => `${i + 1}\t${n}\t${80 + i}%`).join('\n');

describe('S2: student-data paths never reach a cloud model (cloud active)', () => {
  const route = (intent, raw) => router.route({ intent, raw_query: raw, entities: {} },
    { db, aiRouter, apiKey: 'test-key-claude', activeModel: 'claude' });

  test('Ollama down: data-add, marks, attendance, email, dropped sheets are refused, nothing sent', async () => {
    aiRouter.setActiveModel('claude');
    // "add student ..." is a clear command: the intent rules classify it without any model call, so the refusal
    // comes from the add-student handler's local-only check (data.action) instead of from the classifier (error code).
    // Either way: refused, with the "start Ollama" message, and nothing is sent anywhere.
    const r1 = await h.invoke('ai:send', { message: `add student ${NEW_STUDENT} to ICE301`, context: {} });
    assert.ok((r1.ok === false && r1.code === 'LOCAL_ONLY_UNAVAILABLE') || r1.data?.action === 'local_ai_required', `not refused: ${JSON.stringify(r1).slice(0, 200)}`);
    assert.match(r1.error || r1.text, /Start Ollama/);
    const r2 = await h.invoke('ai:send', { message: "What are Karim's CT1 marks and attendance?", context: {} });
    assert.equal(r2.code, 'LOCAL_ONLY_UNAVAILABLE');

    for (const [intent, raw] of [['DATA_ADD', `add student ${NEW_STUDENT} to ICE301`], ['SHADSYNC_QUERY', `show ${REAL.name}'s marks`],
                                 ['DATA_EDIT', `change ${REAL.name}'s attendance to 90%`], ['DATA_DELETE', `remove student ${REAL.name}`]]) {
      const r = await route(intent, raw);
      assert.equal(r.data?.action, 'local_ai_required', `${intent}: ${r.text}`);
    }

    await h.src('modules/email/email-classifier').classifyBatch(aiRouter, [{ id: 'm1', from_name: REAL.name, from_email: 'n@diu.edu.bd',
      subject: `Re-sit ${REAL.studentId}`, body: `I am ${REAL.name}.` }], 'test-key-claude', 'claude');

    for (const [buf, mime, file] of [[MARKS_CSV, 'text/csv', 'ICE301_marks.csv'], [MARKS_TSV, 'text/plain', 'attendance.txt'],
                                     [MARKS_CSV, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'marks.xlsx']]) {
      const r = await aiRouter.smartClassifyDocument(Buffer.from(buf), mime, file, db, null);
      assert.equal(r.code, 'LOCAL_ONLY_UNAVAILABLE', `${file}: ${r.error}`);
    }
    assert.deepEqual(cloudSent().map(r => r.provider), [], 'no cloud request at all');
  });

  test('Ollama up: the same tasks run locally; data-add saves the student', async () => {
    ollamaUp = true;
    aiRouter.setActiveModel('claude');
    replyFor = (provider, body) => {
      if (body.includes("classify the user's message into exactly one intent"))
        return JSON.stringify({ intent: 'DATA_ADD', confidence: 0.9, entities: {}, raw_query: `add student ${NEW_STUDENT} to ICE301` });
      if (body.includes('rule|course|schedule|student|reminder'))
        return JSON.stringify({ target: 'student', summary: 'add', fields: { name: NEW_STUDENT, course_code: 'ICE301' } });
      return JSON.stringify({ category: 'GENERAL', reason: 'marks sheet' });
    };
    const r = await h.invoke('ai:send', { message: `add student ${NEW_STUDENT} to ICE301`, context: {} });
    assert.equal(r.ok, true, r.error);
    const rows = db.prepare('SELECT name_enc FROM students WHERE course_id=?').all(cid);
    assert.ok(rows.some(x => sc.reveal(x.name_enc, null) === NEW_STUDENT), 'student saved (encrypted)');
    await aiRouter.smartClassifyDocument(Buffer.from(MARKS_CSV), 'text/csv', 'ICE301_marks.csv', db, null);
    await h.src('modules/email/email-classifier').classifyBatch(aiRouter, [{ id: 'm2', from_name: REAL.name, from_email: 'n@diu.edu.bd',
      subject: 's', body: `I am ${REAL.name}.` }], 'test-key-claude', 'claude');
    // data-add parse + dropped-sheet classification + email classification (the intent classification itself is a
    // deterministic rule for this command, so it no longer needs a model call)
    assert.ok(sent.filter(x => x.provider === 'ollama').length >= 3, 'tasks ran on Ollama');
    assert.deepEqual(cloudSent().map(x => x.provider), [], 'no cloud request at all');
  });

  test('decision is per call: preferLocal goes to Ollama unredacted, the plain cloud call is redacted', async () => {
    replyFor = () => 'OK';
    const msg = `Summarise ${REAL.name} (${REAL.studentId})`;
    ollamaUp = true;
    await aiRouter.send(msg, {}, { model: 'claude', apiKey: 'test-key-claude', preferLocal: true, systemPrompt: 'x' });
    await aiRouter.send(msg, {}, { model: 'claude', apiKey: 'test-key-claude', systemPrompt: 'x' });
    const local = sent.find(r => r.provider === 'ollama');
    const cloud = sent.find(r => r.provider === 'claude');
    assert.ok(local && local.body.includes(REAL.name), 'local call keeps the real name');
    assert.ok(cloud && !cloud.body.includes(REAL.name) && !cloud.body.includes(REAL.studentId), 'cloud call is redacted');
  });
});

// ── 3. Fail closed ───────────────────────────────────────────────────────────
describe('S2: fail closed — no redaction, no cloud call', () => {
  const call = () => aiRouter.send(`Summarise ${REAL.name}`, {}, { model: 'claude', apiKey: 'test-key-claude', systemPrompt: 'x' });

  test('student DB not available → blocked with a clear error', async () => {
    guard.setDbSource(() => null);
    try { await assert.rejects(call(), (e) => e.code === 'PII_GUARD_BLOCKED' && /Nothing was sent/.test(e.message)); }
    finally { guard.setDbSource(() => db); }
    assert.equal(cloudSent().length, 0);
  });

  test('student data key not loaded (names can\'t be decrypted) → blocked', async () => {
    sc.useKey(null);
    try { await assert.rejects(call(), (e) => e.code === 'PII_GUARD_BLOCKED' && /key not loaded/.test(e.message)); }
    finally { sc.useKey(h.TEST_STUDENT_KEY); }
    assert.equal(cloudSent().length, 0);
  });

  test('redactor throws → blocked', async () => {
    const orig = guard.createRedactor;
    guard.createRedactor = () => ({ redact: () => { throw new Error('boom'); }, restore: (t) => t, size: 0 });
    try { await assert.rejects(call(), (e) => e.code === 'PII_GUARD_BLOCKED' && /boom/.test(e.message)); }
    finally { guard.createRedactor = orig; }
    assert.equal(cloudSent().length, 0);
  });

  test('chat shows the block to the user instead of a fallback', async () => {
    aiRouter.setActiveModel('claude');
    guard.setDbSource(() => null);
    try {
      const r = await h.invoke('ai:send', { message: 'Plan my week', context: {}, options: { history: [{ role: 'user', content: 'hi' }] } });
      assert.equal(r.ok, false); assert.equal(r.code, 'PII_GUARD_BLOCKED');
    } finally { guard.setDbSource(() => db); }
    assert.equal(cloudSent().length, 0);
  });
});

// ── 5. PRIV-ATTACH: a student file dropped in the floating chat ──────────────
// The message exactly as floating-chat.js builds it for a text/CSV attachment (shell audit, probe-attach.js):
// students not yet in the DB, DIU IDs and a 16-digit roll number.
const ATTACH_CSV = 'Roll,Name,CT1,Mid\n221-15-4567,Rahim Uddin,12,20\n221-15-4568,Karima Akter,9,15\n0242310005101234,Tanvir Hasan,7,11';
const attachMessage = (name, content, text) => `I've attached a file: "${name}"\n\nContent:\n${content.slice(0, 6000)}\n\n${text || 'Please summarise and analyse this file.'}`;
const FILE_VALUES = ['Rahim Uddin', 'Karima', 'Tanvir Hasan', '0242310005101234', '221-15-4567', '221-15-4568'];

describe('PRIV-ATTACH: a student file is answered by the local model only', () => {
  const csvTurn = attachMessage('ICE415_marks.csv', ATTACH_CSV);
  const csvOpts = (history) => ({ history, attachment: { name: 'ICE415_marks.csv', mime: 'text/csv' } });
  const sentences = (s) => String(s).split(/(?<=[.!?])\s+/).filter(Boolean).length;

  test('Ollama down: refused in one plain sentence, nothing sent anywhere (every cloud provider)', async () => {
    for (const provider of CLOUD) {
      aiRouter.setActiveModel(provider);
      const r = await h.invoke('ai:send', { message: csvTurn, context: {}, options: csvOpts([]) });
      assert.equal(r.ok, false, provider);
      assert.equal(r.code, 'LOCAL_ONLY_UNAVAILABLE');
      assert.equal(sentences(r.error), 1, `one sentence: ${r.error}`);
      assert.match(r.error, /Ollama/);
    }
    assert.deepEqual(sent.map(x => x.provider), [], 'nothing sent anywhere');
  });

  test('Ollama up: only the local stub reads it (first message or mid-chat); the next cloud message carries none of it', async () => {
    aiRouter.setActiveModel('claude');
    ollamaUp = true;
    replyFor = (provider) => (provider === 'ollama' ? 'Tanvir Hasan has the lowest CT1 (7).' : 'OK');
    const first = await h.invoke('ai:send', { message: csvTurn, context: {}, options: csvOpts([]) });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.keepLocal, 'student');
    const mid = await h.invoke('ai:send', { message: csvTurn, context: {}, options: csvOpts([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }]) });
    assert.equal(mid.ok, true, mid.error);
    assert.ok(sent.some(x => x.provider === 'ollama' && x.body.includes('Rahim Uddin')), 'the local model read the file');
    assert.deepEqual(cloudSent().map(x => x.provider), [], 'no cloud request');

    // the renderer keeps the file and the local answer in its history (no flag); Ollama stops; the next message goes to the cloud
    ollamaUp = false; aiRouter.resetOllamaCheck();
    const history = [{ role: 'user', content: csvTurn }, { role: 'assistant', content: first.text }];
    const next = await h.invoke('ai:send', { message: 'Thanks. Now plan my week.', context: {}, options: { history } });
    assert.equal(next.ok, true, next.error);
    assert.equal(cloudSent().length, 1);
    assert.deepEqual(leaks(FILE_VALUES), []);
    assert.match(cloudSent()[0].body, /A file with student records was shared here/);
  });

  test('mid-chat: a spreadsheet named only, a PDF holding a DIU ID or a roll number, a pasted roster: local only', async () => {
    aiRouter.setActiveModel('claude');
    const history = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }];   // mid-chat: no classifier step
    const turns = [
      [attachMessage('marks.xlsx', '', 'which ones are below 40?'), { attachment: { name: 'marks.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } }],
      [attachMessage('letter.pdf', 'To the Head: 221-15-4567 asks for a retake.', 'summarise'), {}],
      [attachMessage('notice.pdf', 'Roll: 0242310005101234 must see the exam office.', 'summarise'), {}],
      [`Here they are:\nName,ID,Mid\n${SHEET_NAMES[0]},221-15-9010,20\n${SHEET_NAMES[1]},221-15-9011,22`, {}],
    ];
    for (const [message, options] of turns) {
      const r = await h.invoke('ai:send', { message, context: {}, options: { ...options, history } });
      assert.equal(r.code, 'LOCAL_ONLY_UNAVAILABLE', message.slice(0, 60));
    }
    assert.deepEqual(sent.map(x => x.provider), []);
  });

  test('an ordinary file (lecture notes) still goes to the cloud model, redacted as before', async () => {
    aiRouter.setActiveModel('claude');
    const r = await h.invoke('ai:send', { message: attachMessage('week1-notes.txt', 'Week 1: Sampling theorem. The Nyquist rate is twice the bandwidth.'), context: {}, options: { history: [] } });
    assert.equal(r.ok, true, r.error);
    assert.ok(cloudSent().length >= 1, 'answered by the cloud model');
  });
});

// ── 6. PRIV-IMAGE: a picture in the floating chat ────────────────────────────
const PIC_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PIC_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mNk+M9QzwAEjDAGNzYAFw0B/6V0VJYAAAAASUVORK5CYII=';
const PIC_C = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AP//Z';
const b64of = (p) => p.slice(p.indexOf(',') + 1);
const pictureTurn = (imageBase64, history = []) => h.invoke('ai:send', { message: 'Describe everything you can see in this image in detail.', context: {}, options: { imageBase64, history } });

describe('PRIV-IMAGE: a picture goes to a cloud model only after a yes for that picture', () => {
  // Ollama's model list (GET /api/tags) as this test wants it; the stubs above answer everything else
  let tags = null;
  let stubGet;
  before(() => {
    stubGet = http.get;
    http.get = function (url, opts, cb) {
      if (tags && ollamaUp && String(url).includes('11434/api/tags')) {
        const req = new EventEmitter(); req.destroy = () => {};
        setImmediate(() => { const res = new EventEmitter(); res.statusCode = 200; res.resume = () => {}; (cb || opts)(res); res.emit('data', JSON.stringify({ models: tags.map(name => ({ name })) })); res.emit('end'); });
        return req;
      }
      return stubGet.apply(this, arguments);
    };
  });
  after(() => { http.get = stubGet; });
  beforeEach(() => { tags = null; h.messageBoxes.length = 0; h.dialogQueue.message.length = 0; });

  test('cloud active: a native question first (provider named, warning); a no is kept for that picture only; a yes sends it', async () => {
    aiRouter.setActiveModel('claude');
    h.dialogQueue.message.push({ response: 1 });                       // "Don't send"
    const no = await pictureTurn(PIC_A);
    assert.equal(no.ok, false);
    assert.match(no.error, /not sent/i);
    assert.equal(h.messageBoxes.length, 1, 'asked once');
    const q = h.messageBoxes[0];
    assert.equal(q.type, 'question');
    assert.match(q.message, /Send this picture to Claude/);
    assert.match(q.detail, /student names/);
    assert.match(q.detail, /marks/);
    assert.equal(q.buttons[q.cancelId], "Don't send", 'closing the question is a no');
    assert.equal(cloudSent().length, 0, 'nothing sent without a yes');

    const again = await pictureTurn(PIC_A);                             // the same picture: the no is remembered
    assert.equal(again.ok, false);
    assert.equal(h.messageBoxes.length, 1, 'not asked again');
    assert.equal(cloudSent().length, 0);

    // the refused picture still in the renderer's history: a later message goes without it
    const later = await h.invoke('ai:send', { message: 'Plan my week', context: {}, options: { history: [
      { role: 'user', content: 'Describe everything you can see in this image in detail.', imageBase64: PIC_A }, { role: 'assistant', content: 'OK' }] } });
    assert.equal(later.ok, true, later.error);
    assert.equal(cloudSent().length, 1);
    assert.ok(!cloudSent()[0].body.includes(b64of(PIC_A)), 'the refused picture is left out of the history');

    h.dialogQueue.message.push({ response: 0 });                       // a different picture: asked, "Send"
    const yes = await pictureTurn(PIC_B);
    assert.equal(yes.ok, true, yes.error);
    assert.equal(h.messageBoxes.length, 2, 'a new picture is asked about');
    assert.ok(cloudSent().some(x => x.body.includes(b64of(PIC_B))), 'sent after the yes');
    assert.ok(!cloudSent().some(x => x.body.includes(b64of(PIC_A))), 'the refused one never went');
  });

  test('the question names each cloud provider; with no answer (closed) nothing is sent', async () => {
    const names = { gpt4o: /GPT-4o/, gemini: /Gemini/, openrouter: /OpenRouter/ };
    for (const [provider, re] of Object.entries(names)) {
      aiRouter.setActiveModel(provider);
      const r = await pictureTurn(PIC_C);                               // nothing queued: the cancel button
      assert.equal(r.ok, false, provider);
      assert.match(h.messageBoxes[h.messageBoxes.length - 1].message, re);
    }
    assert.equal(h.messageBoxes.length, 3);
    assert.equal(cloudSent().length, 0);
  });

  test('a local vision model is installed: it reads the picture, nothing is asked, nothing goes to the cloud', async () => {
    aiRouter.setActiveModel('claude');
    ollamaUp = true;
    tags = ['qwen2.5:3b-instruct', 'qwen3-vl:4b-instruct'];
    replyFor = (provider) => (provider === 'ollama' ? 'A marks sheet with three rows.' : 'OK');
    const r = await pictureTurn(PIC_A);
    assert.equal(r.ok, true, r.error);
    assert.equal(h.messageBoxes.length, 0, 'nothing asked');
    assert.equal(cloudSent().length, 0, 'nothing sent to the cloud');
    const req = JSON.parse(sent.find(x => x.provider === 'ollama').body);
    assert.equal(req.model, 'qwen3-vl:4b-instruct');
    assert.deepEqual(req.messages[req.messages.length - 1].images, [b64of(PIC_A)]);
    // its description stays local too
    ollamaUp = false; aiRouter.resetOllamaCheck();
    const next = await h.invoke('ai:send', { message: 'Plan my week', context: {}, options: { history: [
      { role: 'user', content: 'Describe everything you can see in this image in detail.', imageBase64: PIC_A }, { role: 'assistant', content: r.text }] } });
    assert.equal(next.ok, true, next.error);
    assert.ok(!cloudSent()[0].body.includes('A marks sheet with three rows') && !cloudSent()[0].body.includes(b64of(PIC_A)));
  });

  test('Local AI chosen and no vision model: one plain sentence, nothing asked or sent', async () => {
    aiRouter.setActiveModel('ollama');
    ollamaUp = true;
    tags = ['qwen2.5:3b-instruct'];
    try {
      const r = await pictureTurn(PIC_A);
      assert.equal(r.ok, false);
      assert.equal(r.code, 'NO_LOCAL_VISION');
      assert.equal(h.messageBoxes.length, 0);
      assert.equal(sent.length, 0);
    } finally { aiRouter.setActiveModel('claude'); }
  });

  test('fail closed in sendCloud: a picture without the yes token is refused for every cloud provider', async () => {
    for (const provider of CLOUD) {
      await assert.rejects(aiRouter.send('What is in this picture?', {}, { model: provider, apiKey: `test-key-${provider}`, systemPrompt: 'x', imageBase64: PIC_A }),
        (e) => e.code === 'PICTURE_CONSENT_REQUIRED', provider);
      await assert.rejects(aiRouter.send('What is in this picture?', {}, { model: provider, apiKey: `test-key-${provider}`, systemPrompt: 'x', imageBase64: PIC_A,
        imageConsent: true, [guard.IMAGE_CONSENT]: () => false }), (e) => e.code === 'PICTURE_CONSENT_REQUIRED', `${provider}: a no stays a no`);
    }
    assert.equal(cloudSent().length, 0);
  });
});

// ── 7. PRIV-AGGREGATES: grade statistics in the chat system prompt ───────────
describe('PRIV-AGGREGATES: a cloud-bound system prompt carries no grade statistics; the local one keeps them', () => {
  const chatTurn = () => h.invoke('ai:send', { message: 'Plan my week', context: {}, options: { history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }] } });
  const STATS = [/Students with marks: \d/, /Class average: [\d.]+/, /Passing \(≥40\): \d/, /Failing \(<40\): \d/, /Grade distribution: [A-F]/];
  before(() => {
    // portal marks for three students (a fresh DB fills diu_marks only at the next start)
    const ids = db.prepare('SELECT id FROM students WHERE course_id=? LIMIT 3').all(cid).map(r => r.id);
    const ins = db.prepare(`INSERT OR REPLACE INTO diu_marks (student_id, course_id, attendance, ct1, ct2, ct3, presentation, assignment, midterm, final_exam)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    ins.run(ids[0], cid, 7, 15, 15, 15, 8, 5, 25, 35);   // 95
    ins.run(ids[1], cid, 2, 3, 3, 3, 1, 1, 5, 10);       // 22
    ins.run(ids[2], cid, 5, 10, 10, 10, 5, 3, 15, 22);   // 60
  });

  test('every cloud provider gets the chat prompt without class average, pass/fail counts, grade distribution or students with marks', async () => {
    assert.ok(db.prepare('SELECT COUNT(*) n FROM diu_marks').get().n > 0, 'portal marks present');
    for (const provider of CLOUD) {
      aiRouter.setActiveModel(provider);
      sent.length = 0;
      const r = await chatTurn();
      assert.equal(r.ok, true, r.error);
      const body = cloudSent().map(x => x.body).join('\n');
      assert.match(body, /LIVE CONTEXT/, `${provider}: the chat system prompt was sent`);
      assert.match(body, /QUICK FACTS/, `${provider}: the live facts were built`);
      for (const re of STATS) assert.ok(!re.test(body), `${provider}: ${re} in the cloud prompt`);
      assert.match(body, /Grade figures from the DIU Teachers Portal stay on this computer/, `${provider}: told where the figures are`);
    }
  });

  test('the local model still gets them', async () => {
    ollamaUp = true;
    aiRouter.setActiveModel('ollama');
    try {
      const r = await chatTurn();
      assert.equal(r.ok, true, r.error);
      const body = sent.filter(x => x.provider === 'ollama').map(x => x.body).join('\n');
      assert.match(body, /LIVE CONTEXT/);
      for (const re of STATS) assert.match(body, re);
    } finally { aiRouter.setActiveModel('claude'); }
  });
});

// ── 8. PRIV-PATTERNS: through ai:send, for every cloud provider ──────────────
describe('PRIV-PATTERNS: addresses, phone numbers and roll numbers are placeholders in every cloud request', () => {
  const SHAPES = ['rahim.uddin.cse@gmail.com', '01712-345678', '0242310005101234', '+44 20 7946 0958', 'tanvir@s.diu.edu.bd'];
  test('typed message and history: none reaches the cloud; the reply gets them back; marks and dates stay', async () => {
    for (const provider of CLOUD) {
      aiRouter.setActiveModel(provider);
      sent.length = 0;
      replyFor = () => 'Write to [EMAIL_1] and [EMAIL_2], call [PHONE_1] or [PHONE_2], about roll [ROLL_1].';
      const r = await h.invoke('ai:send', { message: 'Noted his details: rahim.uddin.cse@gmail.com, 01712-345678, roll 0242310005101234. Mid 22/25 on 25.12.2026 at 10:30. What should I say?',
        context: {}, options: { history: [{ role: 'user', content: 'The office is +44 20 7946 0958; my TA is tanvir@s.diu.edu.bd.' }, { role: 'assistant', content: 'OK' }] } });
      assert.equal(r.ok, true, r.error);
      assert.deepEqual(leaks(SHAPES), [], provider);
      const body = cloudSent().map(x => x.body).join('\n');
      assert.match(body, /\[EMAIL_\d\]/); assert.match(body, /\[PHONE_\d\]/); assert.match(body, /\[ROLL_1\]/);
      assert.match(body, /Mid 22\/25 on 25\.12\.2026 at 10:30/, `${provider}: ordinary numbers survive`);
      for (const v of SHAPES) assert.ok(r.text.includes(v), `${provider}: ${v} put back in the reply: ${r.text}`);
    }
  });
});
