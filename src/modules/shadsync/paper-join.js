'use strict';

/**
 * paper-join.js — hero flow: join a simple per-question marks sheet (Student ID | Name | Q1..Qn | Total)
 * to the question paper analysed in Bloom's Engine (a saved analysis, migration 008).
 *
 * The paper gives each question its max marks and Bloom's level; the teacher confirms which course CLO each
 * question assesses (suggested here, deterministically: nearest Bloom's level, then shared words).
 * No AI and no student data in this module.
 */

const analyses = require('../../database/queries/blooms-analyses');

const LEVEL = (b) => { const m = /C([1-6])/.exec(String(b || '')); return m ? Number(m[1]) : null; };
const STOP = new Set('the and for with that this from into using use its their each when which what how will able students student course understand apply'.split(' '));
const words = (s) => new Set(String(s || '').toLowerCase().match(/[a-z]{4,}/g)?.filter(w => !STOP.has(w)) || []);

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

/**
 * Saved analysis result → paper questions, one per main question number:
 * [{ num, max_marks, bloom_level, text }]. Parts of a question are merged (max = the question total,
 * Bloom = the highest part level).
 */
function paperQuestions(result) {
  const byNum = new Map();
  for (const m of (result && result.clo_mappings) || []) {
    const num = questionNumber(m);
    if (!num) continue;
    const q = byNum.get(num) || { num, max_marks: null, bloom_level: null, text: '' };
    const max = m.question_marks ?? m.max_marks;
    if (max != null) q.max_marks = max;
    if (LEVEL(m.bloom_level) && (!q.bloom_level || LEVEL(m.bloom_level) > LEVEL(q.bloom_level))) q.bloom_level = m.bloom_level;
    q.text = q.text ? `${q.text} / ${m.clo_text || ''}` : (m.clo_text || '');
    byNum.set(num, q);
  }
  return [...byNum.values()].sort((a, b) => Number(a.num) - Number(b.num));
}

/** Course CLO for a question: nearest Bloom's level; ties broken by shared words, then CLO order. */
function suggestClo(question, clos) {
  if (!clos.length) return null;
  const ql = LEVEL(question.bloom_level);
  const qw = words(question.text);
  const scored = clos.map((c, i) => {
    const cl = LEVEL(c.bloom_level);
    const dist = ql != null && cl != null ? Math.abs(ql - cl) : 3;
    const overlap = [...words(c.description)].filter(w => qw.has(w)).length;
    return { code: c.code, dist, overlap, i };
  });
  scored.sort((a, b) => a.dist - b.dist || b.overlap - a.overlap || a.i - b.i);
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
    return { num: n, max_marks: q.max_marks, bloom_level: q.bloom_level, text: q.text.slice(0, 160), suggested_clo: suggestClo(q, clos) };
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
 * cloChoice = the teacher's confirmed CLO per question number; missing entries fall back to the suggestion.
 */
function paperForImport(db, courseCode, analysisId, cloChoice = {}) {
  const a = analyses.getAnalysis(db, Number(analysisId));
  if (!a) throw new Error('Choose the analysed question paper for this sheet.');
  const clos = courseClos(db, courseCode);
  const out = { id: a.id, max: {}, clo: {}, bloom: {}, title: a.title };
  for (const q of paperQuestions(a.result)) {
    out.max[q.num] = q.max_marks;
    const chosen = cloChoice[q.num] || cloChoice['Q' + q.num] || suggestClo(q, clos);
    out.clo[q.num] = chosen ? [String(chosen).toUpperCase()] : [];
    out.bloom[q.num] = q.bloom_level ? [q.bloom_level] : [];
  }
  return out;
}

module.exports = { courseCodeFromFileName, paperQuestions, suggestClo, buildJoinPreview, paperForImport, questionNumber };
