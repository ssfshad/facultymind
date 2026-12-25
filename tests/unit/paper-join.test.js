'use strict';
// Hero flow join: a plain per-question marks sheet (ID | Name | Q1..Qn | Total) + the analysed question paper
// (max marks, Bloom's level) + the teacher's question → CLO choice → CLO / CO attainment. Synthetic data only.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require(require('path').join(h.ROOT, 'node_modules', 'xlsx'));

const importer = h.src('modules/shadsync/marks-importer');
const join = h.src('modules/shadsync/paper-join');
const engine = h.src('modules/shadsync/shadsync-engine');
const analyses = h.src('database/queries/blooms-analyses');

// Seeded ICE301 roster uses S001..S035; four of them sit this test paper.
const SHEET = [
  ['Student ID', 'Name', 'Q1', 'Q2', 'Q3', 'Total'],
  ['S001', 'Test One', 4, 6, 10, 20],
  ['S002', 'Test Two', 2, 3, 5, 10],
  ['S003', 'Test Three', 4, 0, 2, 6],
  ['S004', 'Test Four', 0, 6, 8, 14],
];
function xlsx(rows = SHEET) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Midterm');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
// What blooms:map-clos saves for a 3-question paper (Q2 has two parts worth 6 together)
const PAPER = {
  course_code: 'ICE301',
  clo_mappings: [
    { question_id: 'Q1', clo_code: 'CLO-Q1', clo_text: 'Define encapsulation.', bloom_level: 'C1', max_marks: 4, question_marks: 4 },
    { question_id: 'Q2(a)', clo_code: 'CLO-Q2(a)', clo_text: 'Explain inheritance.', bloom_level: 'C2', max_marks: null, question_marks: 6 },
    { question_id: 'Q2(b)', clo_code: 'CLO-Q2(b)', clo_text: 'Apply polymorphism in Java.', bloom_level: 'C3', max_marks: null, question_marks: 6 },
    { question_id: 'Q3', clo_code: 'CLO-Q3', clo_text: 'Analyze the Observer pattern.', bloom_level: 'C4', max_marks: 10, question_marks: 10 },
  ],
};

describe('paper-join: helpers', () => {
  test('course code from the file name', () => {
    assert.equal(join.courseCodeFromFileName('ICE301_Midterm_Marks.xlsx'), 'ICE301');
    assert.equal(join.courseCodeFromFileName('cse 412 final.xlsx'), 'CSE412');
    assert.equal(join.courseCodeFromFileName('marks.xlsx'), null);
  });

  test('parts are merged into their question: total marks, highest Bloom level', () => {
    assert.deepEqual(join.paperQuestions(PAPER).map(q => [q.num, q.max_marks, q.bloom_level]),
      [['1', 4, 'C1'], ['2', 6, 'C3'], ['3', 10, 'C4']]);
  });

  test('CLO suggestion: shared topic words first, then Bloom level, then CLO order (BLOOM-P8 / D14)', () => {
    const clos = [
      { code: 'CLO1', description: 'Explain OOP concepts', bloom_level: 'C2' },
      { code: 'CLO2', description: 'Apply design patterns such as observer', bloom_level: 'C4' },
      { code: 'CLO3', description: 'Analyze algorithms', bloom_level: 'C4' },
    ];
    assert.equal(join.suggestClo({ bloom_level: 'C1', text: 'Define x' }, clos), 'CLO1');
    assert.equal(join.suggestClo({ bloom_level: 'C4', text: 'Analyze the observer pattern' }, clos), 'CLO2'); // "observer", "pattern" shared
    assert.equal(join.suggestClo({ bloom_level: 'C4', text: 'Examine heaps' }, clos), 'CLO2');              // no words shared → level, then order
    assert.equal(join.suggestClo({ bloom_level: 'C2' }, []), null);
  });
});

describe('marks sheet: per-question layout', () => {
  test('without the paper: read, but max marks unknown and import refused', () => {
    const parsed = importer.parseMarksSheet(xlsx());
    assert.equal(parsed.layout, 'questions');
    assert.deepEqual(parsed.questionNumbers, [1, 2, 3]);
    assert.equal(parsed.students.length, 4);
    assert.ok(parsed.columns.every(c => c.max_marks === null));
    const { db } = h.freshDb();
    assert.throws(() => importer.importMarksSheet(db, parsed, { courseCode: 'ICE301' }), /Max marks unknown for Q1, Q2, Q3/);
  });

  test('a Total that is not the row sum is warned about (columns out of line)', () => {
    const rows = SHEET.map(r => r.slice());
    rows[2][5] = 11;
    const parsed = importer.parseMarksSheet(xlsx(rows));
    assert.equal(parsed.warnings.filter(w => /Total 11 is not the sum/.test(w)).length, 1);
  });

  test('join preview: no analysed paper → a clear problem, nothing to import', () => {
    const { db } = h.freshDb();
    const p = join.buildJoinPreview(db, 'ICE301', [1, 2, 3]);
    assert.equal(p.paper, null);
    assert.match(p.problems[0], /Analyze the paper in Bloom's Engine/);
  });

  test('join preview: a sheet question missing from the paper is a problem', () => {
    const { db } = h.freshDb();
    analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'paper.pdf', result: PAPER });
    const p = join.buildJoinPreview(db, 'ICE301', [1, 2, 3, 4]);
    assert.match(p.problems.join(' '), /Q4 but the paper/);
  });

  test('paper + sheet + CLO choice → CLO attainment from the questions; CLO map replaced, threshold kept', () => {
    const { db } = h.freshDb();
    const id = analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'paper.pdf', result: PAPER });
    const preview = join.buildJoinPreview(db, 'ICE301', [1, 2, 3]);
    assert.deepEqual(preview.problems, []);
    assert.equal(preview.paper.total, 20);

    const paper = join.paperForImport(db, 'ICE301', id, { 1: 'CLO1', 2: 'CLO1', 3: 'CLO3' });
    const parsed = importer.parseMarksSheet(xlsx(), { paper });
    assert.deepEqual(parsed.columns.map(c => [c.col_key, c.max_marks, c.clo_codes[0]]), [['q1', 4, 'CLO1'], ['q2', 6, 'CLO1'], ['q3', 10, 'CLO3']]);
    const r = importer.importMarksSheet(db, parsed, { courseCode: 'ICE301' });
    assert.deepEqual(r.students, { total: 4, created: 0, matched: 4 }, 'seeded roster matched by ID, nobody duplicated');

    const meta = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='ice301_assessment_meta'").get().value);
    assert.deepEqual(meta.clo_map, { CLO1: { q1: 1, q2: 1 }, CLO3: { q3: 1 } }, 'old keys (seeded q1 = quiz, midterm, final) are gone');
    assert.equal(meta.threshold, 60);

    // Hand-computed. CLO1 = (q1+q2)/10: 100, 50, 40, 60 → 62.5 avg, 2 below 60 (50 and 40)
    // CLO3 = q3/10: 100, 50, 20, 80 → 62.5 avg, 2 below
    const att = engine.calculateCourseAttainment(db, r.courseId);
    assert.equal(att.clo.CLO1.avg, 62.5);
    assert.equal(att.clo.CLO1.below_count, 2);
    assert.equal(att.clo.CLO3.avg, 62.5);
    assert.equal(att.clo.CLO2, undefined, 'no question assesses CLO2 → no data, not 0%');
    // CO1 = CLO1 0.5 + CLO2 0.5 → only CLO1 has data → 62.5
    assert.equal(att.co.CO1.avg, 62.5);
  });
});

describe('BUG-PJ1: a question sheet never wipes a CIA course (and vice versa)', () => {
  const CIA = [
    ['Course', 'Test Engineering (TST415)'],
    ['Indicators', null, null, 'Attendance (5M)', 'Quiz (10M)'],
    ['Description', null, null, '1 (5.00M)', '1 (10.00M)'],
    ['CO Mapping', null, null, 'CO1', 'CO2'],
    ['SL No.', 'Student ID', 'Student Name', '1 (5.00M)', '1 (10.00M)'],
    [1, '111-11-001', 'Test Student One', 5, 8],
    [2, '111-11-002', 'Test Student Two', 4, 6],
  ];
  const QS = [['Student ID', 'Name', 'Q1', 'Q2'], ['111-11-001', 'Test Student One', 3, 4], ['111-11-002', 'Test Student Two', 2, 1]];
  const paper = { max: { 1: 4, 2: 6 }, clo: { 1: ['CLO1'], 2: ['CLO2'] }, bloom: {} };
  const cols = (db) => db.prepare("SELECT c.col_key FROM assessment_columns c JOIN courses k ON k.id=c.course_id WHERE k.code='TST415' ORDER BY position").all().map(r => r.col_key);

  test('question sheet into a CIA course: refused, CIA columns and marks intact', () => {
    const { db } = h.freshDb();
    importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(CIA)));
    const before = cols(db);
    assert.deepEqual(before, ['attendance_1', 'quiz_1']);
    assert.deepEqual(importer.layoutConflict(db, 'TST415', 'questions'), ['Attendance 1', 'Quiz 1']);
    assert.throws(() => importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(QS), { paper }), { courseCode: 'TST415' }),
      /already has 2 marks-sheet columns \(Attendance 1, Quiz 1\).*nothing was imported/);
    assert.deepEqual(cols(db), before);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM assessment_marks').get().n, 4);
  });

  test('CIA sheet into a course with question marks: refused', () => {
    const { db } = h.freshDb();
    importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(QS), { paper }), { courseCode: 'TST415' });
    assert.deepEqual(cols(db), ['q1', 'q2']);
    assert.throws(() => importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(CIA))), /already has question marks \(Q1, Q2\)/);
    assert.deepEqual(cols(db), ['q1', 'q2']);
  });

  test('re-importing the same layout still replaces (corrected sheet)', () => {
    const { db } = h.freshDb();
    importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(CIA)));
    assert.doesNotThrow(() => importer.importMarksSheet(db, importer.parseMarksSheet(xlsx(CIA))));
  });
});
