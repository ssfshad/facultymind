'use strict';
// HERO-TABLE (25 Dec evening, seen in the merged app): the CLO Mapper result, the hero-flow screen.
// 1. Header and rows did not share columns: ShadSync's `.clo-row { display:flex }` also matched the question
//    rows (<tr class="clo-row">), so every row collapsed into the first column. One real table now.
// 2. HERO-HEADER: "Verified — no corrections needed" and "QUALITY: HIGH" stood above rows saying "Please
//    confirm". The header is counted from the rows ("5 questions: 3 settled, 2 to confirm") and follows the
//    teacher's decisions; it never says verified.
// 3. HERO-SELECT: the level dropdown showed no value (squeezed, white-on-pill styles the sheet overrode). It
//    carries no inline colours now; the sheet gives it the theme's colours and room for "C1 Remember".
// Rows follow the engine's needs_confirm flag exactly (a medium-confidence row with needs_confirm false is
// shown quietly). Runs the real src/renderer/js/blooms.js in the small fake DOM on hand-made rows.

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const ROOT = path.join(__dirname, '..', '..');

function load() {
  const dom = createDom();
  dom.doc.head = dom.doc.createElement('head');
  dom.doc.removeEventListener = () => {};
  dom.el('blooms-clo-course').value = 'CSE220';
  const api = {
    blooms: { listAnalyses: async () => ({ ok: true, data: [] }), updateAnalysis: async () => ({ ok: true }), onSyllabusProgress() {}, onOcrProgress() {} },
    cloKb: { stats: async () => ({ ok: false }), get: async () => ({ ok: false }), onProgress() {} },
  };
  const ctx = dom.run('src/renderer/js/blooms.js', { api, extra: { innerHeight: 800, innerWidth: 1200 } });
  return { dom, T: vm.runInContext('BloomsModule', ctx)._testing };
}

const q = (id, level, extra = {}) => ({
  question_id: id, clo_code: 'CLO-' + id, clo_text: 'Question ' + id + ' text', bloom_level: level,
  bloom_name: { C1: 'Remember', C2: 'Understand', C3: 'Apply', C4: 'Analyze', C5: 'Evaluate', C6: 'Create' }[level],
  max_marks: 5, detected_verbs: ['define'], suggested_verbs: ['list'], level_source: 'rules', ...extra,
});
// five questions: two the engine asks about, one medium-confidence level it does not (shown quietly)
const PAPER = () => ({
  course_code: 'CSE220', verified: true, review_quality: 'high', improvements_applied: [],
  clo_mappings: [
    q('Q1', 'C1', { confidence: 'high', needs_confirm: false }),
    q('Q2', 'C4', { confidence: 'medium', needs_confirm: true, level_source: 'printed', suggested_level: 'C2', alignment_issue: true, alignment_note: 'The paper prints C4; the wording suggests C2.' }),
    q('Q3', 'C3', { confidence: 'medium', needs_confirm: false }),
    q('Q4', 'C4', { confidence: 'low', needs_confirm: true }),
    q('Q5', 'C5', { confidence: 'high', needs_confirm: false }),
  ],
});

function show(result) {
  const s = load();
  const box = s.dom.mount('blooms-clo-result');
  s.T.renderCloMappingResult(result, box, null);
  return Object.assign(s, { box, html: () => box.innerHTML });
}
const rowHtml = (html, key) => {
  const i = html.indexOf(`<tr class="clo-row" data-row-key="${key}"`);
  assert.ok(i >= 0, `row ${key} drawn`);
  return html.slice(i, html.indexOf('</tr>', i));
};

describe('HERO-HEADER: the line above the table is counted from the rows', () => {
  test('"5 questions: 3 settled, 2 to confirm", never "verified" while a row asks for a decision', () => {
    const s = show(PAPER());
    const html = s.html();
    assert.match(html, /<span id="clo-map-summary" class="clo-map-summary open"[^>]*>5 questions: 3 settled, 2 to confirm<\/span>/);
    assert.doesNotMatch(html, /Verified|no corrections needed|Quality:/i, 'the model\'s self-review verdict is gone');
    assert.match(html, /Choose a level, or press Confirm, in each row that asks for it\./);
  });

  test('every row settled: "all 5 settled"; a row with no level is counted apart', () => {
    const done = PAPER();
    done.clo_mappings.forEach(m => { m.needs_confirm = false; m.suggested_level = null; m.alignment_issue = false; });
    assert.match(show(done).html(), /class="clo-map-summary done"[^>]*>5 questions: all 5 settled</);
    const open = PAPER();
    open.clo_mappings[4] = q('Q5', null, { bloom_name: null, bangla_only: true, needs_confirm: true, level_source: null });
    assert.match(show(open).html(), />5 questions: 2 settled, 2 to confirm, 1 needs a level</);
    const clos = show({ course_code: 'CSE220', clo_mappings: [
      { clo_code: 'CLO1', clo_text: 'Explain the OSI model.', bloom_level: 'C2', confidence: 'high' },
      { clo_code: 'CLO2', clo_text: 'Design a small network.', bloom_level: 'C6', confidence: 'medium' },
    ] });
    assert.match(clos.html(), />2 CLOs: 1 settled, 1 to confirm</, 'CLO statements (no needs_confirm) keep the old rule');
  });

  test('"Or" options are one question with a level each: "5 questions, 6 levels"', () => {
    const r = PAPER();
    r.clo_mappings[4] = q('Q5(a)', 'C5', { needs_confirm: false, alternative_group: 'Q5', alternative_option: 1, question_marks: 10 });
    r.clo_mappings.push(q('Q5(b)', 'C6', { needs_confirm: false, alternative_group: 'Q5', alternative_option: 2, question_marks: 10 }));
    assert.match(show(r).html(), />5 questions, 6 levels: 4 settled, 2 to confirm</);
  });

  test('the Markdown and PDF exports carry the same count, never "No corrections needed"', () => {
    const s = show(PAPER());
    const md = s.T.buildCloMarkdown();
    assert.match(md, /\*\*Status:\*\* 5 questions: 3 settled, 2 to confirm/);
    assert.doesNotMatch(md, /No corrections needed/i);
    assert.match(s.T.buildCloHtml(), /Status: 5 questions: 3 settled, 2 to confirm/);
  });

  test('the count follows the teacher: confirming a row updates it', async () => {
    const s = show(PAPER());
    const btn = s.dom.doc.createElement('button');
    btn.className = 'clo-confirm-btn'; btn.dataset.rowKey = 'Q4';
    s.box.appendChild(btn);
    s.T.wireCloEditHandlers(s.box);
    await btn.click();
    assert.equal(s.dom.el('clo-map-summary').textContent, '5 questions: 4 settled, 1 to confirm');
  });
});

describe('HERO-TABLE: one real table', () => {
  test('every row has the header\'s cells, in the same column classes', () => {
    const html = show(PAPER()).html();
    const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    const headCols = [...head.matchAll(/<th class="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(headCols, ['col-q', 'col-text', 'col-marks', 'col-level', 'col-verbs', 'col-suggest']);
    for (const key of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5']) {
      const cols = [...rowHtml(html, key).matchAll(/<td class="([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(cols, headCols, key + ' lines up with the header');
    }
    assert.match(html, /<table class="clo-map-table">/);
    assert.doesNotMatch(head, /text-transform:\s*uppercase/, 'no inline uppercase header');
  });

  test('the stylesheet keeps the question rows table rows, though ShadSync styles .clo-row as a flex box', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles/design.css'), 'utf8');
    assert.match(css, /\.clo-map-table tr\.clo-row \{ display: table-row !important;/);
    assert.match(fs.readFileSync(path.join(ROOT, 'src/renderer/styles/schedule-shadsync.css'), 'utf8'), /\.clo-row \{\s*display: flex;/, 'the reason for the rule is still there');
    assert.match(css, /\.clo-map-table \.col-marks \{[^}]*text-align: right;[^}]*tabular-nums/);
  });

  test('rows follow needs_confirm: a medium-confidence level without it is shown quietly', () => {
    const html = show(PAPER()).html();
    const q3 = rowHtml(html, 'Q3');
    assert.doesNotMatch(q3, /Please confirm|clo-confirm-btn/);
    assert.match(q3, /<option value="C3" selected>C3 Apply<\/option>/);
    assert.match(q3, /from the wording/);
    const q4 = rowHtml(html, 'Q4');
    assert.match(q4, /Please confirm/);
    assert.match(q4, /class="clo-confirm-btn"/);
  });

  test('the model\'s part is said quietly: checked, disagreed, or skipped (BLOOM-CONFIRM-LOW fields)', () => {
    const r = PAPER();
    r.clo_mappings[0] = q('Q1', 'C1', { needs_confirm: false, model_agreed: true, model_checked_by: 'claude-sonnet' });
    r.clo_mappings[3] = q('Q4', 'C4', { needs_confirm: true, level_source: 'model', level_model: 'claude-sonnet', suggested_level: 'C2', model_agreed: false });
    r.model_pass = 'no_model'; r.model_pass_note = 'This PC is offline; medium answers stay with the rule engine.';
    const html = show(r).html();
    assert.match(rowHtml(html, 'Q1'), /from the wording, checked by Claude/);
    assert.match(rowHtml(html, 'Q4'), /Claude suggests C4; the wording says C2/);
    assert.match(html, /Levels are from the rules; the AI check was skipped \(offline\)\./);
    const fine = PAPER(); fine.model_pass = 'done';
    assert.doesNotMatch(show(fine).html(), /the AI check/, 'nothing is said when the check ran');
  });

  test('HERO-SELECT: the level dropdown carries no inline colours, only the level mark', () => {
    const html = show(PAPER()).html();
    const sel = rowHtml(html, 'Q1').match(/<select class="clo-bloom-select"[^>]*>/)[0];
    assert.doesNotMatch(sel, /color:\s*#fff|background:/i);
    assert.match(sel, /style="--lvl:#[0-9a-fA-F]{3,8}"/);
    const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles/design.css'), 'utf8');
    assert.match(css, /\.clo-bloom-select \{[^}]*min-width: 150px/);
    assert.match(css, /select \{ color: var\(--ui-text\) !important; \}/, 'SELECT-LIGHT: the theme text colour');
  });
});
