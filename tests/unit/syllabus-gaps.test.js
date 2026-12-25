'use strict';
// Syllabus Doctor (2026-11-28, scripts/test-syllabus-mapper.js was failing since May):
//  - a CO with off-course content AND a vague verb was reported only as NON_MEASURABLE_VERB
//  - topic keywords matched inside words ("ram" in "diagram"), garbling the suggested rewrite
// 2026-12-25 (S4): the hard-coded "irrelevant domain" keyword lists and their DOMAIN_MISMATCH gap are
// gone; content that no week teaches is NOT_COVERED (coverage check, BUG-SY2), reported next to the
// vague-verb gap, so neither problem hides the other.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const syl = h.src('modules/blooms/syllabus-mapper');

const weeks = [
  { week: 'Week 1', topics: 'Phasor diagram and impedance of RLC circuits', mappedLevel: 'C4', mappedVerbs: ['analyze'] },
  { week: 'Week 2', topics: 'Resonance and phasor diagram analysis', mappedLevel: 'C4', mappedVerbs: ['analyze'] },
  { week: 'Week 3', topics: "Thevenin's and Norton's theorem", mappedLevel: 'C4', mappedVerbs: ['analyze'] },
  { week: 'Week 4', topics: 'Superposition theorem with examples', mappedLevel: 'C4', mappedVerbs: ['analyze'] },
];

describe('Syllabus Doctor gaps', () => {
  test('off-course content with a vague verb is NOT_COVERED and NON_MEASURABLE_VERB, both reported', () => {
    const gaps = syl.detectAlignmentGaps([
      { code: 'CO1', text: 'Analyze AC circuits using phasors and impedance.' },
      { code: 'CO2', text: 'Gain experience in using mathematical induction to prove simple properties.' },
    ], weeks);
    const co2 = gaps.filter(g => g.co === 'CO2').map(g => g.gap_type);
    assert.deepEqual(co2, ['NON_MEASURABLE_VERB', 'NOT_COVERED'], JSON.stringify(gaps.map(g => [g.co, g.gap_type])));
    assert.match(gaps.find(g => g.co === 'CO2' && g.gap_type === 'NON_MEASURABLE_VERB').gap_description, /gain experience/);
    assert.match(gaps.find(g => g.co === 'CO2' && g.gap_type === 'NOT_COVERED').gap_description, /induction/);
    assert.ok(!gaps.some(g => g.co === 'CO1'), 'CO1 is taught in weeks 1-2');
    assert.ok(!gaps.some(g => g.gap_type === 'DOMAIN_MISMATCH'));
  });

  test('a vague verb alone is still NON_MEASURABLE_VERB', () => {
    const gaps = syl.detectAlignmentGaps([{ code: 'CO1', text: 'Gain experience in analysing AC circuits.' }], weeks);
    assert.equal(gaps[0].gap_type, 'NON_MEASURABLE_VERB');
    assert.equal(gaps.length, 1, JSON.stringify(gaps.map(g => g.gap_type)));
  });

  test('the suggested rewrite uses whole topic words only (no "ram" from "diagram")', () => {
    const gaps = syl.detectAlignmentGaps([{ code: 'CO1', text: 'Define phasor diagrams and impedance.' }], weeks);
    assert.equal(gaps[0].gap_type, 'LEVEL_MISMATCH');
    assert.doesNotMatch(gaps[0].suggested_rewrite, /\bram\b/, gaps[0].suggested_rewrite);
    assert.match(gaps[0].suggested_rewrite, /phasor diagrams and impedance/);
  });
});
