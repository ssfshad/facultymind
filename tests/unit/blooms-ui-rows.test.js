'use strict';
// BLOOM-ROWS (BLOOM-UI item 2, 25 Dec): the question-paper table shows what the rewritten engine returns
// (clo-mapper-fast.js, commit 104c454). Before: rows were keyed by CLO code, so two rows that shared one
// (KB matches, older saved analyses) shared one edit and a change landed on both (audit D11); a level the
// teacher should confirm looked like any other (D16); several-level rows and Bangla-only rows had no
// dropdown, and a Bangla row read "REJECTED" (D16, D17); "Or" alternatives were separate questions; and
// after Shadow Edit nothing was saved any more (D8). Runs the real src/renderer/js/blooms.js in the small
// fake DOM on the real engine's output for an invented paper.

const path = require('path');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const ROOT = path.join(__dirname, '..', '..');
const fast = require(path.join(ROOT, 'src/modules/blooms/clo-mapper-fast'));
const delay = (ms) => new Promise(r => setTimeout(r, ms));

// Invented paper: a printed level the wording disagrees with (Q1), a medium-confidence level (Q2), an "Or"
// pair (Q3), a Bangla-only question (Q4), a question with two levels (Q5).
const PAPER = [
  'Q1. Define encapsulation in object-oriented programming. [C3] [4]',
  'Q2. Explain how paging works in an operating system. [5]',
  'Q3. a) Design a 4-bit synchronous up counter using JK flip-flops. [8]',
  'Or, b) List the types of flip-flops and their uses. [8]',
  'Q4. ডেটাবেস কী? [2]',
  'Q5. Define a stack. Justify its use in recursion. [6]',
].join('\n');
const paperResult = () => fast.mapDeterministic(PAPER, 'CSE101', null);

function load() {
  const dom = createDom();
  dom.doc.head = dom.doc.createElement('head');   // the Shadow editor adds its style sheet there
  dom.doc.removeEventListener = () => {};          // closing the Shadow editor removes its listener
  dom.el('blooms-clo-course').value = '';          // the course input (an <input> on the page)
  const calls = { update: [] };
  const api = {
    blooms: {
      listAnalyses: async () => ({ ok: true, data: [] }),
      updateAnalysis: async (id, result) => { calls.update.push({ id, result }); return { ok: true }; },
      onSyllabusProgress() {}, onOcrProgress() {},
    },
    cloKb: { stats: async () => ({ ok: false }), get: async () => ({ ok: false }), onProgress() {} },
  };
  const ctx = dom.run('src/renderer/js/blooms.js', { api, extra: { innerHeight: 800, innerWidth: 1200 } });
  const M = vm.runInContext('BloomsModule', ctx);
  return { dom, M, T: M._testing, calls };
}

function show(result, analysisId = null) {
  const s = load();
  const box = s.dom.mount('blooms-clo-result');
  s.T.renderCloMappingResult(result, box, analysisId);
  return Object.assign(s, { box, html: () => box.innerHTML });
}

// The table's controls (innerHTML is not parsed here): stand-ins with the data attributes the table drew,
// put inside the result box and wired by the renderer's own handler code.
function controls(s) {
  const html = s.html();
  const sel = [...html.matchAll(/<select class="clo-bloom-select" data-row-key="([^"]*)"/g)].map(m => m[1]);
  const btn = [...html.matchAll(/<button class="clo-confirm-btn" data-row-key="([^"]*)"/g)].map(m => m[1]);
  const made = { select: {}, confirm: {} };
  for (const k of sel) { const e = s.dom.doc.createElement('select'); e.className = 'clo-bloom-select'; e.dataset.rowKey = k; s.box.appendChild(e); made.select[k] = e; }
  for (const k of btn) { const e = s.dom.doc.createElement('button'); e.className = 'clo-confirm-btn'; e.dataset.rowKey = k; s.box.appendChild(e); made.confirm[k] = e; }
  s.T.wireCloEditHandlers(s.box);
  return made;
}
const pick = (select, level) => { select.value = level; return select.dispatch('change'); };
// one table row's HTML, by its key
const rowHtml = (html, key) => {
  const i = html.indexOf(`<tr class="clo-row" data-row-key="${key}"`);
  assert.ok(i >= 0, `row ${key} drawn`);
  return html.slice(i, html.indexOf('</tr>', i));
};
const byId = (result, id) => result.clo_mappings.find(m => m.question_id === id);

describe('BLOOM-ROWS: rows are keyed by question', () => {
  test('two rows that share a CLO code keep their own level when one is changed (D11)', () => {
    // a saved analysis from before the engine made codes unique: Q1 and Q2 both matched KB records "CLO2"
    const result = { course_code: 'CSE101', clo_mappings: [
      { question_id: 'Q1', clo_code: 'CLO2', clo_text: 'Define a process.', bloom_level: 'C1', bloom_name: 'Remember', bloom_levels: ['C1'], confidence: 'high' },
      { question_id: 'Q2', clo_code: 'CLO2', clo_text: 'Explain paging.', bloom_level: 'C2', bloom_name: 'Understand', bloom_levels: ['C2'], confidence: 'high' },
    ] };
    const s = show(result);
    const c = controls(s);
    assert.deepEqual(Object.keys(c.select), ['Q1', 'Q2'], 'one dropdown per question, keyed by question id');
    pick(c.select.Q2, 'C4');
    const edited = s.T.buildEditedResult();
    assert.equal(byId(edited, 'Q1').bloom_level, 'C1', 'Q1 unchanged');
    assert.equal(byId(edited, 'Q2').bloom_level, 'C4');
    assert.equal(byId(edited, 'Q2').bloom_name, 'Analyze');
  });
});

describe('BLOOM-ROWS: where a level came from, and "Please confirm"', () => {
  test('every row has a dropdown; rows to confirm say so, with the source and the wording\'s suggestion', () => {
    const r = paperResult();
    // the engine contract this screen reads (if this fails, the engine changed, not the screen)
    assert.deepEqual(r.clo_mappings.map(m => [m.question_id, m.bloom_level, m.level_source, m.needs_confirm]),
      // BLOOM-CONFIRM-LOW: medium rows nothing disagrees with (Q2, Q5) are not marked
      [['Q1', 'C3', 'printed', true], ['Q2', 'C2', 'rules', false], ['Q3(a)', 'C6', 'rules', false], ['Q3(b)', 'C1', 'rules', false], ['Q4', null, null, true], ['Q5', 'C5', 'rules', false]]);
    const s = show(r);
    const html = s.html();
    const c = controls(s);
    assert.deepEqual(Object.keys(c.select), ['Q1', 'Q2', 'Q3(a)', 'Q3(b)', 'Q4', 'Q5'], 'a dropdown on every row (D16: several levels, Bangla)');

    const q1 = rowHtml(html, 'Q1');
    assert.match(q1, /Please confirm/);
    assert.match(q1, /printed on the paper/);
    assert.match(q1, /The wording suggests C1 Remember/);
    assert.match(q1, /<option value="C3" selected>/, 'the printed level is shown');
    assert.match(q1, /<option value="C1">C1 Remember \(the wording\)<\/option>/, 'the suggested level is offered');
    // BLOOM-CONFIRM-LOW / HERO-TABLE: the row's own needs_confirm decides; medium rows the engine does not mark
    // (Q2, Q5) show their level and source quietly, with the dropdown but no "Please confirm"
    const q2 = rowHtml(html, 'Q2');
    assert.doesNotMatch(q2, /Please confirm|clo-confirm-btn/, 'a medium level nothing disagrees with asks nothing');
    assert.match(q2, /from the wording/);
    const q3a = rowHtml(html, 'Q3(a)');
    assert.doesNotMatch(q3a, /Please confirm/, 'a sure level asks nothing');
    assert.match(q3a, /from the wording/);
    const q5 = rowHtml(html, 'Q5');
    assert.doesNotMatch(q5, /Please confirm/);
    assert.match(q5, /Several levels: C1, C5/, 'the several levels are still named');
  });

  test('the exports mark "(to confirm)" exactly where the screen says "Please confirm", also without needs_confirm', () => {
    // CLO statements from a path that sets no needs_confirm: a medium-confidence level is still one to confirm
    const s = show({ course_code: 'CSE101', clo_mappings: [
      { clo_code: 'CLO1', clo_text: 'Explain the OSI model.', bloom_level: 'C2', bloom_name: 'Understand', confidence: 'high' },
      { clo_code: 'CLO2', clo_text: 'Design a small network.', bloom_level: 'C6', bloom_name: 'Create', confidence: 'medium' },
    ] });
    assert.equal((s.html().match(/>Please confirm</g) || []).length, 1);
    assert.match(rowHtml(s.html(), 'CLO2'), /Please confirm/);
    const md = s.T.buildCloMarkdown();
    assert.match(md, /\| CLO2 \| C6 Create \(to confirm\) \|/);
    assert.match(md, /\| CLO1 \| C2 Understand \|/);
    assert.match(s.T.buildCloHtml(), /C6 Create \(to confirm\)/);
    assert.doesNotMatch(s.html(), />Marks</, 'CLO statements have no marks column');
  });

  test('a Bangla-only question reads "Needs a level", never "REJECTED", and the dropdown sets it', () => {
    const s = show(paperResult());
    const html = s.html();
    const q4 = rowHtml(html, 'Q4');
    assert.match(q4, /Needs a level/);
    assert.match(q4, /<option value="" selected disabled>Choose a level<\/option>/);
    assert.doesNotMatch(html, /REJECTED/);
    assert.doesNotMatch(s.T.buildCloMarkdown(), /REJECTED/);
    assert.match(s.T.buildCloMarkdown(), /\| Q4 \| Needs a level \|/);
    const c = controls(s);
    pick(c.select.Q4, 'C1');
    const q = byId(s.T.buildEditedResult(), 'Q4');
    assert.equal(q.bloom_level, 'C1');
    assert.equal(q.needs_confirm, false);
    assert.equal(q.level_source, 'teacher');
  });

  test('Confirm keeps the level shown and settles the row; the saved analysis no longer asks', async () => {
    const s = show(paperResult(), 7);
    const c = controls(s);
    assert.ok(c.confirm.Q1, 'a Confirm button on rows that have a level to confirm');
    assert.ok(!c.confirm.Q2 && !c.confirm['Q3(a)'] && !c.confirm.Q4, 'none on rows the engine does not mark, sure rows or rows without a level');
    await c.confirm.Q1.click();
    pick(c.select.Q5, 'C5');
    const edited = s.T.buildEditedResult();
    assert.deepEqual([byId(edited, 'Q1').bloom_level, byId(edited, 'Q1').needs_confirm, byId(edited, 'Q1').level_source], ['C3', false, 'teacher']);
    assert.deepEqual([...byId(edited, 'Q5').bloom_levels], ['C5'], 'a settled row has one level');   // (an array from the vm context)
    assert.equal(byId(edited, 'Q2').needs_confirm, false, 'Q2 was not touched');
    await delay(700);
    assert.equal(s.calls.update.length, 1, 'saved once (debounced)');
    assert.equal(s.calls.update[0].id, 7);
    assert.equal(byId(s.calls.update[0].result, 'Q1').needs_confirm, false);
  });
});

describe('BLOOM-ROWS: "Or" alternatives are one question', () => {
  test('the pair is shown under one heading with the question\'s marks once, never summed', () => {
    const s = show(paperResult());
    const html = s.html();
    assert.match(html, /Q3: one question, answer one of its 2 options[^<]*· 8 marks/);
    assert.doesNotMatch(html, /16 marks/);
    assert.match(rowHtml(html, 'Q3(a)'), /Option 1/);
    assert.match(rowHtml(html, 'Q3(b)'), /Option 2/);
    const md = s.T.buildCloMarkdown();
    assert.match(md, /\| Q3\(a\) \(Option 1 of Q3\) \|/);
    assert.match(md, /\| Q3\(b\) \(Option 2 of Q3\) \|/);
  });
});

describe('D13: lesson plan text from the model is escaped', () => {
  test('a quiz question with "<" keeps its text instead of being read as markup', () => {
    const s = load();
    s.T.renderPlan({ course_topic: 'Templates', lesson_plan: [{
      topic: 'The STL <vector>', bloom_level: 'C2', bloom_name: 'Understand', suggested_clo: 'CLO1',
      learning_outcome: 'Explain vector<int>.', teaching_activity: 'Live demo', quiz_questions: ['What does vector<int> hold when a<b?'],
    }] });
    const html = s.dom.el('blooms-lesson-plan').innerHTML;
    assert.match(html, /What does vector&lt;int&gt; hold when a&lt;b\?/);
    assert.match(html, /The STL &lt;vector&gt;/);
    assert.doesNotMatch(html, /vector<int>/);
  });
});

describe('BLOOM-ROWS: corrections are saved after Shadow Edit (D8)', () => {
  test('a level set in Shadow Edit is saved, and so are table edits after closing it', async () => {
    const s = show(paperResult(), 9);
    s.T.renderShadowEditor(s.box, s.T.getCurrentCloMappings());
    const fakeBadge = { stopPropagation() {}, target: { getBoundingClientRect: () => ({ bottom: 10, left: 10 }) } };
    s.M._shadowOpenPopover(fakeBadge, 'Q2', 'explain');
    await s.M._shadowSelectTier('C4');
    await delay(700);
    assert.equal(s.calls.update.length, 1, 'the Shadow Edit change was saved');
    assert.equal(byId(s.calls.update[0].result, 'Q2').bloom_level, 'C4');
    s.M._shadowClose();
    const c = controls(s);
    pick(c.select.Q1, 'C2');
    await delay(700);
    assert.equal(s.calls.update.length, 2, 'a table edit after closing Shadow Edit is saved too');
    assert.equal(s.calls.update[1].id, 9);
    const saved = s.calls.update[1].result;
    assert.equal(byId(saved, 'Q1').bloom_level, 'C2');
    assert.equal(byId(saved, 'Q2').bloom_level, 'C4', 'the Shadow Edit change is kept');
  });
});
