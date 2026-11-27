'use strict';
// B6 follow-up: Word question papers are read in-process (mammoth) with tables kept as rows, so the
// installer does not need the 685 MB MarkItDown converter and gets the same questions as dev.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

const { htmlToLines } = h.src('utils/docx-text');
const dropper = h.src('modules/blooms/document-dropper');

const Q = ['Define encapsulation and list the four pillars of object oriented programming.',
  'Explain the difference between method overloading and method overriding with an example.',
  'Analyze the Observer pattern and identify the role of each participant in a weather station.'];
const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const tc = (t) => `<w:tc>${p(t)}</w:tc>`;
async function docx(body) {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  return z.generateAsync({ type: 'nodebuffer' });
}
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('B6: Word papers without the MarkItDown converter', () => {
  test('htmlToLines keeps paragraphs as lines and table rows as | cells |', () => {
    const out = htmlToLines('<p>Midterm &amp; Final</p><table><tr><td><p>1.</p></td><td><p>Define X.</p></td></tr></table><p>End</p>');
    assert.equal(out, 'Midterm & Final\n| 1. | Define X. |\nEnd');
  });

  test('a DIU-style table paper gives every question, read in-process', async () => {
    const body = p('Course Code: ICE301') + '<w:tbl>' + `<w:tr>${['No', 'Question', 'Marks'].map(tc).join('')}</w:tr>` +
      Q.map((q, i) => `<w:tr>${[`${i + 1}.`, q, '4'].map(tc).join('')}</w:tr>`).join('') + '</w:tbl>';
    const steps = [];
    const r = await dropper.ingestAndMap(await docx(body), DOCX, 'ICE301', null, (s, d) => steps.push(s + ' ' + d));
    assert.equal(r.clo_mappings.length, 3, JSON.stringify(r.clo_mappings.map(m => m.clo_text)));
    assert.deepEqual(r.clo_mappings.map(m => m.bloom_level), ['C1', 'C2', 'C4']);
    assert.ok(steps.some(s => /Read the Word document/.test(s)), steps.join(' / '));
  });

  test('a numbered-paragraph paper gives every question', async () => {
    const r = await dropper.ingestAndMap(await docx(p('Answer all questions.') + Q.map((q, i) => p(`${i + 1}. ${q} [4 marks]`)).join('')), DOCX, 'ICE301', null);
    assert.equal(r.clo_mappings.length, 3);
  });
});
