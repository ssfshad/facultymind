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
 * What a question asks, for the prompt: digits removed (the fact-check only accepts numbers from the data,
 * so a "5 Ω resistor" in the topic would only tempt the model into a rejected reply), at most ~100 characters.
 */
function topicOf(text) {
  const t = String(text || '')
    .replace(/^\s*(?:Q(?:uestion)?\s*)?\d+\s*[a-z]?\s*[.):-]\s*/i, '')        // "Q3." / "3)" numbering
    .replace(/[([]\s*\d+(?:\.\d+)?\s*(?:marks?|m)\s*[)\]]/gi, ' ')             // "(5 marks)", "[10M]"
    .replace(/\d+(?:[.,]\d+)*/g, ' ')
    .replace(/\s+([,.;:?)])/g, '$1').replace(/\s+/g, ' ').trim();
  if (t.length <= 100) return t;
  return t.slice(0, 100).replace(/\s+\S*$/, '') + '…';
}

/** Question number → { topic, bloom } from the analysed paper the course's marks sheet was joined to (meta.paper_id). */
function paperTopics(db, paperId) {
  if (paperId == null) return {};
  try {
    const a = require('../../database/queries/blooms-analyses').getAnalysis(db, Number(paperId));
    if (!a) return {};
    const out = {};
    for (const q of require('./paper-join').paperQuestions(a.result)) {
      const topic = topicOf(q.text);
      if (topic) out[q.num] = { topic, bloom: q.bloom_level || null };
    }
    return out;
  } catch (_) { return {}; }   // a missing or unreadable paper only costs the topic, never the explanation
}

/**
 * FACTS for the prompt and the checker:
 * { course:{code,name}, threshold, clos:[{code, avg, below_count, graded, assessments:[{name, avg_pct, max, topic?, bloom?}]}] }
 * topic/bloom only for question columns of a sheet joined to an analysed paper.
 * Only CLOs with attainment data. Contains no student names or IDs.
 */
function buildFacts(db, courseId, attainment) {
  const course = db.prepare('SELECT code, name FROM courses WHERE id=?').get(courseId) || {};
  const { meta, marks } = queries.getCourseData(db, courseId);
  const threshold = meta.threshold || 60;
  const nameOf = assessmentNames(db, courseId);
  const topics = paperTopics(db, meta.paper_id);
  const questionNum = {};
  for (const c of db.prepare("SELECT col_key, ordinal FROM assessment_columns WHERE course_id=? AND indicator='Question'").all(courseId)) {
    questionNum[c.col_key] = String(c.ordinal);
  }
  const clos = [];
  for (const [code, att] of Object.entries(attainment.clo || {})) {
    const map = (meta.clo_map || {})[code] || {};
    const keys = Object.keys(map).filter(k => (meta.max_marks || {})[k] > 0);
    // same "graded" rule as the engine: in a marks-sheet course a student counts once they have a mark in a mapped column
    const rows = meta.flexible ? marks.filter(r => keys.some(k => r[k] != null)) : marks;
    const assessments = keys.map(k => {
      const scored = rows.filter(r => r[k] != null);
      const avg = scored.length ? scored.reduce((s, r) => s + (r[k] / meta.max_marks[k]) * 100, 0) / scored.length : null;
      const t = topics[questionNum[k]];
      return { name: nameOf(k), avg_pct: avg == null ? null : r1(avg), max: meta.max_marks[k], ...(t ? { topic: t.topic, ...(t.bloom ? { bloom: t.bloom } : {}) } : {}) };
    }).filter(a => a.avg_pct != null);
    clos.push({ code, avg: att.avg, below_count: att.below_count, graded: rows.length, assessments });
  }
  return { course: { code: course.code, name: course.name }, threshold, clos };
}

const BLOOM_VERB = { C1: 'remember', C2: 'understand', C3: 'apply', C4: 'analyse', C5: 'evaluate', C6: 'create' };
const shortTopic = (t) => (t.length <= 60 ? t : t.slice(0, 60).replace(/\s+\S*$/, '') + '…');

/** Plain explanation written by code from FACTS alone (used when the model is off or fails the check twice). */
function fallbackExplanation(facts) {
  const weak = failingClos(facts);
  const clos = weak.map(c => {
    const worst = [...c.assessments].sort((a, b) => a.avg_pct - b.avg_pct)[0];
    return {
      code: c.code,
      why: `${c.code} averaged ${c.avg}% against a ${facts.threshold}% threshold; ${c.below_count} of ${c.graded} students were below it.`
        + (worst ? ` The weakest assessment was ${worst.name} at ${worst.avg_pct}%${worst.topic ? ` ("${worst.topic}")` : ''}.` : ''),
      actions: [!worst
        ? `Review how ${c.code} is taught and assessed before the next assessment.`
        : worst.topic
          ? `Reteach "${shortTopic(worst.topic)}" with a worked example, then set a practice question of the same ${BLOOM_VERB[worst.bloom] ? `"${BLOOM_VERB[worst.bloom]}" ` : ''}type before the next assessment.`
          : `Reteach the topic assessed by ${worst.name} and give practice of the same question type before the next assessment.`],
    };
  });
  const summary = weak.length
    ? `${weak.map(c => c.code).join(', ')} ${weak.length === 1 ? 'is' : 'are'} below the attainment target.`
    : 'Every CLO meets the attainment target.';
  return { summary, clos };
}

// EXPLAIN-DUP (issue #6, 2026-12-25): the model sometimes ends "why" with the actions ("… Actions: reteach X"),
// or repeats an action as a sentence of it, and the card and the BAETE PDF then show the first action twice
// (they print "why" and then the actions list). "why" keeps its explanation only. Done in code rather than by a
// new prompt line: the prompt is the one the laptop runs were measured with, and no local model is at hand here
// to measure a changed one.
const ACTIONS_TAIL = /\s*(?:\b(?:recommended |suggested |next |possible )?actions?(?: to take)?|\bwhat to change|\bnext steps?|\brecommendations?)\s*[:–—-]\s[\s\S]*$/i;
const sameWords = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const MIN_WHY = 20;      // never cut the whole explanation away: a "why" that is only actions is left for the teacher to see
function cleanWhy(why, actions) {
  let w = String(why == null ? '' : why);
  const cut = w.replace(ACTIONS_TAIL, '');
  if (cut.trim().length >= MIN_WHY) w = cut;
  const acts = new Set((Array.isArray(actions) ? actions : []).map(sameWords).filter(Boolean));
  if (acts.size) {
    const kept = w.split(/(?<=[.!?])\s+/).filter((s) => !acts.has(sameWords(s)));
    if (kept.join(' ').trim().length >= MIN_WHY) w = kept.join(' ');
  }
  return w.trim();
}
/** The model's reply with each "why" cleaned. -> { text, obj } (obj null when the reply is not the expected JSON). */
function cleanReply(text) {
  try {
    const m = /\{[\s\S]*\}/.exec(String(text || ''));
    const obj = m ? JSON.parse(m[0]) : null;
    if (!obj || !Array.isArray(obj.clos)) return { text, obj: null };
    obj.clos = obj.clos.map((c) => (c && typeof c === 'object' && typeof c.why === 'string' ? { ...c, why: cleanWhy(c.why, c.actions) } : c));
    return { text: JSON.stringify(obj), obj };
  } catch (_) { return { text, obj: null }; }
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
      // EXPLAIN-DUP: cleaned first, so what is checked is exactly what is shown.
      const cleaned = cleanReply(text);
      const check = checkExplanation(facts, cleaned.text);
      if (check.ok) {
        const obj = cleaned.obj || JSON.parse(/\{[\s\S]*\}/.exec(text)[0]);
        return { source: 'ai', summary: obj.summary, clos: obj.clos, ms: Date.now() - t0, attempts: attempt };
      }
      note = 'The AI answer did not match the figures, so this explanation was written from the figures alone.';
    }
  }
  return { source: 'rules', ...fallbackExplanation(facts), note, ms: Date.now() - t0 };
}

module.exports = { buildFacts, fallbackExplanation, explainWeakClos, topicOf, cleanWhy };
