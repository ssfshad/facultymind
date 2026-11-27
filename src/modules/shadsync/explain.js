'use strict';

/**
 * explain.js — hero flow step: "why is each weak CLO weak, and what to change".
 *
 * ShadSync (code) decides which CLOs are weak and builds FACTS (averages and counts only — no names, no IDs);
 * the local model writes the "why" and the "actions"; explain-check.js verifies every number against FACTS.
 * A reply that fails the check is retried once, then replaced by a plain explanation written by code
 * (source: 'rules'). Student aggregates stay on this machine: the call is localOnly (Ollama or nothing).
 *
 * The request (prompt, schema, maxTokens) is the one eval/tools/model-compare.js measures.
 */

const queries = require('./shadsync-queries');
const { checkExplanation, failingClos } = require('./explain-check');
const { cloGapExplanationPrompt, cloGapExplanationSchema } = require('../../prompts/templates/clo-gap-explanation');

const r1 = (x) => Math.round(x * 10) / 10;

/** Display name of an assessment key: question columns "Q3", CIA columns "MT 2", legacy keys "Midterm". */
function assessmentNames(db, courseId) {
  const names = {};
  for (const c of db.prepare('SELECT col_key, indicator, ordinal FROM assessment_columns WHERE course_id=?').all(courseId)) {
    names[c.col_key] = c.indicator === 'Question' ? `Q${c.ordinal}` : `${c.indicator} ${c.ordinal}`;
  }
  return (key) => names[key] || key.replace(/_/g, ' ').replace(/^./, ch => ch.toUpperCase());
}

/**
 * FACTS for the prompt and the checker:
 * { course:{code,name}, threshold, clos:[{code, avg, below_count, graded, assessments:[{name, avg_pct, max}]}] }
 * Only CLOs with attainment data. Contains no student names or IDs.
 */
function buildFacts(db, courseId, attainment) {
  const course = db.prepare('SELECT code, name FROM courses WHERE id=?').get(courseId) || {};
  const { meta, marks } = queries.getCourseData(db, courseId);
  const threshold = meta.threshold || 60;
  const nameOf = assessmentNames(db, courseId);
  const clos = [];
  for (const [code, att] of Object.entries(attainment.clo || {})) {
    const map = (meta.clo_map || {})[code] || {};
    const keys = Object.keys(map).filter(k => (meta.max_marks || {})[k] > 0);
    // same "graded" rule as the engine: in a marks-sheet course a student counts once they have a mark in a mapped column
    const rows = meta.flexible ? marks.filter(r => keys.some(k => r[k] != null)) : marks;
    const assessments = keys.map(k => {
      const scored = rows.filter(r => r[k] != null);
      const avg = scored.length ? scored.reduce((s, r) => s + (r[k] / meta.max_marks[k]) * 100, 0) / scored.length : null;
      return { name: nameOf(k), avg_pct: avg == null ? null : r1(avg), max: meta.max_marks[k] };
    }).filter(a => a.avg_pct != null);
    clos.push({ code, avg: att.avg, below_count: att.below_count, graded: rows.length, assessments });
  }
  return { course: { code: course.code, name: course.name }, threshold, clos };
}

/** Plain explanation written by code from FACTS alone (used when the model is off or fails the check twice). */
function fallbackExplanation(facts) {
  const weak = failingClos(facts);
  const clos = weak.map(c => {
    const worst = [...c.assessments].sort((a, b) => a.avg_pct - b.avg_pct)[0];
    return {
      code: c.code,
      why: `${c.code} averaged ${c.avg}% against a ${facts.threshold}% threshold; ${c.below_count} of ${c.graded} students were below it.`
        + (worst ? ` The weakest assessment was ${worst.name} at ${worst.avg_pct}%.` : ''),
      actions: [worst
        ? `Reteach the topic assessed by ${worst.name} and give practice of the same question type before the next assessment.`
        : `Review how ${c.code} is taught and assessed before the next assessment.`],
    };
  });
  const summary = weak.length
    ? `${weak.map(c => c.code).join(', ')} ${weak.length === 1 ? 'is' : 'are'} below the attainment target.`
    : 'Every CLO meets the attainment target.';
  return { summary, clos };
}

/**
 * @param {object} facts   from buildFacts
 * @param {object} router  model-router (send, isLocalEnabled)
 * @returns {Promise<{source:'ai'|'rules'|'none', summary, clos, note?, ms}>}
 *   ai    = model reply that passed the fact-check
 *   rules = code-written (model off, unavailable, or failed the check twice); note says why
 *   none  = no weak CLO, nothing to explain
 */
async function explainWeakClos(facts, router) {
  const t0 = Date.now();
  if (!failingClos(facts).length) return { source: 'none', ...fallbackExplanation(facts), ms: 0 };

  const prompt = cloGapExplanationPrompt(facts);
  const opts = { systemPrompt: prompt.system, isJson: true, jsonSchema: cloGapExplanationSchema(facts), maxTokens: 900, localOnly: true };
  let note = '';
  if (router.isLocalEnabled && !router.isLocalEnabled()) {
    note = 'Turn on Local AI in Settings for AI explanations. Attainment figures stay on this computer.';
  } else {
    for (let attempt = 1; attempt <= 2; attempt++) {
      let text = '';
      try { text = (await router.send(prompt.user, {}, opts)).text; }
      catch (e) {
        note = e && e.code === 'LOCAL_ONLY_UNAVAILABLE'
          ? 'The local AI (Ollama) is not running, so this explanation was written from the figures alone.'
          : 'The local AI did not answer, so this explanation was written from the figures alone.';
        break;
      }
      const check = checkExplanation(facts, text);
      if (check.ok) {
        const obj = JSON.parse(/\{[\s\S]*\}/.exec(text)[0]);
        return { source: 'ai', summary: obj.summary, clos: obj.clos, ms: Date.now() - t0, attempts: attempt };
      }
      note = 'The AI answer did not match the figures, so this explanation was written from the figures alone.';
    }
  }
  return { source: 'rules', ...fallbackExplanation(facts), note, ms: Date.now() - t0 };
}

module.exports = { buildFacts, fallbackExplanation, explainWeakClos };
