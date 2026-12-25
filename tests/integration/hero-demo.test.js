'use strict';
// HERO-SAME (2026-12-25): the hero flow with the two demo files of docs/DEMO-SCRIPT.md, end to end without
// the UI and without a model: question paper -> Bloom's level per question -> saved analysis -> marks sheet
// joined to the paper -> CLO attainment -> the facts the weak-CLO explanation is written from.
//
// Why this test exists: on 25 Dec two engine changes each passed the whole suite and still changed what the
// demo shows. The CLO suggested for question 2 moved from CLO1 to CLO2 (so CLO1 and CLO2 attainment changed
// from the rehearsed build's 67.5 and 63.4), and question 5 dropped from "high" to "medium" confidence (so it
// would be sent to the local model, whose answer can differ from run to run). The numbers below are the
// rehearsed build's (tag v1.0.0-rc1), measured with the same two files.

const h = require('../helpers/harness');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');

describe('HERO-SAME: the demo paper and marks sheet give the rehearsed result', () => {
  let out, bl, facts, preview;

  before(async () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-hero-demo-'));
    const made = spawnSync(process.execPath, [path.join(h.ROOT, 'scripts', 'make-demo-files.js'), '--out', out], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 120000 });
    assert.equal(made.status, 0, 'make-demo-files.js failed: ' + String(made.stderr || made.stdout).slice(0, 300));
    const mr = h.src('modules/ai/model-router');
    const dropper = h.src('modules/blooms/document-dropper');
    const analyses = h.src('database/queries/blooms-analyses');
    const importer = h.src('modules/shadsync/marks-importer');
    const join = h.src('modules/shadsync/paper-join');
    const engine = h.src('modules/shadsync/shadsync-engine');
    const explain = h.src('modules/shadsync/explain');
    mr.setActiveModel('ollama');                      // the hero flow's own setting; no model runs in the tests, so the rules answer
    const { db } = h.freshDb();
    const course = db.prepare("SELECT id FROM courses WHERE lower(code) = 'ice301'").get();
    const paper = fs.readFileSync(path.join(out, 'ICE301_Midterm_Question_Paper.pdf'));
    const marks = fs.readFileSync(path.join(out, 'ICE301_Midterm_Marks.xlsx'));
    bl = await dropper.ingestAndMap(paper, 'application/pdf', 'ICE301', db, () => {});
    const analysisId = analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'ICE301_Midterm_Question_Paper.pdf', text: null, result: bl });
    let parsed = importer.parseMarksSheet(marks);
    assert.equal(parsed.layout, 'questions');
    preview = join.buildJoinPreview(db, 'ICE301', parsed.questionNumbers, analysisId);
    parsed = importer.parseMarksSheet(marks, { paper: join.paperForImport(db, 'ICE301', preview.paper.id, {}) });
    const imp = importer.importMarksSheet(db, parsed, { courseCode: 'ICE301' });
    assert.notEqual(imp && imp.ok, false, imp && imp.error);
    facts = explain.buildFacts(db, course.id, engine.calculateCourseAttainment(db, course.id));
  });

  test("Bloom's: five questions, C1 to C5, with the marks printed on the paper", () => {
    const rows = bl.clo_mappings.map((m) => [m.bloom_level, m.question_marks != null ? m.question_marks : m.max_marks]);
    assert.deepEqual(rows, [['C1', 5], ['C2', 7], ['C3', 8], ['C4', 10], ['C5', 10]]);
  });

  test('BLOOM-CONFIRM-LOW: no demo row asks "Please confirm" (nothing is low or disagrees)', () => {
    assert.deepEqual(bl.clo_mappings.map((m) => m.needs_confirm), [false, false, false, false, false]);
  });

  test('questions 4 and 5 are settled by the rules (high confidence): they are never sent to a model', () => {
    assert.deepEqual(bl.clo_mappings.map((m) => m.confidence), ['medium', 'medium', 'medium', 'high', 'high']);
  });

  test('each question goes to the CLO it assesses: Q1 and Q2 to CLO1, Q3 to CLO2, Q4 to CLO3, Q5 to CLO4', () => {
    const byClo = Object.fromEntries(facts.clos.map((c) => [c.code, c.assessments.map((a) => a.name)]));
    assert.deepEqual(byClo, { CLO1: ['Q1', 'Q2'], CLO2: ['Q3'], CLO3: ['Q4'], CLO4: ['Q5'] });
  });

  test('attainment: CLO1 67.5, CLO2 63.4, CLO3 42.4, CLO4 43.9; the two below the 60% line are CLO3 and CLO4', () => {
    assert.equal(facts.threshold, 60);
    assert.deepEqual(facts.clos.map((c) => [c.code, c.avg]), [['CLO1', 67.5], ['CLO2', 63.4], ['CLO3', 42.4], ['CLO4', 43.9]]);
    assert.deepEqual(facts.clos.filter((c) => c.avg < facts.threshold).map((c) => c.code), ['CLO3', 'CLO4']);
    assert.deepEqual(facts.clos.map((c) => c.graded), [35, 35, 35, 35]);
  });
});
