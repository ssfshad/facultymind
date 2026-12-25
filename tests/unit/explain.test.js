'use strict';
// Hero flow: weak-CLO explanations. FACTS carry no student data; the model's reply is shown only when every
// number checks out; otherwise (or with the local model off) a code-written explanation is shown instead.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require(require('path').join(h.ROOT, 'node_modules', 'xlsx'));

const explain = h.src('modules/shadsync/explain');
const { checkExplanation } = h.src('modules/shadsync/explain-check');
const importer = h.src('modules/shadsync/marks-importer');
const join = h.src('modules/shadsync/paper-join');
const engine = h.src('modules/shadsync/shadsync-engine');
const analyses = h.src('database/queries/blooms-analyses');

// 4 seeded students sit a 3-question paper. CLO1 = Q1+Q2 (fine), CLO3 = Q3 (weak: 2 of 4 below 60%).
const SHEET = [
  ['Student ID', 'Name', 'Q1', 'Q2', 'Q3'],
  ['S001', 'Test One', 4, 6, 10], ['S002', 'Test Two', 4, 6, 2], ['S003', 'Test Three', 4, 3, 4], ['S004', 'Test Four', 3, 6, 8],
];
const PAPER = { clo_mappings: [
  { question_id: 'Q1', clo_text: 'Define encapsulation.', bloom_level: 'C1', max_marks: 4, question_marks: 4 },
  { question_id: 'Q2', clo_text: 'Explain inheritance.', bloom_level: 'C2', max_marks: 6, question_marks: 6 },
  { question_id: 'Q3', clo_text: 'Analyze the Observer pattern.', bloom_level: 'C4', max_marks: 10, question_marks: 10 },
] };

function course() {
  const { db } = h.freshDb();
  const id = analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'paper.pdf', result: PAPER });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(SHEET), 'S');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsed = importer.parseMarksSheet(buf, { paper: join.paperForImport(db, 'ICE301', id, { 1: 'CLO1', 2: 'CLO1', 3: 'CLO3' }) });
  const r = importer.importMarksSheet(db, parsed, { courseCode: 'ICE301' });
  const att = engine.calculateCourseAttainment(db, r.courseId);
  return { db, courseId: r.courseId, facts: explain.buildFacts(db, r.courseId, att) };
}

const GOOD = JSON.stringify({ summary: 'CLO3 is below target.', clos: [{ code: 'CLO3', why: 'Q3 averaged 60% and 2 of 4 students were below the 60% threshold.', actions: ['Add a worked Observer pattern example before the next assessment.'] }] });
const MADE_UP = JSON.stringify({ summary: 'CLO3 is below target.', clos: [{ code: 'CLO3', why: 'Q3 averaged 37% and 17 students failed.', actions: ['Add a worked Observer pattern example before the next assessment.'] }] });

describe('explain: facts', () => {
  test('FACTS = per-CLO averages, counts and per-question averages — no names or IDs anywhere', () => {
    const { facts } = course();
    assert.equal(facts.threshold, 60);
    const clo3 = facts.clos.find(c => c.code === 'CLO3');
    // Q3 / 10: 100, 20, 40, 80 → 60.0 avg, 2 below 60
    // topic + Bloom level come from the analysed paper the sheet was joined to
    assert.deepEqual(clo3, { code: 'CLO3', avg: 60, below_count: 2, graded: 4, assessments: [{ name: 'Q3', avg_pct: 60, max: 10, topic: 'Analyze the Observer pattern.', bloom: 'C4' }] });
    const clo1 = facts.clos.find(c => c.code === 'CLO1');
    assert.deepEqual(clo1.assessments.map(a => a.name), ['Q1', 'Q2']);
    const text = JSON.stringify(facts);
    for (const leak of ['Test One', 'Test Two', 'S001', 'S002', 'students_below', 'name_enc']) assert.ok(!text.includes(leak), leak);
  });
});

describe('explain: weak CLOs', () => {
  test('a reply that passes the fact-check is shown as AI, sent local-only with the schema', async () => {
    const { facts } = course();
    const router = h.fakeAiRouter({ reply: () => GOOD });
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(r.source, 'ai');
    assert.equal(r.clos[0].code, 'CLO3');
    assert.equal(router.calls.length, 1);
    assert.equal(router.calls[0].options.localOnly, true);
    assert.ok(router.calls[0].options.jsonSchema);
  });

  test('a made-up number is never shown: retried once, then the code-written explanation', async () => {
    const { facts } = course();
    const router = h.fakeAiRouter({ reply: () => MADE_UP });
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(router.calls.length, 2);
    assert.equal(r.source, 'rules');
    assert.match(r.note, /did not match the figures/);
    assert.ok(!JSON.stringify(r).includes('37%'));
  });

  test('second try passes → AI', async () => {
    const { facts } = course();
    const router = h.fakeAiRouter({ reply: (_m, _o, n) => (n === 1 ? 'not json' : GOOD) });
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(r.source, 'ai');
    assert.equal(r.attempts, 2);
  });

  // EXPLAIN-DUP (issue #6): the card prints "why" and then the actions, so an action inside "why" shows twice.
  test('EXPLAIN-DUP: actions the model put inside "why" are taken out, and the reply still counts as AI', async () => {
    const { facts } = course();
    const action = 'Add a worked Observer pattern example before the next assessment.';
    const tail = JSON.stringify({ summary: 'CLO3 is below target.', clos: [{ code: 'CLO3', why: 'Q3 averaged 60% and 2 of 4 students were below the 60% threshold. Actions: ' + action, actions: [action] }] });
    const r1 = await explain.explainWeakClos(facts, h.fakeAiRouter({ reply: () => tail }));
    assert.equal(r1.source, 'ai');
    assert.equal(r1.clos[0].why, 'Q3 averaged 60% and 2 of 4 students were below the 60% threshold.');
    assert.deepEqual(r1.clos[0].actions, [action]);
    // The same action repeated as a sentence of "why", with no "Actions:" label.
    const sentence = JSON.stringify({ summary: 'CLO3 is below target.', clos: [{ code: 'CLO3', why: 'Q3 averaged 60% and 2 of 4 students were below the 60% threshold. ' + action, actions: [action] }] });
    const r2 = await explain.explainWeakClos(facts, h.fakeAiRouter({ reply: () => sentence }));
    assert.equal(r2.source, 'ai');
    assert.equal((JSON.stringify(r2.clos).match(/worked Observer pattern example/g) || []).length, 1, 'the action appears once');
  });

  test('EXPLAIN-DUP: a made-up number is still refused, wherever it stands; a "why" that is only actions is left alone', async () => {
    const { facts } = course();
    const bad = JSON.stringify({ summary: 'CLO3 is below target.', clos: [{ code: 'CLO3', why: 'Q3 averaged 37% and 17 students failed. Actions: reteach it.', actions: ['Reteach it.'] }] });
    const router = h.fakeAiRouter({ reply: () => bad });
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(r.source, 'rules'); assert.equal(router.calls.length, 2);
    assert.equal(explain.cleanWhy('Actions: reteach the Observer pattern.', ['Reteach the Observer pattern.']), 'Actions: reteach the Observer pattern.');
    assert.equal(explain.cleanWhy('Q3 was the weakest at 60%, well under the others. Next steps: more practice.', []), 'Q3 was the weakest at 60%, well under the others.');
    assert.equal(explain.cleanWhy('Students could not take action on the Observer pattern question in time.', ['x']), 'Students could not take action on the Observer pattern question in time.');
    assert.equal(explain.cleanWhy(null, null), '');
  });

  test('local model off → no call at all, code-written explanation with a "turn on Local AI" note', async () => {
    const { facts } = course();
    const router = { ...h.fakeAiRouter({ reply: () => GOOD }), isLocalEnabled: () => false };
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(r.source, 'rules');
    assert.match(r.note, /Turn on Local AI/);
  });

  test('Ollama down (local-only refusal) → code-written explanation', async () => {
    const { facts } = course();
    const router = h.fakeAiRouter({ reply: () => { const e = new Error('down'); e.code = 'LOCAL_ONLY_UNAVAILABLE'; throw e; } });
    const r = await explain.explainWeakClos(facts, router);
    assert.equal(r.source, 'rules');
    assert.match(r.note, /not running/);
  });

  test('the code-written explanation itself passes the fact-check', () => {
    const { facts } = course();
    const fb = explain.fallbackExplanation(facts);
    const check = checkExplanation(facts, fb);
    assert.equal(check.ok, true, JSON.stringify(check));
  });

  test('the code-written explanation names the weak question\'s topic and Bloom verb', () => {
    const { facts } = course();
    const fb = explain.fallbackExplanation(facts);
    const clo3 = fb.clos.find(c => c.code === 'CLO3');
    assert.match(clo3.why, /Observer pattern/);
    assert.match(clo3.actions[0], /Observer pattern.*"analyse"/);
  });

  test('topics carry no digits (the fact-check would reject a copied number) and stay short', () => {
    assert.equal(explain.topicOf('Q4. Find the current through the 5 Ω resistor (10 marks)'), 'Find the current through the Ω resistor');
    assert.equal(explain.topicOf('3) Compare TCP and UDP [6M]'), 'Compare TCP and UDP');
    const long = explain.topicOf('Explain '.repeat(30));
    assert.ok(long.length <= 101 && long.endsWith('…'), long);
    assert.equal(explain.topicOf(''), '');
  });

  test('no paper link (older import) or a deleted paper → no topics, explanation still built', () => {
    const { db, courseId, facts } = course();
    const key = 'ice301_assessment_meta';
    const meta = JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key).value);
    assert.ok(meta.paper_id > 0, 'import stores the paper id');
    for (const paperId of [undefined, 99999]) {
      db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify({ ...meta, paper_id: paperId }), key);
      const att = engine.calculateCourseAttainment(db, courseId);
      const f = explain.buildFacts(db, courseId, att);
      for (const c of f.clos) for (const a of c.assessments) assert.equal(a.topic, undefined);
      assert.equal(checkExplanation(f, explain.fallbackExplanation(f)).ok, true);
    }
    assert.ok(facts.clos.some(c => c.assessments.some(a => a.topic)));
  });

  test('no weak CLO → nothing to explain, no call', async () => {
    const { facts } = course();
    const fine = { ...facts, clos: facts.clos.filter(c => c.code === 'CLO1') };
    const router = h.fakeAiRouter({ reply: () => GOOD });
    const r = await explain.explainWeakClos(fine, router);
    assert.equal(r.source, 'none');
    assert.equal(router.calls.length, 0);
  });
});
