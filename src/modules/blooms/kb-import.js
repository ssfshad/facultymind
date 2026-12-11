'use strict';
/**
 * kb-import.js — text units for the CLO knowledge-base import (KB-PDF, 2026-12-11).
 *
 * The Knowledge Base used to take exam-question IMAGES only (OCR → CLO parser). Shad's question
 * papers are PDFs, so the import now takes PDF, DOCX and images. One file becomes one or more
 * "units" (a PDF page, a DOCX, an image), and the CLO parser prompt runs once per unit, so a long
 * paper never overflows one model call.
 *
 * Text PDFs are read with pdfjs page by page. A scanned PDF (no text layer) is rendered to images
 * and OCR'd page by page. Nothing here calls a model; the caller does, through model-router.
 */

const PDF_MAGIC = '%PDF-';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_UNIT  = 7000;   // characters per model call (the parser prompt itself cuts at 8000)
const MIN_TEXT  = 10;     // a unit with fewer non-space characters is a blank page

function kindOf(buffer, mimeType, fileName) {
  const head = buffer.subarray(0, 5).toString('latin1');
  const ext  = String(fileName || '').toLowerCase().split('.').pop();
  if (head === PDF_MAGIC || mimeType === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mimeType === DOCX_MIME || ext === 'docx') return 'docx';
  return 'image';
}

/** Text of every page of a PDF with a text layer (pdfjs). Lines follow the y position of the items. */
async function pdfPagesText(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let out = '';
      let lastY = null;
      for (const it of tc.items) {
        if (typeof it.str !== 'string') continue;
        const y = Array.isArray(it.transform) ? Math.round(it.transform[5]) : lastY;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !out.endsWith('\n')) out += '\n';
        else if (out && !/[\s\n]$/.test(out) && it.str && !/^\s/.test(it.str)) out += ' ';
        out += it.str;
        if (it.hasEOL && !out.endsWith('\n')) out += '\n';
        lastY = y;
      }
      pages.push(out.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim());
    }
  } finally {
    try { await doc.destroy(); } catch (_) {}
  }
  return pages;
}

/** Split long text on blank lines into pieces of at most `max` characters. */
function splitText(text, max = MAX_UNIT) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t.length <= max) return [t];
  const parts = [];
  let cur = '';
  for (let para of t.split(/\n{2,}/)) {
    while (para.length > max) {              // one huge paragraph: hard cut at a line end or a space
      let cut = para.lastIndexOf('\n', max);
      if (cut < max / 2) cut = para.lastIndexOf(' ', max);
      if (cut < max / 2) cut = max;
      if (cur) { parts.push(cur); cur = ''; }
      parts.push(para.slice(0, cut).trim());
      para = para.slice(cut).trim();
    }
    if (!para) continue;
    if (cur && cur.length + para.length + 2 > max) { parts.push(cur); cur = ''; }
    cur = cur ? cur + '\n\n' + para : para;
  }
  if (cur) parts.push(cur);
  return parts.filter(Boolean);
}

const compact = (s) => String(s || '').replace(/\s+/g, '').length;

// Default readers. Loaded lazily: tesseract / canvas / mammoth only when a file needs them.
const defaults = {
  ocrImage: (buf) => require('./ocr-engine').recognizeImageBuffer(buf, () => {}),
  ocrPdf: async (buf) => {
    const { renderPdfToImages, recognizeImageBuffer } = require('./ocr-engine');
    const images = await renderPdfToImages(buf);
    const pages = [];
    for (const img of images) {
      try { pages.push(await recognizeImageBuffer(img, () => {})); } catch (_) { pages.push(''); }
    }
    return pages;
  },
  docxText: async (buf) => (await require('mammoth').extractRawText({ buffer: buf })).value || '',
};

/**
 * Text units of one uploaded file.
 * @param {Buffer|ArrayBuffer|Uint8Array} buffer
 * @param {string} [mimeType]
 * @param {string} [fileName]
 * @param {object} [deps]   { ocrImage(buf)→text, ocrPdf(buf)→[pageText], docxText(buf)→text } (tests)
 * @returns {Promise<{ kind: 'pdf'|'docx'|'image', pages: number, scanned: boolean,
 *                     units: Array<{ label: string, text: string }> }>}
 */
async function textUnits(buffer, mimeType, fileName, deps = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer);
  const d = { ...defaults, ...deps };
  const kind = kindOf(buf, mimeType, fileName);
  const units = [];
  const push = (label, text) => {
    const parts = splitText(text);
    parts.forEach((t, j) => {
      if (compact(t) < MIN_TEXT) return;
      units.push({ label: parts.length > 1 ? `${label}, part ${j + 1}` : label, text: t });
    });
  };

  if (kind === 'pdf') {
    let pages = [];
    let readErr = null;
    try { pages = await pdfPagesText(buf); } catch (e) { readErr = e; }
    let scanned = false;
    if (!pages.some(p => compact(p) >= 40)) {         // no text layer (a scan, or a photo saved as PDF)
      scanned = true;
      try { pages = await d.ocrPdf(buf); }
      catch (e) { throw new Error(`Could not read this PDF${readErr ? ` (${readErr.message})` : ''}: ${e.message}`); }
    }
    pages.forEach((p, i) => push(`page ${i + 1}`, p));
    return { kind, pages: pages.length, scanned, units };
  }

  if (kind === 'docx') {
    push('document', await d.docxText(buf));
    return { kind, pages: 1, scanned: false, units };
  }

  push('image', await d.ocrImage(buf));
  return { kind, pages: 1, scanned: true, units };
}

/** MIME type for a file picked by extension (Scan Folder). */
function mimeFor(fileName) {
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'docx') return DOCX_MIME;
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  return 'image/jpeg';
}

const IMPORT_EXTS = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.bmp'];

module.exports = { textUnits, pdfPagesText, splitText, kindOf, mimeFor, IMPORT_EXTS, DOCX_MIME, MAX_UNIT };
