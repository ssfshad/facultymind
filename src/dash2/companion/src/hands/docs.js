'use strict';
// What Hands can read and make beyond plain text: the words inside a file, a Word document, an Excel
// workbook and a PDF.
//
// The rule of hands/system.js holds here too: an action is PLANNED once (plan()), that plan is what the
// approval card shows (preview()), and the same plan then runs. Paths are resolved and guarded only through
// the system module's tools (resolveArg, denyReason), so nothing here has path rules of its own, and a
// created file lands, replaces and undoes exactly as file_write does.
//
// Reading is where the care goes, because a file's text is handed to an AI that may be a cloud model:
//   - reading asks first, unless the person named the file in their own words (their ask is the consent);
//   - a file that holds student records (names, IDs, marks) is never read out, whatever was approved.
//     studentCheck decides, and when it cannot (missing, or it fails) the answer is no: fail closed;
//   - the text goes back in pages of at most 6,000 characters.
//
// Dependencies are injected so the whole module runs in tests with fakes. Nothing here imports Electron.
const nodePath = require('path');
const nodeFs = require('fs');

const MAX_READ_BYTES = 25 * 1024 * 1024;
const MAX_PAGE = 6000;            // characters of a file's text handed back per read
const MAX_DOC = 400000;           // characters a created document may hold
const MAX_SHEETS = 20;
const MAX_CELLS = 50000;
const MAX_CELL_TEXT = 32767;      // Excel's own limit for one cell
const MAX_ROW_CELLS = 16384;      // Excel's last column, XFD
const MAX_TABLE_COLS = 63;        // Word's widest table
const READ_MS = 120000;           // OCR of a long scan is slow, but a step never hangs for good
const PDF_MS = 60000;
const READ_EXTS = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'ini', 'tex', 'rtf', 'html', 'htm',
  'pdf', 'docx', 'xlsx', 'xls', 'ods', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'];
const READABLE = new Set(READ_EXTS);
const HTML_EXTS = new Set(['html', 'htm']);
const NAMES = ['read_file', 'doc_write', 'sheet_write'];
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
// Card wording in the shapes hands/consent.js uses: a long name keeps its start and end; a folder keeps the
// END of its path (the part being approved), cut from the left.
const base = (p) => { const n = String(String(p || '').split(/[\\/]/).filter(Boolean).pop() || p); return n.length > 50 ? n.slice(0, 30) + '…' + n.slice(-19) : n; };
const dir = (p) => { const d = String(p || '').replace(/[\\/][^\\/]*$/, ''); return d.length > 64 ? '…' + d.slice(-63) : d; };
// At most n UTF-16 units, never half of a character.
const cut = (s, n) => { let t = s.slice(0, n); if (/[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1); return t; };
const tidy = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('it took longer than ' + Math.round(ms / 1000) + ' s')), ms); if (timer.unref) timer.unref(); });
  return Promise.race([Promise.resolve(promise), late]).finally(() => clearTimeout(timer));
}

// Characters XML 1.0 cannot hold at all (Word calls such a file damaged): control characters, lone halves of a
// surrogate pair, and the two noncharacters U+FFFE and U+FFFF.
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const NONCHARS = /[\u{fffe}\u{ffff}]/gu;
const xml = (s) => String(s).replace(NOT_XML, '').replace(NONCHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const esc = (s) => xml(s).replace(/'/g, '&#39;');

// ------------------------------------------------------------------------------- reading helpers
// The person named this file in their own words ("read lab3.docx", "what does my CV.pdf say"): its name with or
// without its type, any case, as whole words. Without its type a name needs three letters or more, so "a.txt"
// is not named by every sentence with an "a" in it.
const WORDS = /[^\p{L}\p{M}\p{N}]+/gu;
const words = (s) => ' ' + String(s == null ? '' : s).toLowerCase().replace(WORDS, ' ').trim() + ' ';
function namedIn(request, fileName) {
  const said = words(request);
  if (!said.trim()) return false;
  const full = words(fileName);
  if (full.trim() && said.includes(full)) return true;
  const stem = words(String(fileName).replace(/\.[^.]*$/, ''));
  return stem.replace(/\s/g, '').length >= 3 && said.includes(stem);
}

// An HTML file's bytes as text: a byte-order mark or the page's own charset, else UTF-8.
function decodeHtml(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) { try { return new TextDecoder('utf-16be').decode(buf); } catch (_) { /* fall through */ } }
  const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(buf.subarray(0, 4096).toString('latin1'));
  try { return new TextDecoder(m ? m[1] : 'utf-8').decode(buf); } catch (_) { return new TextDecoder('utf-8').decode(buf); }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', times: '×', laquo: '«', raquo: '»' };
function entity(m, e) {
  if (e[0] !== '#') { const v = ENTITIES[e.toLowerCase()]; return v == null ? m : v; }
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
}
// Readable text from a page: scripts, styles and comments dropped, each block on its own line (no blank lines:
// the page budget is better spent on words), list items as "- ", table cells as "a | b", entities decoded once
// (after the tags are gone, so "&lt;b&gt;" stays text). One forward pass: a tag or comment that never closes
// ends the scan instead of being searched for again from every "<", so no page can stall it.
const DROPPED = /^(script|style|noscript|template|svg|iframe|object)$/;
const BLOCKS = /^(p|div|h[1-6]|ul|ol|li|tr|table|thead|tbody|tfoot|section|article|header|footer|nav|aside|main|blockquote|pre|title|dl|dt|dd|figure|figcaption|form|hr)$/;
function htmlText(src) {
  const s = String(src || ''), lower = s.toLowerCase();
  let out = '', i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out += s.slice(i); break; }
    out += s.slice(i, lt);
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; out += ' '; continue; }
    if (!/[a-z/!?]/i.test(s.charAt(lt + 1))) { out += '<'; i = lt + 1; continue; }        // "a < b" is text
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) { out += s.slice(lt); break; }
    i = gt + 1;
    const m = /^(\/?)([a-z][a-z0-9]*)/i.exec(s.slice(lt + 1, Math.min(gt, lt + 40)));
    if (!m) continue;                                                                      // <!doctype>, <?xml ?>
    const tag = m[2].toLowerCase(), closing = m[1] === '/';
    if (!closing && DROPPED.test(tag) && s.charAt(gt - 1) !== '/') { const e = lower.indexOf('</' + tag, i); i = e < 0 ? s.length : (s.indexOf('>', e) + 1 || s.length); out += ' '; continue; }
    if (tag === 'br') out += '\n';
    else if (tag === 'li' && !closing) out += '\n- ';
    else if ((tag === 'td' || tag === 'th') && closing) out += ' | ';
    else if (BLOCKS.test(tag)) out += '\n';
  }
  return out
    .replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, entity)
    .replace(/[ \t\xa0]+/g, ' ')
    .replace(/ ?\| ?\n/g, '\n')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// ------------------------------------------------------------------------- Markdown-like text
// -> { blocks, lists }. A block is { type: 'heading', level: 1..3, text } · { type: 'para', lines } ·
// { type: 'item', kind: 'bullet' | 'number', level: 0 | 1, text, numId, start } · { type: 'table', rows, header, cols }.
// Bullets all use list 1; each numbered list gets its own (2, 3, ...) so it counts from its own first number, and
// blank lines between its items do not end it. Anything else is plain text.
function cellsOf(t) {
  return t.replace(/\\\|/g, '\u0000').replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.replace(/\u0000/g, '|').trim());
}
// The |---|---| line under a header. Right after the first row any run of dashes counts; elsewhere only three
// or more, so a row of "-" placeholders (no mark yet) stays a row.
const isRule = (cells, second) => cells.length > 0 && cells.every((c) => (second ? /^:?-+:?$/ : /^:?-{3,}:?$/).test(c));

function parseDoc(content, title) {
  const blocks = [], lists = [];
  let para = null, table = null, num = null;
  const text = String(content == null ? '' : content).replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  for (const raw of text.split('\n')) {
    const t = raw.trim();
    if (!t) { para = null; table = null; continue; }
    if (t[0] === '|') {
      para = null; num = null;
      const row = cellsOf(t);
      const second = Boolean(table) && table.rows.length === 1;
      if (isRule(row, second)) { if (second) table.header = true; continue; }
      if (!table) { table = { type: 'table', rows: [], header: false, cols: 0 }; blocks.push(table); }
      table.rows.push(row); table.cols = Math.max(table.cols, row.length);
      continue;
    }
    table = null;
    let m = /^(#{1,6})\s+(.+)$/.exec(t);
    if (m) { para = null; num = null; blocks.push({ type: 'heading', level: Math.min(3, m[1].length), text: m[2].replace(/\s+#+$/, '') }); continue; }
    if (/^([-*_])(?:\s*\1){2,}$/.test(t)) { para = null; num = null; continue; }      // a rule line (---): a break, not text
    const prev = blocks[blocks.length - 1];
    const nested = /^(?: {2,}|\t)/.test(raw) && Boolean(prev) && prev.type === 'item';
    if ((m = /^[-*+•]\s+(.*)$/.exec(t))) {
      para = null; if (!nested) num = null;
      blocks.push({ type: 'item', kind: 'bullet', level: nested ? 1 : 0, text: m[1], numId: 1, start: 1 });
      continue;
    }
    if ((m = /^(\d{1,9})[.)]\s+(.*)$/.exec(t))) {
      para = null;
      const level = nested ? 1 : 0;
      if (!num || num.level > level) { num = { numId: 2 + lists.length, start: Number(m[1]), level }; lists.push(num); }
      blocks.push({ type: 'item', kind: 'number', level, text: m[2], numId: num.numId, start: num.start });
      continue;
    }
    num = null;
    if (para) para.lines.push(t); else { para = { type: 'para', lines: [t] }; blocks.push(para); }
  }
  const same = (s) => String(s).replace(/\*+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const head = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  if (head && !(blocks[0] && blocks[0].type === 'heading' && same(blocks[0].text) === same(head))) blocks.unshift({ type: 'heading', level: 1, text: head });
  return { blocks, lists };
}

// **bold**, *italic* and ***both*** inside a line. A star with a space after it ("2 * 3") is just a star.
// No span reaches past the next run of stars, so a line full of unmatched ones costs one pass, not one per star.
const INLINE = /\*\*\*(?=\S)([^*]+?)(?<=\S)\*\*\*|\*\*(?=\S)((?:[^*]|\*(?!\*))+?)(?<=\S)\*\*|\*([^\s*](?:[^*]*[^\s*])?)\*/g;
function runsOf(text, b = false, i = false, out = []) {
  const re = new RegExp(INLINE.source, 'g');
  const s = String(text == null ? '' : text);
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index), b, i });
    if (m[1] != null) out.push({ t: m[1], b: true, i: true });
    else if (m[2] != null) runsOf(m[2], true, i, out);
    else out.push({ t: m[3], b, i: true });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: s.slice(last), b, i });
  return out;
}

// ----------------------------------------------------------------------------------- .docx
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
const TEXT_WIDTH = 9026;          // A4 less two 1-inch margins, in twentieths of a point

const CONTENT_TYPES = XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="' + WML + 'document.main+xml"/><Override PartName="/word/styles.xml" ContentType="' + WML + 'styles+xml"/>' +
  '<Override PartName="/word/numbering.xml" ContentType="' + WML + 'numbering+xml"/><Override PartName="/word/settings.xml" ContentType="' + WML + 'settings+xml"/></Types>';
const ROOT_RELS = XML_HEAD + '<Relationships xmlns="' + REL_NS + '"><Relationship Id="rId1" Type="' + OFFICE_REL + '/officeDocument" Target="word/document.xml"/></Relationships>';
const DOC_RELS = XML_HEAD + '<Relationships xmlns="' + REL_NS + '"><Relationship Id="rId1" Type="' + OFFICE_REL + '/styles" Target="styles.xml"/>' +
  '<Relationship Id="rId2" Type="' + OFFICE_REL + '/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="' + OFFICE_REL + '/settings" Target="settings.xml"/></Relationships>';
// Without a compatibility mode Word opens the file as an old one and says "[Compatibility Mode]" in its title.
const SETTINGS = XML_HEAD + '<w:settings xmlns:w="' + W_NS + '"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>';
const heading = (n, size, before) => '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>' +
  '<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="' + before + '" w:after="80"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1F3864"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/></w:rPr></w:style>';
// Calibri for Latin text; Bangla (a complex script) goes to Nirmala UI, which every Windows since 8 has.
const STYLES = XML_HEAD + '<w:styles xmlns:w="' + W_NS + '"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  heading(1, 32, 240) + heading(2, 26, 200) + heading(3, 24, 160) +
  '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style></w:styles>';
const SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';

// One bullet list and one decimal list. Every numbered list in the text is its own instance of the decimal one,
// starting at the number written on its first item.
function numberingXml(lists) {
  const lvl = (i, fmt, text) => '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + fmt + '"/><w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (720 * (i + 1)) + '" w:hanging="360"/></w:pPr></w:lvl>';
  const nums = ['<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'];
  for (const l of (lists.length ? lists : [{ numId: 2, start: 1 }])) nums.push('<w:num w:numId="' + l.numId + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="' + l.start + '"/></w:lvlOverride></w:num>');
  return XML_HEAD + '<w:numbering xmlns:w="' + W_NS + '">' +
    '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>' + lvl(0, 'bullet', '•') + lvl(1, 'bullet', '–') + '</w:abstractNum>' +
    '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>' + lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%2.') + '</w:abstractNum>' +
    nums.join('') + '</w:numbering>';
}

function runXml(r) {
  const props = (r.b ? '<w:b/><w:bCs/>' : '') + (r.i ? '<w:i/><w:iCs/>' : '');
  const body = String(r.t).split('\t').map((s) => (s ? '<w:t xml:space="preserve">' + xml(s) + '</w:t>' : '')).join('<w:tab/>');
  return body ? '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + body + '</w:r>' : '';
}
const paraXml = (lines, pPr, bold) => '<w:p>' + (pPr ? '<w:pPr>' + pPr + '</w:pPr>' : '') +
  lines.map((ln) => runsOf(ln).map((r) => runXml(bold ? Object.assign({}, r, { b: true }) : r)).join('')).join('<w:r><w:br/></w:r>') + '</w:p>';

// Columns share the width partly evenly and partly by how much they hold, so a short column is never crushed.
function colWidths(rows, cols) {
  const want = [];
  for (let c = 0; c < cols; c++) want.push(rows.reduce((n, r) => Math.max(n, Math.min(40, String(r[c] == null ? '' : r[c]).length)), 4));
  const sum = want.reduce((x, y) => x + y, 0);
  return want.map((x) => Math.floor(TEXT_WIDTH * (0.4 / cols + 0.6 * x / sum)));
}
function tableXml(t) {
  const cols = Math.max(1, t.cols);
  const widths = colWidths(t.rows, cols);
  const border = (side) => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>';
  const tblPr = '<w:tblPr><w:tblW w:w="' + widths.reduce((x, y) => x + y, 0) + '" w:type="dxa"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') + '</w:tblBorders>' +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>';
  const grid = '<w:tblGrid>' + widths.map((w) => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
  const rows = t.rows.map((row, ri) => {
    const head = t.header && ri === 0;
    let tcs = '';
    for (let c = 0; c < cols; c++) {
      const pr = '<w:tcPr><w:tcW w:w="' + widths[c] + '" w:type="dxa"/>' + (head ? '<w:shd w:val="clear" w:color="auto" w:fill="E7ECF2"/>' : '') + '</w:tcPr>';
      tcs += '<w:tc>' + pr + paraXml([row[c] == null ? '' : row[c]], '<w:spacing w:before="0" w:after="0"/>', head) + '</w:tc>';     // every cell holds a paragraph
    }
    return '<w:tr>' + (head ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + tcs + '</w:tr>';
  });
  return '<w:tbl>' + tblPr + grid + rows.join('') + '</w:tbl>';
}
function documentXml(blocks) {
  const out = [];
  blocks.forEach((b, k) => {
    if (b.type === 'heading') out.push(paraXml([b.text], '<w:pStyle w:val="Heading' + b.level + '"/>'));
    else if (b.type === 'para') out.push(paraXml(b.lines, ''));
    else if (b.type === 'item') out.push(paraXml([b.text], '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="' + b.level + '"/><w:numId w:val="' + b.numId + '"/></w:numPr>'));
    else if (b.type === 'table') {
      out.push(tableXml(b));
      // A paragraph after a table that ends the document, and between two tables (Word would join them).
      const next = blocks[k + 1];
      if (!next || next.type === 'table') out.push('<w:p/>');
    }
  });
  if (!out.length) out.push('<w:p/>');
  return XML_HEAD + '<w:document xmlns:w="' + W_NS + '" xmlns:r="' + OFFICE_REL + '"><w:body>' + out.join('') + SECT + '</w:body></w:document>';
}
async function buildDocx(blocks, lists) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  const put = (name, text) => zip.file(name, text, { createFolders: false });
  put('[Content_Types].xml', CONTENT_TYPES);
  put('_rels/.rels', ROOT_RELS);
  put('word/document.xml', documentXml(blocks));
  put('word/styles.xml', STYLES);
  put('word/numbering.xml', numberingXml(lists));
  put('word/settings.xml', SETTINGS);
  put('word/_rels/document.xml.rels', DOC_RELS);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

// ------------------------------------------------------------------------------------ PDF page
// The same blocks as a plain page with its own print stylesheet. Text only, every character escaped, and a policy
// that lets the page load nothing at all.
const PRINT_CSS = [
  '@page { size: A4; margin: 20mm 18mm; }',
  'body { margin: 0; font-family: Calibri, "Segoe UI", "Nirmala UI", Arial, sans-serif; font-size: 11pt; line-height: 1.45; color: #1a1a1a; }',
  'h1, h2, h3 { color: #1f3864; line-height: 1.25; break-after: avoid; page-break-after: avoid; }',
  'h1 { font-size: 18pt; margin: 18pt 0 8pt; } h2 { font-size: 14pt; margin: 14pt 0 6pt; } h3 { font-size: 12pt; margin: 12pt 0 4pt; }',
  'body > :first-child { margin-top: 0; }',
  'p { margin: 0 0 8pt; } ul, ol { margin: 0 0 8pt; padding-left: 20pt; } li { margin: 0 0 3pt; } li > ul, li > ol { margin: 3pt 0 0; }',
  'table { border-collapse: collapse; width: 100%; margin: 4pt 0 12pt; }',
  'th, td { border: 0.75pt solid #a6a6a6; padding: 3pt 6pt; text-align: left; vertical-align: top; }',
  'th { background: #e7ecf2; } thead { display: table-header-group; } tr { break-inside: avoid; page-break-inside: avoid; }',
  '* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
].join('\n');

function pdfHtml(blocks, title) {
  const inl = (s) => runsOf(s).map((r) => { let h = esc(r.t); if (r.i) h = '<em>' + h + '</em>'; if (r.b) h = '<strong>' + h + '</strong>'; return h; }).join('');
  const row = (cells, cols, tag) => { let h = ''; for (let c = 0; c < cols; c++) h += '<' + tag + '>' + inl(cells[c] == null ? '' : cells[c]) + '</' + tag + '>'; return '<tr>' + h + '</tr>'; };
  const block = (b) => {
    if (b.type === 'heading') return '<h' + b.level + '>' + inl(b.text) + '</h' + b.level + '>';
    if (b.type === 'para') return '<p>' + b.lines.map(inl).join('<br>') + '</p>';
    const cols = Math.max(1, b.cols), body = b.header ? b.rows.slice(1) : b.rows;
    return '<table>' + (b.header ? '<thead>' + row(b.rows[0], cols, 'th') + '</thead>' : '') + '<tbody>' + body.map((r) => row(r, cols, 'td')).join('') + '</tbody></table>';
  };
  // Lists nest one level: a level-1 item goes in a list inside the open level-0 item.
  const out = [];
  let open0 = null, open1 = null;
  const tag = (b) => (b.kind === 'number' ? '<ol' + (b.start !== 1 ? ' start="' + b.start + '"' : '') + '>' : '<ul>');
  const end = (kind) => (kind === 'number' ? '</ol>' : '</ul>');
  const close1 = () => { if (open1) { out.push(end(open1.kind)); open1 = null; } };
  const close0 = () => { close1(); if (open0) { out.push('</li>' + end(open0.kind)); open0 = null; } };
  for (const b of blocks) {
    if (b.type !== 'item') { close0(); out.push(block(b)); continue; }
    if (b.level === 1 && open0) {
      if (open1 && (open1.kind !== b.kind || open1.numId !== b.numId)) close1();
      if (!open1) { out.push(tag(Object.assign({}, b, { start: 1 }))); open1 = { kind: b.kind, numId: b.numId }; }
      out.push('<li>' + inl(b.text) + '</li>');
      continue;
    }
    if (open0 && open0.kind === b.kind && open0.numId === b.numId) { close1(); out.push('</li>'); }
    else { close0(); out.push(tag(b)); open0 = { kind: b.kind, numId: b.numId }; }
    out.push('<li>' + inl(b.text));
  }
  close0();
  return '<!DOCTYPE html>\n<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<title>' + esc(title) + '</title><style>\n' + PRINT_CSS + '\n</style></head><body>\n' + out.join('') + '\n</body></html>';
}
const isPdf = (b) => Boolean(b) && b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-';

// ----------------------------------------------------------------------------------------- .xlsx
// Excel's rules for a sheet name: 31 characters, none of \ / ? * [ ] :, no apostrophe at either end, not blank,
// not "History", and no two the same whatever their case.
function sheetName(raw, i, used) {
  const ends = (x) => x.replace(/^['\s]+|['\s]+$/g, '');
  let s = ends(cut(ends(String(raw == null ? '' : raw).replace(/[\\/?*[\]:]/g, ' ').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ')), 31));
  if (!s) s = 'Sheet' + (i + 1);
  if (/^history$/i.test(s)) s = 'History 1';
  let name = s;
  for (let k = 2; used.has(name.toLowerCase()); k++) { const tail = ' (' + k + ')'; name = ends(cut(s, 31 - tail.length)) + tail; }
  used.add(name.toLowerCase());
  return name;
}
// Text that starts like a formula (= + - @) is stored as a text cell with the text number format, so not even
// editing it in Excel turns it into one. Shared strings: the plain, canonical kind of text cell.
const FORMULA_START = /^[=+\-@\t\r]/;
function buildXlsx(sheets) {
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(sh.rows);
    const widths = [];
    sh.rows.forEach((vals, r) => vals.forEach((v, c) => {
      if (v == null) return;
      widths[c] = Math.max(widths[c] || 0, String(v).length);
      if (typeof v === 'string' && FORMULA_START.test(v)) { const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (cell) { cell.t = 's'; cell.z = '@'; delete cell.f; } }
    }));
    ws['!cols'] = Array.from({ length: widths.length }, (_, c) => ({ wch: Math.max(8, Math.min(60, (widths[c] || 0) + 2)) }));
    XLSX.utils.book_append_sheet(wb, ws, sh.name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', bookSST: true, compression: true });
}

// ------------------------------------------------------------------------------------- the module
function createDocs(o = {}) {
  const tools = o.tools;
  if (!tools || typeof tools.resolveArg !== 'function' || typeof tools.denyReason !== 'function') throw new TypeError('createDocs needs tools from createSystem()');
  const fs = o.fs || nodeFs;
  const path = o.path || nodePath;
  const now = o.now || (() => Date.now());
  const say = o.log || (() => {});
  const readText = typeof o.readText === 'function' ? o.readText : null;
  const studentCheck = typeof o.studentCheck === 'function' ? o.studentCheck : null;
  const htmlToPdf = typeof o.htmlToPdf === 'function' ? o.htmlToPdf : null;
  const aiLabel = o.aiLabel;
  const ai = () => { try { const s = String((typeof aiLabel === 'function' ? aiLabel() : aiLabel) || '').trim(); return s || 'the AI'; } catch (_) { return 'the AI'; } };
  const nameOf = (p) => path.basename(p);
  const sizeOf = (p) => { const st = tools.statOf(p); return st ? st.size : -1; };

  // Files whose text already went to the AI in a task (by its run): the next page of the same file does not ask
  // again. Memory only, a few hundred entries.
  const readInRun = new Set();
  const runKey = (ctx, file) => (ctx && ctx.runId != null ? String(ctx.runId) + '|' + tools.key(file) : '');
  const remember = (k) => { if (!k) return; readInRun.delete(k); readInRun.add(k); if (readInRun.size > 300) readInRun.delete(readInRun.values().next().value); };

  // true, false, or null when it could not be checked; null is treated as true (fail closed).
  async function holdsStudents(text, name) {
    if (!studentCheck) return null;
    try { return Boolean(await studentCheck(text, name)); } catch (_) { return null; }
  }

  // ---------------------------------------------------------------------------------- planning
  async function planRead(a, ctx) {
    const bad = (error) => ({ kind: 'read_file', error });
    const r = tools.resolveArg(a.path, ctx); if (r.error) return bad(r.error);
    const why = tools.denyReason(r.path, {}); if (why) return bad(why);
    const file = tools.real(r.path);
    const st = tools.statOf(file);
    if (!st) return bad('that does not exist');
    if (st.isDirectory()) return bad('that is a folder, not a file; list_files shows what is in it');
    if (!st.isFile()) return bad('that is not an ordinary file');
    if (st.size > MAX_READ_BYTES) return bad('that file is too big to read (over 25 MB)');
    const name = path.basename(file);
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!READABLE.has(ext)) return bad('I can only read text from these types: ' + READ_EXTS.map((e) => '.' + e).join(' ') + '; not ' + (ext ? '.' + ext : 'a file with no type'));
    const k = runKey(ctx, file);
    return { kind: 'read_file', path: file, name, ext, size: st.size, start: Math.max(0, Math.floor(Number(a.start) || 0)), named: namedIn(ctx && ctx.request, name), again: Boolean(k && readInRun.has(k)) };
  }

  function planDoc(a, pdf) {
    if (a.content != null && typeof a.content !== 'string') return { error: '"content" must be text' };
    const content = a.content != null ? a.content : (typeof a.text === 'string' ? a.text : '');
    const title = typeof a.title === 'string' ? a.title : '';
    if (content.length + title.length > MAX_DOC) return { error: 'that is too much text for one document (over 400,000 characters)' };
    const { blocks, lists } = parseDoc(content, title);
    const wide = blocks.find((b) => b.type === 'table' && b.cols > MAX_TABLE_COLS);
    if (wide) return { error: 'a table can have at most ' + MAX_TABLE_COLS + ' columns; one has ' + wide.cols };
    const tables = blocks.filter((b) => b.type === 'table').length;
    return { pdf, title: title.replace(/\s+/g, ' ').trim(), blocks, lists, paragraphs: blocks.length - tables, tables };
  }

  function planSheets(a) {
    const given = Array.isArray(a.sheets) ? a.sheets : a.rows != null ? [{ name: a.name || a.sheet, rows: a.rows }] : null;
    if (!given) return { error: 'give "rows" (a list of rows, each a list of values) or "sheets" (a list of {"name", "rows"})' };
    if (!given.length) return { error: 'there are no sheets to write' };
    if (given.length > MAX_SHEETS) return { error: 'a workbook can have at most ' + MAX_SHEETS + ' sheets here; that is ' + given.length };
    const used = new Set(), sheets = [];
    let cells = 0, rowCount = 0;
    for (let s = 0; s < given.length; s++) {
      const sh = given[s];
      const where = given.length > 1 ? ' of sheet ' + (s + 1) : '';
      if (!sh || !Array.isArray(sh.rows)) return { error: 'sheet ' + (s + 1) + ' has no "rows" list' };
      const rows = [];
      for (let r = 0; r < sh.rows.length; r++) {
        const row = sh.rows[r];
        if (!Array.isArray(row)) return { error: 'row ' + (r + 1) + where + ' is not a list of values; give each row as a list, like ["Name", 5]' };
        if (row.length > MAX_ROW_CELLS) return { error: 'row ' + (r + 1) + where + ' has more than ' + MAX_ROW_CELLS + ' values, more than Excel allows' };
        cells += Math.max(1, row.length);
        if (cells > MAX_CELLS) return { error: 'that is more than 50,000 cells, too many for one workbook here; split it into smaller ones' };
        const vals = [];
        for (let c = 0; c < row.length; c++) {
          const v = row[c];
          if (v == null) vals.push(null);
          else if (typeof v === 'string') { if (v.length > MAX_CELL_TEXT) return { error: 'the text in row ' + (r + 1) + ', column ' + (c + 1) + where + ' is longer than one Excel cell can hold (32,767 characters)' }; vals.push(v); }
          else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') vals.push(v);
          else return { error: 'the value in row ' + (r + 1) + ', column ' + (c + 1) + where + ' is not text, a number, true/false or null' };
        }
        rows.push(vals);
      }
      rowCount += rows.length;
      sheets.push({ name: sheetName(sh.name, s, used), rows });
    }
    return { sheets, sheetCount: sheets.length, rowCount, cells };
  }

  // doc_write and sheet_write: the same checks as file_write, in the same order.
  async function planMake(name, a, ctx) {
    const bad = (error) => ({ kind: name, error });
    const r = tools.resolveArg(a.path, ctx); if (r.error) return bad(r.error);
    const why = tools.denyReason(r.path, { write: true, container: true }); if (why) return bad(why);
    const nn = path.basename(r.path);
    if (!nn || nn === '.' || nn === '..' || nn.length > 200 || BAD_NAME_CHARS.test(nn) || RESERVED_NAMES.test(nn) || /[. ]$/.test(nn)) return bad('that is not a valid file name');
    const ext = path.extname(nn).toLowerCase();
    let made;
    if (name === 'doc_write') {
      if (ext === '.pdf' && !htmlToPdf) return bad('I cannot make a PDF here (the PDF maker is not available); make a Word document (.docx) instead');
      if (ext !== '.docx' && ext !== '.pdf') return bad('a Word document needs a name ending in .docx' + (htmlToPdf ? ' (or .pdf for a PDF)' : '') + ', not ' + (ext || 'a file with no type'));
      made = planDoc(a, ext === '.pdf');
    } else {
      if (ext !== '.xlsx') return bad('an Excel workbook needs a name ending in .xlsx, not ' + (ext || 'a file with no type'));
      made = planSheets(a);
    }
    if (made.error) return bad(made.error);
    const parent = path.dirname(tools.norm(r.path));
    if (!tools.isDirPath(parent)) return bad('the folder ' + path.basename(parent) + ' does not exist; make it first');
    const to = path.join(tools.real(parent), nn);
    const st = tools.statOf(to);
    if (st && !st.isFile()) return bad('"' + nn + '" is a folder or something other than a file');
    const replace = a.replace === true || a.overwrite === true;
    if (st && !replace) return bad('"' + nn + '" already exists there; say replace to overwrite it (the old one goes to the Recycle Bin)');
    if (st && !(await tools.canTrash(to))) return bad('the existing one cannot go to the Recycle Bin on that drive, so I will not replace it');
    return Object.assign({ kind: name, to, replace: Boolean(st && replace) }, made);
  }

  async function plan(action, ctx) {
    const name = String(action && action.name || '');
    if (!NAMES.includes(name)) return null;
    const a = (action && action.args) || {};
    try { return name === 'read_file' ? await planRead(a, ctx || {}) : await planMake(name, a, ctx || {}); }
    catch (e) { return { kind: name, error: 'could not check that: ' + clip(e && e.message, 100) }; }
  }

  // The plan the agent approved, or a fresh one when called without an agent.
  async function planned(name, args, ctx) { return ctx && ctx.plan && ctx.plan.kind === name ? ctx.plan : plan({ name, args }, ctx); }
  const refuse = (p) => ({ ok: false, report: (p && p.error) || 'could not plan that', noLook: true });
  const fail = (what, e) => ({ ok: false, report: what + ' failed: ' + clip(e && e.message || e, 120), noLook: true });
  const okU = (report) => ({ ok: true, report });
  const skipU = (report) => ({ ok: false, report });

  // A made file onto the disk the way file_write does it: a replaced file goes to the Recycle Bin first, the new
  // one is written only if nothing is there ('wx'), checked on the disk, and leaves an undo note.
  async function land(p, bytes, ctx, label, what) {
    let replaced = false;
    try {
      if (tools.exists(p.to)) {
        if (!p.replace) return { ok: false, report: nameOf(p.to) + ' appeared there since I checked; nothing written', noLook: true };
        await tools.trash(p.to); replaced = true;
      }
      fs.writeFileSync(p.to, bytes, { flag: 'wx' });
    } catch (e) { return { ok: false, report: 'creating the file failed: ' + clip(e && e.message || e, 120) + (replaced ? '; the old one is in the Recycle Bin' : ''), noLook: true }; }
    const mine = sizeOf(p.to);
    if (mine < 0) return { ok: false, report: 'I created the file, but I cannot see ' + nameOf(p.to) + ' on the disk afterwards, so it did not work. Check the path.', noLook: true, verified: false };
    if (mine === 0) return { ok: false, report: 'I wrote ' + nameOf(p.to) + ', but it is empty on the disk, so it did not work. Check the folder and the drive.', noLook: true, verified: false };
    tools.note(ctx, 'creating ' + label, async () => {
      if (!tools.exists(p.to)) return skipU(nameOf(p.to) + ' is already gone');
      if (sizeOf(p.to) !== mine) return skipU(nameOf(p.to) + ' has been changed since I made it, so I left it');
      if (!(await tools.canTrash(p.to))) return skipU(nameOf(p.to) + ' is on a drive without a Recycle Bin, so I left it');
      await tools.trashAside(p.to);
      if (replaced && !(await tools.restoreFromBin(p.to))) return skipU('removed the new ' + nameOf(p.to) + ', but could not bring back the file it replaced (it is in the Recycle Bin)');
      return okU('removed ' + nameOf(p.to) + (replaced ? ' and brought back the one it replaced' : ''));
    });
    return { ok: true, report: 'created ' + p.to + ' (' + what + ')' + (replaced ? '; the old one is in the Recycle Bin' : ''), noLook: true };
  }

  // ---------------------------------------------------------------------------------- executing
  const actions = {
    async read_file(args, ctx) {
      const p = await planned('read_file', args, ctx); if (!p || p.error) return refuse(p);
      // Checked again at the moment of reading: the card may have been answered a while ago.
      const why = tools.denyReason(p.path, {}); if (why) return refuse({ error: why });
      const st = tools.statOf(p.path);
      if (!st) return { ok: false, report: p.name + ' is no longer there', noLook: true };
      if (!st.isFile()) return { ok: false, report: p.name + ' is no longer an ordinary file; nothing read', noLook: true };
      if (st.size > MAX_READ_BYTES) return refuse({ error: 'that file is too big to read (over 25 MB)' });
      const html = HTML_EXTS.has(p.ext);
      if (!html && !readText) return { ok: false, report: 'reading files is not available here', noLook: true };
      const t0 = now();
      let buf, text;
      try { buf = fs.readFileSync(p.path); } catch (e) { return fail('reading ' + p.name, e); }
      if (!buf.length) return { ok: true, report: p.name + ' is empty: there is no text in it', noLook: true };
      try {
        if (html) text = htmlText(decodeHtml(buf));
        else { const got = await withTimeout(readText(buf, p.name), READ_MS); text = typeof got === 'string' ? got : ''; }
      } catch (e) { return fail('reading ' + p.name, e); }
      text = tidy(text);
      if (!text) return { ok: false, report: 'I could not read any text in ' + p.name + '. That usually means it is a scanned page or a picture whose words could not be made out, or a file protected with a password. Open it yourself to check.', noLook: true };
      // Never the text, not even a part of it, once it holds student records; nor when that cannot be checked.
      const priv = await holdsStudents(text, p.name);
      if (priv !== false) {
        say('[docs] ' + p.name + (priv ? ' holds student records' : ' could not be checked for student records') + '; not read out');
        return { ok: false, private: true, report: (priv ? p.name + ' holds student records (names or IDs)' : 'I could not check ' + p.name + ' for student records') + ', so I did not hand its text to the AI. Open it in FacultyMind instead.', noLook: true };
      }
      const total = text.length;
      if (p.start >= total) return { ok: false, report: p.name + ' has ' + total + ' characters of text, so there is nothing from character ' + p.start + ' on; use a lower start', noLook: true };
      let end = Math.min(total, p.start + MAX_PAGE);
      if (end < total && /[\ud800-\udbff]/.test(text[end - 1])) end--;      // never half a character
      remember(runKey(ctx, p.path));
      const more = end < total;
      const range = p.start > 0 || more ? ', characters ' + (p.start + 1) + ' to ' + end + ' of ' + total : '';
      say('[docs] read ' + p.name + ' (' + (end - p.start) + ' of ' + total + ' characters) in ' + (now() - t0) + ' ms');
      return { ok: true, report: 'the text of ' + p.name + range + ': ' + text.slice(p.start, end) + (more ? ' …(more: read_file with "start": ' + end + ' gives the rest)' : ''), noLook: true };
    },

    async doc_write(args, ctx) {
      const p = await planned('doc_write', args, ctx); if (!p || p.error) return refuse(p);
      const t0 = now();
      let bytes;
      // Built in full before anything on the disk is touched, so a failure never costs the file being replaced.
      try {
        if (p.pdf) {
          const got = await withTimeout(htmlToPdf(pdfHtml(p.blocks, p.title || nameOf(p.to).replace(/\.[^.]*$/, ''))), PDF_MS);
          bytes = got == null || Buffer.isBuffer(got) ? got : Buffer.from(got);
        } else bytes = await buildDocx(p.blocks, p.lists);
      } catch (e) { return fail(p.pdf ? 'making the PDF' : 'making the document', e); }
      if (p.pdf && !isPdf(bytes)) return { ok: false, report: 'the PDF maker did not give back a PDF, so I wrote nothing', noLook: true };
      say('[docs] made ' + nameOf(p.to) + ' (' + bytes.length + ' bytes) in ' + (now() - t0) + ' ms');
      const what = (p.pdf ? 'PDF, ' : 'Word document, ') + plural(p.paragraphs, 'paragraph') + (p.tables ? ', ' + plural(p.tables, 'table') : '');
      return land(p, bytes, ctx, p.pdf ? 'a PDF' : 'a Word document', what);
    },

    async sheet_write(args, ctx) {
      const p = await planned('sheet_write', args, ctx); if (!p || p.error) return refuse(p);
      let bytes;
      try { bytes = buildXlsx(p.sheets); } catch (e) { return fail('making the workbook', e); }
      return land(p, bytes, ctx, 'an Excel workbook', 'Excel workbook, ' + plural(p.sheetCount, 'sheet') + ', ' + plural(p.rowCount, 'row'));
    },
  };

  // -> null (no card) | { title, detail, firm }, from the plan alone: what the card says is what runs.
  function preview(plan) {
    if (!plan || plan.error || !NAMES.includes(plan.kind)) return null;
    if (plan.kind === 'read_file') {
      if (plan.named || plan.again) return null;          // they named it themselves, or its text already went in this task
      return { title: 'Read "' + base(plan.name) + '"?', detail: 'Its text goes to ' + ai() + '. In ' + dir(plan.path) + '.', firm: false };
    }
    const sheet = plan.kind === 'sheet_write';
    const what = sheet ? 'An Excel workbook' : plan.pdf ? 'A PDF' : 'A Word document';
    const size = sheet ? plural(plan.sheetCount, 'sheet') + ', ' + plural(plan.rowCount, 'row') : plural(plan.paragraphs, 'paragraph') + ', ' + plural(plan.tables, 'table');
    return { title: (plan.replace ? 'Replace "' : 'Create "') + base(plan.to) + '"?', detail: what + ' in ' + dir(plan.to) + ': ' + size + '.' + (plan.replace ? ' It replaces what is there; the old one goes to the Recycle Bin.' : ''), firm: Boolean(plan.replace) };
  }

  // The verb line for the task list, or null when the action is not this module's.
  function stepLine(name, args) {
    if (name && typeof name === 'object') { args = name.args; name = name.name; }
    if (name === 'read_file') return 'Reading a file';
    if (name === 'doc_write') return /\.pdf\s*$/i.test(String((args && args.path) || '')) ? 'Creating a PDF' : 'Creating a Word document';
    if (name === 'sheet_write') return 'Creating an Excel workbook';
    return null;
  }

  return { actions, plan, preview, stepLine, names: Object.keys(actions) };
}

module.exports = { createDocs, MAX_PAGE, READ_EXTS };
