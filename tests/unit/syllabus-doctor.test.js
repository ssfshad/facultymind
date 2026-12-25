'use strict';
// Syllabus Doctor, 25 Dec audit: the coverage check (BUG-SY2) and items S1–S13, one test each, through
// the functions the IPC handlers call: analyzeManualInput (blooms:analyze-syllabus-manual) and
// analyzeSyllabus (blooms:analyze-syllabus). Invented course profiles only. The model router and the
// document converter are stubbed: no network, no local model, no converter.exe.

const h = require('../helpers/harness');
const path = require('path');
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const stub = (rel, exports) => {
  const p = require.resolve(path.join(h.ROOT, rel));
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
};
// The router records every call. reply === null means no model is reachable (Ollama down).
const router = {
  calls: [], active: 'claude-login', reply: null,
  async send(msg, ctx, opts) {
    router.calls.push({ model: opts.model, apiKey: opts.apiKey || null, chars: msg.length, system: opts.systemPrompt || '' });
    if (!router.reply) throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
    return { text: router.reply(msg, opts) };
  },
  getActiveModel() { return router.active; },
  async isOllamaAvailable() { return false; },
};
stub('src/modules/ai/model-router', router);
stub('src/modules/blooms/markitdown-extractor', { isAvailable: () => false, extractWithMarkItDown: async () => { throw new Error('absent'); } });
const syl = h.src('modules/blooms/syllabus-mapper');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const quiet = async (fn) => {
  const l = console.log, w = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return await fn(); } finally { console.log = l; console.warn = w; }
};
const upload = (text, routing = null) => quiet(() => syl.analyzeSyllabus(Buffer.from(text), 'text/plain', () => {}, routing));
const byCode = (r, code) => r.courseOutcomes.find(o => o.code === code);
const types = (r, code) => r.alignmentGaps.filter(g => g.co === code).map(g => g.gap_type);

// A minimal DOCX: paragraphs and tables, as Word writes them.
async function docx(blocks) {
  const JSZip = require(path.join(h.ROOT, 'node_modules', 'jszip'));
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const tbl = (rows) => `<w:tbl>${rows.map(r => `<w:tr>${r.map(c => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  const body = blocks.map(b => (Array.isArray(b) ? tbl(b) : p(b))).join('');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

beforeEach(() => { router.calls = []; router.reply = null; router.active = 'claude-login'; });

// BUGLOG BUG-SY2 (2026-12-07): pasted CO "Design small applications using design patterns" reported
// aligned though no week covers design patterns (3 COs, 7 weeks, "0 gaps").
const OOP_COS = `CO1: Explain the core concepts of object-oriented programming.
CO2: Apply inheritance, polymorphism and exception handling in Java programs.
CO3: Design small applications using design patterns.`;
const OOP_WEEKS = `Week 1: Introduction to object-oriented programming, classes and objects
Week 2: Constructors, encapsulation and access modifiers
Week 3: Inheritance and method overriding
Week 4: Polymorphism, abstract classes and interfaces
Week 5: Exception handling and file I/O
Week 6: Collections framework and generics
Week 7: GUI programming with JavaFX and event handling`;

describe('BUG-SY2: coverage against every week', () => {
  test('regression as recorded: the design-patterns CO that no week covers is NOT_COVERED', async () => {
    const r = await syl.analyzeManualInput(OOP_COS, OOP_WEEKS);
    assert.equal(r.summary.totalCOs, 3);
    assert.equal(r.summary.totalWeeks, 7);
    assert.deepEqual(types(r, 'CO3'), ['NOT_COVERED']);
    assert.equal(byCode(r, 'CO3').status, 'GAP');
    assert.match(r.alignmentGaps[0].gap_description, /"patterns"/);
    assert.equal(byCode(r, 'CO1').status, 'ALIGNED');
    assert.equal(byCode(r, 'CO2').status, 'ALIGNED');
    assert.notEqual(r.summary.overallHealth, 'ALIGNED');
  });

  test('every week is searched, whatever the CO number (no window by position)', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Configure VLANs on managed switches.\nCO2: Calculate IPv4 subnet addresses.\nCO3: Explain the layers of the OSI model.',
      'Week 1: OSI reference model and its layers\nWeek 2: Ethernet framing\nWeek 3: Routing protocols\nWeek 4: Transport layer\nWeek 5: IPv4 addressing and subnetting\nWeek 6: VLAN configuration on managed switches');
    for (const co of ['CO1', 'CO2', 'CO3']) assert.equal(byCode(r, co).status, 'ALIGNED', `${co}: ${byCode(r, co).status_reason}`);
    assert.deepEqual(byCode(r, 'CO1').coverage.weeks, ['Week 6']);
    assert.deepEqual(byCode(r, 'CO3').coverage.weeks, ['Week 1']);
  });

  test('an outcome that cannot be evaluated says so and never counts as aligned', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Apply Kirchhoff laws to solve DC circuits.\nCO2: Apply the concepts learned to solve problems.',
      "Week 1: Ohm's law and Kirchhoff's laws\nWeek 2: Series and parallel DC circuits");
    assert.equal(byCode(r, 'CO1').status, 'ALIGNED');
    assert.equal(byCode(r, 'CO2').status, 'NOT_EVALUATED');
    assert.equal(byCode(r, 'CO2').checks.coverage, 'not_evaluated');
    assert.equal(r.summary.notEvaluated, 1);
    assert.equal(r.summary.overallHealth, 'INCOMPLETE');
    assert.match(r.diagnostics.suggestion, /CO2/);
  });
});

describe('S1: DIU course profile DOCX without the converter', () => {
  test('topics come before "Week N": real topics are read and the strategy says no model ran', async () => {
    const buf = await docx([
      'CSE 221 Data Structures - Course Profile', 'Course Outcomes:',
      [['CO1', 'Use recursion.'], ['CO2', 'Implement linked lists, stacks and queues for real problems.'], ['CO3', 'Design B+ tree file indexes for databases.']],
      'PART B', 'Course Content',
      [['Topic', 'Week', 'Teaching Method', 'CO'],
        ['Introduction to data structures and complexity analysis', 'Week 1', 'Lecture', 'CO1'],
        ['Recursion', 'Week 2', 'Lecture', 'CO1'],
        ['Linked lists and stacks implementation', 'Week 3', 'Lecture', 'CO2'],
        ['Queue implementation and applications', 'Week 4', 'Lecture', 'CO2'],
        ['Graph algorithm complexity analysis', 'Week 5', 'Lecture', 'CO3'],
        ['Shortest path algorithm analysis', 'Week 6', 'Lecture', 'CO3']],
    ]);
    const r = await quiet(() => syl.analyzeSyllabus(buf, DOCX, () => {}, null));
    assert.equal(r.weeklyTopics.length, 6);
    assert.ok(r.weeklyTopics.every(w => !/^week\s*\d+$/i.test(w.topics)), JSON.stringify(r.weeklyTopics.map(w => w.topics)));
    assert.equal(r.weeklyTopics[1].topics, 'Recursion');
    assert.notEqual(r.summary.strategy, 'llm');
    assert.ok(!/llm/.test(r.summary.strategy), r.summary.strategy);
    assert.equal(r.diagnostics.modelUsed, null);
    assert.deepEqual(types(r, 'CO3'), ['NOT_COVERED']);
    assert.notEqual(r.summary.overallHealth, 'ALIGNED');
  });
});

describe('S2: short outcomes survive every extraction path', () => {
  const SHORT = [['CO1', 'Use recursion.'], ['CO2', 'Implement linked lists, stacks and queues.'], ['CO3', 'Analyze graphs.']];

  // AI-ROUTE (2026-12-25): the rules read the outcomes first; the model is asked only when they find none
  test('rules path: coded outcomes are read by the rules, no model is asked', async () => {
    router.reply = () => JSON.stringify({ course_outcomes: SHORT.map(([code, text]) => ({ code, text })) });
    const before = router.calls.length;
    const r = await upload('CSE 221 Data Structures\nCourse Outcomes:\nCO1 Use recursion.\nCO2 Implement linked lists, stacks and queues.\nCO3 Analyze graphs.\nPART B Course Content\nWeek 1: Recursion\nWeek 2: Linked lists, stacks and queues\nWeek 3: Graphs and graph traversal');
    assert.deepEqual(r.courseOutcomes.map(o => o.text), SHORT.map(([, t]) => t));
    assert.equal(r.diagnostics.sources.outcomes, 'text-regex');
    assert.equal(router.calls.length, before);
  });

  test('model path (the rules find no outcome): short outcomes from the model survive', async () => {
    router.reply = () => JSON.stringify({ course_outcomes: SHORT.map(([code, text]) => ({ code, text })) });
    const r = await upload('CSE 221 Data Structures\nCourse Outcomes:\nOn completing the course, students can use recursion, implement linked lists, stacks and queues, and analyze graphs with the standard traversal methods.\nPART B Course Content\nWeek 1: Recursion\nWeek 2: Linked lists, stacks and queues\nWeek 3: Graphs and graph traversal');
    assert.deepEqual(r.courseOutcomes.map(o => o.text), SHORT.map(([, t]) => t));
    assert.equal(r.diagnostics.sources.outcomes, 'llm');
  });

  test('DOCX table path', async () => {
    const buf = await docx(['Course Outcomes:', SHORT, 'PART B', 'Course Content',
      [['Week', 'Topic'], ['Week 1', 'Recursion'], ['Week 2', 'Linked lists, stacks and queues'], ['Week 3', 'Graphs and traversal']]]);
    const r = await quiet(() => syl.analyzeSyllabus(buf, DOCX, () => {}, null));
    assert.deepEqual(r.courseOutcomes.map(o => o.text), SHORT.map(([, t]) => t));
    assert.equal(r.summary.overallHealth, 'ALIGNED');
  });
});

describe('S7: the verdict does not depend on CO numbering or labels', () => {
  const WEEKS = 'Week 1: Nodal analysis\nWeek 2: Mesh analysis\nWeek 3: Thevenin theorem\nWeek 4: Norton theorem\nWeek 5: Superposition theorem\nWeek 6: Maximum power transfer';
  const COS = (label) => `${label}1: Analyze resistive circuits using nodal and mesh analysis.\n${label}2: Define the Thevenin and Norton theorems.\n${label}3: Explain the working of induction motors.`;

  test('CO and CLO labels give the same statuses and gaps; the label is kept', async () => {
    const a = await syl.analyzeManualInput(COS('CO'), WEEKS);
    const b = await syl.analyzeManualInput(COS('CLO'), WEEKS);
    assert.deepEqual(b.courseOutcomes.map(o => o.code), ['CLO1', 'CLO2', 'CLO3']);
    assert.deepEqual(a.courseOutcomes.map(o => o.status), b.courseOutcomes.map(o => o.status));
    assert.deepEqual(a.alignmentGaps.map(g => g.gap_type), b.alignmentGaps.map(g => g.gap_type));
    assert.equal(a.summary.overallHealth, b.summary.overallHealth);
    assert.deepEqual(types(a, 'CO2'), ['LEVEL_MISMATCH']);
    assert.deepEqual(types(a, 'CO3'), ['NOT_COVERED']);
  });

  test('a numeric code from the model does not crash the analysis', async () => {
    router.reply = () => JSON.stringify({ course_outcomes: [{ code: 1, text: 'Analyze resistive circuits using nodal analysis.' }] });
    const r = await upload(`EEE 101 Circuits\nCourse Outcomes:\nCO1: Analyze resistive circuits using nodal analysis.\nPART B\n${WEEKS}`);
    assert.equal(r.courseOutcomes[0].code, 'CO1');
    assert.equal(r.courseOutcomes[0].status, 'ALIGNED');
  });

  test('CO7 with a six-week plan is checked, not skipped', async () => {
    const r = await syl.analyzeManualInput('CO1: Analyze circuits using nodal analysis.\nCO7: Gain experience in using mathematical induction.', WEEKS);
    assert.deepEqual(types(r, 'CO7'), ['NON_MEASURABLE_VERB', 'NOT_COVERED']);
  });
});

describe('S9: pasted outcomes and weeks in the formats teachers paste', () => {
  const WEEKS = 'Week 1: OSI model\nWeek 2: VLAN configuration\nWeek 3: Subnet calculation';
  for (const [name, cos] of [
    ['tab-separated (copied from a Word table)', 'CO1\tExplain the OSI model layers.\nCO2\tConfigure VLANs on managed switches.\nCO3\tCalculate subnet masks.'],
    ['"CO1 - text"', 'CO1 - Explain the OSI model layers.\nCO2 - Configure VLANs on managed switches.\nCO3 - Calculate subnet masks.'],
    ['numbered list under a heading', 'Course Outcomes:\n1. Explain the OSI model layers.\n2. Configure VLANs on managed switches.\n3. Calculate subnet masks.'],
  ]) {
    test(`outcomes: ${name}`, async () => {
      const r = await syl.analyzeManualInput(cos, WEEKS);
      assert.deepEqual(r.courseOutcomes.map(o => o.code), ['CO1', 'CO2', 'CO3']);
      assert.equal(r.summary.overallHealth, 'ALIGNED');
    });
  }

  test('weeks: wrapped lines and sub-bullets stay in their week; short topics and "Weeks 3-4" are kept', async () => {
    const r = await syl.analyzeManualInput('CO1: Implement stacks and queues using arrays.',
      "Week 1: Arrays\nWeek 2: Sets\n  - union and intersection\nWeeks 3-4: Stacks and queues implemented\nwith arrays and linked lists\nWeek 5: Recursion");
    assert.deepEqual(r.weeklyTopics.map(w => w.week), ['Week 1', 'Week 2', 'Weeks 3–4', 'Week 5']);
    assert.equal(r.weeklyTopics[0].topics, 'Arrays');
    assert.match(r.weeklyTopics[1].topics, /union and intersection/);
    assert.match(r.weeklyTopics[2].topics, /linked lists/);
  });

  test('weekly tables: "Arrays", "Weeks 3-4" and "Week 7-8" rows are kept', async () => {
    const r = await upload(`| Week | Topic | Method | CO |
|---|---|---|---|
| Week 1 | Introduction to data structures | Lecture | CO1 |
| Week 2 | Arrays | Lecture | CO1 |
| Weeks 3-4 | Linked lists and stacks | Lecture | CO2 |
| Week 5 | Recursion | Lecture | CO2 |
| Week 6 | Binary search trees | Lecture | CO3 |
| Week 7-8 | Graph traversal and shortest paths | Lecture | CO3 |

Course Outcomes:
CO1: Use arrays and recursion.`);
    assert.deepEqual(r.weeklyTopics.map(w => w.week), ['Week 1', 'Week 2', 'Weeks 3–4', 'Week 5', 'Week 6', 'Weeks 7–8']);
    assert.equal(r.weeklyTopics[1].topics, 'Arrays');
  });
});

describe('S3: invented outcomes are never presented as the course\'s own', () => {
  test('no readable outcomes: generated ones are labelled, not checked, and the verdict is not ALIGNED', async () => {
    router.reply = (msg, opts) => (/curriculum designer/.test(opts.systemPrompt)
      ? JSON.stringify({ course_outcomes: [{ code: 'CO1', text: 'Analyze sorting algorithms for efficiency.' }, { code: 'CO2', text: 'Implement trees and graphs.' }] })
      : '{}');
    const r = await upload('CSE 221 Data Structures\nCourse Content\nWeek 1: Sorting algorithms\nWeek 2: Trees\nWeek 3: Graphs\nWeek 4: Hashing');
    assert.equal(r.courseOutcomes.length, 2);
    assert.ok(r.courseOutcomes.every(o => o.source === 'generated' && o.status === 'NOT_EVALUATED'));
    assert.equal(r.summary.outcomesSource, 'generated');
    assert.equal(r.diagnostics.outcomesGenerated, true);
    assert.match(r.diagnostics.suggestion, /not this course's outcomes/);
    assert.equal(r.summary.overallHealth, 'EXTRACTION_FAILED');
    assert.equal(r.alignmentGaps.length, 0);
  });

  test('"Course Learning Outcomes (CLOs)" with "CLO1" alone on a line: the course\'s own CLOs are read', async () => {
    const r = await upload(`CSE 221 Data Structures
Course Learning Outcomes (CLOs)
CLO1
Explain the role of abstract data types in program design.
CLO2
Apply stacks and queues to evaluate arithmetic expressions.
PART B Course Content
Week 1: Introduction to abstract data types
Week 2: Stack and queue implementation; evaluating arithmetic expressions`);
    assert.deepEqual(r.courseOutcomes.map(o => o.code), ['CLO1', 'CLO2']);
    assert.ok(r.courseOutcomes.every(o => !o.source));
    assert.ok(!router.calls.some(c => /curriculum designer/.test(c.system)), 'the generator must not run');
    assert.equal(r.summary.outcomesSource, 'document');
  });
});

describe('S4, S5, S6, S8: verb and keyword checks', () => {
  test('S4: no hard-coded wrong-domain keywords (Boolean functions in a logic course, a discrete mathematics course)', async () => {
    const logic = await syl.analyzeManualInput('CO1: Simplify Boolean functions using Karnaugh maps.\nCO2: Design combinational circuits using adders and multiplexers.',
      'Week 1: Boolean algebra and Boolean function simplification\nWeek 2: Karnaugh maps, SOP and POS forms\nWeek 3: Adder and subtractor circuits\nWeek 4: Multiplexers and decoders');
    assert.equal(logic.alignmentGaps.length, 0, JSON.stringify(logic.alignmentGaps.map(g => [g.co, g.gap_type])));
    const discrete = await syl.analyzeManualInput(
      'CO1: Apply mathematical induction to prove properties of integers.\nCO2: Construct truth tables for propositional logic statements.\nCO3: Specify and manipulate sets, functions and relations.',
      'Week 1: Propositional logic and truth tables\nWeek 2: Mathematical induction and proof techniques\nWeek 3: Sets, functions and relations');
    assert.equal(discrete.alignmentGaps.length, 0, JSON.stringify(discrete.alignmentGaps.map(g => [g.co, g.gap_type])));
    assert.equal(discrete.summary.overallHealth, 'ALIGNED');
  });

  test('S5: matrix keys match whole words only', () => {
    assert.equal(syl.reverseMapTopic('Programming language paradigms'), null);       // not "lan"
    assert.equal(syl.reverseMapTopic('Natural selection and evolution'), null);      // not "nat"
    assert.equal(syl.reverseMapTopic('Position control of DC motors'), null);        // not "pos"
    assert.equal(syl.reverseMapTopic('Ramp response of RC circuits'), null);         // not "ram"
    assert.equal(syl.reverseMapTopic('Routers and LANs in small offices').matchedKeyword, 'router');   // plural "s"
    assert.equal(syl.reverseMapTopic('LANs in small offices').matchedKeyword, 'lan');
    assert.equal(syl.reverseMapTopic('Subnetting practice').matchedKeyword, 'subnet');
    assert.equal(syl.reverseMapTopic('Introduction to design patterns').matchedKeyword, 'design pattern');
  });

  test('S6: "Develop" is not read at its lowest level; a rewrite never reuses the CO\'s own verb', async () => {
    const r = await syl.analyzeManualInput('CO1: Develop a mobile application for a real-world problem.\nCO2: Develop web applications with secure login.',
      'Week 1: Mobile application architecture and lifecycle\nWeek 2: Mobile application UI layouts\nWeek 3: Mobile application data storage\nWeek 4: Web engineering principles\nWeek 5: Web engineering frameworks\nWeek 6: Web engineering deployment');
    assert.equal(r.alignmentGaps.length, 0, JSON.stringify(r.alignmentGaps.map(g => [g.co, g.gap_type, g.co_level])));
    const low = await syl.analyzeManualInput('CO1: Define nodal analysis and mesh analysis.', 'Week 1: Nodal analysis\nWeek 2: Mesh analysis');
    const g = low.alignmentGaps[0];
    assert.equal(g.gap_type, 'LEVEL_MISMATCH');
    assert.ok(!g.suggested_verbs.includes(g.co_verb));
    assert.doesNotMatch(g.suggested_rewrite, /^Define\b/);
  });

  test('S8: preambles do not hide or invent a vague verb', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: To understand the basics of computer networks.\nCO2: Students should be able to understand the OSI model.\nCO3: Learners will be able to design subnet schemes.',
      'Week 1: Computer networks and the OSI model\nWeek 2: Subnet design and IP addressing');
    assert.deepEqual(types(r, 'CO1'), ['NON_MEASURABLE_VERB']);
    assert.deepEqual(types(r, 'CO2'), ['NON_MEASURABLE_VERB']);
    assert.equal(r.alignmentGaps.find(g => g.co === 'CO2').co_verb, 'understand');
    assert.deepEqual(types(r, 'CO3'), []);
    assert.equal(byCode(r, 'CO3').text, 'Design subnet schemes.');
  });
});

describe('S12: the chosen provider is respected', () => {
  const DOC = 'CSE 221 Data Structures course profile\nCourse Outcomes:\nCO1: Implement stacks and queues.\nCO2: Analyze sorting algorithms.\nPART B Course Content\nSession one - stacks; session two - sorting';

  test('local model down, OpenRouter key stored, provider "Claude (my login)": nothing goes to OpenRouter', async () => {
    router.active = 'claude-login';
    await upload(DOC, 'sk-or-test-key');          // main.js passes the stored key as a string
    assert.ok(router.calls.length > 0);
    assert.ok(router.calls.every(c => c.model === 'ollama'), JSON.stringify(router.calls.map(c => c.model)));
  });

  test('provider "OpenRouter" chosen: the existing OpenRouter fallback still runs', async () => {
    router.active = 'openrouter';
    await upload(DOC, 'sk-or-test-key');
    assert.ok(router.calls.some(c => c.model === 'openrouter' && c.apiKey === 'sk-or-test-key'));
  });

  test('an explicit activeModel from the caller wins', async () => {
    router.active = 'openrouter';
    await upload(DOC, { openrouterApiKey: 'sk-or-test-key', activeModel: 'ollama' });
    assert.ok(router.calls.every(c => c.model === 'ollama'));
  });
});

describe('S13: gap texts name the plan\'s real weeks', () => {
  test('a 14-week plan is "Weeks 1–14", never "Weeks 1–15"', async () => {
    const weeks = Array.from({ length: 14 }, (_, i) => `Week ${i + 1}: Nodal analysis practice ${i + 1}`).join('\n');
    const r = await syl.analyzeManualInput('CO1: Design three-phase power distribution systems.\nCO2: Define nodal analysis.', weeks);
    const text = r.alignmentGaps.map(g => `${g.gap_description} ${g.week_range}`).join(' ');
    assert.match(text, /Weeks 1–14/);
    assert.doesNotMatch(text, /Weeks 1–15|Week 15/);
    assert.match(r.alignmentGaps.find(g => g.gap_type === 'LEVEL_MISMATCH').week_range, /^Week \d+(, Week \d+)*/);
  });
});

// SYL-CERTAIN (2026-12-25): word overlap cannot tell "taught under other words" from "not taught" once part
// of the outcome is in the plan. The reference profile (scripts/test-syllabus-mapper.js) has such an outcome,
// known to be fine: it must be a thing to check, never a firm gap.
describe('SYL-CERTAIN: a firm gap only when nothing of the outcome is in the plan', () => {
  const CIRCUIT_WEEKS = "Week 1: Definition of circuit; basic elements\nWeek 2: Ohm's law; KCL; KVL\nWeek 3: Nodal analysis with case study\nWeek 4: Mesh analysis of resistive circuits\nWeek 5: Thevenin's Theorem; Norton's Theorem\nWeek 6: AC sinusoidal analysis; phasors";

  test('part of the outcome is named: "please check", status CHECK, not counted as a firm gap', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Demonstrate systematically to obtain the equations that characterize the performance of an Electric Circuit.\nCO2: Be able to specify and manipulate basic mathematical objects such as sets, functions, and relations.\nCO3: Apply nodal analysis and mesh analysis to resistive circuits.',
      CIRCUIT_WEEKS);
    const g1 = r.alignmentGaps.find(g => g.co === 'CO1'), g2 = r.alignmentGaps.find(g => g.co === 'CO2');
    assert.equal(g1.gap_type, 'NOT_COVERED'); assert.equal(g1.certainty, 'part');
    assert.match(g1.gap_description, /^Please check this outcome: the weekly plan names "circuit"/);
    assert.doesNotMatch(g1.gap_description, /No week covers/);
    assert.deepEqual(g1.named_terms, ['circuit']);
    assert.equal(byCode(r, 'CO1').status, 'CHECK');
    assert.match(byCode(r, 'CO1').status_reason, /names only part of it; please check/);
    // nothing of CO2 is in a circuits plan: said firmly
    assert.equal(g2.gap_type, 'NOT_COVERED'); assert.equal(g2.certainty, 'none');
    assert.match(g2.gap_description, /^No week covers this outcome/);
    assert.equal(byCode(r, 'CO2').status, 'GAP');
    assert.equal(byCode(r, 'CO3').status, 'ALIGNED');
    assert.equal(r.summary.gapsFound, 2); assert.equal(r.summary.firmGaps, 1); assert.equal(r.summary.outcomesToCheck, 1); assert.equal(r.summary.outcomesWithGaps, 1);
  });

  test('a plan whose only findings are "please check" is MINOR_GAPS: never ALIGNED, never NEEDS_REVIEW', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Demonstrate systematically to obtain the equations that characterize the performance of an Electric Circuit.\nCO2: Derive the equations of an AC circuit using phasors.\nCO3: Apply nodal analysis and mesh analysis to resistive circuits.',
      CIRCUIT_WEEKS);
    assert.ok(r.alignmentGaps.length >= 1);
    assert.ok(r.alignmentGaps.every(g => g.certainty === 'part'), JSON.stringify(r.alignmentGaps.map(g => [g.co, g.gap_type, g.certainty])));
    assert.equal(r.summary.firmGaps, 0);
    assert.equal(r.summary.overallHealth, 'MINOR_GAPS');
  });

  test('an outcome with a firm finding of another kind stays a GAP even when its coverage is only "please check"', async () => {
    const r = await syl.analyzeManualInput(
      'CO1: Be able to gain experience in using various techniques of mathematical induction to prove simple mathematical properties.\nCO2: Apply nodal analysis and mesh analysis to resistive circuits.',
      CIRCUIT_WEEKS + '\nWeek 7: Electromagnetic induction and inductors');
    assert.deepEqual(types(r, 'CO1').sort(), ['NON_MEASURABLE_VERB', 'NOT_COVERED']);
    assert.equal(r.alignmentGaps.find(g => g.co === 'CO1' && g.gap_type === 'NOT_COVERED').certainty, 'part');   // "induction" is in week 7, in another sense
    assert.equal(byCode(r, 'CO1').status, 'GAP');
  });
});
