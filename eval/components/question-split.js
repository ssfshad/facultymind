'use strict';
// Question extraction: splitQuestions on synthetic exam papers (QUALITY.md ≥98%).
// Headline = held-out TEST split. Failure details are printed for DEV only (no peeking).
// BLOOM-P2: a second arm runs the upload path the app actually uses (document-dropper.ingestAndMap on the
// paper as a text file; rules only, no converter, no model call) over the same papers, and checks every
// question's max marks against the marks the generator printed on the paper.

const h = require('../../tests/helpers/harness');
const { splitQuestions } = h.src('modules/blooms/clo-mapper-fast');
const dropper = h.src('modules/blooms/document-dropper');
const engine = h.src('modules/blooms/blooms-engine');
const markitdown = h.src('modules/blooms/markitdown-extractor');
const papers = require('../data/question-split.json');
const { loadSplit } = require('../lib/split');

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const mainNum = (id) => (/Q(\d+)/.exec(id) || [])[1];

// correct = gold ids found with matching text; errors = missed + spurious
function scoreIds(p, got) {
  const misses = [];
  let correct = 0;
  const used = new Set();
  for (const g of p.gold) {
    const i = got.findIndex((q, idx) => !used.has(idx) && q.id === g.id && norm(q.text).includes(norm(g.stem)));
    if (i >= 0) { correct++; used.add(i); } else misses.push(`${g.id} ("${g.stem}…")`);
  }
  const spurious = got.length - used.size;
  return { correct, total: p.gold.length, spurious, misses, got: got.map(q => q.id) };
}

function scorePaper(p) {
  let got = [];
  try { got = splitQuestions(p.text) || []; } catch (e) { return { correct: 0, total: p.gold.length, spurious: 0, misses: [`threw ${e.message}`] }; }
  return scoreIds(p, got);
}

function aggregate(items) {
  let correct = 0, total = 0, spurious = 0;
  const details = [];
  for (const p of items) {
    const s = scorePaper(p);
    correct += s.correct; total += s.total; spurious += s.spurious;
    if (s.misses.length || s.spurious) details.push({ id: p.id, ...s });
  }
  return { correct, total, spurious, score: correct / (total + spurious), details };
}

// Max marks per main question, as printed by the generator (deterministic: same seed, same papers). Used only
// while its papers still equal question-split.json, so the check never runs against stale marks.
function printedTotals() {
  try {
    const gen = require('../data/gen-question-papers').generate();
    const byId = new Map(gen.map(p => [p.id, p]));
    const same = papers.every(p => {
      const g = byId.get(p.id);
      return g && g.text === p.text && g.gold.length === p.gold.length && g.gold.every((x, i) => x.id === p.gold[i].id && x.stem === p.gold[i].stem);
    });
    if (!same) return null;
    const out = {};
    for (const g of gen) {
      const totals = {};
      for (const x of g.gold) totals[mainNum(x.id)] = (totals[mainNum(x.id)] || 0) + x.marks;
      out[g.id] = totals;
    }
    return out;
  } catch (_) { return null; }
}

async function uploadPath(p) {
  const r = await dropper.ingestAndMap(Buffer.from(p.text, 'utf8'), 'text/plain', 'EVAL', null);
  return (r.clo_mappings || []).map(m => ({ id: m.question_id, text: m.clo_text, question_marks: m.question_marks }));
}

async function aggregateUpload(items, totals) {
  let correct = 0, total = 0, spurious = 0;
  const marks = { papers: 0, papersOk: 0, questions: 0, questionsOk: 0 };
  const details = [];
  for (const p of items) {
    let got = [];
    try { got = await uploadPath(p); } catch (e) { got = []; }
    const s = scoreIds(p, got);
    correct += s.correct; total += s.total; spurious += s.spurious;
    let mk = null;
    if (totals) {
      // every gold question's row carries its question's printed max marks
      mk = { ok: 0, n: p.gold.length };
      for (const g of p.gold) {
        const row = got.find(q => q.id === g.id);
        if (row && row.question_marks === totals[p.id][mainNum(g.id)]) mk.ok++;
      }
      marks.papers++; marks.questions += mk.n; marks.questionsOk += mk.ok;
      if (mk.ok === mk.n) marks.papersOk++;
    }
    if (s.misses.length || s.spurious || (mk && mk.ok < mk.n)) details.push({ id: p.id, ...s, marks: mk });
  }
  return { correct, total, spurious, score: correct / (total + spurious), details, marks: totals ? marks : null };
}

module.exports = async function run() {
  const split = loadSplit('question-split', papers.map(p => p.id));
  const devPapers = papers.filter(p => split.dev.includes(p.id));
  const testPapers = papers.filter(p => split.test.includes(p.id));
  const dev = aggregate(devPapers);
  const test = aggregate(testPapers);

  const totals = printedTotals();
  const saved = { hybrid: engine.applyLocalHybrid, md: markitdown.isAvailable };
  engine.applyLocalHybrid = async (result) => result;   // rules only: the arm measures extraction, never a model
  markitdown.isAvailable = () => false;                   // like an installed copy: no converter.exe
  let upDev, upTest;
  try {
    upDev = await aggregateUpload(devPapers, totals);
    upTest = await aggregateUpload(testPapers, totals);
  } finally {
    engine.applyLocalHybrid = saved.hybrid;
    markitdown.isAvailable = saved.md;
  }
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const marksNote = (u) => (u.marks ? `max marks right on ${u.marks.papersOk}/${u.marks.papers} papers (${u.marks.questionsOk}/${u.marks.questions} questions)` : 'max marks not checked (generator no longer matches the papers)');

  return {
    name: 'Question extraction (synthetic papers)',
    metric: 'questions correctly split (id + text; spurious extras count against)',
    target: 0.98, value: test.score, n: test.total, unit: 'questions (test)',
    note: `test ${test.correct}/${test.total} correct, ${test.spurious} spurious; dev ${dev.correct}/${dev.total}, ${dev.spurious} spurious = ${pct(dev.score)}. ` +
      `Upload path (ingestAndMap, rules only): test ${upTest.correct}/${upTest.total} correct, ${upTest.spurious} spurious = ${pct(upTest.score)}, ${marksNote(upTest)}; ` +
      `dev ${upDev.correct}/${upDev.total}, ${upDev.spurious} spurious = ${pct(upDev.score)}, ${marksNote(upDev)}`,
    failures: [
      ...dev.details.map(d => `[dev] ${d.id}: missed ${d.misses.join('; ') || 'none'}; ${d.spurious} spurious (got ${d.got?.join(', ')})`),
      ...upDev.details.map(d => `[dev upload] ${d.id}: missed ${d.misses.join('; ') || 'none'}; ${d.spurious} spurious` +
        (d.marks ? `; max marks right ${d.marks.ok}/${d.marks.n}` : '') + ` (got ${d.got?.join(', ')})`),
    ],
  };
};
