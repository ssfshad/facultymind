'use strict';
// DASH-SHIELD (2026-12-25): DASH's cloud calls carry no student names or IDs, and a screenshot whose text
// names a student or reads like a roster goes to no cloud model. Students are seeded in a temp database the
// way pii-leak.test.js does it (made-up names) and pii-guard reads them from there. Claude is a fake
// ai.complete that records exactly what it was given; Ollama is faked at global.fetch, Gemini at its SDK.
const h = require('../helpers/harness');
const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

// The cloud SDKs DASH's own-key providers use (llm.js): record every request and answer in small pieces.
const geminiSent = [], anthropicSent = [];
let geminiReply = () => 'gemini answer', anthropicReply = 'anthropic answer';
const prevLoad = Module._load;
Module._load = function (request) {
  if (request === '@google/genai') {
    return { GoogleGenAI: class { constructor() { this.models = {
      generateContent: async (req) => { geminiSent.push(req); return { text: geminiReply(req) }; },
      generateContentStream: async (req) => { geminiSent.push(req); const t = geminiReply(req); return (async function* () { for (const x of chop(t)) yield { text: x }; })(); },
    }; } } };
  }
  if (request === '@anthropic-ai/sdk') {
    return class { constructor() { this.messages = { create: async (req) => { anthropicSent.push(req); return (async function* () { for (const x of chop(anthropicReply)) yield { type: 'content_block_delta', delta: { type: 'text_delta', text: x } }; })(); } }; } };
  }
  return prevLoad.apply(this, arguments);
};

const ROOT = h.ROOT;
const SRC = path.join(ROOT, 'src', 'dash2', 'companion', 'src');
const host = h.src('main/dash2-host');
const llmMod = require(path.join(SRC, 'llm'));
const realLocalModel = require(path.join(SRC, 'local-model'));
const { plainAskError } = require(path.join(SRC, 'ask-error'));
const { buildPointRequest, SYSTEM: GUIDE_SYSTEM } = require(path.join(SRC, 'guide', 'pointing'));
const { userTurn } = require(path.join(SRC, 'hands', 'prompt'));
const { IMAGE_LINE, UNCHECKED_LINE } = h.src('main/dash2-shield');

const FM_MODEL = 'qwen2.5:3b-instruct';
const VISION = 'qwen3-vl:4b-instruct';
const IMG = 'data:image/png;base64,iVBORw0KGgo=';
const REAL = { name: 'Nusrat Jahan Mim', studentId: '221-15-4821', enrollmentNo: 'ENR-2022-0417' };
const KARIM = { name: 'Karim Hossain', studentId: '221-15-4824' };
const NAMES = [REAL.name, REAL.studentId, REAL.enrollmentNo, KARIM.name, KARIM.studentId, 'Nusrat', 'Karim', 'Hossain'];

// Pieces of 1 to 5 characters: every placeholder in a reply is split somewhere.
function chop(t) { const out = []; const sizes = [3, 1, 5, 2, 4]; for (let i = 0, k = 0; i < t.length; k++) { const n = sizes[k % sizes.length]; out.push(t.slice(i, i + n)); i += n; } return out; }
// Whole word, case-insensitive (pii-leak.test.js).
function wordRe(v) { return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu'); }
function leaks(text) { return NAMES.filter((v) => wordRe(v).test(String(text || ''))); }

let db, guard, sc, tmp, chats, realFetch;
before(() => {
  ({ db } = h.freshDb());
  guard = h.src('modules/security/pii-guard');
  sc = h.src('modules/security/student-crypto');
  const cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
  const q = h.src('modules/shadsync/shadsync-queries');
  for (const s of [REAL, KARIM]) q.saveStudent(db, { courseId: cid, ...s });
  guard.setDbSource(() => db);
  const known = guard.knownIdentifiers().map((i) => i.value);
  assert.ok(known.includes(REAL.name) && known.includes(KARIM.studentId), 'students are seeded (encrypted) and readable');
});
after(() => { guard.setDbSource(null); db.close(); });
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-dash-shield-'));
  chats = []; geminiSent.length = 0; anthropicSent.length = 0; geminiReply = () => 'gemini answer'; anthropicReply = 'anthropic answer';
  realFetch = global.fetch;
  // Ollama's /api/chat: which model, whether an image rode along, and the exact messages.
  global.fetch = async (url, init) => {
    const body = JSON.parse((init && init.body) || '{}');
    chats.push({ model: body.model, images: (body.messages || []).some((m) => Array.isArray(m.images) && m.images.length), text: (body.messages || []).map((m) => m.content).join('\n') });
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'local answer' } }) + '\n')); c.close(); } });
    return { ok: true, body: stream, text: async () => '' };
  };
});
afterEach(() => {
  global.fetch = realFetch;
  llmMod.setSourceTracker(null); llmMod.setLocalModels(null); llmMod.setShield(null);
  guard.setDbSource(() => db);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* temp */ }
});

function fakeOllama(models) {
  return { ...realLocalModel, state: async () => ({ running: true, installed: true, models: models.slice() }), start: async () => true, warm: async () => true,
    pulledOnDisk: () => false, stopStarted: () => null, pull: async () => { throw new Error('tests never download'); }, install: async () => { throw new Error('tests never install'); } };
}
// Claude (login or key): records the prompt and options it got, streams its reply through onDelta.
function fakeClaude({ cli = true, error = null, reply = () => 'claude answer' } = {}) {
  const calls = [];
  return { calls, status: async () => ({ cli, apiKey: false }), signedOutResting: () => false,
    complete: async (p, o) => {
      calls.push({ p, o: { ...o }, ref: o });
      if (error) return { error };
      const text = reply(p, o || {});
      if (o && typeof o.onDelta === 'function') for (const x of chop(text)) o.onDelta(x);
      return { text };
    } };
}
function sources({ claude = fakeClaude(), models = [], settings = {}, withGuard = guard } = {}) {
  const store = { getSettings: () => ({ apiKeys: {}, models: {}, ...settings }), setSettings: () => {} };
  const asks = { n: 0 };
  const s = host._test.aiSources({ dataRoot: tmp, store, ai: claude, guard: withGuard, localModel: fakeOllama(models), appLocalModel: () => FM_MODEL,
    askVision: async () => { asks.n++; return false; }, installVision: async () => {} });
  return { s, claude, asks };
}
// A guide step as DASH builds it: the ask, the front window, the controls Windows reports.
const guidePrompt = (controls, title = 'Book1 - Excel') => buildPointRequest({ task: 'where do I save this', history: [], window: { title, process: 'EXCEL.EXE' },
  elements: controls.map((name, i) => ({ id: i + 1, type: i % 2 ? 'Button' : 'Edit', name, box: [0.1, 0.1 + i * 0.02, 0.05, 0.02] })) }).text;
const ORDINARY = ['File', 'Home', 'Insert', 'Formula Bar', 'Save', 'Sheet1', 'Close'];

describe('DASH-SHIELD: what goes to Claude', () => {
  test('(a) a prompt and system prompt naming a student and a DIU ID reach Claude as placeholders; the reply comes back with the real name', async () => {
    const claude = fakeClaude({ reply: (p) => 'Noted: ' + p.match(/^How is (\[STUDENT_\d+\])/)[1] + ' is doing fine.' });
    const { s } = sources({ claude });
    await s.refreshAiReady();
    const r = await s.completeWithFallback(`How is ${REAL.name} (${REAL.studentId}, ${REAL.enrollmentNo}) doing? And Karim's marks?`, { system: `You help a teacher. ${KARIM.name} is the class rep.` });
    assert.equal(claude.calls.length, 1);
    const { p, o } = claude.calls[0];
    assert.deepEqual(leaks(p), [], 'prompt: ' + p);
    assert.deepEqual(leaks(o.system), [], 'system: ' + o.system);
    assert.match(p, /\[STUDENT_\d+\] \(\[SID_\d+\], \[ENR_\d+\]\)/);
    assert.match(o.system, /\[STUDENT_\d+\] is the class rep/);
    assert.equal(r.text, `Noted: ${REAL.name} is doing fine.`);
  });

  test('(a) one redactor per request: the same student is the same placeholder in the system prompt and the prompt', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    await s.completeWithFallback(`Write to ${KARIM.name}.`, { system: `${KARIM.name} asked for an extension.` });
    const { p, o } = claude.calls[0];
    const tok = o.system.match(/\[STUDENT_\d+\]/)[0];
    assert.equal(p, `Write to ${tok}.`);
  });

  test('(b) a reply streamed in pieces that split placeholders is restored; nothing lost, nothing doubled', async () => {
    const claude = fakeClaude({ reply: (p) => { const n = p.match(/\[STUDENT_\d+\]/)[0]; const i = p.match(/\[SID_\d+\]/)[0]; return `Noted: ${n} (${i}), and ${n} again. [Done] [S`; } });
    const { s } = sources({ claude });
    await s.refreshAiReady();
    const got = [];
    const r = await s.completeWithFallback(`Summarise ${REAL.name}, ${REAL.studentId}.`, { onDelta: (d) => got.push(d) });
    const want = `Noted: ${REAL.name} (${REAL.studentId}), and ${REAL.name} again. [Done] [S`;
    assert.equal(got.join(''), want, 'the streamed pieces add up to the restored reply');
    assert.equal(r.text, want);
    assert.ok(got.length > 5, 'pieces go out as they come, not as one block at the end');
    assert.doesNotMatch(got.join('|'), /STUDENT|SID_|DENT_|ID_\d/, 'no placeholder or piece of one reaches the caller');
  });

  test('(b) nothing to redact: Claude gets the very same options object and the caller\'s own onDelta', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    const onDelta = () => {};
    const o = { system: 'You are a guide.', onDelta };
    await s.completeWithFallback('where is the save button?', o);
    assert.equal(claude.calls[0].ref, o);
    assert.equal(claude.calls[0].o.onDelta, onDelta);
  });

  test('a warm Claude spare holds the system prompt exactly as the ask sends it', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    const system = `Saved fact: ${KARIM.name} is the class rep.`;
    const warm = s.warmOptions({ model: 'm', system });
    await s.completeWithFallback(`Ask ${REAL.name} to see me.`, { system });
    assert.deepEqual(leaks(warm.system), []);
    assert.equal(warm.system, claude.calls[0].o.system);
  });
});

describe('DASH-SHIELD: screenshots', () => {
  test('(c) a screenshot whose controls name a student reaches no cloud model; with no local vision model, the shield line (no download offer)', async () => {
    const { s, claude, asks } = sources({ models: [FM_MODEL] });
    await s.refreshAiReady();
    const r = await s.completeWithFallback(guidePrompt(['Save', `Edit ${KARIM.name}`]), { image: IMG, system: GUIDE_SYSTEM });
    assert.equal(claude.calls.length, 0);
    assert.deepEqual(r, { error: 'student_shield', detail: IMAGE_LINE });
    assert.equal(chats.length, 0);
    assert.equal(asks.n, 0);
    assert.equal(plainAskError('claude (desktop)', new Error(r.error + ': ' + r.detail)), IMAGE_LINE);
  });

  test('(c) with a local vision model, it answers on this PC; Gemini (a key is set) never sees the screenshot', async () => {
    const settings = { apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK' }, models: { gemini: { fast: 'gemini-x', smart: 'gemini-x' } } };
    const { s, claude, asks } = sources({ models: [FM_MODEL, VISION], settings });
    await s.refreshAiReady();
    const r = await s.completeWithFallback(guidePrompt(ORDINARY, `${REAL.studentId} result - Chrome`), { image: IMG });
    assert.equal(r.text, 'local answer');
    assert.equal(r.via, 'local');
    assert.deepEqual(chats.map((c) => [c.model, c.images]), [[VISION, true]]);
    assert.equal(claude.calls.length, 0);
    assert.equal(geminiSent.length, 0);
    assert.equal(asks.n, 0);
  });

  test('(c) a screenshot sent with a roster (a file Hands read) is held; a solve screenshot named by file path too', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    const roster = userTurn({ goal: 'summarise the file', request: 'summarise the file', window: { title: 'Notepad', process: 'notepad.exe' }, elements: [],
      history: [{ prose: 'Read the file', results: [{ action: 'read_file', report: 'Roll,Name,CT1\n1,Sadia Afrin,12\n2,Mehedi Shuvo,14\n3,Arif Mahmud,11' }] }] });
    assert.equal((await s.completeWithFallback(roster, { image: IMG })).error, 'student_shield');
    const file = path.join(tmp, 'solve.jpg');
    fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    assert.equal((await s.completeWithFallback(`Marks of ${REAL.studentId}: read the image file at ${file}`, { imagePath: file })).error, 'student_shield');
    assert.equal(claude.calls.length, 0);
  });

  test('(d) a screenshot with clean text goes to Claude untouched (a guide step and a Hands step as DASH builds them)', async () => {
    const claude = fakeClaude({ reply: () => 'Click Save.' });
    const { s } = sources({ claude });
    await s.refreshAiReady();
    const steps = [guidePrompt(ORDINARY), userTurn({ goal: 'send the report', request: 'send the report', window: { title: 'Inbox - Gmail', process: 'chrome.exe' },
      elements: ORDINARY.map((name, i) => ({ id: i + 1, type: 'Button', name, box: [0.1, 0.1, 0.05, 0.02] })), history: [{ prose: 'Opened Gmail', results: [{ action: 'click', report: 'ok' }] }],
      memory: 'What you know about the user:\n- prefers short replies', now: 'Friday, 25 December 2026, 10:15' })];
    for (const p of steps) {
      assert.equal(guard.hasStudentIdentifier(p), false, 'the step names no student');
      const o = { image: IMG, system: 'You are a guide.' };
      const r = await s.completeWithFallback(p, o);
      const last = claude.calls[claude.calls.length - 1];
      assert.equal(last.p, p);
      assert.equal(last.ref, o);
      assert.equal(last.o.image, IMG);
      assert.equal(r.text, 'Click Save.');
    }
    assert.equal(claude.calls.length, 2);
  });
});

describe('DASH-SHIELD: fail closed, the local model, the switch', () => {
  test('(e) the student list cannot be read (no database, no key): Claude is never called, and nothing is warmed', async () => {
    const { s, claude } = sources();
    await s.refreshAiReady();
    guard.setDbSource(() => null);
    const r = await s.completeWithFallback(`Summarise ${REAL.name}`, { system: 'x' });
    const img = await s.completeWithFallback(guidePrompt(ORDINARY), { image: IMG });
    assert.equal(s.warmOptions({ system: 'You are a guide.' }), null);
    guard.setDbSource(() => db);
    sc.useKey(null);
    let r2;
    try { r2 = await s.completeWithFallback('plan my week', {}); } finally { sc.useKey(h.TEST_STUDENT_KEY); }
    assert.equal(claude.calls.length, 0);
    for (const x of [r, img, r2]) assert.deepEqual(x, { error: 'student_shield', detail: UNCHECKED_LINE });
    assert.equal(plainAskError('claude (desktop)', new Error(r.error + ': ' + r.detail)), UNCHECKED_LINE);
  });

  test('(e) a guard that throws mid-redaction blocks the call too; the local model still answers when there is one', async () => {
    const broken = { ...guard, createRedactor: () => ({ redact: () => { throw new Error('boom'); }, restore: (t) => t, size: 0 }) };
    const { s, claude } = sources({ models: [FM_MODEL], withGuard: broken });
    await s.refreshAiReady();
    const r = await s.completeWithFallback(`Summarise ${REAL.name}`, {});
    assert.equal(claude.calls.length, 0);
    assert.equal(r.text, 'local answer');
    assert.ok(chats[0].text.includes(REAL.name));
  });

  test('(f) the local model gets the words as they are: as the answering source, and as the fallback after Claude fails', async () => {
    const off = sources({ claude: fakeClaude({ cli: false, error: 'no_ai' }), models: [FM_MODEL] });
    await off.s.refreshAiReady();
    const r = await off.s.completeWithFallback(`How is ${REAL.name} (${REAL.studentId})?`, { system: `About ${KARIM.name}` });
    assert.equal(r.via, 'local');
    assert.equal(off.claude.calls.length, 0);
    const down = sources({ claude: fakeClaude({ error: 'cli_not_logged_in' }), models: [FM_MODEL] });
    await down.s.refreshAiReady();
    await down.s.completeWithFallback(`And ${KARIM.name}?`, {});
    assert.deepEqual(leaks(down.claude.calls[0].p), [], 'Claude was tried with placeholders');
    assert.equal(chats.length, 2);
    for (const v of [REAL.name, REAL.studentId, KARIM.name]) assert.ok(chats.some((c) => c.text.includes(v)), v + ' reached the local model unredacted');
  });

  test('Gemini through viaOtherSource is redacted too (llm.js), streamed pieces restored', async () => {
    geminiReply = (req) => { const t = JSON.stringify(req.contents).match(/\[STUDENT_\d+\]/)[0]; return `Sure, ${t} is enrolled.`; };
    const settings = { provider: 'gemini', apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK' }, models: { gemini: { fast: 'gemini-x', smart: 'gemini-x' } } };
    const { s, claude } = sources({ claude: fakeClaude({ cli: false, error: 'no_ai' }), settings });
    await s.refreshAiReady();
    const got = [];
    const r = await s.completeWithFallback(`Is ${REAL.name} (${REAL.studentId}) enrolled?`, { system: `Class rep: ${KARIM.name}`, onDelta: (d) => got.push(d) });
    assert.equal(r.via, 'gemini');
    assert.equal(geminiSent.length, 1);
    assert.deepEqual(leaks(JSON.stringify(geminiSent[0])), []);
    assert.equal(r.text, `Sure, ${REAL.name} is enrolled.`);
    assert.equal(got.join(''), r.text);
    assert.equal(claude.calls.length, 0);
  });

  test('own-key providers (llm.js createLLM: Gemini, Anthropic) once the host set the shield: placeholders out, names back, streamed', async () => {
    sources();   // the host sets the shield in llm.js once, at start
    const keys = { apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK', anthropic: 'sk-ant-fake' }, models: { gemini: { fast: 'gemini-x', smart: 'gemini-x' }, anthropic: { fast: 'claude-x', smart: 'claude-x' } } };
    geminiReply = () => 'Done: [STUDENT_1] and [SID_1].';
    anthropicReply = 'Done: [STUDENT_1] and [SID_1].';
    for (const [provider, out] of [['gemini', geminiSent], ['anthropic', anthropicSent]]) {
      const llm = llmMod.createLLM({ ...keys, provider });
      assert.equal(llm.shielded, true, provider);
      const deltas = [];
      const text = await llm.complete({ system: 'You help a teacher.', turns: [{ role: 'user', text: `Note ${REAL.name}, ${REAL.studentId}.` }], onDelta: (d) => deltas.push(d) });
      assert.equal(out.length, 1, provider + ' was asked');
      assert.deepEqual(leaks(JSON.stringify(out[0])), [], provider + ' request');
      assert.match(JSON.stringify(out[0]), /\[STUDENT_1\]/);
      assert.equal(text, `Done: ${REAL.name} and ${REAL.studentId}.`, provider);
      assert.equal(deltas.join(''), text, provider + ' streamed');
    }
  });

  test('(g) studentShield: false: nothing is redacted and screenshots are not held', async () => {
    const { s, claude } = sources({ settings: { studentShield: false } });
    await s.refreshAiReady();
    const p = `How is ${REAL.name} (${REAL.studentId})?`;
    await s.completeWithFallback(p, { system: `About ${KARIM.name}` });
    const shot = guidePrompt(['Save', `Edit ${KARIM.name}`]);
    await s.completeWithFallback(shot, { image: IMG });
    assert.equal(claude.calls[0].p, p);
    assert.equal(claude.calls[0].o.system, `About ${KARIM.name}`);
    assert.equal(claude.calls[1].p, shot);
    assert.equal(claude.calls[1].o.image, IMG);
  });
});
