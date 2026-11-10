'use strict';
// Generates eval/data/question-split.json: synthetic exam papers in the layouts DIU
// papers use, each with the exact list of question ids that SHOULD be extracted.
// Fixed seed => same file every time. Synthetic on purpose: no real papers or student data.
//   node eval/data/gen-question-papers.js

const fs = require('fs');
const path = require('path');

function rng(seed) {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r = rng(4242);
const pick = (arr) => arr[Math.floor(r() * arr.length)];
const chance = (p) => r() < p;

const STEMS = [
  'Define encapsulation and explain why it matters in object oriented design.',
  'Explain the difference between an abstract class and an interface with examples.',
  'Write a Java program to reverse a string without using built-in functions.',
  'Design a class hierarchy for a library management system and justify your choices.',
  'Compare series and parallel resonant circuits in terms of bandwidth.',
  'Calculate the cutoff frequency of an RC low-pass filter with R = 1 kOhm and C = 100 nF.',
  'Describe the role of the operating system scheduler in a multitasking environment.',
  'Evaluate the suitability of a hash table versus a balanced tree for a dictionary application.',
  'List the four pillars of object oriented programming.',
  'Draw the state diagram of a finite automaton that accepts binary strings ending in 01.',
  'Analyze the time complexity of merge sort and state the recurrence relation.',
  'Implement a stack using an array and show push and pop operations.',
  'Discuss the advantages of normalization in relational database design.',
  'Construct an ER diagram for a university registration system.',
  'Summarize the main differences between TCP and UDP.',
  'Apply Kirchhoff voltage law to find the loop current in the given circuit.',
  'Differentiate between compile time and run time polymorphism.',
  'State Ohm law and write its mathematical form.',
  'Justify the use of design patterns in large software systems.',
  'Identify the critical path in the given project network diagram.',
];
const SUBS = ['a', 'b', 'c', 'd'];
const HEADERS = [
  ['Daffodil International University', 'Department of Computer Science and Engineering', 'Final Examination, Spring 2026', 'Course Code: ICE301    Time: 2 Hours    Total Marks: 50'],
  ['DAFFODIL INTERNATIONAL UNIVERSITY', 'Mid Term Examination', 'Course Title: Object Oriented Programming', 'Answer any THREE questions. Figures in the right margin indicate full marks.'],
  ['Department of ICE', 'Class Test 2', 'Time: 30 minutes   Marks: 20'],
];

// layout = how question numbers, sub-parts, marks and CLO tags are printed
function makeLayout() {
  return {
    main: pick([(n) => `${n}.`, (n) => `Q${n}.`, (n) => `Q${n}:`, (n) => `Question ${n}.`, (n) => `Question ${n}:`, (n) => `${n})`, (n) => `Q.${n}`]),
    sub: pick([(s) => `(${s})`, (s) => `${s})`, (s) => `(${s})`]),
    marks: pick([(m) => `[${m}]`, (m) => `(${m} marks)`, (m) => `${m} marks`, (m) => `[${m} Marks]`, () => '']),
    clo: pick([(c) => `CLO${c}`, (c) => `(CLO${c})`, (c) => `[CLO${c}]`, () => '']),
    sep: pick(['\n', '\n\n']),
    pipes: chance(0.15),
  };
}

function makePaper(i) {
  const L = makeLayout();
  const nMain = 2 + Math.floor(r() * 5); // 2..6
  const lines = [...pick(HEADERS), ''];
  const gold = [];
  for (let n = 1; n <= nMain; n++) {
    const nSub = chance(0.5) ? 0 : 2 + Math.floor(r() * 2); // 0, 2 or 3
    const tag = () => [L.marks(2 + Math.floor(r() * 9)), L.clo(1 + Math.floor(r() * 4))].filter(Boolean).join(' ');
    if (nSub === 0) {
      const stem = pick(STEMS);
      lines.push(`${L.main(n)} ${stem} ${tag()}`.trimEnd());
      gold.push({ id: `Q${n}`, stem: stem.slice(0, 30) });
    } else {
      lines.push(`${L.main(n)}${chance(0.3) ? ' Answer the following.' : ''}`.trimEnd());
      for (let s = 0; s < nSub; s++) {
        const stem = pick(STEMS);
        lines.push(`${L.sub(SUBS[s])} ${stem} ${tag()}`.trimEnd());
        gold.push({ id: `Q${n}(${SUBS[s]})`, stem: stem.slice(0, 30) });
      }
    }
    lines.push('');
  }
  let text = lines.join(L.sep === '\n' ? '\n' : '\n\n');
  if (L.pipes) text = text.split('\n').map(l => (l.trim() ? `| ${l} |` : l)).join('\n');
  return { id: `paper-${String(i).padStart(2, '0')}`, text, gold };
}

const items = Array.from({ length: 40 }, (_, i) => makePaper(i + 1));
fs.writeFileSync(path.join(__dirname, 'question-split.json'), JSON.stringify(items, null, 1) + '\n');
console.log(`wrote ${items.length} papers, ${items.reduce((a, p) => a + p.gold.length, 0)} questions`);
