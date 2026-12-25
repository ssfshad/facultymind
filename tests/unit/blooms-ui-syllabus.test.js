'use strict';
// SYL-UI (BLOOM-UI item 1, 25 Dec): the Syllabus Doctor screen and both exports say what the rewritten
// engine (syllabus-mapper.js, commit 1161613) returns. Before, every gap type the renderer did not know was
// "Level Mismatch" (a NOT_COVERED finding included), every outcome without a gap was "OK" (also the ones the
// engine could not check), "All aligned" was shown for a document whose outcomes could not be read (audit
// S10), and the exports printed "Recommended Level: undefined". Also S11: the tab's listeners stacked on
// every visit. Runs the real src/renderer/js/blooms.js in the small fake DOM, on results made by the real
// engine from invented course profiles (no model call: the manual path is deterministic).

const path = require('path');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const ROOT = path.join(__dirname, '..', '..');
const stub = (rel, exports) => {
  const p = require.resolve(path.join(ROOT, rel));
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
};
// No model is reachable: the manual path never asks one, and this makes sure of it.
stub('src/modules/ai/model-router', {
  async send() { throw new Error('no model in this test'); },
  getActiveModel() { return 'claude-login'; },
  async isOllamaAvailable() { return false; },
});
const syl = require(path.join(ROOT, 'src/modules/blooms/syllabus-mapper'));

function load() {
  const dom = createDom();
  const api = {
    blooms: { listAnalyses: async () => ({ ok: true, data: [] }), onSyllabusProgress() {}, onOcrProgress() {} },
    cloKb: { stats: async () => ({ ok: false }), get: async () => ({ ok: false }), onProgress() {} },
  };
  const ctx = dom.run('src/renderer/js/blooms.js', { api });
  const M = vm.runInContext('BloomsModule', ctx);
  return { dom, M, T: M._testing };
}

function render(result) {
  const { dom, T } = load();
  const box = dom.mount('syllabus-result');
  T.renderSyllabusResult(result, box);
  return { html: box.innerHTML, md: T.buildSyllabusMarkdown(result), pdf: T.buildSyllabusHtml(result), T };
}

// [data-status, the label shown] for every outcome row on screen
function coRows(html) {
  return html.split('class="fm-co-row ').slice(1).map(chunk => {
    const status = (chunk.match(/data-status="(\w+)"/) || [])[1];
    const spans = [...chunk.matchAll(/<span class="fm-status-[\w-]+"[^>]*>([\s\S]*?)<\/span>\s*<\/div>/g)];
    const label = spans.length ? spans[spans.length - 1][1].replace(/<[^>]*>/g, '').trim() : null;
    return [status, label];
  });
}
const ALIGNED_TEXT = 'All Course Outcomes are aligned';

const CIRCUIT_WEEKS = "Week 1: Definition of circuit; basic elements\nWeek 2: Ohm's law; KCL; KVL\nWeek 3: Nodal analysis with case study\nWeek 4: Mesh analysis of resistive circuits\nWeek 5: Thevenin's Theorem; Norton's Theorem\nWeek 6: AC sinusoidal analysis; phasors";

describe('SYL-UI: NOT_COVERED findings, by certainty', () => {
  test('"none" reads "Not taught in any week", "part" reads "Please check"; never "Level Mismatch"; no empty rewrite box', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Demonstrate systematically to obtain the equations that characterize the performance of an Electric Circuit.\nCO2: Be able to specify and manipulate basic mathematical objects such as sets, functions, and relations.\nCO3: Apply nodal analysis and mesh analysis to resistive circuits.',
      CIRCUIT_WEEKS);
    // the engine contract this screen reads (if this fails, the engine changed, not the screen)
    assert.deepEqual(r.alignmentGaps.map(g => [g.co, g.gap_type, g.certainty]), [['CO1', 'NOT_COVERED', 'part'], ['CO2', 'NOT_COVERED', 'none']]);
    assert.equal(r.alignmentGaps[0].suggested_rewrite, '');

    const { html, md, pdf } = render(r);
    for (const [name, out] of [['screen', html], ['markdown', md], ['pdf', pdf]]) {
      assert.match(out, /CO2 — Not taught in any week|>CO2<[\s\S]*?Not taught in any week/, name);
      assert.match(out, /CO1 — Please check|>CO1<[\s\S]*?Please check/, name);
      assert.doesNotMatch(out, /Level Mismatch|Level mismatch|Domain Mismatch/i, name);
      assert.doesNotMatch(out, /undefined/, name);
      assert.doesNotMatch(out, /Recommended Level/, name + ': a NOT_COVERED gap has no level');
      assert.doesNotMatch(out, /Suggested Rewrite/i, name + ': no rewrite for NOT_COVERED');
      assert.ok(!out.includes(ALIGNED_TEXT), name);
    }
    // the firm finding is red, the one to check amber
    assert.match(html, /fm-gap-card not-covered[\s\S]*?CO2/);
    assert.match(html, /fm-gap-card to-check[\s\S]*?CO1/);
    assert.ok(!html.includes('fm-rewrite-box') && !html.includes('copy-text'), 'no rewrite box, no Copy button');
    // the words the engine says are missing / named
    assert.match(html, /Named in the plan:[\s\S]*?circuit/);
    assert.match(md, /\*\*Named in the plan:\*\* circuit/);

    // outcome rows: the engine's statuses, OK only for ALIGNED
    assert.deepEqual(coRows(html), [['CHECK', 'Check'], ['GAP', 'Gap'], ['ALIGNED', 'OK']]);
    assert.match(md, /\| CO1 \|[^\n]*\| Check \|/);
    assert.match(md, /\| CO2 \|[^\n]*\| Gap \|/);
    assert.match(md, /\| CO3 \|[^\n]*\| OK \| Taught in Week/);

    // the summary line: firm gaps, outcomes to check
    for (const out of [html, md, pdf]) assert.match(out, /3 (COs|Course Outcomes) · 6 weeks · 1 gap, 1 to check/);
    assert.match(html, /Minor gaps/);
  });
});

describe('SYL-UI: nothing unchecked is shown as aligned (S10)', () => {
  test('INCOMPLETE: no "all aligned" banner, the unchecked outcome says "Not checked" and why', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Apply Kirchhoff laws to solve DC circuits.\nCO2: Apply the concepts learned to solve problems.',
      "Week 1: Ohm's law and Kirchhoff's laws\nWeek 2: Series and parallel DC circuits");
    assert.equal(r.summary.overallHealth, 'INCOMPLETE');
    assert.equal(r.alignmentGaps.length, 0);
    const { html, md, pdf } = render(r);
    for (const [name, out] of [['screen', html], ['markdown', md], ['pdf', pdf]]) {
      assert.ok(!out.includes(ALIGNED_TEXT), `${name} must not say all aligned`);
      assert.ok(!out.includes('All aligned'), name);
      assert.match(out, /Not fully checked/, name);
      assert.match(out, /0 gaps, 1 not checked/, name);
      assert.ok(out.includes(r.courseOutcomes[1].status_reason.replace(/'/g, '&#39;')) || out.includes(r.courseOutcomes[1].status_reason), `${name}: the reason`);
    }
    assert.deepEqual(coRows(html), [['ALIGNED', 'OK'], ['NOT_EVALUATED', 'Not checked']]);
    assert.match(md, /\| CO2 \|[^\n]*\| Not checked \|/);
  });

  test('outcomes the AI wrote: tagged "AI suggestion, not your outcome", not checked, verdict not aligned', () => {
    // the shape analyzeSyllabusText returns in generator mode (S3)
    const reason = 'Written by the AI from the weekly plan, not read from the course profile; not checked.';
    const r = {
      courseOutcomes: [
        { code: 'CO1', text: 'Explain the layers of the OSI model.', source: 'generated', status: 'NOT_EVALUATED', status_reason: reason, coverage: null },
        { code: 'CO2', text: 'Configure VLANs on managed switches.', source: 'generated', status: 'NOT_EVALUATED', status_reason: reason, coverage: null },
      ],
      weeklyTopics: [{ week: 'Week 1', topics: 'OSI model', mappedLevel: null }, { week: 'Week 2', topics: 'VLAN configuration', mappedLevel: null }],
      alignmentGaps: [],
      diagnostics: { strategy: 'text-regex+generator', outcomesGenerated: true, suggestion: 'No course outcomes could be read from this document, so the AI wrote the outcomes below.' },
      summary: { totalCOs: 2, totalWeeks: 2, gapsFound: 0, firmGaps: 0, overallHealth: 'EXTRACTION_FAILED', outcomesAligned: 0, outcomesWithGaps: 0, outcomesToCheck: 0, notEvaluated: 2, outcomesSource: 'generated' },
    };
    const { html, md, pdf } = render(r);
    assert.equal((html.match(/AI suggestion, not your outcome/g) || []).length, 2);
    assert.equal((md.match(/AI suggestion, not your outcome/g) || []).length, 2);
    assert.equal((pdf.match(/AI suggestion, not your outcome/g) || []).length, 2);
    for (const out of [html, md, pdf]) {
      assert.ok(!out.includes(ALIGNED_TEXT));
      assert.match(out, /Could not be checked/);
      assert.match(out, /Nothing was checked/);
    }
    assert.deepEqual(coRows(html), [['NOT_EVALUATED', 'Not checked'], ['NOT_EVALUATED', 'Not checked']]);
  });

  test('ALIGNED is the only verdict with the "all aligned" sentence', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Configure VLANs on managed switches.\nCO2: Calculate IPv4 subnet addresses.\nCO3: Explain the layers of the OSI model.',
      'Week 1: OSI reference model and its layers\nWeek 2: Ethernet framing\nWeek 3: Routing protocols\nWeek 4: Transport layer\nWeek 5: IPv4 addressing and subnetting\nWeek 6: VLAN configuration on managed switches');
    assert.equal(r.summary.overallHealth, 'ALIGNED');
    const { html, md, pdf } = render(r);
    for (const out of [html, md, pdf]) { assert.ok(out.includes(ALIGNED_TEXT)); assert.match(out, /Fully aligned/); assert.match(out, /· 0 gaps/); }
    assert.deepEqual(coRows(html).map(x => x[1]), ['OK', 'OK', 'OK']);
  });
});

describe('SYL-UI: the other gap types keep their own names in the exports (S10)', () => {
  test('a non-measurable verb is not exported as "Level Mismatch"; a level mismatch keeps its level and rewrite', async () => {
    const weeks = 'Week 1: Nodal analysis\nWeek 2: Mesh analysis\nWeek 3: Thevenin theorem\nWeek 4: Norton theorem\nWeek 5: Superposition theorem\nWeek 6: Maximum power transfer';
    const r = await syl.analyzeManualInput(
      'CO1: Analyze resistive circuits using nodal and mesh analysis.\nCO2: Define the Thevenin and Norton theorems.\nCO7: Gain experience in using mathematical induction.', weeks);
    const types = r.alignmentGaps.map(g => `${g.co}:${g.gap_type}`);
    assert.ok(types.includes('CO2:LEVEL_MISMATCH') && types.includes('CO7:NON_MEASURABLE_VERB'), types.join(' '));
    const { html, md, pdf } = render(r);
    assert.match(md, /### CO7 — Non-measurable verb/);
    assert.match(md, /### CO2 — Level mismatch/);
    assert.doesNotMatch(md, /### CO7 — Level/);
    assert.match(md, /### CO2 — Level mismatch\n\n\*\*Issue:\*\*[^\n]*\n\n\*\*Recommended Level:\*\* C\d \w+/);
    assert.match(pdf, /CO7 — Non-measurable verb/);
    assert.match(html, /fm-gap-type-badge measure">Non-measurable verb/);
    for (const out of [html, md, pdf]) assert.doesNotMatch(out, /undefined/);
    // the level mismatch keeps its rewrite and Copy button on screen
    assert.match(html, /fm-rewrite-box[\s\S]*?copy-text/);
  });

  test('older results: DOMAIN_MISMATCH and unknown types are a thing to check; no status is never "OK"', () => {
    const { T } = load();
    assert.equal(T.sylGapInfo({ gap_type: 'DOMAIN_MISMATCH' }).label, 'Please check');
    assert.equal(T.sylGapInfo({ gap_type: 'DOMAIN_MISMATCH' }).type, 'NOT_COVERED');
    assert.equal(T.sylGapInfo({ gap_type: 'SOMETHING_NEW' }).label, 'Please check');
    assert.equal(T.sylGapInfo({ gap_type: 'NOT_COVERED', certainty: 'none' }).firm, true);
    assert.equal(T.sylGapInfo({ gap_type: 'NOT_COVERED', certainty: 'part' }).firm, false);
    const gaps = [{ co: 'CO1', gap_type: 'LEVEL_MISMATCH' }];
    assert.equal(T.sylOutcomeStatus({ code: 'CO1' }, gaps).label, 'Gap');
    assert.equal(T.sylOutcomeStatus({ code: 'CO2' }, gaps).label, 'Not checked');
    assert.equal(T.sylOutcomeStatus({ code: 'CO3', status: 'ALIGNED' }, gaps).label, 'OK');
    // a summary without the new counts: counted from the findings
    assert.equal(T.sylFindingsLine({ courseOutcomes: [{ code: 'CO1' }, { code: 'CO2' }], alignmentGaps: gaps, summary: {} }), '1 gap, 1 not checked');
  });
});

describe('S11: the Bloom\'s tab wires its listeners once', () => {
  test('three visits leave one listener per control (one Analyze click = one request)', () => {
    const { dom, M } = load();
    M.init();
    const clicks = (dom.doc.listeners.click || []).length;
    const changes = (dom.el('syllabus-file-input').listeners.change || []).length;
    M.init();
    M.init();
    assert.equal((dom.doc.listeners.click || []).length, clicks, 'document click listeners did not grow');
    assert.equal((dom.el('syllabus-file-input').listeners.change || []).length, changes);
    assert.equal(changes, 1);
    assert.equal((dom.el('kb-file-input').listeners.change || []).length, 1);
  });
});
