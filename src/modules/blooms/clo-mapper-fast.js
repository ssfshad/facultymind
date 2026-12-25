/**
 * clo-mapper-fast.js — FacultyMind ShadSync OBE Engine
 *                      Deterministic CLO → Bloom's Taxonomy Mapper
 *
 * RUNTIME EXECUTION PIPELINE (authoritative spec — do not deviate)
 * ═══════════════════════════════════════════════════════════════════
 *
 * STATE 0 — SANITIZATION & LAYOUT CLEANING
 *   Strip leading metadata: "Question N", "CLO-N", "[N Marks]"
 *   Trim whitespace. Empty string → immediate REJECT.
 *
 * STATE 1 — PRE-VALIDATION FILTER (Measurability & Domain Guardrails)
 *   1a. MEASURABILITY CHECKER
 *       Scan for unmeasurable state-of-mind phrases from VERBS_TO_AVOID
 *       + UNMEASURABLE_PHRASES list. If found → REJECTED (NON_MEASURABLE).
 *   1b. CORE DOMAIN GATEKEEPER
 *       Scan for behavioral coordination, affective engagement, or fine
 *       motor execution (AFFECTIVE_INDICATORS + PSYCHOMOTOR_INDICATORS).
 *       If found → REJECTED (NON_COGNITIVE).
 *   Domain check runs BEFORE measurability so "Collaborate...demonstrate
 *   appreciation" gets the correct NON_COGNITIVE label.
 *   D7: this gate is for CLO statements. An exam question that leads with a
 *   task verb is not rejected for a phrase further on (see isCloStatement).
 *
 * STATE 2 — TOKEN EXTRACTION & ALIGNMENT
 *   1. MULTI-WORD PHRASE HIGHEST PRIORITY
 *      Check PHRASE_VERBS table first ("set up" → C6, "break down" → C4).
 *      Once matched, terminate search. Do not read downstream tokens.
 *   2. CASE-INSENSITIVE FIRST-TOKEN COMMAND MATCHING
 *      Scan sentence-by-sentence. First sentence that starts with a
 *      dictionary verb is the command sentence. Take its verb.
 *      Scenario sentences ("You are reviewing...") are skipped.
 *   3. FALLBACK
 *      If no imperative sentence found, take the first dictionary verb
 *      anywhere in the question text.
 *
 * STATE 3 — ANTI-DISTRACTION NOUN DECOUPLING
 *   Cognitive level is determined SOLELY by the root command verb.
 *   Technical nouns ("riverpod notifier", "CRDT engine", "widget tree")
 *   do NOT influence the level. Once the leading verb is identified,
 *   its classification stands absolute.
 *
 * OUTPUT SCHEMA (per question)
 *   { status, blooms_level, matched_verb, confidence }
 *   status: "ACCEPTED" | "REJECTED (NON_MEASURABLE)" | "REJECTED (NON_COGNITIVE)"
 *
 * This module never calls any AI. It is 100% deterministic and offline.
 * The LLM is only invoked downstream for genuinely low-confidence residue
 * (typically 0 questions on well-formed exam papers).
 */

'use strict';

const { BLOOMS_VERBS, BLOOMS_NAMES, VERBS_TO_AVOID } = require('../../prompts/templates/blooms-verbs');

// BLOOM-P5: verbs common on engineering exam papers that the objective-writing lists lack. They are
// read only as a sentence's leading imperative (LEADING_ONLY: several are also nouns, "the code",
// "merge sort", "a plot") and a rule answer resting on one is never "high" (MEDIUM_ONLY).
const EXAM_VERBS = {
  derive: 'C3', obtain: 'C3', represent: 'C3', simplify: 'C3', minimize: 'C3', maximize: 'C3',
  plot: 'C3', insert: 'C3', sort: 'C3', encrypt: 'C3', decrypt: 'C3', program: 'C3', code: 'C3',
  give: 'C1',
};

// ── Verb index (built once at module load) ────────────────────────────────────
// Map of base-form verb → array of Bloom's levels it appears in.
//   "apply"   → ['C3']
//   "compare" → ['C4', 'C5']
//   "select"  → ['C1', 'C2', 'C4', 'C5']
const VERB_INDEX = (() => {
  const idx = {};
  for (const level of Object.keys(BLOOMS_VERBS)) {
    for (const verb of BLOOMS_VERBS[level]) {
      const v = verb.toLowerCase();
      if (!idx[v]) idx[v] = [];
      if (!idx[v].includes(level)) idx[v].push(level);
    }
  }
  // Exam-paper verbs missing from the reference lists. Kept here, not in
  // blooms-verbs.js, because that file is also injected into LLM prompts as the
  // authoritative dictionary; these only help the rule engine.
  const EXTRA_VERBS = {
    mention: 'C1', execute: 'C3',
    dissect: 'C4', deconstruct: 'C4',
    architect: 'C6', draft: 'C6',
  };
  for (const [v, level] of Object.entries({ ...EXTRA_VERBS, ...EXAM_VERBS })) {
    if (!idx[v]) idx[v] = [];
    if (!idx[v].includes(level)) idx[v].push(level);
  }
  return idx;
})();

// BLOOM-P5: verbs whose level depends on the task (find a fact vs find a current, draw a figure vs
// draw a DFA, a proof vs a calculation, evaluate a judgement vs evaluate an integral). A rule answer
// resting on one of them, or on an added exam verb, is never "high" confidence.
const CONTEXT_DEPENDENT = new Set(['find', 'draw', 'write', 'convert', 'trace', 'prove', 'perform', 'measure',
  'differentiate', 'integrate', 'evaluate', 'determine', 'show']);
const MEDIUM_ONLY  = new Set([...CONTEXT_DEPENDENT, ...Object.keys(EXAM_VERBS)]);
// Words in the same sentence that settle which sense a context-dependent verb has (see the confidence rule).
const SETTLED_BY = {
  evaluate: /\b(?:recommend\w*|justif\w*|better|best|prefer\w*|merits?|drawbacks?|trade-?offs?)\b/i,
};
const LEADING_ONLY = new Set(Object.keys(EXAM_VERBS));
// "Give" carries no task of its own ("Give examples.", "Give reasons."): next to a real imperative it
// adds no level; alone it is a weak C1.
const WEAK_VERBS = new Set(['give']);

// Avoid-set for O(1) check (single-word entries)
const AVOID_SET = new Set(VERBS_TO_AVOID.map(v => v.toLowerCase()));

// ── STEP 0: PRE-VALIDATION GATE ──────────────────────────────────────────────
// Before any Bloom's mapping, every objective must pass two absolute checks:
//
//   CHECK A — MEASURABILITY:
//     Scan for phrases that describe unmeasurable states of mind.
//     These are explicitly banned by Bloom's best practices.
//     Source: VERBS_TO_AVOID in blooms-verbs.js + extended multi-word phrases.
//     Output: { valid: false, reason: 'NON_MEASURABLE', phrase }
//
//   CHECK B — COGNITIVE DOMAIN:
//     Bloom's C1–C6 covers only the COGNITIVE domain.
//     Affective domain (values, attitudes, collaboration, appreciation) and
//     Psychomotor domain (fine motor, physical execution, asset polishing)
//     must be rejected — they cannot be mapped to C1–C6.
//     Output: { valid: false, reason: 'NON_COGNITIVE', domain, indicator }
//
// If both checks pass: { valid: true }
// Callers must check valid === false and surface the rejection to the user
// instead of attempting a C1–C6 mapping.

// Multi-word unmeasurable phrases not caught by single-word AVOID_SET
const UNMEASURABLE_PHRASES = [
  'develop a familiarity', 'develop familiarity', 'develop a deep familiarity',
  'develop an understanding', 'develop understanding',
  'develop an appreciation', 'develop appreciation',
  'develop a knowledge', 'develop knowledge of',
  'gain familiarity', 'gain an understanding', 'gain appreciation',
  'build familiarity', 'build an understanding',
  'become familiar', 'become acquainted',
  'be familiar with', 'be acquainted with',
  'be aware of', 'be knowledgeable about',
  'have an understanding', 'have knowledge of',
  'appreciation for', 'awareness of', 'understanding of',
  'knowledge of', 'familiarity with', 'acquainted with',
  'familiar with',
  'thoroughly familiar', 'intuitively familiar', 'deeply familiar',
  'intuitive understanding', 'develop an intuitive',
  'completely memorize', 'memorize the entire', 'memorize all',
  'interested in', 'interest in', 'enjoyment of',
  'capable of', 'comprehension of', 'cognizant of',
];

// Affective domain indicators — interpersonal, emotional, values-based actions
// that belong to Krathwohl's Affective Taxonomy, not Bloom's Cognitive.
const AFFECTIVE_INDICATORS = [
  { pattern: /\bcollaborate\b/i,                    domain: 'Affective', note: 'interpersonal coordination' },
  { pattern: /\bcoordinate\s+with\b/i,              domain: 'Affective', note: 'interpersonal coordination' },
  { pattern: /\bcooperate\b/i,                      domain: 'Affective', note: 'interpersonal coordination' },
  { pattern: /\bappreciate\b/i,                     domain: 'Affective', note: 'values/attitude' },
  { pattern: /\binternalize\b/i,                    domain: 'Affective', note: 'values internalization' },
  { pattern: /\bvalue\b.{0,30}\bteam\b/i,           domain: 'Affective', note: 'team values' },
  { pattern: /\bembrace\b.{0,30}\b(team|culture|diversity)\b/i, domain: 'Affective', note: 'cultural attitude' },
  { pattern: /\bshow\s+(?:an?\s+)?appreciation\b/i, domain: 'Affective', note: 'appreciation (affective)' },
  { pattern: /\bdevelop\s+(?:a\s+)?(?:deep\s+)?(?:sense\s+of|appreciation\s+for|respect\s+for)\b/i, domain: 'Affective', note: 'affective growth' },
  { pattern: /\balign\b.{0,40}\b(team|peer|stakeholder|collaborat)\b/i, domain: 'Affective', note: 'team alignment' },
  { pattern: /\bengag[ei]\b.{0,30}\b(peer|team|stakeholder)\b/i,        domain: 'Affective', note: 'peer engagement' },
];

// Psychomotor domain indicators — physical execution, fine motor, asset manipulation
const PSYCHOMOTOR_INDICATORS = [
  { pattern: /\bpolish(?:ing)?\b.{0,40}\b(animation|asset|ui|visual|graphic)\b/i, domain: 'Psychomotor', note: 'fine motor / asset execution' },
  { pattern: /\bmanipulate\b.{0,30}\b(asset|animation|sprite|texture)\b/i,        domain: 'Psychomotor', note: 'physical asset manipulation' },
  { pattern: /\bdemonstrate\b.{0,40}\b(appreciation|aesthetic|interpersonal)\b/i, domain: 'Psychomotor/Affective', note: 'non-cognitive demonstration' },
  { pattern: /\bdemonstrate\b.{0,50}\b(ownership|professionalism|leadership|attitude|commitment|responsibility|ethics|ethical)\b/i, domain: 'Affective', note: 'professional attitude (affective)' },
];

/**
 * Pre-validation gate — run BEFORE any Bloom's mapping.
 * @param {string} text  — the raw objective / question text
 * @returns {{ valid: boolean, reason?: string, detail?: string }}
 */
function validateObjective(text) {
  const t = text.toLowerCase();

  // ── Check B first: non-cognitive domain ──────────────────────────────
  // Domain check runs BEFORE measurability so "Collaborate...demonstrate
  // appreciation" gets labelled NON_COGNITIVE, not NON_MEASURABLE.
  for (const ind of AFFECTIVE_INDICATORS) {
    if (ind.pattern.test(text)) {
      return {
        valid:  false,
        reason: 'NON_COGNITIVE',
        detail: `Objective belongs to the Affective domain (${ind.note}), not Bloom's Cognitive C1–C6. Rewrite with a cognitive action verb.`,
      };
    }
  }
  for (const ind of PSYCHOMOTOR_INDICATORS) {
    if (ind.pattern.test(text)) {
      return {
        valid:  false,
        reason: 'NON_COGNITIVE',
        detail: `Objective belongs to the Psychomotor domain (${ind.note}), not Bloom's Cognitive C1–C6. Rewrite with a cognitive action verb.`,
      };
    }
  }

  // ── Check A: unmeasurable phrases ────────────────────────────────────
  // Objective written around a state of mind: "Students will know / understand /
  // learn ...". The single-word avoid verbs are only flagged elsewhere, so a
  // full objective built on one would otherwise slip through as merely "flag".
  const stateOfMind = t.match(/\b(?:students?|learners?)\s+(?:will|should|must|can)\s+(?:be\s+able\s+to\s+)?(know|understand|learn|comprehend|realize|believe|appreciate)\b/);
  if (stateOfMind) {
    return {
      valid:  false,
      reason: 'NON_MEASURABLE',
      detail: `"${stateOfMind[1]}" describes a state of mind, not an observable action. Rewrite using a measurable action verb (e.g. "explain", "apply", "analyze").`,
    };
  }
  for (const phrase of UNMEASURABLE_PHRASES) {
    if (t.includes(phrase.toLowerCase())) {
      return {
        valid:  false,
        reason: 'NON_MEASURABLE',
        detail: `Contains non-measurable phrase: "${phrase}". Rewrite using a measurable action verb (e.g. "explain", "apply", "analyze").`,
      };
    }
  }
  for (const phrase of VERBS_TO_AVOID) {
    if (phrase.includes(' ') && t.includes(phrase.toLowerCase())) {
      return {
        valid:  false,
        reason: 'NON_MEASURABLE',
        detail: `Contains non-measurable phrase: "${phrase}". Rewrite using a measurable action verb.`,
      };
    }
  }

  return { valid: true };
}

// D7 (BLOOM-P5): the measurability gate is for CLO statements, not exam questions. An exam question that
// leads with a measurable task ("Design a robot arm capable of …", "Using your knowledge of Ohm's law,
// find …") is no longer rejected for a phrase further on. The full gate still runs on statements about the
// learner ("Students will …"), on text with no task verb in front, and on text whose lead clause is itself
// affective, psychomotor or a state of mind ("Demonstrate professional ethics …", "Gain familiarity with …").
const LEARNER_LEAD = /^\W*(?:(?:upon|on|after|by\s+the\s+end\s+of)\b[^,]{0,80},\s*)?(?:the\s+|all\s+|each\s+)?(?:students?|learners?|graduates?|participants?|trainees?)\s+(?:will|should|must|can|shall|would|are\s+(?:expected\s+|able\s+)to|be\s+able\s+to)\b|^\W*be\s+able\s+to\b/i;

/** "Students will …" / "Upon completion, learners can …": written about the learner, i.e. a CLO statement. */
function isCloStatement(text) {
  return LEARNER_LEAD.test(String(text || ''));
}

// A light verb whose object, a few words on, is a state of mind: "Develop a deep, intuitive appreciation for
// …", "Demonstrate an understanding of …", "Show a sense of responsibility".
const STATE_LEAD = /^(?:develop|gain|acquire|show|demonstrate|display|exhibit|become|be|attain|achieve|foster|cultivate|possess)\b(?:[\s,]+[\w'-]+){0,5}?[\s,]+(?:appreciation|understanding|familiarity|awareness|knowledge\s+of|interest\s+in|sense\s+of|respect\s+for|ownership|professionalism|commitment|responsibilit(?:y|ies)|attitudes?|enjoyment|comprehension|passion|curiosity|confidence|ethics|empathy)\b/i;

/** True when the text opens with an affective / psychomotor act or an unmeasurable phrase. */
function leadIsNonCognitive(text) {
  const lead = String(text || '').replace(/^[^A-Za-z]+/, '');
  const low = lead.toLowerCase();
  for (const ind of [...AFFECTIVE_INDICATORS, ...PSYCHOMOTOR_INDICATORS]) {
    const m = ind.pattern.exec(lead);
    if (m && m.index === 0) return true;
  }
  return STATE_LEAD.test(lead)
      || UNMEASURABLE_PHRASES.some(p => low.startsWith(p.toLowerCase()))
      || VERBS_TO_AVOID.some(p => p.includes(' ') && low.startsWith(p.toLowerCase()));
}

// ── Tiny morphology — strip common English suffixes to reach base form ───────
// Not perfect, but covers 99% of textbook verb forms. We deliberately avoid
// shipping a full lemmatiser (heavy, async, and not needed for verb matching).
function toBaseForm(word) {
  let w = word.toLowerCase().replace(/[^a-z\-]/g, '');
  if (!w) return '';

  // Direct match wins
  if (VERB_INDEX[w]) return w;

  // Common irregulars we care about
  const IRREG = {
    'wrote': 'write', 'written': 'write',
    'drew': 'draw', 'drawn': 'draw',
    'told': 'tell',
    'built': 'build',
    'chose': 'choose', 'chosen': 'choose',
    'gave': 'give',
    'made': 'make',
    'shown': 'show', 'showed': 'show',
    'taught': 'teach',
    'thought': 'think',  // in VERBS_TO_AVOID — that's fine
  };
  if (IRREG[w]) return IRREG[w];

  // BLOOM-P5: British spellings (analyse, summarised, categorising, minimise) are looked up as -ize / -yze.
  const us = w.replace(/is(e|ed|es|ing)$/, 'iz$1').replace(/ys(e|ed|es|ing)$/, 'yz$1');
  if (us !== w) {
    const b = toBaseForm(us);
    if (VERB_INDEX[b]) return b;
  }

  // Suffix stripping — try most specific first
  const trials = [];
  if (w.endsWith('ies'))  trials.push(w.slice(0, -3) + 'y');     // applies → apply
  if (w.endsWith('ied'))  trials.push(w.slice(0, -3) + 'y');     // applied → apply
  if (w.endsWith('ying')) trials.push(w.slice(0, -4) + 'y');     // applying → apply
  if (w.endsWith('ing'))  trials.push(w.slice(0, -3));           // building → build
  if (w.endsWith('ing'))  trials.push(w.slice(0, -3) + 'e');     // writing → write
  if (w.endsWith('ed'))   trials.push(w.slice(0, -2));           // analyzed → analyze (close)
  if (w.endsWith('ed'))   trials.push(w.slice(0, -1));           // → analyze (with 'e' kept)
  if (w.endsWith('ed'))   trials.push(w.slice(0, -2) + 'e');     // → analyze
  if (w.endsWith('s'))    trials.push(w.slice(0, -1));           // applies (handled), develops → develop
  if (w.endsWith('es'))   trials.push(w.slice(0, -2));           // analyzes → analyze
  if (w.endsWith('ses'))  trials.push(w.slice(0, -2));

  for (const t of trials) {
    if (VERB_INDEX[t]) return t;
  }
  return w; // unknown — return as-is, caller will treat as unresolved
}

// ── Question splitter ────────────────────────────────────────────────────────
// Split raw exam text (often OCR-noisy) into a list of individual questions.
//
// Strategy:
//   Pass 1 — find main question boundaries (1., 2., Q1, Question 1) at the
//            start of a line OR after sentence punctuation. Use offsets so
//            we can capture each main's body exactly.
//   Pass 2 — within each main's body, find sub-letter parts (a), b), c.).
//            Re-split into Q1(a), Q1(b) etc. Without letters, roman parts that
//            are each a task, (i) … (ii) …, become Q1(i), Q1(ii) (D15).
//   Pre-pass — marks tokens ("[4]", "(5 marks)") and the CLO / level tags a paper
//            prints ("CLO2 [C1,C3]") are blanked out with spaces of the same length,
//            so they no longer confuse the markers while every offset still points
//            into the same text. Each question then reads back the tokens inside its
//            own span: its printed level and CLO (BLOOM-P3) and its own marks (D3, D6).

// ── Printed tags and marks tokens ───────────────────────────────────────────
// BLOOM-P3: the level / CLO printed next to a question: "CLO2 [C1,C3]", "[CLO2, C4]", "[CLO-2, C/3]",
// "(CO1, C6)", "(CO2)", "CLO1 C/3", "[C1,C3]".
const T_LVL   = String.raw`C\s*[-\/]?\s*[1-6](?!\d)`;
const T_LVLS  = String.raw`${T_LVL}(?:\s*[,;\/&]\s*${T_LVL})*`;
const T_CODE  = String.raw`C(?:L)?O\s*[-.]?\s*\d{1,2}(?!\d)`;
const TAG_SRC = [
  String.raw`\[\s*${T_CODE}(?:\s*[,;:\/]?\s*${T_LVLS})?\s*\]`,                              // [CLO2, C4]  [CLO-2, C/3]  [CLO2]
  String.raw`\(\s*${T_CODE}(?:\s*[,;:\/]?\s*${T_LVLS})?\s*\)`,                              // (CO1, C6)  (CO2)
  String.raw`\bCLO\s*[-.]?\s*\d{1,2}(?!\d)(?:\s*\[\s*${T_LVLS}\s*\]|\s*,?\s*${T_LVLS})?`,    // CLO2 [C1,C3]  CLO1 C/3  CLO3
  String.raw`\[\s*${T_LVLS}\s*\]`,                                                           // [C1,C3]
].join('|');

// Marks are read only where marks are printed. D5: "[10]" right after an identifier is an index
// (int A[10], arr[i][2]), not marks.
const M_NUM = String.raw`\d{1,3}(?:\.\d{1,2})?`;
// "(2)" after "equation", "Fig." or "step" is a reference, not marks; "… each step. (2)" ends a sentence.
const M_NOT_REF = String.raw`(?<!\b(?:(?:eq|eqn|fig|ex|no)\.?|equation|figure|table|step|law|rule|line|page|section|chapter|example|problem|question|part|case|exercise)\s*)`;
const MARKS_SRC = [
  String.raw`(?<![\w\])])\[\s*(${M_NUM}(?:\s*\+\s*${M_NUM})*)\s*(?:marks?|m)?\s*\]`,               // [4]  [5 marks]  [10M]  [2+3]
  String.raw`\(\s*(${M_NUM})\s*marks?\s*\)`,                                                    // (5 marks)
  String.raw`${M_NOT_REF}(?<![\w\])])\(\s*(${M_NUM})\s*\)(?=[ \t]*(?:$|${TAG_SRC}))`,           // (5) at the end of the line / before a tag
  String.raw`(?<![\w.\/])\d{1,2}\s*[×xX*]\s*\d{1,2}(?:\.\d{1,2})?\s*=\s*(${M_NUM})(?=[ \t]*(?:$|${TAG_SRC}))`,  // 5×1 =5 (the whole cell)
  String.raw`(?<![\w.\/])(${M_NUM})(?=[ \t]*(?:\(\s*${T_CODE}|\[\s*${T_CODE}|\bCLO\s*[-.]?\s*\d))`, // 7 CLO1 C/3   3(CO2, C4)
];

/** Marks and printed-tag tokens of a text: [{ start, end, kind: 'marks', value } | { start, end, kind: 'tag', clo, levels }]. */
function findTokens(text) {
  const tokens = [];
  const covered = new Uint8Array(text.length);
  const take = (tk) => { tokens.push(tk); covered.fill(1, tk.start, tk.end); };
  const overlaps = (a, b) => { for (let i = a; i < b; i++) if (covered[i]) return true; return false; };
  const TAG = new RegExp(TAG_SRC, 'gi');
  const CODE = new RegExp(T_CODE, 'i');
  let m;
  while ((m = TAG.exec(text)) !== null) {
    if (!m[0]) { TAG.lastIndex++; continue; }
    const code = CODE.exec(m[0]);
    const rest = code ? m[0].slice(code.index + code[0].length) : m[0];
    const levels = [...rest.matchAll(/C\s*[-\/]?\s*([1-6])(?!\d)/gi)].map(x => `C${x[1]}`);
    take({ start: m.index, end: m.index + m[0].length, kind: 'tag',
      clo: code ? code[0].replace(/[\s.\-]+/g, '').toUpperCase() : null, levels });
  }
  for (const src of MARKS_SRC) {
    const re = new RegExp(src, 'gim');
    while ((m = re.exec(text)) !== null) {
      if (!m[0]) { re.lastIndex++; continue; }
      const start = m.index, end = m.index + m[0].length;
      if (overlaps(start, end)) continue;
      take({ start, end, kind: 'marks', value: m[1].split('+').reduce((s, x) => s + parseFloat(x), 0) });
    }
  }
  return tokens.sort((a, b) => a.start - b.start);
}

/**
 * Max marks of each main question, keyed by question number: { "1": 4, "2": 4 }.
 * Splits on question labels at line starts ("Question-1:", "Q.2", "3.") and adds up every marks token in
 * the chunk, so a question with parts "(a) … [5 marks] (b) … [5 marks]" gets 10. Absent → no key.
 */
function questionMarks(text) {
  const t = String(text).replace(/(?<=[^\n])(Question\s*[-.]?\s*\d{1,2}\b)/gi, '\n$1');
  const marks = findTokens(t).filter(x => x.kind === 'marks');
  const LABEL = /^[ \t]*(?:Q(?:u[a-z]{2,9})?[-.\s]*(\d{1,2})(?!\d|\.\d)|(\d{1,2})[.)](?=\s))/gim;
  const starts = [];
  let m;
  while ((m = LABEL.exec(t)) !== null) {
    starts.push({ idx: m.index, num: String(parseInt(m[1] || m[2], 10)) });
    if (LABEL.lastIndex === m.index) LABEL.lastIndex++;
  }
  const out = {};
  let k = 0;   // marks and label starts are both in text order: one sweep
  starts.forEach((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].idx : t.length;
    while (k < marks.length && marks[k].start < s.idx) k++;
    let sum = 0, found = false;
    for (let j = k; j < marks.length && marks[j].start < end; j++) { sum += marks[j].value; found = true; }
    if (found && out[s.num] == null) out[s.num] = sum;   // first chunk for a number wins (instructions repeat numbers)
  });
  return out;
}

// D2: an "N.B." / "NB:" instruction line (often "… any one from Question 3") is not a question.
const NB_LINE = /^[ \t]*n\.?[ \t]*b\.?[ \t]*(?::|[\-–](?=\s)).*$|^[ \t]*n\.[ \t]*b\.[ \t].*$/gim;
const ROMAN_SEQ = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
// D6: an "Or" separator stands on its own line or follows the end of a sentence ("… flip-flops. [8]\nOr, b)").
// "… using AND and OR" is a gate, not a separator.
const OR_SEP_END = /(?:^|[\n.?!)\]:;])[ \t]*\(?or\)?[ \t]*[,:.\-–]?[ \t]*$/i;   // text that ends with a separator
const SEP_BEFORE = /(?:^|[\n.?!)\]:;])[ \t]*$/;                                  // a separator may start here
const TRAILING_OR = /[\s,.;:]*\(?\bor\b\)?[\s,.:;\-–]*$/i;

/** Text of one question: whitespace collapsed; D17: Bangla removed from mixed text, kept (and flagged) when Bangla is most of it. */
function questionText(raw) {
  const flat = String(raw).replace(/\s+/g, ' ').trim();
  const bn = (flat.match(/[\u0980-\u09FF]/g) || []).length;
  if (!bn) return { text: flat, bangla: false };
  const latin = (flat.match(/[A-Za-z]/g) || []).length;
  if (bn > latin) return { text: flat, bangla: true };
  return { text: flat.replace(/[\u0980-\u09FF]+/g, ' ').replace(/\s+/g, ' ').trim(), bangla: false };
}

/** A part that is a task of its own: starts with a lexicon verb or a wh-word (after "(ii) ", "With …," etc.). */
function startsWithTask(s) {
  const first = (stripPreface(s).split(/[\s,;:.()\[\]]+/).filter(Boolean)[0] || '').toLowerCase();
  return /^(?:what|why|how|which|who|when|where)$/.test(first) || Boolean(VERB_INDEX[toBaseForm(first)]);
}

/**
 * Split an exam paper's text into questions.
 * Each item: { id, text, marks, question_marks, part_marks, printed_level, printed_levels, printed_clo,
 *              alternative_group, alternative_option, bangla_only }
 *   marks            the question's own max marks (whole questions; null for parts)
 *   question_marks   the main question's max marks (every part carries it; OR-alternatives count once)
 *   part_marks       a part's own printed marks (null for whole questions or when not printed)
 * @param {string} rawText
 * @param {{fallback?: boolean}} [opts]  fallback:false → no line-by-line guess when no marker is found
 */
function splitQuestions(rawText, opts = {}) {
  if (!rawText) return [];

  // ── 0. OCR artifact normalization ─────────────────────────────────────
  // Fix specific, confirmed OCR errors before any splitting or verb matching.
  // Rules are conservative — only fix patterns we've seen in real DIU scans.
  // Do NOT use broad character-swap rules (they corrupt valid words).
  let rawNorm = String(rawText)
    // D17: Bangla digits become ASCII ("১." is question 1). Bangla words stay until each question is cut,
    // so a Bangla-only question is flagged instead of vanishing (Fix 7 used to strip U+0980–U+09FF here).
    .replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6))
    // Spaced question number: "Q 1" → "Q1" (Fix 7)
    .replace(/\bQ\s+(\d{1,2})\b/g, 'Q$1')
    // Fix split spaces inside specific known verbs (OCR line-wrap artifacts)
    .replace(/\bAnaly\s+ze\b/gi, 'Analyze')
    .replace(/\bEval\s+uate\b/gi, 'Evaluate')
    .replace(/\bDes\s+ign\b/gi, 'Design')
    .replace(/\bIm\s+plement\b/gi, 'Implement')
    .replace(/\bCon\s+trast\b/gi, 'Contrast')
    .replace(/\bClas\s+sify\b/gi, 'Classify')
    .replace(/\bDif\s+ferentiate\b/gi, 'Differentiate')
    .replace(/\bCon\s+struct\b/gi, 'Construct')
    .replace(/\bFor\s+mulate\b/gi, 'Formulate')
    .replace(/\bCri\s+tique\b/gi, 'Critique')
    .replace(/\bDes\s+cribe\b/gi, 'Describe')
    .replace(/\bDis\s+cuss\b/gi, 'Discuss')
    .replace(/\bCom\s+pare\b/gi, 'Compare')
    .replace(/\bAp\s+praise\b/gi, 'Appraise')
    // Fix capital I misread as lowercase l — only for specific known verbs
    .replace(/\blmplement\b/g, 'Implement')
    .replace(/\blllustrate\b/g, 'Illustrate')
    .replace(/\blnstall\b/g, 'Install')
    .replace(/\blntegrate\b/g, 'Integrate')
    .replace(/\blnvestigate\b/g, 'Investigate')
    .replace(/\blnfer\b/g, 'Infer')
    .replace(/\blnterpret\b/g, 'Interpret')
    .replace(/\blnspect\b/g, 'Inspect')
    // "rn" misread as "m" in common Bloom's verbs (Fix 7)
    .replace(/\blnform\b/g, 'Inform')
    .replace(/\blnstruct\b/g, 'Instruct')
    .replace(/\bExam\s+ine\b/gi, 'Examine')
    .replace(/\bSurn\s+marise\b/gi, 'Summarise');

  // ── 1. Normalize whitespace and table junk ────────────────────────────
  let text = String(rawNorm)
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .replace(/\|/g, ' ')                      // markdown / OCR table pipes
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

  // N.B. / Note lines first: they are instructions, not questions, and often mention "Question 3"
  // ("Only any one from Question 3"), which Step B would otherwise break onto its own line and mistake
  // for a question marker. Removed before the marks are read.
  text = text.replace(NB_LINE, '').replace(/^[ \t]*note[ \t]*:.*$/gim, '').replace(/\n{2,}/g, '\n').trim();

  // Max marks per main question ("[4 marks]", "(5 Marks)", "[4]"), read by question label.
  const marksByNum = questionMarks(text);

  // Step B: insert a newline before every "Question N" marker so the splitter
  // can find them even when the entire paper is pasted as one long line.
  // This handles: "...across the app.Question 2 [5 Marks]GestureDetector..."
  text = text.replace(/(?<=[^\n])(Question\s+\d{1,2}\b)/gi, '\n$1');

  // Step C: re-normalize whitespace after all substitutions
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();

  // ── 2. Blank out marks and printed tags (same length, so offsets into `text` stay valid) ──
  const tokens = findTokens(text);
  let masked = text;
  if (tokens.length) {
    const chars = text.split('');
    for (const tk of tokens) for (let i = tk.start; i < tk.end; i++) if (chars[i] !== '\n') chars[i] = ' ';
    masked = chars.join('');
  }
  const tokIn = (a, b) => {   // tokens starting in [a, b); tokens are sorted by start
    let lo = 0, hi = tokens.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tokens[mid].start < a) lo = mid + 1; else hi = mid; }
    const found = [];
    for (let i = lo; i < tokens.length && tokens[i].start < b; i++) found.push(tokens[i]);
    return found;
  };
  const sumMarks = (toks) => {
    const ms = toks.filter(tk => tk.kind === 'marks');
    return ms.length ? ms.reduce((s, tk) => s + tk.value, 0) : null;
  };
  const printed = (toks) => {
    const tags = toks.filter(tk => tk.kind === 'tag');
    const levels = [...new Set(tags.flatMap(tk => tk.levels))];
    return { printed_level: levels[0] || null, printed_levels: levels, printed_clo: (tags.find(tk => tk.clo) || {}).clo || null };
  };
  const item = (id, rawBody, toks, extra, defaults) => {
    const { text: qText, bangla } = questionText(rawBody);
    const own = printed(toks);
    const tags = (own.printed_levels.length || own.printed_clo || !defaults) ? own : defaults;   // a part without tags takes its question's
    return {
      id, text: qText, marks: null, question_marks: null, part_marks: null,
      ...tags, alternative_group: null, alternative_option: null, bangla_only: bangla,
      ...extra,
    };
  };

  // ── 3. Pass 1: find main question markers ─────────────────────────────
  // Two styles are accepted, and we run two regexes then merge:
  //   Style Q: "Q1", "Q1(a)", "Q.1", "Question 1", "Q1." — flexible after the digit
  //   Style N: "1.", "1)", "1.(a)" — bare numeric, must NOT be preceded by a
  //                                  letter or digit (so "step3" / "1.5" never match)
  //                                  but ANY non-alphanum boundary is OK — including
  //                                  "]" from "[5]" marks brackets in table rows.
  // Both capture: (1) main number, (2) optional inline sub-letter
  // The word may be "Q", "Question", "Ques", or a typo such as "Questrion"; the number may be
  // followed by ".", ")", ":" (e.g. "Question-1:", "Q.2", "Q3)"). A Bangla word may follow (D17).
  const Q_STYLE = /(?:^|[^A-Za-z0-9])Q(?:u[a-z]{2,9})?[-.\s]*(\d{1,2})(?:\s*\(([a-h])\))?\s*[.):]?\s+(?=[A-Za-z(\u0980-\u09FF])/gi;
  // N_STYLE: bare number must be at start of line (after optional whitespace).
  // This prevents "divisible by 5." from being treated as question marker "5."
  // Also accepts a bare number alone on its own line ("4") when text / a sub-part follows
  // (a line left blank by a blanked-out tag is skipped).
  const N_STYLE = /(?:^|\n)[ \t]*(\d{1,2})(?:[ \t]*\(([a-h])\))?(?:[ \t]*[.):][ \t]+(?=[A-Za-z(\u0980-\u09FF])|[ \t]*(?=(?:\n[ \t]*)+[A-Za-z(\u0980-\u09FF])|[ \t]+(?=\(?[a-h][.)][ \t]+[A-Za-z])|[ \t]+(?=[A-Z][a-z]+[ \t]+\S+[ \t]+\S+))/g;
  // (last alternative: "3 Represent the number ..." - a number cell directly followed by a
  //  sentence of 3+ words, as in a table row with an empty sub-letter cell; "2 Hours" is not)

  const markers = [];
  let m;
  Q_STYLE.lastIndex = 0;
  while ((m = Q_STYLE.exec(masked)) !== null) {
    markers.push({ idx: m.index, len: m[0].length, num: String(parseInt(m[1], 10)), sub: m[2] || null });
    if (Q_STYLE.lastIndex === m.index) Q_STYLE.lastIndex++;
  }
  N_STYLE.lastIndex = 0;
  while ((m = N_STYLE.exec(masked)) !== null) {
    markers.push({ idx: m.index, len: m[0].length, num: String(parseInt(m[1], 10)), sub: m[2] || null });
    if (N_STYLE.lastIndex === m.index) N_STYLE.lastIndex++;
  }

  // OCR often reads the digit 1 as a capital I or lower-case l ("Q.I", "Q-l"). Accept that only with an
  // explicit "Q." / "Q-" prefix and a capitalised word after it, so ordinary text is not affected.
  const Q_OCR = /(?:^|[^A-Za-z0-9])Q[-.][ \t]*([Il])[.):]?[ \t]+(?=[A-Z])/g;
  Q_OCR.lastIndex = 0;
  while ((m = Q_OCR.exec(masked)) !== null) {
    markers.push({ idx: m.index, len: m[0].length, num: '1', sub: null });
  }

  // Sort and de-dupe overlapping matches (Q-style and N-style can overlap)
  markers.sort((a, b) => a.idx - b.idx);
  const mains = [];
  for (const mk of markers) {
    const last = mains[mains.length - 1];
    if (last && mk.idx < last.idx + last.len) continue; // overlap → skip
    mains.push({
      num:       mk.num,
      sub:       mk.sub,                    // inline sub-letter (e.g. Q1(a))
      idx:       mk.idx,
      len:       mk.len,
      bodyStart: mk.idx + mk.len,
    });
  }

  // Compute each main's body slice — from end-of-marker to start of next marker.
  // spanEnd = where the next marker's match begins: tokens up to there belong to this main (the body's end,
  // found by walking back over spaces and stops, would also skip a blanked-out "[5]" at the end of the line).
  for (let i = 0; i < mains.length; i++) {
    const start = mains[i].bodyStart;
    const end   = Math.max(start, (i + 1 < mains.length) ? findMarkerStart(masked, mains[i + 1]) : masked.length);
    const raw   = masked.slice(start, end);
    mains[i].body    = raw.trim();
    mains[i].bodyAbs = start + (raw.length - raw.trimStart().length);   // offset of body[0] in `text`
    mains[i].spanEnd = Math.max(end, (i + 1 < mains.length) ? mains[i + 1].idx : masked.length);
  }

  // Helper: from a main's bodyStart, walk back to find where its marker began.
  function findMarkerStart(t, mainObj) {
    let i = mainObj.bodyStart - 1;
    // Skip back through: optional whitespace, then optional .),
    // then optional (sub-letter), then optional . or ), then digits,
    // then optional "Q" or full word "Question"
    while (i > 0 && /\s/.test(t[i])) i--;
    if (t[i] === ')' && /[a-h]/i.test(t[i - 1] || '') && t[i - 2] === '(') i -= 3;   // "3 (a) Summarize": the "(a)" group
    else if (t[i] === '.' || t[i] === ')' || t[i] === ':') i--;
    if (t[i] === ')') {
      i--;
      while (i > 0 && /[a-h]/i.test(t[i])) i--;
      if (t[i] === '(') i--;
    }
    while (i > 0 && /\s/.test(t[i])) i--;
    if (t[i] === '.' || t[i] === ')') i--;
    while (i > 0 && /\d/.test(t[i])) i--;
    while (i > 0 && /[\s\-.]/.test(t[i])) i--;   // "Question-2", "Q.2", "Q 2"
    // Walk back through "Question" or "Q" (case-insensitive)
    if (/[nN]/.test(t[i])) {
      // Possibly end of "Question" — walk back the whole word
      const wordStart = Math.max(0, i - 7);
      const candidate = t.slice(wordStart, i + 1).toLowerCase();
      if (candidate.endsWith('question')) i = wordStart - 1;
      else if (/[qQ]/.test(t[i])) i--;
    } else if (/[qQ]/.test(t[i])) {
      i--;
    }
    return Math.max(0, i + 1);
  }

  // ── 4. Pass 2: split each main body into sub-letter parts ─────────────
  // A main that already had an inline sub-letter (Q1(a)) is that one
  // sub-question, unless later parts follow inside its body (see below).
  // Sub-marker patterns include the typical "(a)" / "a)" but also "Or, b)"
  // which is common in DIU papers when offering an alternative sub-question.
  const SUB_RE = /(?:^|[\n\r.;]|\bOr,?\s*)\s*\(?([a-h])\)?[.)]\s+(?=[A-Za-z\u0980-\u09FF])/gi;
  // D15: roman parts directly under a question, "(i) Define … (ii) Implement …"
  const ROMAN_RE = /(?:^|[\s.;:])\(\s*(i{1,3}|iv|v|vi{1,3}|ix|x)\s*\)[ \t]*(?=[A-Za-z])|(?:^|\n)[ \t]*(i{1,3}|iv|v|vi{1,3}|ix|x)[.)][ \t]+(?=[A-Za-z])/gi;
  // where a sub marker's own label begins inside its match: "(b)" in ".   \n(b) ", "b)" in "Or, b) ". Not the
  // whitespace before it: a match may start at the previous line's full stop, and the blanked-out marks and
  // tag between that stop and the label belong to the previous part.
  const LABEL_AT = /(?:\([ \t]*)?[a-z]{1,4}[ \t]*\)?[.)]?\s*$/i;

  // Body of each sub: from after its marker to just before the next sub's marker
  const cutBodies = (body, subs) => {
    for (let i = 0; i < subs.length; i++) {
      const start = subs[i].bodyStart;
      let end = body.length;
      if (i + 1 < subs.length) {
        if (subs[i + 1].roman) end = subs[i + 1].labelAt;
        else {
          let j = subs[i + 1].bodyStart - 1;
          while (j > 0 && /\s/.test(body[j])) j--;
          if (body[j] === '.' || body[j] === ')') j--;
          if (/[a-h]/i.test(body[j])) j--;
          if (body[j] === '(') j--;
          end = j + 1;
        }
      }
      subs[i].body = body.slice(start, Math.max(start, end)).trim();
    }
  };

  const out = [];
  for (const main of mains) {
    if (!main.body || main.body.length < 5) continue;
    const spanStart = main.idx;
    const abs = (k) => main.bodyAbs + k;               // body offset → offset in `text`
    const orAfter = OR_SEP_END.test(main.body);        // D6: "Q3 … Or" (the next question is its alternative)

    SUB_RE.lastIndex = 0;
    let subs = [];
    let s;
    while ((s = SUB_RE.exec(main.body)) !== null) {
      subs.push({
        letter:    s[1].toLowerCase(),
        at:        s.index,
        labelAt:   s.index + s[0].search(LABEL_AT),
        bodyStart: s.index + s[0].length,
        orLead:    /^or\b/i.test(s[0]) && SEP_BEFORE.test(main.body.slice(0, s.index)),   // "… flip-flops.\nOr, b)"
      });
      if (SUB_RE.lastIndex === s.index) SUB_RE.lastIndex++;
    }

    // Inline sub from the marker (Q1(a)) — emit as single sub-question, unless the next parts follow inside
    // its body ("3 (a) Summarize …\n(b) Differentiate …\n(c) Implement …": (b) and (c) used to vanish).
    if (main.sub) {
      const first = main.sub.toLowerCase();
      const later = subs.filter(x => x.letter > first);
      if (!later.length) {
        const toks = tokIn(spanStart, main.spanEnd);
        out.push(item(`Q${main.num}(${first})`, orAfter ? main.body.replace(TRAILING_OR, '') : main.body, toks,
          { question_marks: marksByNum[main.num] ?? null, part_marks: sumMarks(toks), _num: main.num, _inline: true, _orAfter: orAfter }));
        continue;
      }
      subs = [{ letter: first, at: 0, labelAt: 0, bodyStart: 0, orLead: false }, ...later];
    }

    if (!subs.length) {
      ROMAN_RE.lastIndex = 0;
      const romans = [];
      while ((s = ROMAN_RE.exec(main.body)) !== null) {
        romans.push({ letter: (s[1] || s[2]).toLowerCase(), at: s.index, labelAt: s.index + s[0].search(LABEL_AT),
          bodyStart: s.index + s[0].length, roman: true, orLead: false });
        if (ROMAN_RE.lastIndex === s.index) ROMAN_RE.lastIndex++;
      }
      if (romans.length >= 2 && romans.every((r, k) => r.letter === ROMAN_SEQ[k])) {
        cutBodies(main.body, romans);
        if (romans.every(r => r.body.length >= 5 && startsWithTask(r.body))) subs = romans;   // "(i) RAID (ii) Paging" stays one question
      }
    }

    if (subs.length > 0) {
      if (!subs[0].roman) cutBodies(main.body, subs);
      const preEnd = abs(subs[0].labelAt);
      const preToks = tokIn(spanStart, preEnd);
      const parts = [];
      // D6: the first alternative printed without a letter ("Q3. Design … [8]\nOr, b) List … [8]") is a
      // part, not a preamble to drop.
      const preText = main.body.slice(0, subs[0].at);
      const firstAfterOr = subs[0].orLead || OR_SEP_END.test(preText);
      const preBody = preText.replace(TRAILING_OR, '').trim();
      if (firstAfterOr && !subs[0].roman && subs[0].letter > 'a' && preBody.length >= 5 && startsWithTask(preBody)) {
        parts.push({ letter: String.fromCharCode(subs[0].letter.charCodeAt(0) - 1), body: preBody, from: spanStart, to: preEnd, orBefore: false });
      }
      const usesPre = parts.length > 0;                  // the preamble became part (a)
      subs.forEach((sub, i) => {
        const before = i === 0 ? preText : main.body.slice(subs[i - 1].bodyStart, sub.at);
        parts.push({
          letter:   sub.letter,
          body:     sub.body,
          from:     abs(sub.labelAt),
          to:       i + 1 < subs.length ? abs(subs[i + 1].labelAt) : main.spanEnd,
          orBefore: parts.length > 0 && (sub.orLead || OR_SEP_END.test(before)),
        });
      });
      const partMarks = parts.map(p => sumMarks(tokIn(p.from, p.to)));
      // Marks printed only once, after the last part, are the question's total, not that part's.
      if (parts.length > 1 && partMarks[partMarks.length - 1] != null && partMarks.slice(0, -1).every(x => x == null)
          && !parts.some(p => p.orBefore)) partMarks[partMarks.length - 1] = null;
      const preMarks = usesPre ? null : sumMarks(preToks);
      // Question total: the parts' own marks when every part has them (a total printed beside the
      // question as well is then not counted twice), else as read by question label.
      let total = partMarks.every(x => x != null) ? partMarks.reduce((a, b) => a + b, 0) : (marksByNum[main.num] ?? null);
      if (total == null && preMarks != null) total = preMarks;
      const preTags = usesPre ? null : printed(preToks);
      parts.forEach((p, i) => {
        if (p.body.length < 5) return;
        const nextIsAlt = i + 1 < parts.length && parts[i + 1].orBefore;
        const isLast = i === parts.length - 1;
        out.push(item(`Q${main.num}(${p.letter})`, (nextIsAlt || (isLast && orAfter)) ? p.body.replace(TRAILING_OR, '') : p.body,
          tokIn(p.from, p.to),
          { question_marks: total, part_marks: partMarks[i], _num: main.num, _orBefore: p.orBefore, _pre: preMarks,
            _orAfter: isLast && orAfter },
          preTags));
      });
    } else {
      const toks = tokIn(spanStart, main.spanEnd);
      const own = sumMarks(toks) ?? marksByNum[main.num] ?? null;
      out.push(item(`Q${main.num}`, orAfter ? main.body.replace(TRAILING_OR, '') : main.body, toks,
        { marks: own, question_marks: own, _num: main.num, _orAfter: orAfter }));
    }
  }

  if (out.length > 0) return finishAlternatives(out);
  if (opts.fallback === false) return [];

  // ── 5. Fallback: line-based split if no markers were detected ─────────
  // Page-header / instruction lines are not questions; a line that starts in lower case continues the
  // previous line (OCR output wraps one sentence over several lines).
  const HEADER_LINE = /\b(university|department|faculty|course\s+(code|title|teacher)|section|semester|level\s*&|full\s+marks|total\s+marks|time\s*:|examination|answer\s+(all|any))\b/i;
  const joined = [];
  let offset = 0;
  for (const rawLine of masked.split('\n')) {
    const from = offset;
    offset += rawLine.length + 1;
    const l = rawLine.trim();
    if (!l) continue;
    if (HEADER_LINE.test(l) && l.length < 120) continue;
    if (joined.length && /^[a-z]/.test(l)) { const last = joined[joined.length - 1]; last.text += ' ' + l; last.to = offset; }
    else joined.push({ text: l, from, to: offset });
  }
  return joined.filter(l => l.text.length > 15).map((l, i) => {
    const toks = tokIn(l.from, l.to);
    const own = sumMarks(toks);
    return item(`Q${i + 1}`, l.text, toks, { marks: own, question_marks: own });
  });
}

/**
 * D6: alternatives joined by "Or" are one question for marks: the question's max is one alternative's
 * (the largest), not the sum. Each alternative keeps its own level; its parts carry alternative_group
 * (the question, e.g. "Q3") and alternative_option (1 = first alternative, 2 = after the first "Or", …).
 * "Or" between two whole questions ("Q3 … Or Q4 …") marks them as alternatives too, but each keeps its own
 * max (they are separate marks-sheet columns). Internal fields are removed here.
 */
function finishAlternatives(out) {
  for (let i = 1; i < out.length; i++) if (out[i - 1]._orAfter) out[i]._orBefore = true;
  // Consecutive items of the same main question
  for (let i = 0; i < out.length;) {
    let j = i + 1;
    while (j < out.length && out[j]._num === out[i]._num && out[j].id !== out[i].id) j++;
    const group = out.slice(i, j);
    if (group.length > 1 && group.slice(1).some(q => q._orBefore)) {
      let option = 1;
      const sums = {};
      group.forEach((q, k) => {
        if (k > 0 && q._orBefore) option++;
        q.alternative_group = `Q${q._num}`;
        q.alternative_option = option;
        sums[option] = (sums[option] || 0) + (q.part_marks || 0);
      });
      if (group.some(q => q.part_marks != null)) {
        const max = Math.max(...Object.values(sums));
        for (const q of group) q.question_marks = max;
      } else if (group[0]._pre != null) {
        for (const q of group) q.question_marks = group[0]._pre;
      }
    } else if (group.length > 1 && group.every(q => q._inline && q.part_marks != null)) {
      // "Q1(a) … [3] Q1(b) … [5]": the label repeats, so the per-label total saw only the first part
      const sum = group.reduce((a, q) => a + q.part_marks, 0);
      for (const q of group) q.question_marks = sum;
    }
    i = j;
  }
  // "Q3 … Or Q4 …": two whole questions offered as alternatives
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1], b = out[i];
    if (b._orBefore && a._num !== b._num && a.alternative_group == null && b.alternative_group == null) {
      a.alternative_group = b.alternative_group = a.id;
      a.alternative_option = 1;
      b.alternative_option = 2;
    }
  }
  for (const q of out) { delete q._num; delete q._orBefore; delete q._orAfter; delete q._pre; delete q._inline; }
  return out;
}

// ── Context overrides (run BEFORE dictionary lookup) ─────────────────────────
// Some verbs are listed in only one Bloom's level by the dictionary, but
// engineering / science exams use them with a clearly different meaning.
// These overrides catch those cases. Each entry is { verb, contextRegex, level }.
//
// Example: "find" is in C1 (find facts), but "Find the parity bits" / "Find
// the duration" / "Find error" is C3 Apply (compute / solve). The override
// rule says: when "find" is followed by a quantitative or computed noun, it
// should be treated as C3.
const CONTEXT_OVERRIDES = [
  {
    verb:  'find',
    test:  (t) => /\bfind\b.{0,80}\b(error|parity|bit|rate|duration|frequency|value|voltage|current|resistance|impedance|capacitance|inductance|gain|loss|power|energy|root|solution|equation|answer|result|formula|sum|product|integral|derivative|limit|maximum|minimum|range|domain|angle|distance|speed|velocity|acceleration|mass|force|weight|area|volume|length|width|height|time|period|wavelength|amplitude|phase|complement|inverse|gcd|lcm|hcf|prime|factor|matrix|determinant|eigenvalue|magnitude|vector|degree|radian)/i.test(t),
    level: 'C3',
  },
  {
    verb:  'calculate',
    test:  () => true,
    level: 'C3',
  },
  {
    verb:  'compute',
    test:  () => true,
    level: 'C3',
  },
  {
    verb:  'solve',
    test:  () => true,
    level: 'C3',
  },
  {
    verb:  'show',
    // "Show how X works" → C3 Apply (demonstrate procedure)
    test:  (t) => /\bshow\s+(?:how|that|the)\b/i.test(t),
    level: 'C3',
  },
  {
    verb:  'sketch',
    // "Sketch and explain" — diagram + explanation, C3 Apply
    test:  () => true,
    level: 'C3',
  },
  {
    verb:  'illustrate',
    // "Illustrate the block diagram" — drawing application, C3
    test:  (t) => /\b(diagram|circuit|graph|figure|chart|block|flowchart|schematic)\b/i.test(t),
    level: 'C3',
  },
  {
    verb:  'prepare',
    // "Prepare transmitted data" — applying a procedure, C3
    test:  () => true,
    level: 'C3',
  },
  {
    verb:  'complete',
    // "Complete the execution logic / implementation" — C3 Apply
    test:  () => true,
    level: 'C3',
  },
  {
    // "What happens when X" — asking to describe a process = C2 Understand
    // This is a special case: "what" is not a verb but the question is C2.
    // We handle it by treating "what" as a trigger for describe-level mapping.
    verb:  'what',
    test:  (t) => /\bwhat\s+happens?\b/i.test(t),
    level: 'C2',
  },
  {
    verb:  'translate',
    // "Translate X into Y" — converting/transforming = C3 Apply (not just C2 paraphrase)
    // when it involves producing a new artefact (code, interface, protocol)
    test:  (t) => /\b(into|to\s+a|to\s+an|protocol|interface|format|structure|code|implementation)\b/i.test(t),
    level: 'C3',
  },
  {
    verb:  'set',
    // "Set up a scheme/system/configuration" — C6 Create
    test:  (t) => /\bset\s+up\b/i.test(t),
    level: 'C6',
  },
  {
    verb:  'draw',
    // "Draw the timing diagram / waveform / state diagram of X" — constructing a
    // diagram from a given circuit or spec = C3 Apply. A plain "Draw a labelled
    // diagram of the heart" (reproduce a memorised figure) stays C1.
    test:  (t) => /\bdraw\b.{0,40}\b(timing\s+diagram|waveforms?|state\s+(?:diagram|table)|truth\s+table|k-?map|karnaugh|circuit\s+(?:for|that|to)|logic\s+circuit|flowchart\s+(?:for|to)|graph\s+of)\b/i.test(t),
    level: 'C3',
  },
  // ── BUG-BL9 (2026-11-28): measured on 257 real DIU questions. Each rule below fixes a case
  // where an independent answer key AND the level printed on the teacher's paper agree
  // against the verb's default level.
  {
    verb:  'evaluate',
    // "Evaluate the value of …", "Evaluate the integral", "Evaluate S-Norm between the sets",
    // "Evaluate one of De Morgan's laws on the sets E, F and N": a calculation, C3 Apply.
    test:  (t) => /\bevaluate\s+(?:the\s+)?(?:value|integral|expression|function|limit|derivative|determinant|[st]-?norm|one\s+of)\b|\bsignificant\s+(?:digits|figures)\b/i.test(t),
    level: 'C3',
  },
  {
    verb:  'explain',
    // "Explain how a CMOS NAND gate works for input A=0 and B=1": tracing given values, C3.
    test:  (t) => /\bfor\s+(?:the\s+)?inputs?\s+[A-Za-z]\s*=\s*\d/i.test(t),
    level: 'C3',
  },
  {
    verb:  'interpret',
    // "Interpret the given equations to find V1 and V2", "Interpret the ASK … waveform for a
    // message signal of 1001…": applying a method to given data, C3.
    test:  (t) => /\binterpret\b.{0,80}\b(?:to\s+(?:find|calculate|determine|obtain)|for\s+(?:a|the)\s+(?:message|input|given)\b)/i.test(t),
    level: 'C3',
  },
  {
    verb:  'select',
    // "If 4 students are selected randomly, find the probability that …": a probability calculation.
    test:  (t) => /\b(?:find|calculate|determine)\s+the\s+probabilit/i.test(t),
    level: 'C3',
  },
  {
    verb:  'determine',
    // "Determine whether X is secure / suitable / adequate" — a judgement = C5
    test:  (t) => /\bdetermine\s+(?:whether|if)\b/i.test(t),
    level: 'C5',
  },
  {
    verb:  'determine',
    // "Determine the essential components" / "Determine the requirements" — listing,
    // not solving. Teachers commonly grade this as C2 Understand.
    test:  (t) => /\b(essential|required|key|necessary|important)\s+(components?|requirements?|elements?|features?|factors?)\b/i.test(t),
    level: 'C2',
  },
];

function applyContextOverride(verb, questionText) {
  for (const o of CONTEXT_OVERRIDES) {
    if (o.verb === verb && o.test(questionText)) return o.level;
  }
  return null;
}


// When a verb maps to multiple Bloom's levels, decide which one based on
// the rest of the question text. These are conservative — if no rule matches,
// we mark the question medium-confidence and keep the LOWEST level (safer
// than over-classifying).

function disambiguate(verb, questionText) {
  const t = questionText.toLowerCase();
  const candidates = VERB_INDEX[verb];
  if (!candidates || candidates.length === 1) return candidates ? candidates[0] : null;

  // verb-specific rules
  switch (verb) {
    case 'compare':
    case 'contrast':
      // RULE 3: Differentiating or drawing direct operational/structural contrasts = ALWAYS C4
      // "contrast" defaults to C4 — it implies examining components, not just describing.
      // Only downgrade to C2 for explicitly shallow/surface comparisons.
      // Only upgrade to C5 when there's a clear judgement/recommendation cue.
      if (/\b(better|best|recommend|justify|which.*should|prefer)\b/.test(t)) return 'C5';
      return 'C4';

    case 'demonstrate':
      // "demonstrate using" / "demonstrate with code" → C3 Apply
      if (/\b(using|with|via|by means of|through)\b/.test(t)) return 'C3';
      return 'C2';

    case 'describe':
      // "describe how X works step-by-step" still C2; rare case for C5 only when judgemental
      return 'C2';

    case 'explain':
      // C2 Understand by default; only C5 if there's judgement language
      if (/\b(why.*better|justify|defend|support your|argue)\b/.test(t)) return 'C5';
      return 'C2';

    case 'select':
      // Used in C1, C2, C4, C5 — default to C1 unless there's reasoning
      if (/\b(criteria|justify|best|appropriate|why|most\s+effective|optimal)\b/.test(t)) return 'C5';
      if (/\b(category|categorize|group)\b/.test(t)) return 'C4';
      return 'C1';

    case 'classify':
      // C2 (intro) vs C4 (deeper analysis)
      if (/\b(criteria|distinguish|breakdown|attributes)\b/.test(t)) return 'C4';
      return 'C2';

    case 'identify':
      // C1 by default; C4 when "identify the differences/components/parts"
      if (/\b(differences?|components?|parts?|relationships?|patterns?|use\s+cases?|essential|critical|key|causes?|bottlenecks?|root\s+cause)\b/.test(t)) return 'C4';
      return 'C1';

    case 'distinguish':
      // C2 or C4 — default C4 (analysis)
      return 'C4';

    case 'predict':
      // C2 (extrapolate trend) vs C3 (apply formula) vs C5 (judge outcome)
      if (/\b(using|formula|calculate|compute|equation)\b/.test(t)) return 'C3';
      if (/\b(judge|best|optimal|appropriate)\b/.test(t)) return 'C5';
      return 'C2';

    case 'assess':
    case 'appraise':
      // "appraise" defaults to C5 Evaluate — it implies forming a judgement.
      // Only downgrade to C3 when the question is clearly about applying a
      // known assessment procedure (rare — "assess using the rubric").
      // C5 is the correct default for all "appraise X versus Y" patterns.
      return 'C5';

    case 'develop':
    case 'construct':
    case 'produce':
      // RULE 3: Creating a completely new, whole system from scratch = ALWAYS C6
      if (/\b(design|new|original|invent|formulate|propose|prototype|from\s+scratch|complete|full|entire|whole|end.to.end|fsm|finite\s+state\s+machine|state\s+machine|circuit\s+that|machine\s+that|system\s+that|sequence\s+that|framework\s+that|protocol\s+that|that\s+detects|that\s+performs|that\s+computes|that\s+generates)\b/.test(t)) return 'C6';
      return 'C3';

    case 'examine':
      // C3 (apply procedure) vs C4 (analyze)
      // "Examine the trace and identify the cause" — diagnosing why = C4
      if (/\b(parts?|components?|structure|relationships?|differences?|causes?|why|bottlenecks?|root\s+cause)\b/.test(t)) return 'C4';
      return 'C3';

    case 'extend':
      return 'C2';

    case 'interpret':
      return 'C2';

    case 'choose':
      // C3 (apply rule to choose) vs C5 (judge best option)
      if (/\b(best|appropriate|optimal|justify|defend)\b/.test(t)) return 'C5';
      return 'C3';

    case 'arrange':
    case 'order':
    case 'sequence':
      // C1 (recall sequence) vs C6 (compose new arrangement)
      if (/\b(new|original|design|compose|create)\b/.test(t)) return 'C6';
      return 'C1';

    case 'modify':
      // C3 vs C6
      if (/\b(create|new|original|design|propose)\b/.test(t)) return 'C6';
      return 'C3';

    case 'characterize':
      // "Characterize the mechanics/phases/behaviour" — C4 Analyze
      // Only C2 for surface-level description without structural examination
      if (/\b(surface|basic|simple|general|overview)\b/.test(t)) return 'C2';
      return 'C4';

    case 'discuss':
      // C2 (explain) vs C5 (debate)
      if (/\b(merits?|drawbacks?|criticis|defend|justify|argue|trade.?off)\b/.test(t)) return 'C5';
      return 'C2';

    case 'criticize':
    case 'critique':
      // C5 Evaluate — forming a judgement based on criteria. Always C5.
      return 'C5';

    case 'recognize':
      // C1 (recall) vs C2 (identify in context)
      if (/\b(in the context|from the figure|in the passage|in the diagram)\b/.test(t)) return 'C2';
      return 'C1';

    case 'relate':
      // "Relate the role of X to Y" — explaining a connection = C2 Understand
      // Only C4 when examining causal/structural relationships
      if (/\b(cause|effect|impact|influence|why|mechanism|structural)\b/.test(t)) return 'C4';
      return 'C2';

    case 'outline':
      // "Outline the sequence/steps" — C2 Understand (summarise/describe)
      return 'C2';

    case 'write':
      // C1 (write definition) vs C3 (write a program) vs C6 (write an essay/design)
      if (/\b(program|code|implementation|algorithm)\b/.test(t)) return 'C3';
      if (/\b(essay|argument|critique|original|design)\b/.test(t)) return 'C6';
      return 'C1';

    case 'tell':
      return candidates[0]; // first listed level

    default:
      // Generic rule: prefer the LOWER level when in doubt — penalises
      // over-classification, which is the more common mistake
      return candidates.slice().sort()[0];
  }
}

// ── Multi-word verb phrases that map to a single Bloom's verb ────────────────
// Many exam questions use compound imperatives — "Break down", "Set up",
// "Find out". We map these to the canonical base verb in our dictionary.
const PHRASE_VERBS = {
  'break down': 'analyze',     // C4
  'broke down': 'analyze',
  'broken down': 'analyze',
  'breaking down': 'analyze',
  'breaks down': 'analyze',
  'set up':     'set',         // → context override picks C6
  'sets up':    'set',
  'find out':   'discover',    // C3
  'point out':  'identify',    // C1/C4
  'figure out': 'solve',       // C3
  'work out':   'solve',
  'put together': 'assemble',  // C6
  'come up with': 'create',    // C6
};
function tryPhraseVerb(tokens, startIdx) {
  // Try 3-word, then 2-word phrase starting at startIdx
  for (const len of [3, 2]) {
    if (startIdx + len > tokens.length) continue;
    const phrase = tokens.slice(startIdx, startIdx + len).join(' ').toLowerCase();
    if (PHRASE_VERBS[phrase]) {
      return { base: PHRASE_VERBS[phrase], length: len, raw: phrase };
    }
  }
  return null;
}


// ── RULE 1: FIRST-TOKEN IMPERATIVE PRIORITY ──────────────────────────────────
// The primary execution command is the FIRST imperative verb in the question.
// Scan sentence-by-sentence. The first sentence that STARTS with a dictionary
// verb (possibly after 1-2 skip words) is the command sentence. Take its verb.
// Scenario sentences ("You are reviewing...") start with a subject pronoun —
// they are skipped. The command sentence ("Break down the strategy...") starts
// with the verb — that is the one we use.
//
// RULE 2: cognitive level is determined SOLELY by the verb, not by noun
// complexity. "architectural blueprint" does not elevate the level.
//
// RULE 3: overlap resolution uses context qualifiers (see disambiguate()).

// BLOOM-P5: a leading phrase that is not the task ("(ii) ", "Briefly", "You are required to",
// "With a neat diagram,", "Using Dijkstra's algorithm,") is stripped before the imperative check, at the
// start of the question and of each sentence.
const PREFACE_RES = [
  /^\s*(?:\(\s*(?:[ivx]{1,4}|[a-h]|\d{1,2})\s*\)|(?:[ivx]{1,4}|[a-h]|\d{1,2})[.)])\s+/i,
  /^\s*(?:briefly|in\s+detail|in\s+brief|in\s+short|in\s+your\s+own\s+words)\b[\s,:]*/i,
  /^\s*(?:you\s+(?:are|will\s+be)\s+(?:required|asked|expected)\s+to|you\s+(?:have|need)\s+to|you\s+(?:must|should)|please)\s+/i,
  /^\s*(?:with|using|by|in|through|via|from|for|based\s+on|referring\s+to|considering|assuming|given)\b[^,.;:?!]{0,80},\s*/i,
];
function stripPreface(s) {
  let out = String(s || '');
  for (let k = 0; k < 4; k++) {
    const before = out;
    for (const re of PREFACE_RES) out = out.replace(re, '');
    if (out === before) break;
  }
  return out.trim();
}

// BLOOM-P5: a lexicon word right after one of these is a noun, not the task ("the value", "a diagram",
// "of order 3"), and so is a lexicon word right after such a noun ("a test plan").
const NOUN_CUE = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'its', 'their', 'his', 'her', 'our',
  'your', 'my', 'each', 'every', 'any', 'some', 'no', 'all', 'both', 'either', 'neither', 'such', 'of', 'in', 'on',
  'at', 'by', 'for', 'with', 'from', 'into', 'onto', 'per', 'about', 'over', 'under', 'between', 'among', 'through',
  'without', 'within', 'during', 'against', 'as', 'than', 'via']);

/**
 * The reading of a wh-question, or null. BLOOM-P5: the wh-question may follow a preface or a scenario
 * sentence ("A firm stores … What is …?"): the first sentence that starts with a wh-word is the question.
 * Recall questions (What is / Who / When / Where / Which) are C1; asking for a reason or mechanism
 * (Why / How does) is C2; "What happens when X" describes a process, C2. Without this, the scan grabs any
 * dictionary word mid-sentence ("building blocks" → build → C6, "Who proposed" → propose → C6).
 * No reading (left to the scan) for computed answers ("What is the output of ... if ...", "How many bits
 * ..."), differences and judgement cues ("Which is best ..."), or when a later clause is an imperative
 * ("When a process requests memory, explain what the OS does").
 */
function whReading(sentences, cleaned) {
  const whAt = sentences.findIndex(sn => /^\s*(?:what|who|whom|when|where|which|why|how)\b/i.test(sn));
  if (whAt < 0) return null;
  const whText = sentences.slice(whAt).join(' ');
  if (/^\s*what\s+happens?\b/i.test(whText)) {
    return { confidence: 'high', lead: 'wh', detected_verbs: ['describe'], matched_token: 'what happens', bloom_level: 'C2', bloom_name: BLOOMS_NAMES.C2 };
  }
  const wh = whText.match(/^\s*(what|who|whom|when|where|which|why|how)\b\s*(\w+)?/i);
  const laterImperative = whText.split(/[,;:]/).slice(1).some(cl => {
    const first = cl.trim().split(/\s+/)[0];
    return first && VERB_INDEX[toBaseForm(first)];
  });
  if (!wh || laterImperative) return null;
  const w = wh[1].toLowerCase();
  const next = (wh[2] || '').toLowerCase();
  const computed = /\b(output|value|result|final|total|minimum|maximum|number\s+of|given|if|after|when\s+the\s+input|difference|differences|best|better|most\s+suitable|should|advantages?|disadvantages?)\b/i.test(cleaned)
    || (w === 'how' && /^(many|much|long|far|fast)$/.test(next));
  if (computed) return null;
  let level = null;
  if (w === 'why') level = 'C2';
  else if (w === 'how' && /^(does|do|did|is|are|can|would|will)$/.test(next)) level = 'C2';
  else if (w !== 'how') level = 'C1';
  if (!level) return null;
  return {
    confidence:     'medium',
    lead:           'wh',
    detected_verbs: [w === 'why' || w === 'how' ? 'explain' : 'recall'],
    matched_token:  wh[1],
    bloom_level:    level,
    bloom_name:     BLOOMS_NAMES[level],
  };
}

/**
 * Bloom's level of one question from its wording.
 * @returns {{ confidence: 'high'|'medium'|'low'|'flag', lead?: 'imperative'|'wh'|'scan'|null, bloom_level?, ... }}
 *   lead = how the deciding verb was found: a sentence's leading imperative, a wh-question, or a verb
 *   picked out of the middle of the text (D7 uses it to tell an exam task from a CLO statement).
 */
function classifyQuestion(question) {
  const text = question.text || '';
  const cleaned = stripPreface(text);

  const SKIP = new Set([
    'a','an','the','is','are','was','were','be','been','being',
    'to','for','of','in','on','at','by','with','from','as','that','which',
    'what','how','why','where','when','who','whom','whose',
    'and','or','but','if','then','also','please','briefly','clearly','correctly',
    'do','does','did','can','could','should','would','will','shall','may','might','must',
    'has','have','had','so','it','this','that','they','them',
    // Subject pronouns that start scenario sentences — not commands
    'you','your','students','student','our','its',
  ]);

  let leadVerb  = null;
  let leadToken = null;
  let firstAvoid = null;
  let fromScan  = false; // verb found mid-sentence (step 2), not as the leading imperative
  let lead      = null;

  // ── Step 1: scan ALL sentences for imperative verbs, pick highest level ──
  // "Define X. Justify Y." has two imperatives. We collect all of them and
  // pick the highest Bloom's level — the question demands the highest cognitive
  // skill even if it also asks for lower-level recall.
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map(stripPreface).filter(Boolean);
  let imperativeVerbs = []; // { base, token }

  for (const sentence of sentences) {
    const toks = sentence.split(/[\s,;:.()\[\]]+/).filter(Boolean);
    if (toks.length === 0) continue;

    for (let start = 0; start <= Math.min(2, toks.length - 1); start++) {
      if (start > 0 && !SKIP.has(toks[start - 1].toLowerCase())) break;

      const phrase = tryPhraseVerb(toks, start);
      if (phrase) {
        const phraseOverride = applyContextOverride(phrase.base, sentence);
        if (phraseOverride || VERB_INDEX[phrase.base]) {
          imperativeVerbs.push({ base: phrase.base, token: phrase.raw });
          break;
        }
      }

      const base = toBaseForm(toks[start]);
      if (!base) continue;
      if (AVOID_SET.has(base) && !VERB_INDEX[base]) {
        if (!firstAvoid) firstAvoid = { base, raw_token: toks[start] };
        break;
      }
      if (VERB_INDEX[base]) {
        imperativeVerbs.push({ base, token: toks[start] });
        break;
      }
      break; // first token not a verb → scenario sentence, skip
    }
  }

  const wh = whReading(sentences, cleaned);
  // "Give examples." / "Give reasons." add nothing next to a real task (an imperative or a wh-question)
  if (imperativeVerbs.some(v => !WEAK_VERBS.has(v.base)) || (wh && wh.bloom_level)) {
    imperativeVerbs = imperativeVerbs.filter(v => !WEAK_VERBS.has(v.base));
  }

  // Pick the highest-level imperative verb as the primary, but keep all levels
  if (imperativeVerbs.length > 0) {
    lead = 'imperative';
    const resolved = imperativeVerbs.map(v => {
      const override = applyContextOverride(v.base, cleaned);
      const level = override
        ? override
        : VERB_INDEX[v.base]?.length === 1
          ? VERB_INDEX[v.base][0]
          : disambiguate(v.base, cleaned);
      return { ...v, level };
    }).filter(v => v.level);
    // BLOOM-P5: a wh-question in another sentence is a task too ("What is a primary key? Justify your
    // answer."): its level joins the imperatives' instead of being ignored.
    if (wh && wh.bloom_level) resolved.push({ base: wh.detected_verbs[0], token: wh.matched_token, level: wh.bloom_level });

    // Sort highest → lowest
    resolved.sort((a, b) => b.level.localeCompare(a.level));
    leadVerb  = resolved[0].base;
    leadToken = resolved[0].token;

    // If multiple distinct levels found, return them all. BLOOM-P5: the highest is reported, but whether
    // the extra imperative raises the level ("… Justify your answer.") is a judgement call: medium, not high.
    const allLevels = [...new Set(resolved.map(v => v.level))];
    if (allLevels.length > 1) {
      return {
        confidence:     'medium',
        lead,
        detected_verbs: resolved.map(v => v.base),
        matched_token:  leadToken,
        bloom_level:    resolved[0].level,          // primary (highest)
        bloom_name:     BLOOMS_NAMES[resolved[0].level],
        bloom_levels:   allLevels,                  // all levels e.g. ['C5','C1']
      };
    }
  }

  // ── Step 2: no imperative — a wh-question, else the first dictionary verb anywhere in the question ──
  if (!leadVerb && wh && wh.bloom_level) return wh;

  if (!leadVerb) {
    const allToks = cleaned.split(/[\s,;:.()\[\]]+/).filter(Boolean);
    let prev = '', prevNoun = false;
    for (const tok of allToks) {
      const low = tok.toLowerCase();
      let noun = false;
      if (!SKIP.has(low)) {
        const base = toBaseForm(tok);
        if (base) {
          if (AVOID_SET.has(base) && !VERB_INDEX[base]) {
            if (!firstAvoid) firstAvoid = { base, raw_token: tok };
          } else if (VERB_INDEX[base]) {
            // BLOOM-P5: a lexicon word used as a noun is not the task ("the value", "a diagram", "of order 3",
            // "a test plan", "merge sort", "the following code").
            noun = LEADING_ONLY.has(base) || NOUN_CUE.has(prev) || prevNoun;
            if (!noun) { leadVerb = base; leadToken = tok; fromScan = true; lead = 'scan'; break; }
          }
        }
      }
      prev = low; prevNoun = noun;
    }
  }

  if (!leadVerb) {
    if (firstAvoid) return { confidence: 'flag', lead: null, avoidVerb: firstAvoid.base, raw_token: firstAvoid.raw_token };
    return { confidence: 'low', lead: null, detected_verbs: [] };
  }

  // ── Collect conjoined verbs (and/or within 60 chars of lead) ─────────
  const detected = [{ base: leadVerb, raw_token: leadToken }];
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const leadMatch = cleaned.match(new RegExp('\\b' + escapeRe(leadToken) + '\\b', 'i'));
  if (leadMatch) {
    const after = cleaned.slice(leadMatch.index + leadMatch[0].length).slice(0, 60);
    const conjRe = /\b(?:and|or)\s+(\w+)/gi;
    let cm; let collected = 0;
    while ((cm = conjRe.exec(after)) !== null && collected < 2) {
      const conjVerb = toBaseForm(cm[1]);
      if (conjVerb && VERB_INDEX[conjVerb] && !detected.find(d => d.base === conjVerb)) {
        detected.push({ base: conjVerb, raw_token: cm[1] });
        collected++;
      }
    }
  }

  // ── Resolve each verb to a Bloom's level ─────────────────────────────
  const resolved = detected.map(v => {
    const override = applyContextOverride(v.base, cleaned);
    if (override) return { verb: v.base, level: override, source: 'override' };
    const candidates = VERB_INDEX[v.base];
    if (!candidates) return null;
    if (candidates.length === 1) return { verb: v.base, level: candidates[0], source: 'unique' };
    return { verb: v.base, level: disambiguate(v.base, cleaned), source: 'disambig' };
  }).filter(Boolean);

  if (resolved.length === 0) return { confidence: 'low', lead: null, detected_verbs: [leadVerb] };

  // Pick HIGHEST level — higher cognitive demand wins for multi-verb questions
  resolved.sort((a, b) => b.level.localeCompare(a.level));
  const winner = resolved[0];
  // A verb found mid-sentence is a weak signal: never report it as high confidence. BLOOM-P5: neither is a
  // verb whose level depends on the task (find, draw, prove, …) or an added exam verb (derive, plot, …).
  // HERO-SAME (2026-12-25): unless the sentence itself settles that context. "Evaluate the two class hierarchies
  // … and recommend one, justifying your choice" is a judgement, not an integral: as sure as before BLOOM-P5.
  const settled = SETTLED_BY[winner.verb] && SETTLED_BY[winner.verb].test(cleaned);
  const confidence = (fromScan || resolved.length > 1 || winner.source === 'disambig' || (MEDIUM_ONLY.has(winner.verb) && !settled)) ? 'medium' : 'high';

  return {
    confidence,
    lead,
    detected_verbs: detected.map(v => v.base),
    matched_token:  leadToken,
    bloom_level:    winner.level,
    bloom_name:     BLOOMS_NAMES[winner.level],
  };
}

// ── KB suggestion (optional) ─────────────────────────────────────────────────
// Use the existing fuzzy-search KB to suggest a CLO code AND override the
// Bloom's level when a high-confidence verified record matches.
// We treat a KB record as "high confidence" when it's been marked verified
// by the professor — those override the dictionary.
// D11: a record's CLO code is lent only to a question of the same course (CLO numbers mean nothing in
// another course; a record without a course lends none). Its level is still used: it describes the wording.
const courseKey = (c) => String(c || '').replace(/[\s\-_]+/g, '').toUpperCase();
function suggestCloFromKb(db, questionText, courseCode) {
  if (!db) return null;
  try {
    const cloKnowledge = require('./clo-knowledge');
    const matches = cloKnowledge.searchSimilar(db, questionText, 1);
    if (matches && matches.length > 0) {
      const rec = matches[0];
      const sameCourse = courseKey(rec.course_code) !== '' && courseKey(rec.course_code) === courseKey(courseCode);
      return {
        clo_code:          sameCourse ? (rec.clo_code || null) : null,
        kb_bloom_level:    /^C[1-6]$/.test(String(rec.bloom_level || '')) ? rec.bloom_level : null,
        kb_verified:       Boolean(rec.verified),
        kb_course:         rec.course_code || null,
        confidence_source: 'kb',
      };
    }
  } catch (_) {}
  return null;
}

// ── Public entry points ──────────────────────────────────────────────────────
/**
 * Map raw exam / CLO text to a structured Bloom's mapping.
 * @param {string} rawText
 * @param {string} courseCode
 * @param {object} db   - sqlite handle (optional, for KB-assisted CLO suggestion)
 * @returns matches the schema produced by the LLM-based mapper, plus a
 *          confidence_summary block so callers know what the LLM should
 *          re-examine.
 */
function mapDeterministic(rawText, courseCode, db) {
  return mapQuestions(splitQuestions(rawText || ''), courseCode, db);
}

/**
 * Map questions that are already split (splitQuestions items, or the upload path's ingestDocument items,
 * which carry section ids such as "S2-Q1" and a section name) to Bloom's levels. D3/D4: the upload path
 * maps its own questions, so section ids, part marks and printed tags survive (it used to rebuild the text
 * and split it a second time).
 *
 * Fields each mapping carries besides the older ones (whose meaning is unchanged):
 *   printed_level     level printed on the paper next to the question ('C1'..'C6'; the first if several), else null
 *   printed_levels    every level printed with it, in print order ([] when none)
 *   printed_clo       CLO / CO code printed with it, normalised ("CLO2", "CO3"), else null
 *   level_source      where bloom_level came from: 'printed' | 'kb' | 'rules' ('model' once the local hybrid
 *                     replaces it); null when there is no level
 *   suggested_level   the wording-based (rule) level when it differs from the level shown, else null
 *   needs_confirm     true when the teacher should confirm the level: low confidence (QUALITY rule 5: "low-
 *                     confidence predictions show please confirm"), a printed or KB level the wording disagrees
 *                     with, rejected, flagged, Bangla-only, and (blooms-engine, AI-ROUTE) a model's level that
 *                     differs from the rules'. Never for a medium row that nothing disagrees with (BLOOM-CONFIRM-LOW)
 *   part_marks        a part's own printed marks (question_marks stays the question's total)
 *   alternative_group, alternative_option
 *                     OR-alternatives: rows of one group are alternatives of one question; rows with the same
 *                     option are answered together (1 = first alternative). null when not an alternative
 *   bangla_only       the question is written in Bangla, which the rule engine cannot read
 *   section           section name, when the paper has sections ("Part B - Long questions")
 */
function mapQuestions(questions, courseCode, db) {
  const cloMappings = [];
  const dist = { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0, C6: 0 };
  const confSummary = { high: 0, medium: 0, low: 0, flagged: 0 };
  const countLevels = (levels) => { for (const l of levels) dist[l] = (dist[l] || 0) + 1; };
  let printedDisagree = 0, banglaOnly = 0;

  for (const q of questions || []) {
    if (!q || typeof q.text !== 'string') continue;
    // ── KB override: if a verified KB record matches this question, use
    // its bloom_level even when our engine would say something different.
    // This is how teacher-specific conventions get learned (e.g. "find
    // error" → C5 at DIU, even though strict Bloom's says C3).
    const kbHint = suggestCloFromKb(db, q.text, courseCode);
    let kbOverride = null;
    if (kbHint && kbHint.kb_bloom_level && kbHint.kb_verified) {
      kbOverride = kbHint.kb_bloom_level;
    }

    // ── STEP 0: Pre-validation gate (STATE 0 + STATE 1) ─────────────────
    // STATE 0: sanitize — strip metadata from the question text before validation
    const sanitized = q.text
      .replace(/Question\s+\d+/gi, '')
      .replace(/CLO[-\s]*\d+/gi, '')
      .replace(/\[\s*\d+\s*[Mm]arks?\s*\]/g, '')
      .trim();

    if (!sanitized) {
      confSummary.flagged++;
      continue; // empty after sanitization — skip silently
    }

    const res = classifyQuestion(q);
    // STATE 1: measurability + domain guardrails. D7: for CLO statements, not for an exam question that
    // leads with a task (see isCloStatement / leadIsNonCognitive).
    const gated = isCloStatement(sanitized) || leadIsNonCognitive(sanitized) || !(res.lead === 'imperative' || res.lead === 'wh');
    const validation = gated ? validateObjective(sanitized) : { valid: true };

    const printedLevels = (q.printed_levels || []).filter(l => /^C[1-6]$/.test(l));
    if (q.bangla_only) banglaOnly++;
    const row = {
      question_id: q.id, max_marks: q.marks ?? null, question_marks: q.question_marks ?? null,
      ...(q.section ? { section: q.section } : {}),
      clo_code:        kbHint?.clo_code || `CLO-${q.id}`,
      clo_text:        q.text,
    };
    const added = (fields) => ({
      printed_level:      printedLevels[0] || null,
      printed_levels:     printedLevels,
      printed_clo:        q.printed_clo || null,
      part_marks:         q.part_marks ?? null,
      alternative_group:  q.alternative_group ?? null,
      alternative_option: q.alternative_option ?? null,
      bangla_only:        Boolean(q.bangla_only),
      ...fields,
    });

    // BLOOM-P3: a level printed on the paper is the answer by default; the wording-based level is kept
    // beside it when the two disagree, and the row then asks for confirmation.
    if (printedLevels.length) {
      const lvl = printedLevels[0];
      const rulesLevel = validation.valid ? (res.bloom_level || null) : null;
      const disagree = Boolean(rulesLevel) && !printedLevels.includes(rulesLevel);
      if (disagree) printedDisagree++;
      const verb = (res.detected_verbs || [])[0] || null;
      const note = disagree
        ? `The paper prints ${printedLevels.join(', ')}; the wording suggests ${rulesLevel} ${BLOOMS_NAMES[rulesLevel]}${verb ? ` (verb "${verb}")` : ''}. Please confirm.`
        : !validation.valid ? `The paper prints ${lvl}, but: ${validation.detail}`
        : res.confidence === 'flag' ? `Question uses ambiguous/non-measurable verb "${res.avoidVerb}". Pick a measurable verb from the dictionary.`
        : null;
      countLevels(printedLevels);
      confSummary.high++;
      cloMappings.push({
        ...row,
        status:          'ACCEPTED',
        blooms_level:    lvl,
        bloom_levels:    printedLevels,
        bloom_levels_display: printedLevels.length > 1 ? [...printedLevels].sort().join(', ') : lvl,
        matched_verb:    verb,
        bloom_level:     lvl,
        bloom_name:      BLOOMS_NAMES[lvl],
        detected_verbs:  res.detected_verbs || (res.avoidVerb ? [res.avoidVerb] : []),
        suggested_verbs: similarVerbs(lvl, verb, 4),
        justification:   `${lvl} ${BLOOMS_NAMES[lvl]} is printed on the paper.` + (disagree ? ` The wording suggests ${rulesLevel} ${BLOOMS_NAMES[rulesLevel]}.` : ''),
        alignment_issue: Boolean(note),
        alignment_note:  note,
        confidence:      'high',
        ...added({ level_source: 'printed', suggested_level: disagree ? rulesLevel : null, needs_confirm: disagree || !validation.valid }),
      });
      continue;
    }

    if (!validation.valid) {
      const statusStr = validation.reason === 'NON_MEASURABLE'
        ? 'REJECTED (NON_MEASURABLE)'
        : 'REJECTED (NON_COGNITIVE)';
      cloMappings.push({
        ...row,
        // Spec-compliant fields
        status:          statusStr,
        blooms_level:    null,
        matched_verb:    null,
        // Legacy fields (kept for UI compatibility)
        bloom_level:     null,
        bloom_name:      null,
        detected_verbs:  [],
        suggested_verbs: [],
        justification:   validation.detail,
        alignment_issue: true,
        alignment_note:  `${statusStr}: ${validation.detail}`,
        confidence:      'rejected',
        ...added({ level_source: null, suggested_level: null, needs_confirm: true }),
      });
      confSummary.flagged++;
      continue;
    }

    if (res.confidence === 'flag') {
      // Avoid-verb hit — flag it
      cloMappings.push({
        ...row,
        bloom_level:     null,
        bloom_name:      null,
        detected_verbs:  [res.avoidVerb],
        suggested_verbs: [],
        justification:   `Verb "${res.avoidVerb}" is in the avoid list (not measurable). Replace with a base-form action verb.`,
        alignment_issue: true,
        alignment_note:  `Question uses ambiguous/non-measurable verb "${res.avoidVerb}". Pick a measurable verb from the dictionary.`,
        confidence:      'flag',
        ...added({ level_source: null, suggested_level: null, needs_confirm: true }),
      });
      confSummary.flagged++;
      continue;
    }

    if (res.confidence === 'low') {
      // Could not detect a dictionary verb — needs LLM help downstream.
      // D17: a Bangla-only question is kept and flagged (it used to vanish).
      const kbLevel = kbHint?.kb_bloom_level || null;
      cloMappings.push({
        ...row,
        bloom_level:     kbLevel,
        bloom_name:      kbLevel ? BLOOMS_NAMES[kbLevel] : null,
        detected_verbs:  [],
        suggested_verbs: [],
        justification:   q.bangla_only ? 'The question is written in Bangla; the rule engine reads English verbs only.' : 'No dictionary verb detected — flagged for AI review.',
        alignment_issue: true,
        alignment_note:  q.bangla_only ? 'Bangla question: the level could not be read from the wording. Please set it.' : 'No measurable action verb found in the first 30 tokens of the question.',
        confidence:      'low',
        ...added({ level_source: kbLevel ? 'kb' : null, suggested_level: null, needs_confirm: true }),
      });
      confSummary.low++;
      continue;
    }

    // High or medium confidence — record the mapping
    // KB override wins if a verified record agrees there's a question match.
    let lvl = res.bloom_level;
    let lvlSource = res.confidence;
    // Multi-level: when a question has multiple imperative verbs at different
    // Bloom's levels (e.g. "Define X. Justify Y." → C1 + C5), store all levels.
    let allLevels = res.bloom_levels || [lvl];
    let levelSource = 'rules';
    let suggested = null;
    let justification;
    if (kbOverride && kbOverride !== lvl) {
      justification = `Action verb "${res.detected_verbs[0]}" suggests ${lvl} ${BLOOMS_NAMES[lvl]}, but a verified KB record overrides to ${kbOverride} ${BLOOMS_NAMES[kbOverride]}.`;
      suggested = lvl;
      lvl = kbOverride;
      lvlSource = 'kb-verified';
      levelSource = 'kb';
      allLevels = [kbOverride];          // D19: the KB level replaces the rule levels in every field
    } else {
      justification = res.confidence === 'high'
        ? `Action verb "${res.detected_verbs[0]}" maps unambiguously to ${lvl} ${BLOOMS_NAMES[lvl]}.`
        : `Action verb "${res.detected_verbs[0]}" is ambiguous; resolved to ${lvl} ${BLOOMS_NAMES[lvl]} based on question context.`;
    }
    // Update distribution for all levels
    countLevels(allLevels);
    if (lvlSource === 'high' || lvlSource === 'kb-verified') confSummary.high++;
    else if (lvlSource === 'medium') confSummary.medium++;

    // Format multi-level display: "C1, C5" sorted lowest→highest
    const levelsDisplay = allLevels.length > 1
      ? [...allLevels].sort().join(', ')
      : lvl;

    cloMappings.push({
      ...row,
      // Spec-compliant fields
      status:          'ACCEPTED',
      blooms_level:    lvl,
      bloom_levels:    allLevels,          // all levels for multi-verb questions
      bloom_levels_display: levelsDisplay, // "C1, C5" for UI
      matched_verb:    res.detected_verbs[0] || null,
      // Legacy fields (kept for UI compatibility)
      bloom_level:     lvl,
      bloom_name:      BLOOMS_NAMES[lvl],
      detected_verbs:  res.detected_verbs,
      suggested_verbs: similarVerbs(lvl, res.detected_verbs[0], 4),
      justification,
      alignment_issue: false,
      alignment_note:  null,
      confidence:      lvlSource,
      // A KB level that differs from the wording is shown, but asks for confirmation like a printed one.
      // BLOOM-CONFIRM-LOW: high and medium rows that nothing disagrees with are not marked (low ones are, above).
      ...added({ level_source: levelSource, suggested_level: suggested, needs_confirm: levelSource === 'kb' }),
    });
  }

  // D11: clo_code is the renderer's row key, so no two rows may share one (two questions matched to KB
  // records with the same CLO code, or a question id printed twice).
  const seen = new Set();
  for (const m of cloMappings) {
    if (seen.has(m.clo_code)) m.clo_code = `CLO-${m.question_id}`;
    const base = m.clo_code;
    for (let k = 2; seen.has(m.clo_code); k++) m.clo_code = `${base}#${k}`;
    seen.add(m.clo_code);
  }

  // Recommendations — soft hints based on what we saw
  const recommendations = [];
  if (confSummary.flagged > 0) {
    recommendations.push(`${confSummary.flagged} question(s) use non-measurable verbs and should be rewritten.`);
  }
  if (printedDisagree > 0) {
    recommendations.push(`${printedDisagree} question(s) print a Bloom's level that the wording does not support. Please confirm them.`);
  }
  if (banglaOnly > 0) {
    recommendations.push(`${banglaOnly} question(s) are in Bangla. Set their Bloom's level by hand.`);
  }
  if (dist.C1 + dist.C2 > 0 && dist.C3 + dist.C4 + dist.C5 + dist.C6 === 0) {
    recommendations.push('All questions are at lower Bloom\'s levels (Remember/Understand). Consider adding Apply or Analyze level questions.');
  }
  if (cloMappings.length === 0) {
    recommendations.push('No questions were extracted from the text. Check the input formatting.');
  }

  return {
    course_code:        courseCode || 'Unknown',
    clo_mappings:       cloMappings,
    level_distribution: dist,
    recommendations,
    confidence_summary: confSummary,
  };
}

// ── Helper: produce N alternative verbs from the same Bloom's level ──────────
function similarVerbs(level, exclude, n = 4) {
  const list = (BLOOMS_VERBS[level] || []).filter(v => v !== exclude);
  // Stable, course-independent picking — first N (alphabetical)
  return list.slice(0, n);
}

module.exports = {
  mapDeterministic,
  mapQuestions,
  splitQuestions,
  classifyQuestion,
  validateObjective,
  isCloStatement,
  toBaseForm,
  VERB_INDEX,
};
