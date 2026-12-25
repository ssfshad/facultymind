'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const XLSX = require('xlsx');
const mammoth = require('mammoth');
const { createSystem } = require('../companion/src/hands/system');
const { createDocs, MAX_PAGE } = require('../companion/src/hands/docs');
const { hasStudentIdentifier, looksLikeStudentTable } = require('../../modules/security/pii-guard');

// A throwaway "home", a Recycle Bin that really moves things aside (and gives them back), the system module's
// tools, and the student check the host builds from pii-guard (no database: identifiers []).
function setup(extra = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-docs-'));
  const home = path.join(base, 'Users', 'tester');
  const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData', '.ssh']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(base, 'Users', 'other'), { recursive: true });
  let n = 0;
  const sys = createSystem({
    home, userData: path.join(home, 'AppData', 'Roaming', 'DASH'),
    getPath: (x) => path.join(home, x[0].toUpperCase() + x.slice(1)),
    trash: async (p) => { n++; fs.renameSync(p, path.join(bin, n + '-' + path.basename(p))); },
    restore: async (orig) => { const f = fs.readdirSync(bin).find((x) => x.endsWith('-' + path.basename(orig))); if (!f) return false; fs.renameSync(path.join(bin, f), orig); return true; },
    driveKind: async () => 'Fixed',
  });
  const reads = [];
  const readText = extra.readText || (async (buf, name) => { reads.push(name); return buf.toString('utf8'); });
  const studentCheck = 'studentCheck' in extra ? extra.studentCheck : (text) => looksLikeStudentTable(text) || hasStudentIdentifier(text, { identifiers: [] });
  const docs = createDocs(Object.assign({ tools: sys.tools, readText, studentCheck, aiLabel: () => 'Claude' }, extra.docs));
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { base, home, bin, sys, docs, reads, w, run: (name, args, ctx = { runId: 1 }) => docs.actions[name](args, ctx) };
}

// Every tag closes, in order, and no bare < or & is left in the text: the part is well-formed XML.
function assertWellFormed(text, part) {
  const body = text.replace(/^<\?xml[^>]*\?>\s*/, '');
  const stack = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|[<&]/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[0] === '<') assert.fail(part + ': a bare < at ' + m.index);
    if (m[0] === '&') { assert.match(body.slice(m.index, m.index + 12), /^&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/, part + ': a bare & at ' + m.index); continue; }
    if (m[1]) assert.equal(stack.pop(), m[2], part + ': </' + m[2] + '> closes the wrong tag');
    else if (!m[4]) stack.push(m[2]);
  }
  assert.deepEqual(stack, [], part + ': left open');
}

const DOC = [
  '# Lab 3 <Report> & Notes',
  '',
  'This is **bold** and *italic* text, with "quotes".',
  'A second line of the same paragraph.',
  '',
  '## Steps',
  '1. Open the kit',
  '2. Measure the *voltage*',
  '',
  '- Safety goggles',
  '- Gloves',
  '',
  '### Results',
  '| Trial | Volts |',
  '|---|---|',
  '| 1 | 4.5 |',
  '| 2 | 4.7 & rising |',
  '',
  'The end.',
].join('\n');

// ------------------------------------------------------------------------------------- read_file
test('read_file: app data, credentials, other users and Windows are refused by the system guard, and nothing is read', async () => {
  const t = setup();
  t.w('AppData/Roaming/App/secret.txt', 'secret'); t.w('.ssh/key.txt', 'key');
  fs.writeFileSync(path.join(t.base, 'Users', 'other', 'notes.txt'), 'theirs');
  for (const p of [path.join(t.home, 'AppData', 'Roaming', 'App', 'secret.txt'), path.join(t.home, '.ssh', 'key.txt'), path.join(t.base, 'Users', 'other', 'notes.txt'), 'C:\\Windows\\win.ini']) {
    const r = await t.run('read_file', { path: p });
    assert.equal(r.ok, false, p); assert.match(r.report, /app data|another user|Windows/, p);
    assert.equal(r.noLook, true);
  }
  assert.deepEqual(t.reads, []);
});

test('read_file: a type it cannot read is refused and the refusal names what it can read; folders, missing and huge files too', async () => {
  const t = setup(); t.w('Downloads/tool.exe', 'MZ'); t.w('Downloads/noext', 'x');
  const r = await t.run('read_file', { path: 'Downloads/tool.exe' });
  assert.equal(r.ok, false);
  for (const ext of ['.txt', '.pdf', '.docx', '.xlsx', '.pptx', '.png', '.html']) assert.ok(r.report.includes(ext), ext);
  assert.match(r.report, /not \.exe$/);
  assert.match((await t.run('read_file', { path: 'Downloads/noext' })).report, /not a file with no type/);
  assert.match((await t.run('read_file', { path: 'Downloads' })).report, /folder/);
  assert.match((await t.run('read_file', { path: 'Downloads/missing.txt' })).report, /does not exist/);
  assert.match((await t.run('read_file', { path: 'report.pdf' })).report, /full path/);
  const big = t.w('Downloads/huge.txt', ''); fs.truncateSync(big, 25 * 1024 * 1024 + 1);
  try { assert.match((await t.run('read_file', { path: 'Downloads/huge.txt' })).report, /too big/); } finally { fs.unlinkSync(big); }
  assert.deepEqual(t.reads, []);
});

test('read_file: the text comes back in pages of 6,000 characters, and start gives the rest', async () => {
  const t = setup();
  const text = Array.from({ length: 1700 }, (_, i) => 'word' + String(i).padStart(4, '0')).join(' ');   // 15,299 characters
  t.w('Documents/long.txt', text);
  const r1 = await t.run('read_file', { path: 'Documents/long.txt' });
  assert.equal(r1.ok, true);
  assert.ok(r1.report.startsWith('the text of long.txt, characters 1 to 6000 of ' + text.length + ': '));
  assert.ok(r1.report.includes(text.slice(0, MAX_PAGE)));
  assert.ok(!r1.report.includes(text.slice(MAX_PAGE, MAX_PAGE + 40)));
  assert.match(r1.report, /read_file with "start": 6000 gives the rest\)$/);
  const r2 = await t.run('read_file', { path: 'Documents/long.txt', start: 6000 });
  assert.ok(r2.report.includes(text.slice(6000, 12000))); assert.match(r2.report, /"start": 12000/);
  const r3 = await t.run('read_file', { path: 'Documents/long.txt', start: '12000' });
  assert.ok(r3.report.endsWith(text.slice(12000))); assert.doesNotMatch(r3.report, /"start"/);
  const past = await t.run('read_file', { path: 'Documents/long.txt', start: 99999 });
  assert.equal(past.ok, false); assert.match(past.report, /nothing from character 99999/);
  t.w('Documents/short.txt', 'Just this line.');
  assert.equal((await t.run('read_file', { path: 'Documents/short.txt' })).report, 'the text of short.txt: Just this line.');
  t.w('Documents/empty.txt', '');
  assert.match((await t.run('read_file', { path: 'Documents/empty.txt' })).report, /empty\.txt is empty/);
});

test('read_file: asks first for a file the person did not name; no card when their own words name it', async () => {
  const t = setup(); t.w('Documents/notes.txt', 'n'); t.w('Documents/ab.txt', 'a'); t.w('Documents/Lab_Report-3.docx', 'l');
  const plan = (p, request) => t.docs.plan({ name: 'read_file', args: { path: p } }, { request });
  const asked = await plan('Documents/notes.txt', 'summarise what I wrote yesterday');
  assert.equal(asked.named, false);
  const card = t.docs.preview(asked);
  assert.equal(card.title, 'Read "notes.txt"?'); assert.match(card.detail, /^Its text goes to Claude\. In .*Documents\.$/); assert.equal(card.firm, false);
  for (const request of ['read notes.txt', 'What does NOTES.TXT say?', 'what is in my notes', 'Read my Notes please']) {
    const p = await plan('Documents/notes.txt', request);
    assert.equal(p.named, true, request); assert.equal(t.docs.preview(p), null, request);
  }
  assert.equal((await plan('Documents/Lab_Report-3.docx', 'read lab report 3')).named, true);
  // A word that only contains the name does not count, and a name under three letters counts only with its type.
  assert.equal((await plan('Documents/notes.txt', 'read my notebook')).named, false);
  assert.equal((await plan('Documents/ab.txt', 'read ab')).named, false);
  assert.equal((await plan('Documents/ab.txt', 'read ab.txt')).named, true);
  assert.equal((await plan('Documents/notes.txt', undefined)).named, false);
  // "#1" from the last file list resolves through the system module; with no ai label the card says "the AI".
  const plain = createDocs({ tools: t.sys.tools, readText: async () => 'x', studentCheck: () => false });
  const byNumber = await plain.plan({ name: 'read_file', args: { path: '#1' } }, { files: [{ path: path.join(t.home, 'Documents', 'notes.txt') }], request: 'read the first one' });
  assert.equal(byNumber.name, 'notes.txt');
  assert.match(plain.preview(byNumber).detail, /^Its text goes to the AI\./);
});

test('read_file: once a file went to the AI in a task, its next page does not ask again; another task asks again', async () => {
  const t = setup(); t.w('Documents/long.txt', 'y'.repeat(9000));
  const action = { name: 'read_file', args: { path: 'Documents/long.txt' } };
  const ctx = { runId: 5, request: 'summarise it' };
  ctx.plan = await t.docs.plan(action, ctx);
  assert.ok(t.docs.preview(ctx.plan));
  assert.equal((await t.docs.actions.read_file(action.args, ctx)).ok, true);
  const next = await t.docs.plan({ name: 'read_file', args: { path: 'Documents/long.txt', start: 6000 } }, { runId: 5, request: 'summarise it' });
  assert.equal(next.again, true); assert.equal(t.docs.preview(next), null);
  assert.ok(t.docs.preview(await t.docs.plan(action, { runId: 6, request: 'summarise it' })));
});

test('read_file: a file that holds student records is never read out, not even in part', async () => {
  const t = setup();
  t.w('Documents/ct1.csv', 'Name,Student ID,CT1\nKarim Hossain,201-15-1234,18\nNadia Rahman,201-15-1235,17\n');
  t.w('Documents/letter.txt', 'Dear sir, the student with ID 201-15-1234 asked for a re-sit.');
  for (const f of ['ct1.csv', 'letter.txt']) {
    const r = await t.run('read_file', { path: 'Documents/' + f }, { runId: 1, request: 'read ' + f });
    assert.equal(r.ok, false, f); assert.equal(r.private, true, f);
    assert.equal(r.report, f + ' holds student records (names or IDs), so I did not hand its text to the AI. Open it in FacultyMind instead.');
    for (const bit of ['Karim', 'Hossain', 'Nadia', '201-15', 'Dear sir', 're-sit']) assert.ok(!r.report.includes(bit), f + ': ' + bit);
  }
  // A check that fails, or no check at all, is a no as well.
  const broken = setup({ studentCheck: () => { throw new Error('db locked'); } }); broken.w('Documents/a.txt', 'harmless words');
  const b = await broken.run('read_file', { path: 'Documents/a.txt' });
  assert.equal(b.private, true); assert.match(b.report, /^I could not check a\.txt for student records/); assert.ok(!b.report.includes('harmless'));
  const none = setup({ studentCheck: undefined }); none.w('Documents/a.txt', 'harmless words');
  assert.equal((await none.run('read_file', { path: 'Documents/a.txt' })).private, true);
  // An async check that answers no lets the text through.
  const later = setup({ studentCheck: async () => false }); later.w('Documents/a.txt', 'harmless words');
  assert.match((await later.run('read_file', { path: 'Documents/a.txt' })).report, /harmless words$/);
});

test('read_file: no text says why that usually is; a reader that fails is a plain failure; a file gone since the card is noticed', async () => {
  const blank = setup({ readText: async () => '   ' }); blank.w('Downloads/scan.pdf', '%PDF-1.4 fake');
  const r = await blank.run('read_file', { path: 'Downloads/scan.pdf' });
  assert.equal(r.ok, false); assert.match(r.report, /could not read any text in scan\.pdf/); assert.match(r.report, /scanned page/); assert.match(r.report, /password/);
  const boom = setup({ readText: async () => { throw new Error('bad zip'); } }); boom.w('Downloads/x.docx', 'PK');
  assert.equal((await boom.run('read_file', { path: 'Downloads/x.docx' })).report, 'reading x.docx failed: bad zip');
  const t = setup(); const p = t.w('Documents/gone.txt', 'here');
  const ctx = { runId: 1 }; ctx.plan = await t.docs.plan({ name: 'read_file', args: { path: 'Documents/gone.txt' } }, ctx);
  fs.unlinkSync(p);
  assert.match((await t.docs.actions.read_file({}, ctx)).report, /no longer there/);
});

test('read_file: an HTML page comes back as its readable text, without scripts or styles', async () => {
  const t = setup();
  t.w('Downloads/page.html', '<!doctype html><html><head><meta charset="utf-8"><title>Exam notice</title><style>p{color:red}</style><script>var secret = 1;</script></head>' +
    '<body><h1>Mid-term</h1><p>Room&nbsp;204 &amp; 205 &lt;east&gt; &#8212; &#x41;</p><!-- hidden --><ul><li>Bring pens</li><li>Bring a calculator</li></ul><table><tr><td>Mon</td><td>9am</td></tr></table></body></html>');
  const r = await t.run('read_file', { path: 'Downloads/page.html' });
  assert.equal(r.ok, true, r.report);
  assert.equal(r.report, 'the text of page.html: Exam notice\nMid-term\nRoom 204 & 205 <east> — A\n- Bring pens\n- Bring a calculator\nMon | 9am');
  assert.deepEqual(t.reads, []);              // HTML is turned into text here, not by readText
});

test('hostile input costs one pass: pages whose tags never close, and a document line full of unmatched stars', async () => {
  const t = setup();
  const pages = [['lt', '<'.repeat(500000)], ['open', '<p '.repeat(300000)], ['script', '<script>x'.repeat(100000)], ['comment', '<!--x'.repeat(200000)]];
  for (const [name, tail] of pages) {
    t.w('Downloads/' + name + '.html', '<p>start</p>' + tail);
    const t0 = Date.now();
    const r = await t.run('read_file', { path: 'Downloads/' + name + '.html' });
    const ms = Date.now() - t0;
    assert.equal(r.ok, true, name + ': ' + r.report); assert.match(r.report, /: start/, name); assert.ok(ms < 3000, name + ' took ' + ms + ' ms');
  }
  const t0 = Date.now();
  const d = await t.run('doc_write', { path: 'Documents/stars.docx', content: '**a *b '.repeat(57000) });
  const ms = Date.now() - t0;
  assert.equal(d.ok, true, d.report); assert.ok(ms < 3000, 'doc_write took ' + ms + ' ms');
});

// ------------------------------------------------------------------------------------- doc_write
test('doc_write: a Word document with headings, lists, bold, italic and a table, escaped, well-formed and readable', async () => {
  const t = setup();
  const r = await t.run('doc_write', { path: 'Documents/lab3.docx', content: DOC, title: 'Lab 3' });
  assert.equal(r.ok, true, r.report);
  assert.match(r.report, /^created .*[\\/]Documents[\\/]lab3\.docx \(Word document, 10 paragraphs, 1 table\)$/);
  const buf = fs.readFileSync(path.join(t.home, 'Documents', 'lab3.docx'));
  const zip = await JSZip.loadAsync(buf);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels']) assert.ok(zip.file(part), part);
  for (const part of Object.keys(zip.files)) assertWellFormed(await zip.file(part).async('string'), part);
  const xml = await zip.file('word/document.xml').async('string');
  for (const n of [1, 2, 3]) assert.ok(xml.includes('<w:pStyle w:val="Heading' + n + '"/>'), 'Heading' + n);
  assert.ok(xml.includes('<w:t xml:space="preserve">Lab 3 &lt;Report&gt; &amp; Notes</w:t>'));
  assert.ok(xml.includes('<w:t xml:space="preserve">4.7 &amp; rising</w:t>'));
  assert.ok(xml.includes('&quot;quotes&quot;'));
  assert.ok(xml.includes('<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">bold</w:t></w:r>'));
  assert.ok(xml.includes('<w:r><w:rPr><w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">italic</w:t></w:r>'));
  assert.ok(xml.includes('<w:r><w:br/></w:r>'));                                               // a line break inside a paragraph
  assert.equal((xml.match(/<w:numId w:val="1"\/>/g) || []).length, 2);                         // two bullets
  assert.equal((xml.match(/<w:numId w:val="2"\/>/g) || []).length, 2);                         // two numbered items
  assert.match(xml, /<w:tbl><w:tblPr>.*?<\/w:tblPr><w:tblGrid><w:gridCol w:w="\d+"\/><w:gridCol w:w="\d+"\/><\/w:tblGrid><w:tr><w:trPr><w:tblHeader\/><\/w:trPr>/);
  assert.equal((xml.match(/<w:tr>/g) || []).length, 3);
  const numbering = await zip.file('word/numbering.xml').async('string');
  assert.match(numbering, /<w:numFmt w:val="bullet"\/>/); assert.match(numbering, /<w:numFmt w:val="decimal"\/>/);
  // A real .docx reader finds every paragraph, the heading styles and both kinds of list.
  const { value } = await mammoth.extractRawText({ buffer: buf });
  for (const line of ['Lab 3', 'Lab 3 <Report> & Notes', 'This is bold and italic text, with "quotes".', 'A second line of the same paragraph.', 'Steps',
    'Open the kit', 'Measure the voltage', 'Safety goggles', 'Gloves', 'Results', 'Trial', 'Volts', '4.5', '4.7 & rising', 'The end.']) assert.ok(value.includes(line), line);
  const html = (await mammoth.convertToHtml({ buffer: buf })).value;
  assert.match(html, /<h1>Lab 3<\/h1><h1>Lab 3 &lt;Report&gt; &amp; Notes<\/h1>/); assert.match(html, /<h2>Steps<\/h2>/); assert.match(html, /<h3>Results<\/h3>/);
  assert.match(html, /<ol><li>Open the kit<\/li><li>Measure the <em>voltage<\/em><\/li><\/ol>/);
  assert.match(html, /<ul><li>Safety goggles<\/li><li>Gloves<\/li><\/ul>/);
  assert.match(html, /<strong>bold<\/strong>/); assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<table>.*Trial.*4\.7 &amp; rising.*<\/table>/);
});

test('doc_write: a second numbered list counts from its own first number; nested items sit one level in; the title is not doubled', async () => {
  const t = setup();
  const content = '# Plan\n\n1. First\n2. Second\n   - detail a\n   - detail b\n3. Third\n\nA paragraph between.\n\n5. Five\n6. Six\n\n- top\n  - under';
  const r = await t.run('doc_write', { path: 'Documents/plan.docx', content, title: 'plan' });
  assert.equal(r.ok, true, r.report);
  const buf = fs.readFileSync(path.join(t.home, 'Documents', 'plan.docx'));
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  const numbering = await zip.file('word/numbering.xml').async('string');
  assert.equal((xml.match(/Heading1/g) || []).length, 1);                                           // "plan" is the same as "# Plan"
  assert.match(numbering, /<w:num w:numId="2"><w:abstractNumId w:val="1"\/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"\/>/);
  assert.match(numbering, /<w:num w:numId="3"><w:abstractNumId w:val="1"\/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"\/>/);
  assert.equal((xml.match(/<w:ilvl w:val="1"\/>/g) || []).length, 3);
  const html = (await mammoth.convertToHtml({ buffer: buf })).value;
  assert.match(html, /<li>Second<ul><li>detail a<\/li><li>detail b<\/li><\/ul><\/li><li>Third<\/li><\/ol>/);
  assert.match(html, /<ul><li>top<ul><li>under<\/li><\/ul><\/li><\/ul>/);
});

test('doc_write: characters XML cannot hold are dropped, so Word never calls the file damaged', async () => {
  const t = setup();
  const ch = (n) => String.fromCharCode(n);
  const r = await t.run('doc_write', { path: 'Documents/odd.docx', content: 'Bell' + ch(7) + ' and ' + ch(0xfffe) + 'nonchar and half ' + ch(0xd800) + 'pair\n\n| a' + ch(1) + ' | b |' });
  assert.equal(r.ok, true, r.report);
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(t.home, 'Documents', 'odd.docx')));
  const xml = await zip.file('word/document.xml').async('string');
  assertWellFormed(xml, 'document.xml');
  assert.ok(xml.includes('>Bell and nonchar and half pair<'));
  for (const bad of [ch(7), ch(1), ch(0xfffe), ch(0xfffd), ch(0xd800)]) assert.ok(!xml.includes(bad), 'U+' + bad.charCodeAt(0).toString(16));
});

test('doc_write: refuses a wrong type, a bad name, a missing folder, guarded places, too much text, and an existing file without replace', async () => {
  const t = setup();
  for (const p of ['Documents/x.doc', 'Documents/x.txt', 'Documents/x', 'Documents/x.docx.exe']) {
    const r = await t.run('doc_write', { path: p, content: 'a' });
    assert.equal(r.ok, false, p); assert.match(r.report, /\.docx/, p);
  }
  assert.match((await t.run('doc_write', { path: 'Documents/CON.docx', content: 'a' })).report, /not a valid file name/);
  assert.match((await t.run('doc_write', { path: 'Documents/Nope/x.docx', content: 'a' })).report, /the folder Nope does not exist/);
  assert.match((await t.run('doc_write', { path: path.join(t.home, 'AppData', 'x.docx'), content: 'a' })).report, /app data/);
  assert.match((await t.run('doc_write', { path: path.join(t.base, 'Users', 'other', 'x.docx'), content: 'a' })).report, /another user/);
  assert.match((await t.run('doc_write', { path: 'Documents/big.docx', content: 'x'.repeat(400001) })).report, /too much text/);
  assert.match((await t.run('doc_write', { path: 'Documents/obj.docx', content: { a: 1 } })).report, /must be text/);
  t.w('Documents/old.docx', 'OLD');
  const no = await t.run('doc_write', { path: 'Documents/old.docx', content: 'new' });
  assert.equal(no.ok, false); assert.match(no.report, /already exists there; say replace/);
  assert.equal(fs.readFileSync(path.join(t.home, 'Documents', 'old.docx'), 'utf8'), 'OLD');
  assert.deepEqual(fs.readdirSync(path.join(t.home, 'Documents')), ['old.docx']);
  assert.deepEqual(fs.readdirSync(t.bin), []);
});

test('doc_write: the card names the file and its size; a new one is removed by undo', async () => {
  const t = setup();
  const plan = await t.docs.plan({ name: 'doc_write', args: { path: 'Desktop/notes.docx', content: DOC } }, {});
  const card = t.docs.preview(plan);
  assert.equal(card.title, 'Create "notes.docx"?'); assert.match(card.detail, /^A Word document in .*Desktop: 9 paragraphs, 1 table\.$/); assert.equal(card.firm, false);
  const r = await t.docs.actions.doc_write({ path: 'Desktop/notes.docx', content: DOC }, { runId: 7, plan });
  assert.equal(r.ok, true, r.report);
  const file = path.join(t.home, 'Desktop', 'notes.docx');
  assert.equal(fs.readFileSync(file).subarray(0, 2).toString(), 'PK');
  const u = await t.sys.undo();
  assert.equal(u.ok, true, u.report); assert.match(u.report, /removed notes\.docx/i);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readdirSync(t.bin).length, 1);                  // to the Recycle Bin, never deleted outright
});

test('doc_write: replace sends the old file to the Recycle Bin behind a firm card; undo brings it back', async () => {
  const t = setup(); const p = t.w('Documents/plan.docx', 'OLD');
  const args = { path: 'Documents/plan.docx', content: '# New plan', replace: true };
  const plan = await t.docs.plan({ name: 'doc_write', args }, {});
  const card = t.docs.preview(plan);
  assert.equal(card.title, 'Replace "plan.docx"?'); assert.equal(card.firm, true);
  assert.match(card.detail, /: 1 paragraph, 0 tables\. It replaces what is there; the old one goes to the Recycle Bin\.$/);
  const r = await t.docs.actions.doc_write(args, { runId: 3, plan });
  assert.equal(r.ok, true, r.report); assert.match(r.report, /; the old one is in the Recycle Bin$/);
  assert.equal(fs.readFileSync(path.join(t.bin, fs.readdirSync(t.bin)[0]), 'utf8'), 'OLD');
  assert.equal(fs.readFileSync(p).subarray(0, 2).toString(), 'PK');
  const u = await t.sys.undo();
  assert.equal(u.ok, true, u.report);
  assert.equal(fs.readFileSync(p, 'utf8'), 'OLD');
});

test('doc_write: the plan the card showed is what is written, even if the words change afterwards', async () => {
  const t = setup();
  const action = { name: 'doc_write', args: { path: 'Documents/a.docx', content: 'Approved words' } };
  const ctx = { runId: 1 }; ctx.plan = await t.docs.plan(action, ctx);
  action.args.content = 'Something else'; action.args.path = 'Desktop/b.docx';
  assert.equal((await t.docs.actions.doc_write(action.args, ctx)).ok, true);
  const { value } = await mammoth.extractRawText({ path: path.join(t.home, 'Documents', 'a.docx') });
  assert.match(value, /Approved words/); assert.doesNotMatch(value, /Something else/);
  assert.equal(fs.existsSync(path.join(t.home, 'Desktop', 'b.docx')), false);
});

test('doc_write to .pdf: the same content goes to htmlToPdf as a clean page, and its bytes are written', async () => {
  const pages = [];
  const t = setup({ docs: { htmlToPdf: async (html) => { pages.push(html); return Buffer.from('%PDF-1.7\n% test\n'); } } });
  const plan = await t.docs.plan({ name: 'doc_write', args: { path: 'Documents/notice.pdf', content: DOC } }, {});
  assert.match(t.docs.preview(plan).detail, /^A PDF in .*Documents: 9 paragraphs, 1 table\.$/);
  const r = await t.run('doc_write', { path: 'Documents/notice.pdf', content: DOC });
  assert.equal(r.ok, true, r.report); assert.match(r.report, /\(PDF, 9 paragraphs, 1 table\)$/);
  assert.equal(fs.readFileSync(path.join(t.home, 'Documents', 'notice.pdf'), 'latin1').slice(0, 8), '%PDF-1.7');
  assert.equal(pages.length, 1);
  const html = pages[0];
  assert.match(html, /^<!DOCTYPE html>/); assert.match(html, /<title>notice<\/title>/); assert.match(html, /@page \{ size: A4/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.ok(html.includes('<h1>Lab 3 &lt;Report&gt; &amp; Notes</h1>'));
  assert.ok(html.includes('<p>This is <strong>bold</strong> and <em>italic</em> text, with &quot;quotes&quot;.<br>A second line of the same paragraph.</p>'));
  assert.ok(html.includes('<ol><li>Open the kit</li><li>Measure the <em>voltage</em></li></ol><ul><li>Safety goggles</li><li>Gloves</li></ul>'));
  assert.ok(html.includes('<table><thead><tr><th>Trial</th><th>Volts</th></tr></thead><tbody><tr><td>1</td><td>4.5</td></tr><tr><td>2</td><td>4.7 &amp; rising</td></tr></tbody></table>'));
  assert.doesNotMatch(html, /<script/i);
  assert.equal(t.docs.stepLine('doc_write', { path: 'Documents/notice.pdf' }), 'Creating a PDF');
});

test('doc_write to .pdf: refused plainly without a PDF maker; a maker that fails or gives back something else leaves the old file alone', async () => {
  const t = setup();
  const r = await t.run('doc_write', { path: 'Documents/notice.pdf', content: 'x' });
  assert.equal(r.ok, false); assert.match(r.report, /cannot make a PDF here/); assert.match(r.report, /\.docx/);
  assert.equal(fs.existsSync(path.join(t.home, 'Documents', 'notice.pdf')), false);
  const jam = setup({ docs: { htmlToPdf: async () => { throw new Error('printer jam'); } } }); jam.w('Documents/n.pdf', 'OLD PDF');
  const j = await jam.run('doc_write', { path: 'Documents/n.pdf', content: 'x', replace: true });
  assert.equal(j.ok, false); assert.equal(j.report, 'making the PDF failed: printer jam');
  assert.equal(fs.readFileSync(path.join(jam.home, 'Documents', 'n.pdf'), 'utf8'), 'OLD PDF'); assert.deepEqual(fs.readdirSync(jam.bin), []);
  const junk = setup({ docs: { htmlToPdf: async () => new TextEncoder().encode('<html>error page</html>') } });
  const k = await junk.run('doc_write', { path: 'Documents/n.pdf', content: 'x' });
  assert.equal(k.ok, false); assert.match(k.report, /did not give back a PDF/);
  assert.equal(fs.existsSync(path.join(junk.home, 'Documents', 'n.pdf')), false);
});

// ----------------------------------------------------------------------------------- sheet_write
test('sheet_write: values round-trip, and text that starts like a formula stays text', async () => {
  const t = setup();
  const rows = [['Course', 'Credits', 'Core', 'Note'], ['CSE101', 3, true, '=1+1'], ['MAT120', 1.5, false, null], ['+cmd', -2, null, '@SUM(A1)'], ['-x', 0, true, 'plain & <simple>']];
  const plan = await t.docs.plan({ name: 'sheet_write', args: { path: 'Documents/courses.xlsx', rows } }, {});
  assert.deepEqual(t.docs.preview(plan), { title: 'Create "courses.xlsx"?', detail: t.docs.preview(plan).detail, firm: false });
  assert.match(t.docs.preview(plan).detail, /^An Excel workbook in .*Documents: 1 sheet, 5 rows\.$/);
  const r = await t.run('sheet_write', { path: 'Documents/courses.xlsx', rows });
  assert.equal(r.ok, true, r.report); assert.match(r.report, /^created .*courses\.xlsx \(Excel workbook, 1 sheet, 5 rows\)$/);
  const buf = fs.readFileSync(path.join(t.home, 'Documents', 'courses.xlsx'));
  const wb = XLSX.read(buf, { type: 'buffer', cellFormula: true });
  assert.deepEqual(wb.SheetNames, ['Sheet1']);
  const ws = wb.Sheets.Sheet1;
  assert.deepEqual(XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }), rows);
  for (const a of ['D2', 'A4', 'D4', 'A5']) { assert.equal(ws[a].t, 's', a); assert.equal(ws[a].f, undefined, a); }
  assert.equal(ws.D2.v, '=1+1');
  const zip = await JSZip.loadAsync(buf);
  assert.doesNotMatch(await zip.file('xl/worksheets/sheet1.xml').async('string'), /<f[\s>]/);       // no formula anywhere in the file
});

test('sheet_write: several sheets with names cleaned to Excel rules and made unique', async () => {
  const t = setup();
  const names = ['Marks: CT/1 [draft]?', 'data', 'DATA', "'quoted'", 'A very long sheet name that goes past thirty-one', '', 'History'];
  const r = await t.run('sheet_write', { path: 'Documents/book.xlsx', sheets: names.map((name, i) => ({ name, rows: i === 5 ? [] : [[name || 'blank', i]] })) });
  assert.equal(r.ok, true, r.report); assert.match(r.report, /\(Excel workbook, 7 sheets, 6 rows\)$/);
  const wb = XLSX.read(fs.readFileSync(path.join(t.home, 'Documents', 'book.xlsx')), { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['Marks CT 1 draft', 'data', 'DATA (2)', 'quoted', 'A very long sheet name that goe', 'Sheet6', 'History 1']);
  assert.equal(wb.Sheets['DATA (2)'].A1.v, 'DATA'); assert.equal(wb.Sheets['DATA (2)'].B1.v, 2);
});

test('sheet_write: the cell and sheet caps hold, values must be plain, and only .xlsx is made', async () => {
  const t = setup();
  const capped = await t.run('sheet_write', { path: 'Documents/big.xlsx', rows: Array.from({ length: 501 }, () => Array(100).fill(1)) });
  assert.equal(capped.ok, false); assert.match(capped.report, /more than 50,000 cells/);
  assert.equal(fs.existsSync(path.join(t.home, 'Documents', 'big.xlsx')), false);
  assert.equal((await t.run('sheet_write', { path: 'Documents/full.xlsx', rows: Array.from({ length: 500 }, () => Array(100).fill(1)) })).ok, true);   // exactly 50,000
  assert.match((await t.run('sheet_write', { path: 'Documents/many.xlsx', sheets: Array.from({ length: 21 }, (_, i) => ({ name: 'S' + i, rows: [[i]] })) })).report, /at most 20 sheets/);
  assert.match((await t.run('sheet_write', { path: 'Documents/x.csv', rows: [[1]] })).report, /ending in \.xlsx, not \.csv/);
  assert.match((await t.run('sheet_write', { path: 'Documents/x.xlsx', rows: [[{ f: 'SUM(A1)' }]] })).report, /row 1, column 1 is not text, a number/);   // no formula through a cell object
  assert.match((await t.run('sheet_write', { path: 'Documents/x.xlsx', rows: [{ Name: 'a' }] })).report, /row 1 is not a list of values/);
  assert.match((await t.run('sheet_write', { path: 'Documents/x.xlsx', rows: [[NaN]] })).report, /not text, a number/);
  assert.match((await t.run('sheet_write', { path: 'Documents/x.xlsx', rows: [['x'.repeat(32768)]] })).report, /32,767/);
  assert.match((await t.run('sheet_write', { path: 'Documents/x.xlsx' })).report, /give "rows"/);
  assert.equal(fs.existsSync(path.join(t.home, 'Documents', 'x.xlsx')), false);
});

test('sheet_write then read_file with the real reader: a marks sheet is not read out, a timetable is', async () => {
  const { fileText } = require('../../modules/vault/vault-text');
  const t = setup({ readText: fileText });
  await t.run('sheet_write', { path: 'Documents/ct1.xlsx', rows: [['Name', 'Student ID', 'CT1'], ['Karim Hossain', '201-15-1234', 18], ['Nadia Rahman', '201-15-1235', 17]] });
  const marks = await t.run('read_file', { path: 'Documents/ct1.xlsx' }, { runId: 1, request: 'read ct1.xlsx' });
  assert.equal(marks.private, true); assert.doesNotMatch(marks.report, /Karim|Nadia|201-15/);
  await t.run('sheet_write', { path: 'Documents/timetable.xlsx', rows: [['Day', 'Course', 'Room'], ['Sunday', 'CSE101', '504'], ['Monday', 'MAT120', '711']] });
  const times = await t.run('read_file', { path: 'Documents/timetable.xlsx' });
  assert.equal(times.ok, true, times.report); assert.match(times.report, /Sunday,CSE101,504/);
});

// ------------------------------------------------------------------------------------ the module
test('the module answers only for its own actions, with status lines', async () => {
  const t = setup();
  assert.deepEqual(t.docs.names, ['read_file', 'doc_write', 'sheet_write']);
  assert.equal(await t.docs.plan({ name: 'file_write', args: { path: 'Desktop/a.txt' } }, {}), null);
  assert.equal(t.docs.preview({ kind: 'file_write', to: 'x' }), null);
  assert.equal(t.docs.preview({ kind: 'doc_write', error: 'nope' }), null);
  assert.equal(t.docs.preview(null), null);
  assert.equal(t.docs.stepLine('read_file', {}), 'Reading a file');
  assert.equal(t.docs.stepLine('doc_write', { path: 'Documents/a.docx' }), 'Creating a Word document');
  assert.equal(t.docs.stepLine('sheet_write'), 'Creating an Excel workbook');
  assert.equal(t.docs.stepLine({ name: 'read_file', args: {} }), 'Reading a file');
  assert.equal(t.docs.stepLine('click', {}), null);
  assert.throws(() => createDocs({}), TypeError);
});
