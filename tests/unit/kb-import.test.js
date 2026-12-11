'use strict';
/**
 * KB-PDF / KB-COURSE / bug 11-1 (Shad, 2026-12-11 night): the Bloom's Knowledge Base import took
 * images only; question papers are PDFs. kb-import.js turns a PDF (page by page), a DOCX or an image
 * into text units; the clo-kb:import-images handler runs the CLO parser once per unit.
 *
 * The question paper here is built with pdfkit at test time (no binary fixture): two pages of text.
 */
const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const K = h.src('modules/blooms/kb-import');

const PAGE1 = [
  'Daffodil International University',
  'Department of ICE — Final Examination, Fall 2026',
  'Course: ICE301 Object Oriented Programming',
  'Q1 (CLO1, C2) [5 marks]: Explain encapsulation and give one example in Java.',
  'Q2 (CLO2, C3) [10 marks]: Apply inheritance to model a university with Person, Student and Teacher classes.',
];
const PAGE2 = [
  'Q3 (CLO3, C4) [10 marks]: Analyze the given code and identify the design flaws.',
  'Q4 (CLO2, C6) [15 marks]: Design a class hierarchy for a library system and justify your choices.',
];

function makePdf(pages, { blank = false } = {}) {
  return new Promise((resolve, reject) => {
    const PDFDocument = require(path.join(h.ROOT, 'node_modules', 'pdfkit'));
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    pages.forEach((lines, i) => {
      if (i > 0) doc.addPage();
      if (!blank) lines.forEach((l) => doc.fontSize(11).text(l));
    });
    doc.end();
  });
}

describe('kb-import: text units', () => {
  let pdf;
  before(async () => { pdf = await makePdf([PAGE1, PAGE2]); });

  test('a text PDF becomes one unit per page, in order, with the question text intact', async () => {
    const r = await K.textUnits(pdf, 'application/pdf', 'final-ice301.pdf');
    assert.equal(r.kind, 'pdf');
    assert.equal(r.pages, 2);
    assert.equal(r.scanned, false);
    assert.deepEqual(r.units.map(u => u.label), ['page 1', 'page 2']);
    assert.match(r.units[0].text, /Explain encapsulation and give one example in Java/);
    assert.match(r.units[0].text, /CLO2, C3/);
    assert.match(r.units[1].text, /Design a class hierarchy for a library system/);
    assert.doesNotMatch(r.units[1].text, /encapsulation/);
  });

  test('the PDF is recognised by its bytes even with no mime type and no file name', async () => {
    const r = await K.textUnits(new Uint8Array(pdf).buffer, '', '');
    assert.equal(r.kind, 'pdf');
    assert.equal(r.units.length, 2);
  });

  test('a scanned PDF (no text layer) is OCR\'d page by page', async () => {
    const blank = await makePdf([PAGE1, PAGE2], { blank: true });
    let ocrCalls = 0;
    const r = await K.textUnits(blank, 'application/pdf', 'scan.pdf', {
      ocrPdf: async () => { ocrCalls++; return ['Q1 (CLO1, C2): Define a class.', '', 'Q2 (CLO2, C3): Apply polymorphism.']; },
    });
    assert.equal(ocrCalls, 1);
    assert.equal(r.scanned, true);
    assert.equal(r.pages, 3);
    assert.deepEqual(r.units.map(u => u.label), ['page 1', 'page 3'], 'the blank page is dropped');
  });

  test('an image goes through OCR; a DOCX through its text', async () => {
    const img = await K.textUnits(Buffer.from('not really a png'), 'image/png', 'q1.png', { ocrImage: async () => 'Q1 (CLO1, C1): List the OOP pillars.' });
    assert.equal(img.kind, 'image');
    assert.deepEqual(img.units, [{ label: 'image', text: 'Q1 (CLO1, C1): List the OOP pillars.' }]);
    const docx = await K.textUnits(Buffer.from('PK..'), K.DOCX_MIME, 'paper.docx', { docxText: async () => 'Q1 (CLO1, C2): Explain abstraction.' });
    assert.equal(docx.kind, 'docx');
    assert.deepEqual(docx.units.map(u => u.label), ['document']);
  });

  test('a very long page is split into parts under the per-call cap', () => {
    const para = 'Q (CLO1, C2): ' + 'explain '.repeat(300);     // ~2400 chars
    const parts = K.splitText([para, para, para, para].join('\n\n'), 7000);
    assert.equal(parts.length, 2);
    for (const p of parts) assert.ok(p.length <= 7000);
    assert.equal(parts.join('\n\n').replace(/\s+/g, ' '), [para, para, para, para].join(' ').replace(/\s+/g, ' ').trim());
  });

  test('Scan Folder types: PDF, DOCX and images, with the right mime', () => {
    assert.equal(K.mimeFor('Final.PDF'), 'application/pdf');
    assert.equal(K.mimeFor('q.docx'), K.DOCX_MIME);
    assert.equal(K.mimeFor('q.PNG'), 'image/png');
    assert.equal(K.mimeFor('q.jpg'), 'image/jpeg');
    assert.ok(K.IMPORT_EXTS.includes('.pdf') && K.IMPORT_EXTS.includes('.jpg'));
  });
});

describe('clo-kb:import-images through the real IPC wiring', () => {
  let pdf, mr, origSend;
  const calls = [];
  before(async () => {
    pdf = await makePdf([PAGE1, PAGE2]);
    await h.bootMain();
    mr = h.src('modules/ai/model-router');
    origSend = mr.send;
    // one parsed question per call, carrying the first question code found in that page's text
    mr.send = async (message, _ctx, options) => {
      calls.push({ message, options });
      const q = (message.match(/\bQ(\d)\b/) || [])[1] || '?';
      return { text: JSON.stringify({ parsed_questions: [{ question_text: `Question ${q}`, clo_code: 'CLO1', bloom_level: 'C2', bloom_name: 'Understand', action_verbs: ['explain'], confidence: 0.9 }], parse_notes: `page with Q${q}` }), tokens: 0, model: 'ollama' };
    };
  });
  after(() => { if (mr && origSend) mr.send = origSend; });

  test('a two-page PDF: two parser calls (one per page), questions merged per file, course code kept', async () => {
    calls.length = 0;
    h.sentToRenderer.length = 0;
    const r = await h.invoke('clo-kb:import-images', {
      imageBuffers: [new Uint8Array(pdf).buffer], mimeTypes: ['application/pdf'], courseCode: 'ICE301', fileNames: ['final-ice301.pdf'],
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.results.length, 1);
    const f = r.results[0];
    assert.equal(f.ok, true, f.error);
    assert.equal(f.kind, 'pdf');
    assert.equal(f.pages, 2);
    assert.equal(calls.length, 2, 'one model call per page');
    assert.match(calls[0].message, /Course code: ICE301/);
    assert.match(calls[0].message, /Explain encapsulation/);
    assert.match(calls[1].message, /library system/);
    assert.doesNotMatch(calls[1].message, /encapsulation/);
    assert.equal(calls[0].options.preferLocal, true, 'question text stays on the local model');
    assert.deepEqual(f.parsed.parsed_questions.map(q => [q.question_text, q.source_page]), [['Question 1', 'page 1'], ['Question 3', 'page 2']]);
    assert.match(f.parsed.parse_notes, /page 1: page with Q1 \| page 2: page with Q3/);
    const progress = h.sentToRenderer.filter(m => m.channel === 'clo-kb:progress').map(m => m.payload);
    assert.ok(progress.some(p => p.units === 2 && p.label === 'page 2'), 'progress names the page');
    assert.equal(progress[progress.length - 1].questionsFound, 2);
  });

  test('an image still works the old way (OCR → one call); a file with no text is reported, not thrown', async () => {
    calls.length = 0;
    const kbImport = h.src('modules/blooms/kb-import');
    const realUnits = kbImport.textUnits;
    kbImport.textUnits = async (buf, mime, name, deps) => realUnits(buf, mime, name, { ...deps, ocrImage: async () => (name === 'blank.png' ? '' : 'Q2 (CLO2, C3): Apply inheritance.') });
    try {
      const r = await h.invoke('clo-kb:import-images', {
        imageBuffers: [Buffer.from('img').buffer, Buffer.from('img').buffer], mimeTypes: ['image/png', 'image/png'], courseCode: 'ICE301', fileNames: ['q2.png', 'blank.png'],
      });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.results[0].ok, true, r.results[0].error);
      assert.equal(r.results[0].parsed.parsed_questions[0].question_text, 'Question 2');
      assert.equal(r.results[1].ok, false);
      assert.match(r.results[1].error, /No text extracted/);
      assert.equal(calls.length, 1);
    } finally { kbImport.textUnits = realUnits; }
  });

  test('Scan Folder picks up PDFs next to images', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbscan-'));
    fs.writeFileSync(path.join(dir, 'final.pdf'), pdf);
    fs.writeFileSync(path.join(dir, 'photo.jpg'), Buffer.from('jpg'));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
    h.dialogQueue.open.push({ canceled: false, filePaths: [dir] });
    const r = await h.invoke('clo-kb:scan-folder');
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.files.map(f => [f.name, f.mimeType]), [['final.pdf', 'application/pdf'], ['photo.jpg', 'image/jpeg']]);
    assert.equal(Buffer.from(r.files[0].buffer).subarray(0, 5).toString(), '%PDF-');
  });
});

describe('renderer wiring (static)', () => {
  const src = fs.readFileSync(path.join(h.ROOT, 'src/renderer/js/blooms.js'), 'utf8');
  test('KB-COURSE: the import reads the course code from the input that exists', () => {
    assert.ok(src.includes('<input type="text" id="kb-course-input"'));
    assert.equal((src.match(/getElementById\('kb-course-input'\)/g) || []).length, 3, 'import, scan folder, save');
    assert.equal((src.match(/getElementById\('kb-course-code'\)/g) || []).length, 0);
  });
  test('KB-PDF: the file picker accepts PDFs and DOCX and passes file names', () => {
    assert.match(src, /id="kb-file-input" accept="\.pdf,\.docx,\.png,\.jpg,\.jpeg,\.webp"/);
    assert.equal((src.match(/cloKb\.importImages\(imageBuffers, mimeTypes, courseCode, fileNames\)/g) || []).length, 2);
  });
  test('bug 11-1: the review checkbox does not take the global 100% input width', () => {
    const row = src.slice(src.indexOf('class="kb-accept-check"'), src.indexOf('class="kb-accept-check"') + 200);
    assert.match(row, /width:16px/);
    assert.match(row, /flex:0 0 auto/);
  });
});
