'use strict';
// Syllabus Doctor (2026-11-28, scripts/test-syllabus-mapper.js was failing since May):
//  - a CO with off-course content AND a vague verb was reported only as NON_MEASURABLE_VERB
//  - topic keywords matched inside words ("ram" in "diagram"), garbling the suggested rewrite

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
  test('off-course content with a vague verb is a DOMAIN_MISMATCH that also names the verb', () => {
    const gaps = syl.detectAlignmentGaps([
      { code: 'CO1', text: 'Analyze AC circuits using phasors and impedance.' },
      { code: 'CO2', text: 'Gain experience in using mathematical induction to prove simple properties.' },
    ], weeks);
    const co2 = gaps.find(g => g.co === 'CO2');
    assert.ok(co2, JSON.stringify(gaps.map(g => [g.co, g.gap_type])));
    assert.equal(co2.gap_type, 'DOMAIN_MISMATCH');
    assert.match(co2.gap_description, /gain experience/);
  });

  test('a vague verb alone is still NON_MEASURABLE_VERB', () => {
    const gaps = syl.detectAlignmentGaps([{ code: 'CO1', text: 'Gain experience in analysing AC circuits.' }], weeks);
    assert.equal(gaps[0].gap_type, 'NON_MEASURABLE_VERB');
  });

  test('the suggested rewrite uses whole topic words only (no "ram" from "diagram")', () => {
    const gaps = syl.detectAlignmentGaps([
      { code: 'CO1', text: 'Specify and manipulate mathematical objects such as sets, functions, and relations.' },
    ], weeks);
    assert.equal(gaps[0].gap_type, 'DOMAIN_MISMATCH');
    assert.doesNotMatch(gaps[0].suggested_rewrite, /\bram\b/, gaps[0].suggested_rewrite);
  });
});
