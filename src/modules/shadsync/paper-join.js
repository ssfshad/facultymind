'use strict';

/**
 * paper-join.js — hero flow: join a simple per-question marks sheet (Student ID | Name | Q1..Qn | Total)
 * to the question paper analysed in Bloom's Engine (a saved analysis, migration 008).
 *
 * The paper gives each question its max marks and Bloom's level; the teacher confirms which course CLO each
 * question assesses (the CLO printed on the paper when there is one, else suggested here, deterministically:
 * shared topic words first, then Bloom's level).
 * No AI and no student data in this module.
 */

const analyses = require('../../database/queries/blooms-analyses');

const LEVEL = (b) => { const m = /C([1-6])/.exec(String(b || '')); return m ? Number(m[1]) : null; };
const STOP = new Set(('the and for with that this from into using use its their each when which what how will able students student course understand apply ' +
  'such every given following below above figure example examples suitable briefly detail question marks ' +
  // HERO-SAME (2026-12-25): the language or tool a question is set in is its setting, not its topic. With topic
  // words ranked first (BLOOM-P8), "Explain … overloading and overriding in Java" went to the CLO that says
  // "implement Java programs" instead of the concepts CLO at its own level, and the demo course's CLO1 and
  // CLO2 attainment changed from the rehearsed build's.
  'java python javascript typescript kotlin swift matlab verilog vhdl assembly arduino linux windows excel').split(' '));
const words = (s) => new Set(String(s || '').toLowerCase().match(/[a-z]{4,}/g)?.filter(w => !STOP.has(w)) || []);
// BLOOM-P8: task verbs say how a question is asked, not what it is about, so they are not shared topic words
const TASK_VERBS = new Set(('define describe explain discuss illustrate identify list state outline summarize summarise ' +
  'interpret classify compare contrast distinguish differentiate analyze analyse examine evaluate justify assess ' +
  'calculate compute solve determine show find write draw implement construct develop create design build formulate ' +
  'demonstrate derive prove recall recognize recognise name label sketch trace convert relate select choose judge ' +
  'recommend critique criticize criticise argue defend support predict estimate measure perform simplify obtain ' +
  'represent plot insert encrypt decrypt minimize minimise maximize maximise give mention').split(' '));

/** "ICE301_Midterm_Marks.xlsx" → "ICE301" */
function courseCodeFromFileName(name) {
  const m = /^\s*([A-Za-z]{2,5})[\s-]?(\d{3,4}[A-Za-z]?)(?=[\s_\-.]|$)/.exec(String(name || ''));
  return m ? (m[1] + m[2]).toUpperCase() : null;
}

/** Main question number of a mapping: "Q3" / "Q3(b)" / "S2-Q3" → "3". */
function questionNumber(m) {
  const id = String(m.question_id || m.clo_code || '');
  const x = /Q(\d{1,2})(?:\(|$|\b)/i.exec(id);
  return x ? String(parseInt(x[1], 10)) : null;
}

/** Section prefix of a mapping id ("S2-Q3" → "S2"), '' when the paper has none. */
function sectionOf(m) {
  const x = /^S(\d+)-/i.exec(String(m.question_id || m.clo_code || ''));
  return x ? `S${x[1]}` : '';
}

/**
 * Saved analysis result → paper questions, one per main question number:
 * [{ num, max_marks, bloom_level, text, label, section, bloom_levels, alternatives, printed_clo, printed_clos }].
 * Parts of a question are merged (max = the question total, Bloom = the highest part level).
 *   label         the question as the paper numbers it ("Q3"; "S2-Q1" when a section restarts the numbering)
 *   bloom_levels  [bloom_level], or one level per alternative
 *   alternatives  D6: [{ option, ids, bloom_level, max_marks }] when the question offers "Or" alternatives
 *                 (max_marks is then one alternative's, never their sum); null otherwise
 *   printed_clo   BLOOM-P3: the CLO printed with the question (its first part that has one), else null
 */
function paperQuestions(result) {
  const groups = new Map();
  for (const m of (result && result.clo_mappings) || []) {
    const num = questionNumber(m);
    if (!num) continue;
    const key = `${sectionOf(m)}|${num}`;
    if (!groups.has(key)) groups.set(key, { section: sectionOf(m), num, parts: [] });
    groups.get(key).parts.push(m);
  }
  const list = [...groups.values()];
  // D4: a section that restarts the numbering (Part A Q1–Q2, Part B Q1–Q2) is kept apart (they used to be
  // merged into one row). The marks sheet's Q1..Qn columns can only run on, so these questions are numbered
  // in paper order (Part B Q1 → 3); label keeps the paper's own number.
  const restart = new Set(list.map(g => g.num)).size < list.length;
  if (!restart) list.sort((a, b) => Number(a.num) - Number(b.num));
  return list.map((g, i) => mergeParts(g, restart ? String(i + 1) : g.num));
}

function mergeParts(g, num) {
  const q = { num, max_marks: null, bloom_level: null, text: '', label: g.section ? `${g.section}-Q${g.num}` : `Q${g.num}`,
    section: null, bloom_levels: [], alternatives: null, printed_clo: null, printed_clos: [] };
  const higher = (a, b) => (LEVEL(a) && (!b || LEVEL(a) > LEVEL(b)) ? a : b);
  for (const m of g.parts) {
    const max = m.question_marks ?? m.max_marks;
    if (max != null) q.max_marks = max;
    q.bloom_level = higher(m.bloom_level, q.bloom_level);
    q.text = q.text ? `${q.text} / ${m.clo_text || ''}` : (m.clo_text || '');
    if (m.section && !q.section) q.section = m.section;
    const clo = normCode(m.printed_clo);
    if (clo && !q.printed_clos.includes(clo)) q.printed_clos.push(clo);
  }
  q.printed_clo = q.printed_clos[0] || null;
  q.bloom_levels = q.bloom_level ? [q.bloom_level] : [];
  // D6: "Or" alternatives are one question for marks (max = one alternative, not their sum, also for an
  // analysis saved before splitQuestions knew this); each alternative keeps its own level.
  const alt = g.parts.filter(m => m.alternative_group != null && m.alternative_option != null);
  if (alt.length === g.parts.length && new Set(alt.map(m => m.alternative_option)).size > 1) {
    const options = new Map();
    for (const m of alt) {
      const o = options.get(m.alternative_option) || { option: m.alternative_option, ids: [], bloom_level: null, marks: 0, complete: true };
      o.ids.push(m.question_id || m.clo_code);
      o.bloom_level = higher(m.bloom_level, o.bloom_level);
      if (m.part_marks != null) o.marks += m.part_marks; else o.complete = false;
      options.set(m.alternative_option, o);
    }
    q.alternatives = [...options.values()].sort((a, b) => a.option - b.option)
      .map(o => ({ option: o.option, ids: o.ids, bloom_level: o.bloom_level, max_marks: o.complete ? o.marks : null }));
    if (q.alternatives.every(o => o.max_marks != null)) q.max_marks = Math.max(...q.alternatives.map(o => o.max_marks));
    q.bloom_levels = [...new Set(q.alternatives.map(o => o.bloom_level).filter(Boolean))];
  }
  return q;
}

const normCode = (c) => { const s = String(c || '').replace(/[\s\-.]+/g, '').toUpperCase(); return s || null; };

/**
 * BLOOM-P3: the CLO printed on the paper for this question, when it is one of the course's CLOs (or, for a
 * course with no CLOs yet, any "CLOn"). A printed "CO2" is not read as "CLO2".
 */
function printedClo(question, clos) {
  const code = normCode(question && question.printed_clo);
  if (!code) return null;
  if (!clos.length) return /^CLO\d+$/.test(code) ? code : null;
  const hit = clos.find(c => normCode(c.code) === code);
  return hit ? hit.code : null;
}

// Light stemming for topic overlap: "sorting" / "sorted" / "sorts" → "sort", "classes" → "class".
function stem(w) {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && (s.endsWith('ied') || s.endsWith('ies'))) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && /(?:ss|us|is)$/.test(s)) return s;
  else if (s.length > 4 && /(?:ss|sh|ch|x)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s')) s = s.slice(0, -1);
  return s.replace(/e$/, '');
}
const topicWords = (s) => new Set([...words(s)].filter(w => !TASK_VERBS.has(w)).map(stem));

/**
 * Course CLO for a question. BLOOM-P8 / D14: topic first, i.e. the most content words shared by the
 * question and the CLO description (task verbs such as "explain" do not count). Bloom's level only breaks
 * ties: a CLO at or above the question's level first, then the nearest level, then CLO order. Synchronous,
 * no model. (It used to rank by level distance first, so a C3 "Implement bubble sort" question went to a
 * C3 graph-algorithms CLO rather than the C2 sorting CLO.)
 */
function suggestClo(question, clos) {
  if (!clos.length) return null;
  const ql = LEVEL(question.bloom_level);
  const qw = topicWords(question.text);
  const scored = clos.map((c, i) => {
    const cl = LEVEL(c.bloom_level);
    const dist = ql != null && cl != null ? Math.abs(ql - cl) : 3;
    const fits = ql != null && cl != null && ql <= cl ? 0 : 1;
    const overlap = [...topicWords(c.description)].filter(w => qw.has(w)).length;
    return { code: c.code, dist, fits, overlap, i };
  });
  scored.sort((a, b) => b.overlap - a.overlap || a.fits - b.fits || a.dist - b.dist || a.i - b.i);
  return scored[0].code;
}

function courseClos(db, courseCode) {
  const course = db.prepare('SELECT id FROM courses WHERE UPPER(code)=UPPER(?)').get(String(courseCode || ''));
  if (!course) return [];
  return db.prepare('SELECT code, description, bloom_level FROM clos WHERE course_id=? ORDER BY code').all(course.id);
}

/**
 * What the import preview shows for a question sheet.
 * @param {number[]|string[]} sheetNums question numbers found in the sheet header
 * @returns {{ analyses, paper, clos, problems }}  problems = reasons the import cannot go ahead yet
 */
function buildJoinPreview(db, courseCode, sheetNums, analysisId = null) {
  const list = analyses.listAnalyses(db, 200).filter(a => String(a.course_code).toUpperCase() === String(courseCode || '').toUpperCase());
  const problems = [];
  const clos = courseClos(db, courseCode);
  if (!list.length) {
    problems.push(`No analysed question paper for ${courseCode || 'this course'}. Analyze the paper in Bloom's Engine (CLO Mapper) first.`);
    return { analyses: [], paper: null, clos, problems };
  }
  const chosen = analysisId ? analyses.getAnalysis(db, Number(analysisId)) : analyses.getAnalysis(db, list[0].id);
  if (!chosen) { problems.push('That saved analysis no longer exists.'); return { analyses: list, paper: null, clos, problems }; }

  const questions = paperQuestions(chosen.result);
  const byNum = new Map(questions.map(q => [q.num, q]));
  const nums = sheetNums.map(n => String(Number(n)));
  const missing = nums.filter(n => !byNum.has(n));
  if (missing.length) problems.push(`The sheet has ${missing.map(n => 'Q' + n).join(', ')} but the paper "${chosen.title}" does not.`);
  const noMax = nums.filter(n => byNum.has(n) && byNum.get(n).max_marks == null);
  if (noMax.length) problems.push(`The paper does not give max marks for ${noMax.map(n => 'Q' + n).join(', ')}.`);
  const unused = questions.filter(q => !nums.includes(q.num)).map(q => 'Q' + q.num);

  const rows = nums.filter(n => byNum.has(n)).map(n => {
    const q = byNum.get(n);
    // BLOOM-P3: a CLO printed on the paper is the suggestion (clo_source says which)
    const printed = printedClo(q, clos);
    return { num: n, max_marks: q.max_marks, bloom_level: q.bloom_level, text: q.text.slice(0, 160),
      suggested_clo: printed || suggestClo(q, clos), clo_source: printed ? 'printed' : 'suggested',
      label: q.label, alternatives: q.alternatives };
  });
  const total = rows.reduce((s, r) => s + (r.max_marks || 0), 0);
  return {
    analyses: list.map(a => ({ id: a.id, title: a.title, item_count: a.item_count, created_at: a.created_at })),
    paper: { id: chosen.id, title: chosen.title, total, questions: rows, unused },
    clos, problems,
  };
}

/**
 * The paper-side options for parseMarksSheet: { max: {num: marks}, clo: {num: [code]}, bloom: {num: [level]} }.
 * cloChoice = the teacher's confirmed CLO per question number; missing entries fall back to the CLO printed
 * on the paper (BLOOM-P3), then to the suggestion. A question with "Or" alternatives lists every
 * alternative's level (D6).
 */
function paperForImport(db, courseCode, analysisId, cloChoice = {}) {
  const a = analyses.getAnalysis(db, Number(analysisId));
  if (!a) throw new Error('Choose the analysed question paper for this sheet.');
  const clos = courseClos(db, courseCode);
  const out = { id: a.id, max: {}, clo: {}, bloom: {}, title: a.title };
  for (const q of paperQuestions(a.result)) {
    out.max[q.num] = q.max_marks;
    const chosen = cloChoice[q.num] || cloChoice['Q' + q.num] || printedClo(q, clos) || suggestClo(q, clos);
    out.clo[q.num] = chosen ? [String(chosen).toUpperCase()] : [];
    out.bloom[q.num] = q.alternatives ? q.bloom_levels.slice() : (q.bloom_level ? [q.bloom_level] : []);
  }
  return out;
}

module.exports = { courseCodeFromFileName, paperQuestions, suggestClo, printedClo, buildJoinPreview, paperForImport, questionNumber };
