#!/usr/bin/env node
'use strict';
/**
 * make-demo-files.js — regenerate the two hero-flow demo files used by docs/DEMO-SCRIPT.md:
 *
 *   <out>/ICE301_Midterm_Question_Paper.pdf   5 questions, Bloom's C1..C5, 40 marks
 *   <out>/ICE301_Midterm_Marks.xlsx           Student ID | Student Name | Q1..Q5 | Total, the 35 seeded ICE301 students
 *
 * Everything is synthetic: the roster is the seeded demo course (src/database/seeds/ice301_dummy.json),
 * so the import matches existing students instead of creating new ones. Marks are deterministic and
 * shaped so Q4/Q5 (CLO3/CLO4: analyse, evaluate) come out weak and the explanation has something to say.
 *
 *   node scripts/make-demo-files.js                 -> %USERPROFILE%\Desktop\demo\
 *   node scripts/make-demo-files.js --out C:\tmp    -> C:\tmp\
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const PDFDocument = require('pdfkit');
const XLSX = require('xlsx');

const ROOT = path.join(__dirname, '..');
const seed = require(path.join(ROOT, 'src/database/seeds/ice301_dummy.json'));

const outArg = process.argv.indexOf('--out');
const OUT = outArg >= 0 && process.argv[outArg + 1] ? path.resolve(process.argv[outArg + 1]) : path.join(os.homedir(), 'Desktop', 'demo');
fs.mkdirSync(OUT, { recursive: true });

// ── The paper ────────────────────────────────────────────────────────────────
// One verb at the start of each question, one Bloom's level each, matching the seeded CLOs
// (CLO1 C2 concepts, CLO2 C3 implement, CLO3 C4 analyse patterns, CLO4 C5 design/evaluate hierarchies).
const QUESTIONS = [
  { marks: 5,  text: 'Define encapsulation and list the four pillars of object oriented programming.' },                                  // C1
  { marks: 7,  text: 'Explain the difference between method overloading and method overriding in Java, with one example of each.' },       // C2
  { marks: 8,  text: 'Write a Java program that implements a Stack class using an array, with push, pop and peek methods.' },             // C3
  { marks: 10, text: 'Analyze the Observer pattern implementation given below and identify the coupling problems it introduces.' },        // C4
  { marks: 10, text: 'Evaluate the two class hierarchies proposed for a university library system and recommend one, justifying your choice.' }, // C5
];
const TOTAL = QUESTIONS.reduce((s, q) => s + q.marks, 0);

function writePaper(file) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const out = fs.createWriteStream(file);
    doc.pipe(out);
    const center = (t, size, bold) => doc.fontSize(size).font(bold ? 'Helvetica-Bold' : 'Helvetica').text(t, { align: 'center' });
    center('Daffodil International University', 15, true);
    center('Department of Computer Science and Engineering', 11, false);
    center('Mid-Term Examination, Spring 2026', 12, true);
    doc.moveDown(0.4);
    center(`Course Code: ICE 301    Course Title: ${seed.course.name}`, 10.5, false);
    center(`Time: 1 hour 30 minutes    Full Marks: ${TOTAL}`, 10.5, false);
    doc.moveDown(0.3);
    center('Answer ALL questions. The figures in the right margin indicate full marks.', 9.5, false);
    doc.moveDown(0.6);
    doc.moveTo(56, doc.y).lineTo(539, doc.y).stroke();
    doc.moveDown(0.8);
    QUESTIONS.forEach((q, i) => {
      doc.fontSize(11).font('Helvetica').text(`${i + 1}. ${q.text}   [${q.marks}]`, { indent: 0, lineGap: 2 });
      doc.moveDown(0.9);
    });
    doc.moveDown(1);
    doc.fontSize(9).font('Helvetica-Oblique').text('--- End of paper ---', { align: 'center' });
    doc.end();
    out.on('finish', resolve);
    out.on('error', reject);
  });
}

// ── The marks sheet ──────────────────────────────────────────────────────────
function rng(s) { let a = s; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// how well the class does on each question relative to each student's own level: Q4/Q5 are the weak ones
const DIFFICULTY = [1.12, 1.02, 0.95, 0.66, 0.70];

function buildSheet() {
  const rnd = rng(30126);
  const rows = [
    ['Daffodil International University'],
    [`ICE301 ${seed.course.name} - Mid-Term Examination, Spring 2026 (Section ${seed.course.section})`],
    [],
    ['Student ID', 'Student Name', ...QUESTIONS.map((_, i) => `Q${i + 1}`), 'Total'],
  ];
  const students = [];
  for (const s of seed.students) {
    const ability = clamp((s.marks.final || 20) / 40, 0.3, 1);     // seeded final is out of 40
    const vals = QUESTIONS.map((q, i) => {
      const noise = (rnd() - 0.5) * 0.24;
      return clamp(Math.round(q.marks * clamp(ability * DIFFICULTY[i] + noise, 0, 1) * 2) / 2, 0, q.marks);
    });
    const total = vals.reduce((a, b) => a + b, 0);
    rows.push([s.token, s.name, ...vals, total]);
    students.push({ id: s.token, name: s.name, vals });
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 12 }, { wch: 18 }, ...QUESTIONS.map(() => ({ wch: 6 })), { wch: 7 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Midterm');
  return { wb, students };
}

(async () => {
  const paper = path.join(OUT, 'ICE301_Midterm_Question_Paper.pdf');
  const sheet = path.join(OUT, 'ICE301_Midterm_Marks.xlsx');
  await writePaper(paper);
  const { wb, students } = buildSheet();
  XLSX.writeFile(wb, sheet);

  // per-question class averages, so the person running this knows what the demo will show
  const avg = QUESTIONS.map((q, i) => Math.round(100 * students.reduce((s, st) => s + st.vals[i], 0) / (students.length * q.marks)));
  console.log(`Wrote ${paper}`);
  console.log(`Wrote ${sheet}  (${students.length} students, Q1-Q${QUESTIONS.length}, total ${TOTAL})`);
  console.log('Class average per question (% of max): ' + avg.map((a, i) => `Q${i + 1} ${a}%`).join('  '));
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
