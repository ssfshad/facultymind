'use strict';
// Bloom's CLO mapper (deterministic engine) + Syllabus Mapper: core behaviour and bad inputs

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const fast = h.src('modules/blooms/clo-mapper-fast');
const syl  = h.src('modules/blooms/syllabus-mapper');

const PAPER = `Q1. Define the term encapsulation. [5 Marks]
Q2. Explain how inheritance supports code reuse. [5 Marks]
Q3. Implement a Java class hierarchy for a library system. [10 Marks]
Q4. Compare abstract classes and interfaces. [5 Marks]
Q5. Evaluate the singleton pattern for a logging service. [5 Marks]
Q6. Design a plugin architecture for a text editor. [10 Marks]`;

describe('clo-mapper-fast: core', () => {
  test('splits a numbered paper into one entry per question', () => {
    assert.equal(fast.splitQuestions(PAPER).length, 6);
  });

  test('maps canonical verbs to the expected Bloom level', () => {
    const { db } = h.freshDb();
    const r = fast.mapDeterministic(PAPER, 'ICE301', db);
    const levels = r.clo_mappings.map(m => m.bloom_level);
    assert.deepEqual(levels, ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
  });

  test('flags non-measurable outcomes as REJECTED', () => {
    const r = fast.mapDeterministic('1. Students will develop a deep appreciation for clean design.', 'X', null);
    const m = r.clo_mappings[0];
    assert.ok(m && /REJECTED/.test(JSON.stringify(m)), JSON.stringify(m));
  });
});

describe('clo-mapper-fast: bad inputs never throw', () => {
  const nasty = {
    empty: '', whitespace: '   \n\t  ', null: null, undefined: undefined,
    numbersOnly: '1. 2. 3. 4.', unicode: '১. বাইনারি সংখ্যা ব্যাখ্যা কর।', emoji: 'Q1. 🔥🔥 Explain 🔥',
    html: '<script>alert(1)</script> Q1. Define <b>RAM</b>',
    huge: Array.from({ length: 2000 }, (_, i) => `Q${i + 1}. Explain concept number ${i}.`).join('\n'),
    noNewlines: 'Q1. Define X. Q2. Explain Y. Q3. Design Z.',
    regexy: 'Q1. Explain (a+)+$ and [a-z]* patterns.',
  };
  for (const [name, input] of Object.entries(nasty)) {
    test(`input: ${name}`, () => {
      const t0 = Date.now();
      const r = fast.mapDeterministic(input, 'X', null);
      assert.ok(r && Array.isArray(r.clo_mappings));
      assert.ok(Date.now() - t0 < 5000, 'should finish in < 5 s');
    });
  }
});

describe('syllabus mapper', () => {
  const COS = `CO1: Explain the fundamentals of circuit analysis.
CO2: Gain experience with laboratory equipment.
CO3: Design analog filters for given specifications.`;
  const WEEKS = `Week 1: Introduction to Ohm's law and Kirchhoff's laws
Week 2: Mesh and nodal analysis of resistive circuits
Week 3: Design of RC and RLC filters with frequency response`;

  test('manual input extracts COs and weeks', async () => {
    const r = await syl.analyzeManualInput(COS, WEEKS);
    assert.equal(r.summary.totalCOs, 3);
    assert.equal(r.summary.totalWeeks, 3);
  });

  test('flags the non-measurable verb "gain experience"', async () => {
    const r = await syl.analyzeManualInput(COS, WEEKS);
    const co2 = r.alignmentGaps.find(g => g.co === 'CO2');
    assert.ok(co2, JSON.stringify(r.alignmentGaps.map(g => [g.co, g.gap_type])));
    assert.equal(co2.gap_type, 'NON_MEASURABLE_VERB');
  });

  for (const [name, cos, weeks] of [['empty', '', ''], ['garbage', '%%%%', '####'], ['only COs', COS, '']]) {
    test(`bad input (${name}) → EXTRACTION_FAILED, no throw`, async () => {
      const r = await syl.analyzeManualInput(cos, weeks);
      assert.equal(r.summary.overallHealth, 'EXTRACTION_FAILED');
    });
  }

  test('BUG-SY1: short but valid CO statements (< 25 chars) are silently dropped', () => {
    const cos = syl.extractCourseOutcomes('CO1: Analyze DC circuits.\nCO2: Design filters for a given specification.');
    assert.deepEqual(cos.map(c => c.code), ['CO1', 'CO2']);
  });

  test('BUG-X1: without converter.exe (installed app), text PDFs skip pdf-parse and go to OCR', async () => {
    const fs = require('fs'), path = require('path');
    const stub = (rel, exports) => { const p = require.resolve(path.join(h.ROOT, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
    stub('src/modules/blooms/markitdown-extractor', { isAvailable: () => false, extractWithMarkItDown: async () => { throw new Error('absent'); } });
    stub('src/modules/blooms/ocr-engine', { recognizePdfBuffer: async () => { throw new Error('OCR was invoked for a text-layer PDF'); } });
    const bePath = require.resolve(path.join(h.ROOT, 'src/modules/blooms/blooms-engine'));
    delete require.cache[bePath];
    const be = require(bePath);
    const pdf = fs.readFileSync(path.join(h.ROOT, 'assets/samples/blooms/level5-complex.pdf'));
    const text = await be.extractText(pdf, 'application/pdf', () => {});
    assert.ok(text.length > 100);
  });

  test('HARDEN-1: null input throws (unreachable from the UI today — renderer always sends strings)', async () => {
    const r = await syl.analyzeManualInput(null, null);
    assert.equal(r.summary.overallHealth, 'EXTRACTION_FAILED');
  });
});

describe('splitQuestions: real-paper layouts and OCR quirks', () => {
  const ids = (t) => fast.splitQuestions(t).map(q => q.id);

  test('zero-padded numbers (01. 02.) become Q1 Q2', () => {
    const t = '01. Find the resultant of the displacement.\n   a. Graphically\n   b. Analytically\n02. Find whether these four vectors can form a parallelogram.';
    assert.deepEqual(ids(t), ['Q1(a)', 'Q1(b)', 'Q2']);
  });

  test('"Question-1:" header with typo and a)/b) lines underneath', () => {
    const t = 'Question-1:\na) List the four pillars of object oriented programming. (9)\nb) Apply Kirchhoff voltage law to the circuit. (2)\nQuestrion-2:\na) Explain the scheduler in detail. (4)';
    assert.deepEqual(ids(t), ['Q1(a)', 'Q1(b)', 'Q2(a)']);
  });

  test('a bare question number alone on its own line', () => {
    const t = '1\na. Design a class hierarchy for a library system.\nb. Differentiate compile time and run time polymorphism.\n2\na. Write a program to reverse a string.';
    assert.deepEqual(ids(t), ['Q1(a)', 'Q1(b)', 'Q2(a)']);
  });

  test('OCR reads "Q.1" as "Q.I" (capital I): still question 1', () => {
    const t = 'Q.I A team is working on a project to develop a new bridge in an urban area. Describe the steps you would take.';
    assert.deepEqual(ids(t), ['Q1']);
  });

  test('"Question 3" inside an N.B. line is not a question', () => {
    const t = 'N.B: Answer all the questions (Only any one from Question 3)\nQ1. Define encapsulation and explain why it matters.\nQ2. Explain the difference between an interface and an abstract class.';
    assert.deepEqual(ids(t), ['Q1', 'Q2']);
  });

  test('no marker at all: page headers are skipped and wrapped lines are joined', () => {
    const t = 'Daffodil International University\nDepartment of Information Engineering\nDescribe the steps a project manager would take to prioritise risks and\nmanage them effectively over the project timeline.';
    const out = fast.splitQuestions(t);
    assert.equal(out.length, 1);
    assert.ok(out[0].text.includes('manage them effectively'));
  });
});

describe('clo-mapper-fast: questions without a leading imperative', () => {
  const one = (q) => fast.mapDeterministic(`Q1. ${q}`, 'X').clo_mappings[0];

  test('wh-recall questions are C1, not a noun mistaken for a verb', () => {
    assert.equal(one('What are the basic building blocks of a Flutter user interface?').bloom_level, 'C1'); // not build → C6
    assert.equal(one('Who proposed the relational model of data?').bloom_level, 'C1');                    // not propose → C6
  });

  test('why / how-does questions are C2', () => {
    assert.equal(one('Why is a cache memory faster than main memory?').bloom_level, 'C2');
    assert.equal(one('How does TCP ensure reliable delivery?').bloom_level, 'C2');
  });

  test('a later imperative clause beats the wh-word', () => {
    assert.equal(one('When a process requests memory, explain what the OS does.').bloom_level, 'C2');
  });

  test('computed wh-questions are left for review, not guessed as C1', () => {
    assert.notEqual(one('What is the output of the circuit if A=1?').bloom_level, 'C1');
    assert.notEqual(one('How many bits are needed to address 64 KB?').bloom_level, 'C1');
  });

  test('a verb found mid-sentence is never high confidence', () => {
    assert.notEqual(one('The basic building blocks of a Flutter UI.').confidence, 'high');
  });

  test('"Students will know ..." is rejected as non-measurable', () => {
    assert.equal(one('Students will know the fundamentals of electronics.').confidence, 'rejected');
  });

  test('"Differentiate with respect to x" is not rejected', () => {
    assert.notEqual(one('Differentiate y = x^2 with respect to x.').confidence, 'rejected');
  });
});

describe('blooms-engine: local hybrid (rules high-conf + local model, 1 question/call)', () => {
  const engine = h.src('modules/blooms/blooms-engine');
  const mr = h.src('modules/ai/model-router');
  // rule engine (probed): Q1 high C1, Q2 medium C2, Q3 flag, Q4 rejected, Q5 low, Q6 high C6
  const PAPER = [
    'Q1. Define a deadlock.',
    'Q2. Explain how paging works.',
    'Q3. Understand the concept of recursion.',
    'Q4. Students will know the fundamentals of electronics.',
    'Q5. Fourier series of a square wave.',
    'Q6. Design a 4-bit counter.',
  ].join('\n');
  const lean = (lvl, verb = 'x') => `{"clo_mappings":[{"clo_code":"1","bloom_level":"${lvl}","verb":"${verb}"}]}`;

  // answer(questionText) → reply text, or throws; replies are keyed by question, never by call order
  async function runWith(answer, { ollamaUp = true, openrouterKey = null, activeModel = 'ollama' } = {}) {
    const saved = { send: mr.send, avail: mr.isOllamaAvailable };
    const calls = [];
    mr.send = async (user, _ctx, opts) => { calls.push({ user, opts }); return { text: await answer(user) } };
    mr.isOllamaAvailable = async () => ollamaUp;
    try { return { r: await engine.mapCLOsToBlooms(PAPER, 'X', null, null, activeModel, null, openrouterKey), calls }; }
    finally { mr.send = saved.send; mr.isOllamaAvailable = saved.avail; }
  }
  const byCode = (r) => Object.fromEntries(r.clo_mappings.map(m => [m.clo_code, m]));
  const has = (user, s) => user.includes(s);

  test('fixture: rule confidences are as the tests assume', () => {
    const c = fast.mapDeterministic(PAPER, 'X').clo_mappings.map(m => m.confidence);
    assert.deepEqual(c, ['high', 'medium', 'flag', 'rejected', 'low', 'high']);
  });

  // BUG-BL9 (2026-11-28): medium answers stay with the rules (qwen2.5:3b made them worse on real DIU papers)
  test('flag and low questions go to the model one per call; high, medium and rejected do not', async () => {
    const { calls } = await runWith(() => lean('C4'));
    assert.equal(calls.length, 2);
    for (const c of calls) {
      assert.equal((c.user.match(/^\d+\. /gm) || []).length, 1, 'one question per call');
      assert.equal(c.opts.model, 'ollama'); assert.equal(c.opts.preferLocal, true);
      assert.ok(c.opts.maxTokens <= 128, 'lean token budget');
      assert.match(c.opts.systemPrompt, /"verb":"string"/, 'lean prompt');
    }
    const sent = calls.map(c => c.user).join('\n');
    for (const q of ['recursion', 'Fourier']) assert.ok(sent.includes(q), q);
    for (const q of ['deadlock', 'paging', 'electronics', '4-bit']) assert.ok(!sent.includes(q), q);
  });

  test('the model answer replaces low / flag levels; high, medium and rejected are untouched', async () => {
    const { r } = await runWith(() => lean('C4', 'analyze'));
    const m = byCode(r);
    assert.equal(m['CLO-Q1'].bloom_level, 'C1'); assert.equal(m['CLO-Q1'].confidence, 'high');
    assert.equal(m['CLO-Q6'].bloom_level, 'C6');
    assert.equal(m['CLO-Q4'].confidence, 'rejected'); assert.equal(m['CLO-Q4'].bloom_level, null);
    for (const c of ['CLO-Q3', 'CLO-Q5']) {
      assert.equal(m[c].bloom_level, 'C4', c); assert.equal(m[c].confidence, 'medium', c); assert.equal(m[c]._engine, 'ai-hybrid', c);
    }
    assert.equal(m['CLO-Q2'].bloom_level, 'C2'); assert.notEqual(m['CLO-Q2']._engine, 'ai-hybrid');
    assert.equal(r._engine, 'deterministic+local-hybrid');
    assert.equal(r.level_distribution.C4, 2);
  });

  test('a flag question keeps its non-measurable-verb warning after the model gives a level', async () => {
    const { r } = await runWith(() => lean('C2'));
    const q3 = byCode(r)['CLO-Q3'];
    assert.equal(q3.bloom_level, 'C2');
    assert.equal(q3.alignment_issue, true);
    assert.match(q3.alignment_note, /understand/i);
  });

  test('BUG-BL1: a failed call leaves its question at the rules\' answer and moves no answer onto another question', async () => {
    const { r } = await runWith((u) => {
      if (has(u, 'paging')) throw new Error('model timeout');
      if (has(u, 'recursion')) return 'Sorry, I cannot help with that.';
      return lean('C3');
    });
    const m = byCode(r);
    assert.equal(m['CLO-Q2'].bloom_level, 'C2'); assert.notEqual(m['CLO-Q2']._engine, 'ai-hybrid');
    assert.equal(m['CLO-Q3'].bloom_level, null); assert.equal(m['CLO-Q3'].confidence, 'flag');
    assert.equal(m['CLO-Q5'].bloom_level, 'C3');
    assert.equal(r.confidence_summary.ai_resolved, 1);
  });

  test('BUG-BL1: near-JSON with one level is recovered; two levels for one question are dropped', async () => {
    const { r } = await runWith((u) => has(u, 'recursion') ? '{"clo_mappings":[{"clo_code":"1","bloom_level":"C4","verb":"x"}'
      : has(u, 'Fourier') ? '{"clo_mappings":[{"bloom_level":"C1"},{"bloom_level":"C5"}' : lean('C2'));
    const m = byCode(r);
    assert.equal(m['CLO-Q3'].bloom_level, 'C4');
    assert.equal(m['CLO-Q5'].bloom_level, null); assert.equal(m['CLO-Q5'].confidence, 'low');
  });

  test('Ollama down on the local route: no calls, rules\' answers stand', async () => {
    const { r, calls } = await runWith(() => lean('C4'), { ollamaUp: false });
    assert.equal(calls.length, 0);
    assert.equal(byCode(r)['CLO-Q2'].bloom_level, 'C2');
    assert.equal(r._engine, 'deterministic');
  });

  // AI-ROUTE (2026-12-25): a passed OpenRouter key is used only when OpenRouter is the chosen provider
  test('an OpenRouter key passed while the local model is chosen is not used: the local model answers', async () => {
    const { calls } = await runWith(() => lean('C4'), { openrouterKey: 'k' });
    assert.equal(calls.length, 2);
    assert.ok(calls.every(c => c.opts.model === 'ollama' && !c.opts.preferOpenRouter && !c.opts.openrouterApiKey));
  });

  // Upload path (document-dropper.ingestAndMap) calls applyLocalHybrid on the rule-mapped result
  async function hybridOn(answer, ollamaUp = true, activeModel = 'ollama') {
    const saved = { send: mr.send, avail: mr.isOllamaAvailable, active: mr.getActiveModel };
    const calls = [];
    mr.send = async (user, _c, opts) => { calls.push(user); calls.opts = opts; return { text: await answer(user) } };
    mr.isOllamaAvailable = async () => ollamaUp;
    mr.getActiveModel = () => activeModel;
    try { return { r: await engine.applyLocalHybrid(fast.mapDeterministic(PAPER, 'X'), 'X'), calls }; }
    finally { mr.send = saved.send; mr.isOllamaAvailable = saved.avail; mr.getActiveModel = saved.active; }
  }

  test('upload path: applyLocalHybrid sends only low/flag questions to the local model', async () => {
    const { r, calls } = await hybridOn(() => lean('C4'));
    assert.equal(calls.length, 2);
    assert.equal(byCode(r)['CLO-Q2'].bloom_level, 'C2');
    assert.equal(byCode(r)['CLO-Q5'].bloom_level, 'C4');
    assert.equal(byCode(r)['CLO-Q1'].bloom_level, 'C1');
    assert.equal(r._engine, 'deterministic+local-hybrid');
  });

  // AI-ROUTE (2026-12-25): the chosen cloud provider first when online, all unsure questions in ONE request
  test('Claude login chosen and online: medium, low and flag questions go to Claude in one request', async () => {
    engine.setOnlineCheck(async () => true);
    try {
      const up = await hybridOn(() => lean('C4'), false, 'claude-login');
      assert.equal(up.calls.length, 1);
      assert.equal(up.calls.opts.model, 'claude-login');
      for (const q of ['paging', 'recursion', 'Fourier']) assert.ok(up.calls[0].includes(q), q);
      for (const q of ['deadlock', 'electronics', '4-bit']) assert.ok(!up.calls[0].includes(q), q);
      assert.equal(up.r._model_used, 'claude-login');
      const pasted = await runWith(() => lean('C4'), { ollamaUp: false, activeModel: 'claude-login' });
      assert.equal(pasted.calls.length, 1);
      assert.equal(pasted.calls[0].opts.model, 'claude-login');
    } finally { engine.setOnlineCheck(null); }
  });

  test('upload path: Ollama down or a throwing model keeps the rules\' answers and never throws', async () => {
    const down = await hybridOn(() => lean('C4'), false);
    assert.equal(down.calls.length, 0);
    assert.equal(byCode(down.r)['CLO-Q2'].bloom_level, 'C2');
    const boom = await hybridOn(() => { throw new Error('x'); });
    assert.equal(byCode(boom.r)['CLO-Q2'].bloom_level, 'C2');
  });
});

describe('blooms-engine: parseChunkAnswers (multi-question replies, cloud route)', () => {
  const { parseChunkAnswers } = h.src('modules/blooms/blooms-engine');
  const entry = (code, lvl) => `{"clo_code":"${code}","bloom_level":"${lvl}"}`;

  test('BUG-BL1: answers are aligned by clo_code even when out of order', () => {
    const a = parseChunkAnswers(`{"clo_mappings":[${entry(3, 'C3')},${entry(1, 'C1')},${entry(2, 'C5')}]}`, 3);
    assert.deepEqual(a.map(x => x && x.bloom_level), ['C1', 'C5', 'C3']);
  });

  test('BUG-BL1: near-JSON with exactly n levels is recovered in order', () => {
    const a = parseChunkAnswers(`{"clo_mappings":[${entry(1, 'C2')},${entry(2, 'C4')},${entry(3, 'C6')}`, 3);
    assert.deepEqual(a.map(x => x && x.bloom_level), ['C2', 'C4', 'C6']);
  });

  test('BUG-BL1: near-JSON with n-1 levels gives nothing (never guessed onto the wrong question)', () => {
    const a = parseChunkAnswers(`{"clo_mappings":[${entry(1, 'C2')},${entry(2, 'C4')}`, 3);
    assert.deepEqual(a, [null, null, null]);
  });
});

describe('model-router: Ollama availability check', () => {
  const mr = h.src('modules/ai/model-router');
  const http = require('http');
  const { EventEmitter } = require('events');

  test('BUG-BL2: a socket timeout after a 200 answer does not flip the cached status to "down"', async () => {
    const saved = http.get;
    let req;
    http.get = (_url, _opts, cb) => {
      req = new EventEmitter();
      req.destroy = () => {};
      setImmediate(() => cb(Object.assign(new EventEmitter(), { statusCode: 200, resume() {} })));
      return req;
    };
    try {
      mr.resetOllamaCheck();
      assert.equal(await mr.isOllamaAvailable(), true);
      req.emit('timeout'); // what Node does 2 s later on the idle, never-drained socket
      req.emit('error', new Error('socket hang up'));
      assert.equal(await mr.isOllamaAvailable(), true, 'cached status must stay "up"');
    } finally { http.get = saved; mr.resetOllamaCheck(); }
  });
});

describe('BUG-BL3: question labels and max marks (hero flow: paper gives the max marks)', () => {
  const DIU = `Midterm Examination
Course Code: ICE301    Total Marks: 20

Question-1: Define encapsulation and list the four pillars of object oriented programming.   [4 marks]

Question-2: Explain the difference between an abstract class and an interface with suitable Java
examples.   [6 marks]

Question-3: Write a Java program that implements a Shape hierarchy.   (10 Marks)`;

  test('"Question-N:" labels are not glued onto the previous question', () => {
    const qs = fast.splitQuestions(DIU);
    assert.deepEqual(qs.map(q => q.id), ['Q1', 'Q2', 'Q3']);
    for (const q of qs) assert.ok(!/question/i.test(q.text), q.text);
  });

  test('each question keeps its max marks', () => {
    assert.deepEqual(fast.splitQuestions(DIU).map(q => q.marks), [4, 6, 10]);
  });

  test('parts add up to the question total; parts themselves stay unknown', () => {
    const qs = fast.splitQuestions('Q1. (a) Define a class. [3 marks] (b) Explain inheritance with an example. [5 marks]\nQ2. Design a parser for arithmetic. [12]');
    const q1 = qs.filter(q => q.id.startsWith('Q1('));
    assert.equal(q1.length, 2);
    assert.ok(q1.every(q => q.question_marks === 8 && q.marks === null));
    assert.equal(qs.find(q => q.id === 'Q2').marks, 12);
  });

  test('no marks in the paper → null, never a guess', () => {
    assert.deepEqual(fast.splitQuestions(PAPER).map(q => q.marks), [5, 5, 10, 5, 5, 10]);
    const plain = 'Q1. Define the term encapsulation.\nQ2. Explain how inheritance supports code reuse.';
    assert.deepEqual(fast.splitQuestions(plain).map(q => q.marks), [null, null]);
  });

  test('mapDeterministic carries question id and max marks into every mapping', () => {
    const { db } = h.freshDb();
    const r = fast.mapDeterministic(DIU, 'ICE301', db);
    assert.deepEqual(r.clo_mappings.map(m => [m.question_id, m.max_marks]), [['Q1', 4], ['Q2', 6], ['Q3', 10]]);
  });
});

describe('upload: a digital PDF is read from its text layer (hero flow < 60 s)', () => {
  // Both extractors are stubbed: the test must never start the MarkItDown converter (~18 s per call).
  const pdfText = h.src('utils/pdf-text');
  const dropper = h.src('modules/blooms/document-dropper');
  const PAPER_TEXT = 'Midterm Examination\nQuestion-1: Define encapsulation in object oriented programming. [4 marks]\nQuestion-2: Explain the difference between an abstract class and an interface. [6 marks]\n-- 1 of 1 --';

  async function run(layerText) {
    const md = h.src('modules/blooms/markitdown-extractor');   // fetched now: an earlier test swaps this module in require.cache
    const saved = { pdf: pdfText.extractPdfText, avail: md.isAvailable, md: md.extractWithMarkItDown };
    let mdCalls = 0;
    pdfText.extractPdfText = async () => layerText;
    md.isAvailable = () => true;
    md.extractWithMarkItDown = async () => { mdCalls++; return PAPER_TEXT; };
    try { return { qs: await dropper.ingestDocument(Buffer.from('%PDF-'), 'application/pdf'), mdCalls }; }
    finally { pdfText.extractPdfText = saved.pdf; md.isAvailable = saved.avail; md.extractWithMarkItDown = saved.md; }
  }

  test('text layer with a question paper → used directly, MarkItDown not called, page footer stripped', async () => {
    const { qs, mdCalls } = await run(PAPER_TEXT);
    assert.equal(mdCalls, 0);
    assert.deepEqual(qs.map(q => [q.id, q.marks]), [['Q1', 4], ['Q2', 6]]);
    assert.ok(!/of 1/.test(qs[1].text), qs[1].text);
  });

  test('empty text layer (a scan) → falls back to MarkItDown', async () => {
    const { qs, mdCalls } = await run('');
    assert.equal(mdCalls, 1);
    assert.equal(qs.length, 2);
  });
});
