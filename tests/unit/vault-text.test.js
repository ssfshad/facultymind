'use strict';
// VAULT-TEXT (Shad, 2026-12-12: "make file contents searchable word by word"): a file saved in the
// vault has its words read (in memory, in the background) and kept encrypted beside its name;
// chat/DASH vault search and the Vault's search box match every query word inside files and notes.
const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const vt = h.src('modules/vault/vault-text');
const vf = h.src('modules/vault/vault-files');
const dash = h.src('modules/ai/dash-commands');
const sc = h.src('modules/security/student-crypto');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fm-vtext-'));

async function docx(text) {
  const z = new (require('jszip'))();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${text.split('\n').map(t => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  return z.generateAsync({ type: 'nodebuffer' });
}
async function pptx(slides) {
  const z = new (require('jszip'))();
  slides.forEach((t, i) => z.file(`ppt/slides/slide${i + 1}.xml`, `<p:sld xmlns:a="a" xmlns:p="p"><a:t>${t}</a:t></p:sld>`));
  return z.generateAsync({ type: 'nodebuffer' });
}
function xlsx(rows) {
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'CLO-PO');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
function pdf(lines) {
  return new Promise((res) => {
    const PDF = require('pdfkit');
    const d = new PDF();
    const parts = [];
    d.on('data', c => parts.push(c)); d.on('end', () => res(Buffer.concat(parts)));
    lines.forEach(l => d.text(l));
    d.end();
  });
}

describe('VAULT-TEXT: the words inside each kind of file', () => {
  test('plain text, markdown, CSV and JSON', async () => {
    assert.match(await vt.fileText(Buffer.from('﻿Academic council minutes'), 'm.txt'), /^Academic council minutes$/);
    assert.match(await vt.fileText(Buffer.from('# Ideas\n- Bangla speech'), 'r.md'), /Bangla speech/);
    assert.match(await vt.fileText(Buffer.from('Role,Room\nChair,AB4-1001'), 'c.csv'), /AB4-1001/);
    assert.match(await vt.fileText(Buffer.from('{"attainmentThreshold":0.6}'), 'x.json'), /attainmentThreshold/);
  });
  test('Word, Excel, PowerPoint and PDF', async () => {
    assert.match(await vt.fileText(await docx('BCNF\nEvery determinant is a candidate key.'), 'n.docx'), /determinant is a candidate key/);
    assert.match(await vt.fileText(xlsx([['CLO', "Bloom's level"], ['CLO2', 'Create']]), 'm.xlsx'), /CLO2,Create/);
    assert.match(await vt.fileText(await pptx(['ER diagrams', 'Weak entity &amp; owner']), 's.pptx'), /ER diagrams\n\nWeak entity & owner/);
    assert.match(await vt.fileText(await pdf(['Midterm Examination', 'Normalise the relation up to BCNF']), 'q.pdf'), /Normalise the relation up to BCNF/);
  });
  test('an image is read by OCR; an unknown or broken file gives nothing', async () => {
    assert.equal(await vt.fileText(Buffer.from('png'), 'poster.png', 'image/png', { ocrImage: async () => 'AI WEEK 2026 Seminar' }), 'AI WEEK 2026 Seminar');
    assert.equal(await vt.fileText(Buffer.from('xx'), 'movie.mp4'), '');
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(await vt.fileText(Buffer.from('PK'), 'broken.pptx'), ''); } finally { console.warn = warn; }
  });
});

describe('VAULT-TEXT: save → index → search', () => {
  async function vaultWith(files) {
    const { db } = h.freshDb();
    const dir = tmpDir();
    const ids = {};
    for (const [name, bytes] of files) {
      ids[name] = vf.saveFile(db, dir, { name, bytes });
      await vf.indexText(db, dir, ids[name]);
    }
    return { db, dir, ids };
  }
  const FILES = async () => [
    ['Lecture_Notes_Week5_Normalization.docx', await docx('Week 5\nBCNF: every determinant is a candidate key.')],
    ['Midterm_Question_Paper_CSE311.pdf', await pdf(['Answer all questions', 'Draw an ER diagram for a university library'])],
    ['CLO_PO_Mapping_CSE311.xlsx', xlsx([['CLO', 'PO1'], ['CLO2', 3]])],
    ['Research_Ideas_2027.md', Buffer.from('Bangla speech commands for classroom tools')],
  ];

  test('the text is stored encrypted with the file record; opening the file is unchanged', async () => {
    const { db, dir, ids } = await vaultWith(await FILES());
    const row = db.prepare('SELECT content_enc FROM vault_items WHERE id=?').get(ids['Research_Ideas_2027.md']);
    assert.doesNotMatch(row.content_enc, /Bangla/);
    assert.equal(JSON.parse(sc.vaultDecrypt(row.content_enc)).text, 'Bangla speech commands for classroom tools');
    const meta = vf.fileMeta(db, ids['Research_Ideas_2027.md']);
    assert.equal(meta.text, undefined, 'fileMeta (sent to the renderer) leaves the text out');
    assert.equal(vf.readFile(db, dir, ids['Research_Ideas_2027.md']).bytes.toString(), 'Bangla speech commands for classroom tools');
  });

  test('a word only inside a file finds it, and shows where', async () => {
    const { db } = await vaultWith(await FILES());
    const r = dash.vaultSearch(db, 'BCNF');
    assert.match(r.text, /Found 1 vault item/);
    assert.match(r.text, /Lecture_Notes_Week5_Normalization\.docx\*\* \(file\)\n {3}“.*BCNF: every determinant/);
    assert.match(dash.vaultSearch(db, 'library').text, /Midterm_Question_Paper_CSE311\.pdf/);
    assert.match(dash.vaultSearch(db, 'classroom').text, /Research_Ideas_2027\.md/);
  });

  test('word by word: every word must be inside; a word start matches ("determin")', async () => {
    const { db } = await vaultWith(await FILES());
    assert.match(dash.vaultSearch(db, 'determin candidate').text, /Normalization\.docx/);
    assert.match(dash.vaultSearch(db, 'candidate zebra').text, /Nothing in your vault matches/);
    assert.match(dash.vaultSearch(db, 'ermin').text, /Nothing in your vault matches/, 'the middle of a word is not a match');
  });

  test('title matches still come first; inside matches follow', async () => {
    const { db } = await vaultWith([...(await FILES()), ['notes.txt', Buffer.from('Remember the CSE311 makeup class')]]);
    const r = dash.vaultSearch(db, 'CSE311');
    const order = [...r.text.matchAll(/\*\*(.+?)\*\*/g)].map(m => m[1]);
    assert.ok(order.indexOf('notes.txt') > order.indexOf('Midterm_Question_Paper_CSE311.pdf'), order.join(' | '));
    assert.ok(order.includes('notes.txt'));
  });

  test('"open" with one clear match inside a file opens it', async () => {
    const { db, ids } = await vaultWith(await FILES());
    const r = dash.vaultSearch(db, 'BCNF', { open: true });
    assert.equal(r.data.autoRun, `vault:file:${ids['Lecture_Notes_Week5_Normalization.docx']}`);
  });

  test('the Vault search box gets ids and snippets for words inside files and notes, never passwords', async () => {
    const { db, ids } = await vaultWith(await FILES());
    db.prepare("INSERT INTO vault_items (title, type, content_enc, password_enc, username_enc, url, is_favorite) VALUES ('Meeting', 'note', ?, '', '', '', 0)")
      .run(sc.vaultEncrypt('Bring the BCNF slides to the meeting'));
    db.prepare("INSERT INTO vault_items (title, type, content_enc, password_enc, username_enc, url, is_favorite) VALUES ('Portal', 'password', ?, ?, '', '', 0)")
      .run(sc.vaultEncrypt('BCNF secret'), sc.vaultEncrypt('x'));
    const m = dash.vaultTextMatches(db, 'bcnf');
    assert.equal(m.length, 2);
    assert.ok(m.some(x => x.id === ids['Lecture_Notes_Week5_Normalization.docx'] && /BCNF: every determinant/.test(x.snippet)));
    assert.deepEqual(dash.vaultTextMatches(db, '  '), []);
  });

  test('saveFile indexes in the background by itself', async () => {
    const { db } = h.freshDb();
    const dir = tmpDir();
    const id = vf.saveFile(db, dir, { name: 'minutes.txt', bytes: Buffer.from('Fall 2026 final exam schedule approved') });
    for (let i = 0; i < 100 && !/minutes\.txt/.test(dash.vaultSearch(db, 'approved').text); i++) await new Promise(r => setTimeout(r, 20));
    assert.match(dash.vaultSearch(db, 'approved').text, /minutes\.txt/);
    assert.ok(id > 0);
  });
});
