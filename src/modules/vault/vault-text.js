'use strict';
/**
 * vault-text.js — the words inside a vault file, for search (VAULT-TEXT, 2026-12-12).
 *
 * Everything is read in memory (no decrypted copy on disk): PDF / DOCX / images through
 * kb-import.textUnits (text layer, OCR for scans and pictures), spreadsheets through xlsx,
 * PowerPoint slides from their XML, and plain-text formats as UTF-8. Other files give ''.
 * Nothing here calls a model.
 */

const MAX_TEXT = 200000;   // characters kept per file (a 100-page document is ~250k)

const TEXT_EXTS  = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'ini', 'tex', 'rtf']);
const SHEET_EXTS = new Set(['xlsx', 'xls', 'ods']);
const KB_EXTS    = new Set(['pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff']);

const extOf = (name) => (String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
const tidy = (s) => String(s || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);

function sheetText(buf) {
  const XLSX = require('xlsx');
  const wb = XLSX.read(buf, { type: 'buffer' });
  return wb.SheetNames.map(n => `${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`).join('\n\n');
}

async function slidesText(buf) {
  const zip = await require('jszip').loadAsync(buf);
  const slides = Object.keys(zip.files)
    .filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const out = [];
  for (const f of slides) {
    const xml = await zip.file(f).async('string');
    out.push([...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join(' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
  }
  return out.join('\n\n');
}

/**
 * @param {Buffer} buf  the file's bytes (decrypted, in memory)
 * @param {string} name file name (the extension decides the reader)
 * @param {string} [mime]
 * @param {object} [deps] passed to kb-import.textUnits (tests)
 * @returns {Promise<string>} the file's text, '' when it has none or cannot be read
 */
async function fileText(buf, name, mime, deps) {
  const ext = extOf(name);
  try {
    if (TEXT_EXTS.has(ext)) return tidy(buf.toString('utf8').replace(/^﻿/, ''));
    if (SHEET_EXTS.has(ext)) return tidy(sheetText(buf));
    if (ext === 'pptx') return tidy(await slidesText(buf));
    if (KB_EXTS.has(ext)) {
      const { units } = await require('../blooms/kb-import').textUnits(buf, mime, name, deps);
      return tidy(units.map(u => u.text).join('\n\n'));
    }
  } catch (e) {
    console.warn(`[vault-text] could not read ${ext || 'file'}: ${e.message}`);
  }
  return '';
}

module.exports = { fileText, extOf, MAX_TEXT };
