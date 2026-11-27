'use strict';
/**
 * Fast text of a .docx question paper (mammoth, in-process, a few ms) laid out like MarkItDown's
 * output: paragraphs one per line, each table row as "| cell | cell |". Plain extractRawText puts
 * every table cell on its own line, which loses DIU-style "No | Question | Marks | CLO | Level"
 * rows (B6, 2026-11-28: 1 of 5 questions found vs 5 of 5 this way and with MarkItDown).
 */
const mammoth = require('mammoth');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const inline = (html) => decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function htmlToLines(html) {
  const lines = [];
  const re = /<table[\s\S]*?<\/table>|<(p|h[1-6]|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[0].toLowerCase().startsWith('<table')) {
      for (const row of m[0].match(/<tr[\s\S]*?<\/tr>/gi) || []) {
        const cells = (row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(inline);
        if (cells.some(Boolean)) lines.push('| ' + cells.join(' | ') + ' |');
      }
    } else {
      const t = inline(m[2]);
      if (t) lines.push(t);
    }
  }
  return lines.join('\n');
}

async function extractDocxText(buffer) {
  const { value } = await mammoth.convertToHtml({ buffer });
  return htmlToLines(value || '');
}

module.exports = { extractDocxText, htmlToLines };
