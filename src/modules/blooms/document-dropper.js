'use strict';

/**
 * document-dropper.js — Async multi-page document ingestion pipeline
 *
 * Handles the full flow from raw file buffer → cleaned question array
 * without blocking the Electron renderer thread.
 *
 * Pipeline:
 *   1. Extract raw text from PDF / DOCX / image (reuses blooms-engine extractText)
 *   2. Strip document structure noise (title tables, headers, footers, page numbers)
 *   3. Chunk by section headers when present (handles multi-topic exam papers)
 *   4. Pipe each chunk through splitQuestions() to get individual question objects
 *   5. Emit progress events so the UI can show a live progress bar
 *
 * Usage (from IPC handler):
 *   const dropper = require('./document-dropper');
 *   const questions = await dropper.ingestDocument(buffer, mimeType, onProgress);
 *   // questions: [{ id, text, section, marks, question_marks, part_marks, printed_level, … }] (splitQuestions items)
 */

const { splitQuestions } = require('./clo-mapper-fast');

// ── Section header patterns ───────────────────────────────────────────────────
// Matches common exam section dividers like "Section A", "Part I", "Group B".
// D4: also "Part-A" and a heading with nothing after it ("Part B"), which the old pattern missed, so two
// sections that both start at question 1 ran together; not "Part of …" or "Section 2.3 …".
const SECTION_RE = /^(?:section|part|group|unit)[ \t]*[-–:]?[ \t]*(?:[a-z]|[ivx]{1,4}|\d{1,2})(?![\w.])/i;

// D2: an "N.B." / "NB:" instruction line, removed as a whole (same pattern as splitQuestions)
const NB_LINE = /^[ \t]*n\.?[ \t]*b\.?[ \t]*(?::|[\-–](?=\s)).*$|^[ \t]*n\.[ \t]*b\.[ \t].*$/gim;

// D1: short lines that are question structure, kept by the short-line filter: a question label ("Q1",
// "Ques-3:"), a sub-letter or roman label ("(a)", "b.", "(ii)"), an "Or" between alternatives, a section
// heading, a marks cell ("[5]", "(4)", "[2+3]"), a printed CLO / level tag ("[CLO1]", "CLO2 C/3").
const STRUCT_LINE = new RegExp('^\\s*(?:' + [
  String.raw`Q(?:u[a-z]{2,9})?\s*[-.]?\s*\d{1,2}\s*[.):]?`,
  String.raw`\(\s*[a-h]\s*\)|[a-h][.)]`,
  String.raw`\(\s*(?:i{1,3}|iv|v|vi{1,3}|ix|x)\s*\)|(?:i{1,3}|iv|v|vi{1,3}|ix|x)[.)]`,
  String.raw`\(?or\)?[\s,:.]*`,
  String.raw`(?:section|part|group|unit)\b.*`,
  String.raw`[\[(]\s*\d{1,3}(?:\.\d+)?(?:\s*\+\s*\d{1,3}(?:\.\d+)?)*\s*(?:marks?|m)?\s*[\])]`,
  String.raw`[\[(]?\s*C(?:L)?O\s*[-.]?\s*\d{1,2}.*`,
].join('|') + ')\\s*$', 'i');
// A line that starts a question: its number is the paper's numbering so far
const LABEL_LINE = /^\s*(?:Q(?:u[a-z]{2,9})?\s*[-.]?\s*(\d{1,2})(?!\d)|(\d{1,2})\s*[.)](?=\s|$)|(\d{1,2})(?=[ \t]+(?:\(?[a-h][.)][ \t]|[A-Z][a-z]+[ \t]+\S+[ \t]+\S+)))/i;
// What may follow a bare question number on the next line: a sub-part or a sentence (as N_STYLE reads it)
const QUESTION_START = /^\s*(?:\(?[a-h][.)]\s|[A-Z][a-z]+[ \t]+\S|[\u0980-\u09FF])/;

// ── Document noise patterns ───────────────────────────────────────────────────
// Strips title blocks, page numbers, watermarks, and metadata lines that
// appear in scanned DIU exam papers.
const NOISE_PATTERNS = [
  /daffodil\s+international\s+university/gi,
  /department\s+of\s+information/gi,
  /faculty\s+of\s+engineering/gi,
  /final\s+examination/gi,
  /mid.?term\s+examination/gi,
  /course\s+code\s*:/gi,
  /course\s+title\s*:/gi,
  /course\s+teacher\s*:/gi,
  /level\s*[&and]+\s*term/gi,
  /time\s*:\s*\d+\s*(?:hour|hr)/gi,
  /full\s+marks\s*:\s*\d+/gi,
  /marks\s*:\s*\d+/gi,
  /answer\s+any\s+(?:five|four|three|all)/gi,
  /page\s+\d+\s+of\s+\d+/gi,
  /-{1,3}\s*\d+\s+of\s+\d+\s*-{1,3}/g,          // pdf-parse page separator "-- 1 of 1 --"
  /scanned\s+with\s+camscanner/gi,
  /batch\s*:\s*\d+/gi,
];

/**
 * Strip document-level noise from raw extracted text.
 * Removes title blocks, headers, footers, and metadata lines.
 *
 * @param {string} text
 * @returns {string}
 */
function stripDocumentNoise(text) {
  let cleaned = String(text || '');

  // D2: an instruction line ("N.B: Answer any one from Question 3") goes as a whole. Removing only the
  // "N.B:" token left "… Question 3" behind, which then became a question marker (ids Q3, Q2, Q3).
  cleaned = cleaned.replace(NB_LINE, '');

  // Remove noise pattern lines
  for (const pattern of NOISE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }

  // D1: stray numbers and short header fragments go, but not the structure splitQuestions reads. Both
  // filters used to delete every bare-number line and every short line, so a paper laid out as
  // "1 / a) … / b) … / 2 / a) …" lost its question numbers and sub-letters (59.8% vs 99.3% on dev).
  const lines = cleaned.split('\n');
  const kept = [];
  let lastQ = 0;
  let sectionStart = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { kept.push(line); continue; }
    if (SECTION_RE.test(t)) { sectionStart = true; kept.push(line); continue; }
    if (/^\d{1,4}$/.test(t)) {
      // A bare number is a question number when it continues the numbering (or starts a section at 1) and
      // a sub-part or sentence follows; otherwise a page or roll number in a header, removed as before.
      const n = Number(t);
      const next = lines.slice(i + 1).find(l => l.trim());
      if (t.length <= 2 && (n === lastQ + 1 || (sectionStart && n === 1)) && next && QUESTION_START.test(next)) {
        lastQ = n;
        sectionStart = false;
        kept.push(line);
      }
      continue;
    }
    const label = LABEL_LINE.exec(t);
    if (label) { lastQ = Number(label[1] || label[2] || label[3]); sectionStart = false; }
    // Lines shorter than 10 chars that are not question structure: stray header fragments ("ICE 431", "L4T2")
    if (t.length < 10 && !/\d+[.)]/.test(t) && !STRUCT_LINE.test(t)) continue;
    kept.push(line);
  }
  cleaned = kept.join('\n');

  // Collapse multiple blank lines
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

  return cleaned.trim();
}

/**
 * Split text into sections when section headers are present.
 * Returns an array of { sectionName, text } objects.
 * If no section headers found, returns a single section with the full text.
 *
 * @param {string} text
 * @returns {{ sectionName: string, text: string }[]}
 */
function chunkBySections(text) {
  const lines = text.split('\n');
  const sections = [];
  let currentSection = { sectionName: 'Main', text: '' };

  for (const line of lines) {
    if (SECTION_RE.test(line.trim())) {
      if (currentSection.text.trim().length > 0) {
        sections.push(currentSection);
      }
      currentSection = { sectionName: line.trim(), text: '' };
    } else {
      currentSection.text += line + '\n';
    }
  }

  if (currentSection.text.trim().length > 0) {
    sections.push(currentSection);
  }

  return sections.length > 0 ? sections : [{ sectionName: 'Main', text }];
}

/**
 * Post-process questions that failed verb detection.
 * When a question block starts with a context paragraph (noun, not a verb),
 * check if it contains sub-letter lines (a., b., c.) and extract those as
 * independent questions. The context paragraph is discarded — it's setup text,
 * not a measurable objective.
 *
 * Example input:
 *   "Finite automata are abstract machines used to recognize patterns.
 *    a. Design a DFA that accepts strings ending in 01.
 *    b. Distinguish between NFA and DFA."
 *
 * Output:
 *   [{ id: 'Q1(a)', text: 'Design a DFA that accepts strings ending in 01.' },
 *    { id: 'Q1(b)', text: 'Distinguish between NFA and DFA.' }]
 *
 * @param {{ id, text, section?, marks? }[]} questions
 * @returns {{ id, text, section?, marks? }[]}
 */
function extractSubQuestionsFromContext(questions) {
  const { VERB_INDEX } = require('./clo-mapper-fast');

  // Sub-letter pattern: "a. verb..." or "(a) verb..." at start of a line
  const SUB_LINE_RE = /^(?:\(?([a-h])\)?[.)]\s+)(.+)$/i;

  const result = [];

  for (const q of questions) {
    // Check if the lead token is a known verb
    const firstToken = q.text.trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, '');
    const isVerbLed  = firstToken && VERB_INDEX[firstToken];

    if (isVerbLed) {
      // Already verb-led — keep as-is
      result.push(q);
      continue;
    }

    // Not verb-led — scan lines for sub-letter items
    const lines = q.text.split(/\n/).map(l => l.trim()).filter(Boolean);
    const subItems = [];

    for (const line of lines) {
      const m = line.match(SUB_LINE_RE);
      if (m) {
        const letter = m[1].toLowerCase();
        const text   = m[2].trim();
        // Only keep if the sub-item itself starts with a verb
        const subFirst = text.toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, '');
        if (subFirst && (VERB_INDEX[subFirst] || text.length > 10)) {
          subItems.push({ letter, text });
        }
      }
    }

    if (subItems.length > 0) {
      // Replace the context block with its sub-items
      const mainNum = q.id.replace(/^Q/, '').replace(/\(.*\)/, '');
      for (const sub of subItems) {
        result.push({
          ...q,
          id:   `Q${mainNum}(${sub.letter})`,
          text: sub.text,
        });
      }
    } else {
      // No sub-items found — keep the original (will be low-confidence, handled by AI fallback)
      result.push(q);
    }
  }

  return result;
}

/**
 * Main entry point — ingest a document buffer and return a flat array of
 * question objects ready for the CLO mapper.
 *
 * Runs asynchronously and emits progress via onProgress callback so the
 * renderer can show a live progress bar without freezing.
 *
 * @param {Buffer}   buffer    — raw file buffer
 * @param {string}   mimeType  — MIME type string
 * @param {Function} [onProgress] — (step: string, detail: string) => void
 * @returns {Promise<{ id: string, text: string, section: string, marks: number|null }[]>}
 */
async function ingestDocument(buffer, mimeType, onProgress) {
  const step = (s, d = '') => { try { if (onProgress) onProgress(s, d); } catch (_) {} };

  // ── Step 1: Extract raw text ──────────────────────────────────────────
  // Try MarkItDown first (high-accuracy ML extraction), fall back to legacy
  // extractText (pdf-parse + tesseract) if the converter.exe is unavailable.
  step('extract', 'Extracting text from document…');
  let rawText;

  // Digital PDF: its text layer is read in well under a second, while the MarkItDown converter takes ~18 s
  // per call (hero-flow timing, 2026-11-27). The text layer is used only when it clearly holds a question
  // paper (100+ characters, 2+ questions found); scans and unusual layouts still go to MarkItDown/OCR.
  if (mimeType && mimeType.includes('pdf')) {
    try {
      const { extractPdfText } = require('../../utils/pdf-text');
      const { splitQuestions } = require('./clo-mapper-fast');
      const fast = await extractPdfText(buffer);
      if (fast && fast.replace(/\s+/g, '').length >= 100 && splitQuestions(stripDocumentNoise(fast)).length >= 2) {
        rawText = fast;
        step('extract_done', `Read the PDF text layer (${fast.length} characters)`);
      }
    } catch (_) { /* fall through to MarkItDown */ }
  }

  // Word file: mammoth in-process (ms) with tables kept as rows, vs ~25 s for the MarkItDown converter,
  // which the installer does not bundle (B6, 685 MB). Same guard as the PDF text layer.
  if (!rawText && mimeType && /word|officedocument/.test(mimeType)) {
    try {
      const { extractDocxText } = require('../../utils/docx-text');
      const { splitQuestions } = require('./clo-mapper-fast');
      const fast = await extractDocxText(buffer);
      if (fast && fast.replace(/\s+/g, '').length >= 100 && splitQuestions(stripDocumentNoise(fast)).length >= 2) {
        rawText = fast;
        step('extract_done', `Read the Word document (${fast.length} characters)`);
      }
    } catch (_) { /* fall through to MarkItDown */ }
  }

  if (!rawText) try {
    const { extractWithMarkItDown, isAvailable } = require('./markitdown-extractor');
    if (isAvailable()) {
      // MarkItDown takes a file path, so write the buffer to a temp file
      const os = require('os');
      const path = require('path');
      const fs = require('fs');
      const ext = (mimeType && mimeType.includes('pdf')) ? '.pdf'
                : (mimeType && mimeType.includes('word')) ? '.docx'
                : (mimeType && mimeType.includes('image')) ? '.png'
                : '';
      const tmpFile = path.join(os.tmpdir(), `fm-doc-${Date.now()}${ext}`);
      fs.writeFileSync(tmpFile, buffer);
      try {
        step('extract', 'Initializing ML document engine…');
        rawText = await extractWithMarkItDown(tmpFile);
        step('extract_done', `MarkItDown extracted ${rawText.length} characters`);
      } finally {
        try { fs.unlinkSync(tmpFile); } catch (_) {}
      }
    } else {
      const { extractText } = require('./blooms-engine');
      rawText = await extractText(buffer, mimeType, (page, total) => {
        step('ocr', `OCR: page ${page} of ${total}`);
      });
    }
  } catch (e) {
    // MarkItDown failed — fall back to legacy
    console.warn('[document-dropper] MarkItDown failed, falling back to legacy extractor:', e.message);
    const { extractText } = require('./blooms-engine');
    rawText = await extractText(buffer, mimeType, (page, total) => {
      step('ocr', `OCR: page ${page} of ${total}`);
    });
  }

  if (!rawText || rawText.trim().length < 20) {
    throw new Error('No readable text found in document. Check the file is not blank or corrupted.');
  }
  step('extract_done', `Extracted ${rawText.length} characters`);

  // ── Step 2: Strip document noise ─────────────────────────────────────
  step('clean', 'Removing document headers and metadata…');
  const cleanedText = stripDocumentNoise(rawText);

  // ── Step 3: Chunk by sections ─────────────────────────────────────────
  step('chunk', 'Splitting document into sections…');
  const sections = chunkBySections(cleanedText);
  step('chunk_done', `Found ${sections.length} section${sections.length === 1 ? '' : 's'}`);

  // ── Step 4: Parse questions from each section ─────────────────────────
  // Use setImmediate between sections to yield to the event loop and prevent
  // blocking the renderer thread on large documents.
  let parsed = [];
  let sectionIdx = 0;

  for (const section of sections) {
    sectionIdx++;
    step('parse', `Parsing section ${sectionIdx}/${sections.length}: ${section.sectionName}`);

    // Yield to event loop between sections
    await new Promise(resolve => setImmediate(resolve));

    // D4: with several sections, a block without question markers (the paper's header) gives no questions;
    // the one-question-per-line guess is only for a paper that has no marker at all.
    const questions = splitQuestions(section.text, { fallback: sections.length === 1 });
    parsed.push({ section, questions: extractSubQuestionsFromContext(questions) });
  }
  if (sections.length > 1 && parsed.every(p => p.questions.length === 0)) {
    parsed = [{ section: { sectionName: 'Main', text: cleanedText }, questions: extractSubQuestionsFromContext(splitQuestions(cleanedText)) }];
  }

  // D4: ids get a section prefix ("S2-Q1") only when a later section restarts the numbering (Part A Q1–Q2,
  // Part B Q1–Q2), so every id stays unique; continuous numbering keeps the paper's own ids. Only sections
  // that hold questions are counted.
  parsed = parsed.filter(p => p.questions.length > 0);
  const mainNum = (id) => (/Q(\d+)/.exec(id) || [])[1];
  const firstSection = new Map();
  let restart = false;
  parsed.forEach((p, k) => {
    for (const q of p.questions) {
      const n = mainNum(q.id);
      if (!firstSection.has(n)) firstSection.set(n, k);
      else if (firstSection.get(n) !== k) restart = true;
    }
  });
  const allQuestions = [];
  parsed.forEach((p, k) => {
    const prefix = (id) => (restart && id ? `S${k + 1}-${id}` : id);
    for (const q of p.questions) {
      allQuestions.push({
        ...q,
        section: p.section.sectionName,
        id: prefix(q.id),
        ...(q.alternative_group ? { alternative_group: prefix(q.alternative_group) } : {}),
      });
    }
  });

  step('done', `Parsed ${allQuestions.length} question${allQuestions.length === 1 ? '' : 's'}`);
  return allQuestions;
}

/**
 * Convenience wrapper: ingest and immediately map to Bloom's levels.
 * Returns the full mapDeterministic() result shape.
 *
 * @param {Buffer}   buffer
 * @param {string}   mimeType
 * @param {string}   courseCode
 * @param {object}   db          — SQLite handle (optional, for KB lookup)
 * @param {Function} [onProgress]
 * @returns {Promise<object>}    — same shape as mapDeterministic()
 */
async function ingestAndMap(buffer, mimeType, courseCode, db, onProgress) {
  const step = (s, d = '') => { try { if (onProgress) onProgress(s, d); } catch (_) {} };

  const questions = await ingestDocument(buffer, mimeType, onProgress);

  if (questions.length === 0) {
    throw new Error('No questions found in document. Check the formatting matches the expected pattern.');
  }

  step('map', `Mapping ${questions.length} questions to Bloom's levels…`);

  // D3/D4: map the questions exactly as split above. The text used to be rebuilt as "<id>. <text> [marks]"
  // and split a second time, which dropped the parts' max marks, the section ids ("S2-Q1" came back as
  // "Q1") and the printed tags. mapQuestions carries each question's section onto its mapping.
  const { mapQuestions } = require('./clo-mapper-fast');
  const result = mapQuestions(questions, courseCode, db);

  // Same local hybrid as pasted text (rules high-confidence + local model for the rest).
  // Falls back to the rules' answers if Ollama is down; never throws.
  const { applyLocalHybrid } = require('./blooms-engine');
  const final = await applyLocalHybrid(result, courseCode, step);

  step('done', `Mapped ${final.clo_mappings?.length || 0} questions`);
  return final;
}

module.exports = { ingestDocument, ingestAndMap, stripDocumentNoise, chunkBySections, extractSubQuestionsFromContext };
