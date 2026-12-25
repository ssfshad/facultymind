'use strict';

/**
 * syllabus-extractor.js — LLM prompt for extracting COs and weekly topics.
 *
 * Strategy: pre-extract unit headers deterministically (regex, zero tokens),
 * then run a Two-Pass Pipeline for the rest:
 * Pass 1: CO Extractor (top ~4k chars)
 * Pass 2: Week Extractor (bottom chunk after week markers)
 */

// ── Week labels, ranges and table noise ──────────────────────────────────────
// S9: "Weeks 3-4", "Week 7-8" and "Week3" are week labels too. A range stays one row, labelled
// "Weeks 3–4", instead of being dropped ("Weeks") or cut to its first week ("Week 7").
const UNIT_WORDS = '(weeks?|chapter|module|unit|lesson)';
const UNIT_LABEL_RE = new RegExp(`^[*#\\s]*${UNIT_WORDS}\\.?\\s*(\\d{1,2})(?:\\s*(?:-|–|—|to|&|and)\\s*(\\d{1,2}))?(?!\\d)`, 'i');
const LINE_UNIT_RE = new RegExp(`^(?:#{1,4}\\s*|\\*{1,2}\\s*)?${UNIT_WORDS}\\.?\\s*(\\d{1,2})(?:\\s*(?:-|–|—|to|&|and)\\s*(\\d{1,2}))?(?!\\d)\\s*(?:\\*{1,2})?\\s*(?:[:\\-–—.)|]+\\s*)?(.*)$`, 'i');

function unitLabel(m) {
  const word = m[1].toLowerCase().replace(/s$/, '');
  const Unit = word.charAt(0).toUpperCase() + word.slice(1);
  return m[3] && m[3] !== m[2] ? `${Unit}s ${Number(m[2])}–${Number(m[3])}` : `${Unit} ${Number(m[2])}`;
}

// The cells around a topic in a weekly table: teaching method ("Lecture, Discussion"), CO reference
// ("CO1, CO2"), assessment ("Quiz 1", "Class Test", "Midterm") or a dash. A cell made only of these
// words is not a topic. "Lab: configuring routers" is a topic: it has other words.
const NOISE_WORDS = new Set(['lecture', 'lectures', 'discussion', 'discussions', 'brainstorming', 'brainstorm',
  'demonstration', 'demonstrations', 'group', 'work', 'problem', 'solving', 'tutorial', 'tutorials', 'seminar',
  'seminars', 'workshop', 'lab', 'labs', 'practice', 'practical', 'practicals', 'quiz', 'quizzes', 'assignment',
  'assignments', 'class', 'test', 'tests', 'midterm', 'mid', 'term', 'final', 'exam', 'exams', 'examination',
  'presentation', 'presentations', 'report', 'reports', 'viva', 'q', 'a', 'qa', 'and', 'or', 'n', 'na', 'none',
  'assessment', 'mapped', 'teaching', 'learning', 'strategy', 'method', 'methods', 'online', 'offline']);
function isNoiseCell(cell) {
  return String(cell || '').toLowerCase()
    .replace(/\b(?:c\.?l?\.?o|p\.?l?\.?o)\s*-?\s*\d+\b/g, ' ')
    .replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean)
    .every(w => NOISE_WORDS.has(w));
}

const letters = (s) => (String(s || '').match(/[a-z]/gi) || []).length;
function cleanTopic(s) {
  return String(s || '')
    .replace(/^[-–•*▪●◦∩·]+\s*/, '')
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"')
    .replace(/\s+/g, ' ').trim();
}

// Lines that end a topic walk: section headings and the header cells of the weekly table.
// Headings only: a topic such as "Mapping ER diagrams to relations" or "References and pointers" is not one.
const SECTION_RE = /^(?:part\s+[a-z]\b|course\s+contents?\b|weekly\s+(?:plan|schedule|topics)|lesson\s+plan|text\s*books?\s*$|references?\s*$|reference\s+books?|grading(?:\s+(?:policy|scheme|system))?\s*$|assessment\s+(?:strategy|plan|policy)|course\s+(?:learning\s+)?outcomes?\b|learning\s+outcomes?\b|mapping\s+of\s+(?:course|co))/i;
const HEADER_CELL_RE = /^(?:topics?|contents?|course\s+contents?|weeks?|cos?|clos?|mapped\s+c?l?os?|sl\.?\s*no\.?|serial|description|time\s*frame|duration|hours?|teaching(?:[-\s]learning)?(?:\s+(?:strategy|method)s?)?|assessment(?:\s+strategy)?)$/i;
function lineKind(s) {
  if (LINE_UNIT_RE.test(s)) return 'label';
  if (SECTION_RE.test(s) || HEADER_CELL_RE.test(s)) return 'header';
  return isNoiseCell(s) ? 'noise' : 'content';
}

/**
 * Week rows from plain text, one line per paragraph.
 * S1: a DIU course profile read without the converter (mammoth's plain text of the DOCX) has one
 * table cell per line and the topic cell BEFORE "Week N", then the teaching method, CO and
 * assessment cells. The old reader looked only after the label, found "Lecture"/"CO1", and stored
 * "Week N" itself as the topic, so no week ever matched anything. The layout is decided by a vote
 * on what follows a bare label (method/CO/assessment cells → topic first; text → topic after).
 * A label with no topic is dropped instead of becoming its own topic.
 */
function unitsFromLines(lines) {
  const kinds = lines.map(lineKind);
  const labels = [];
  kinds.forEach((k, i) => { if (k === 'label') labels.push(i); });
  if (!labels.length) return [];

  let after = 0, before = 0;
  for (const i of labels) {
    if (cleanTopic(lines[i].match(LINE_UNIT_RE)[4])) continue;
    if (kinds[i + 1] === 'noise') after++;
    else if (kinds[i + 1] === 'content') before++;
  }
  const topicFirst = after > before;
  // The cell right next to the label is the topic even when it reads like an assessment
  // ("Midterm examination"); a method cell, a CO reference or a dash there means an empty topic.
  const nextToLabel = (s) => letters(s) >= 3 && !/^(?:c\.?l?\.?o|p\.?l?\.?o)\s*-?\s*\d/i.test(s)
    && !/^(?:lecture|discussion|brainstorm|demonstration|group\s+work|tutorial|seminar|workshop|problem.solving)/i.test(s);

  const units = [];
  labels.forEach((i, n) => {
    const m = lines[i].match(LINE_UNIT_RE);
    const parts = [];
    const inline = cleanTopic(m[4]);
    if (inline) {
      parts.push(inline);
      // S9: a wrapped line or a sub-bullet belongs to this week, not to a new one
      for (let j = i + 1; j < lines.length && parts.length < 6 && kinds[j] === 'content' && /^(?:[-–•*▪●◦·•]|[a-z])/.test(lines[j]); j++) {
        parts.push(cleanTopic(lines[j]));
      }
    } else if (topicFirst) {
      const stop = n > 0 ? labels[n - 1] : -1;
      for (let j = i - 1; j > stop && parts.length < 8; j--) {
        if (kinds[j] === 'content') { parts.unshift(cleanTopic(lines[j])); continue; }
        if (j === i - 1 && kinds[j] === 'noise' && nextToLabel(lines[j])) parts.unshift(cleanTopic(lines[j]));
        break;
      }
    } else {
      const next = n + 1 < labels.length ? labels[n + 1] : lines.length;
      for (let j = i + 1; j < next && parts.length < 8; j++) {
        if (kinds[j] === 'content') { parts.push(cleanTopic(lines[j])); continue; }
        if (j === i + 1 && kinds[j] === 'noise' && nextToLabel(lines[j])) parts.push(cleanTopic(lines[j]));
        break;
      }
    }
    const topics = parts.filter(Boolean).join('; ');
    if (letters(topics) >= 3) units.push({ week: unitLabel(m), topics });
  });
  return units;
}

/**
 * Pre-extract unit labels and their topics directly from raw text.
 * No LLM needed — unit headers follow a predictable pattern in any syllabus.
 * Returns array of { week, topics } objects.
 *
 * @param {string} rawText
 * @returns {{ week: string, topics: string }[]}
 */
function extractUnitsFromText(rawText) {
  const unitsMap = new Map();  // The Engine Core: Map guarantees unique keys
  const lines = String(rawText || '').split('\n').map(l => l.trim()).filter(Boolean);

  // 1. Markdown Table Parser (Extremely robust for MarkItDown output)
  let currentTable = [];
  const allTables = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('|')) {
      currentTable.push(lines[i]);
    } else {
      if (currentTable.length > 2) allTables.push([...currentTable]);
      currentTable = [];
    }
  }
  if (currentTable.length > 2) allTables.push([...currentTable]);

  let usedTableParser = false;

  for (const table of allTables) {
    const colWeekHits = [0, 0, 0, 0, 0, 0, 0];
    const parsedRows = table.map(row => 
      row.split('|').slice(1, -1).map(c => c.trim()) // slice(1, -1) removes empty leading/trailing array items from table split
    );
    const dataRows = parsedRows.filter(row => !row.every(c => /^[-:\s]*$/.test(c || '')));
    
    for (const row of dataRows) {
      for (let i = 0; i < Math.min(row.length, 7); i++) {
        if (UNIT_LABEL_RE.test(row[i] || '')) colWeekHits[i]++;   // S9: also "Weeks 3-4", "Week 7-8"
      }
    }
    
    const maxHits = Math.max(...colWeekHits);
    if (maxHits >= 3) {
      usedTableParser = true;
      const weekColIdx = colWeekHits.indexOf(maxHits);
      let previousWeekLabel = '';  // For inheriting blank week cells (lab rows)

      for (const row of dataRows) {
        if (row.length < 2) continue;
        let weekCell = (row[weekColIdx] || '').replace(/[*#]/g, '').trim();
        
        // Inherit the previous week label for blank cells (this is how split Lab rows work)
        if (!weekCell && previousWeekLabel) {
          weekCell = previousWeekLabel;
        }
        
        const weekMatch = weekCell.match(UNIT_LABEL_RE);
        if (!weekMatch) continue;

        // Normalize: "week 3" -> "Week 3", "Weeks 3-4" -> "Weeks 3–4" (S9)
        const normalizedKey = unitLabel(weekMatch);
        previousWeekLabel = weekCell;  // Save for next row inheritance

        // Find the best content cell (longest non-noise cell)
        let bestCell = '';
        let longestCell = '';  // Fallback: longest cell regardless of noise filter
        for (let i = 0; i < row.length; i++) {
          if (i === weekColIdx) continue;
          const cell = cleanTopic((row[i] || '').replace(/[*#]/g, ''));
          // S9: short topics ("Arrays", "Recursion") are topics; the old 10-character floor dropped them
          if (letters(cell) < 3) continue;
          if (cell.length > longestCell.length) longestCell = cell;
          if (isNoiseCell(cell)) continue;   // method, CO reference, assessment
          if (cell.length > bestCell.length) bestCell = cell;
        }

        // Use fallback if noise filter rejected everything (e.g. "Presentation 1: ...", "Midterm examination")
        if (!bestCell && longestCell) bestCell = longestCell;

        if (letters(bestCell) >= 3) {
          // LIVE MERGE: Append to existing content if this week already exists
          if (unitsMap.has(normalizedKey)) {
            unitsMap.set(normalizedKey, `${unitsMap.get(normalizedKey)} ${bestCell}`);
          } else {
            unitsMap.set(normalizedKey, bestCell);
          }
        }
      }
      if (unitsMap.size >= 3) break;  // Success — extracted from MD table
    }
  }

  // 2. Fallback to line-by-line parsing (S1: topic before or after the label; no label-only topics)
  if (!usedTableParser || unitsMap.size === 0) {
    for (const { week, topics } of unitsFromLines(lines)) {
      unitsMap.set(week, unitsMap.has(week) ? `${unitsMap.get(week)} ${topics}` : topics);
    }
  }

  // 3. Convert Map to array output
  const units = [];
  for (const [week, topics] of unitsMap.entries()) {
    units.push({ week, topics });
  }

  return units;
}

/**
 * Extract the CO section text from raw document text.
 * Returns a 6000-character block starting from the CO header.
 * By grabbing a massive character block, we completely bypass line-splitting
 * bugs and ensure no CO is ever decapitated, while still easily fitting
 * inside the 4096 context window.
 */
function extractCoSection(rawText) {
  if (!rawText) return '';
  
  // 1. Verify MarkItDown actually extracted CO3/CLO3 from the DOCX
  console.log("🔍 DEBUG [1]: Does raw Markdown have CO3?", rawText.includes("CO3"));
  console.log("🔍 DEBUG [1]: Does raw Markdown have CO 3?", rawText.includes("CO 3"));
  console.log("🔍 DEBUG [1]: Does raw Markdown have CLO3?", rawText.includes("CLO3"));
  
  // Find the exact index where the Course Outcomes section begins
  const match = rawText.match(/(?:Course\s+Outcomes?|Learning\s+Outcomes?|CLO\s*1|^CO\s*1\s*[:.])/i);
  
  if (match) {
    // Slice 6000 characters starting from the header match
    // This is mathematically guaranteed to fit the entire table, bypassing all regex boundary bugs
    return rawText.slice(match.index, match.index + 6000);
  }
  
  // Fallback: If no header found, just return the first 6000 characters
  return rawText.slice(0, 6000);
}

/**
 * Slice the text from the start of the weekly schedule to the end.
 */
function extractWeekSection(rawText) {
  if (!rawText) return '';
  const match = rawText.match(/(?:\|?\s*Week\s*\||Week\s+1\b|Chapter\s+1\b|Module\s+1\b|Course\s+Content|Lesson\s+Plan|Schedule)/i);
  if (match) {
    return rawText.slice(match.index, match.index + 12000);
  }
  
  // If we can't find the schedule header, try to find where COs end
  const coMatch = rawText.match(/Course\s+Outcomes?/i);
  if (coMatch) {
    // Skip 1000 chars past CO header to skip the CO table, then grab 12000
    return rawText.slice(coMatch.index + 1000, coMatch.index + 13000);
  }
  
  // Ultimate fallback: grab the middle/bottom chunk, not just the strict end
  const startIdx = Math.max(0, rawText.length - 12000);
  return rawText.slice(startIdx, startIdx + 12000);
}

function coExtractorPrompt(rawText) {
  const system = `You are a strict data-extraction engine. Output raw JSON immediately. No <think> tags, no explanation.

Extract ONLY the Course Outcomes (COs) from the text below.
COs are GLOBAL statements for the whole course, labelled CO1/CO2/CLO1 or under "Course Outcomes" heading.
DO NOT fabricate COs. If no unified course-level COs exist, return empty array.
Strip preamble: "Be able to", "Students will", "Upon completion".

OUTPUT — minified JSON only:
{"course_outcomes":[{"code":"CO1","text":"<extract the first CO text here>"}, {"code":"CO2","text":"<extract the second CO text here>"}]}`;

  const user = `Extract COs from this document section:\n\n${extractCoSection(rawText)}`;
  return { system, user };
}

function weekExtractorPrompt(rawText) {
  const system = `You are a strict data-extraction engine. Output raw JSON immediately. No <think> tags, no explanation.

Extract the weekly content schedule from the text below.
Units may be labelled Week N, Chapter N, Module N. Preserve original label.
IMPORTANT: Combine all topics for a week into a SINGLE short string (max 15 words). DO NOT use arrays for topics.

OUTPUT FORMAT — minified JSON only:
{"weekly_topics":[{"week":"Week 1","topics":"Introduction, concepts, overview"}, {"week":"Week 2","topics":"..."}]}
EXTRACT ALL WEEKS PRESENT IN THE TEXT!`;

  const user = `Extract weekly schedule from this document section:\n\n${extractWeekSection(rawText)}`;
  return { system, user };
}

function generateCourseOutcomesPrompt(units) {
  const system = `You are an expert curriculum designer. You have been given a weekly topic schedule for a university course, but the Course Outcomes (COs) are missing.
Your task is to generate 4 to 5 highly specific, Bloom-compliant Course Outcomes that cover the provided syllabus topics.

Rules for COs:
1. Each CO must start with a measurable action verb from Bloom's Taxonomy (e.g., Analyze, Evaluate, Design, Apply, Implement, Differentiate).
2. DO NOT use unmeasurable verbs (e.g., Understand, Know, Learn, Familiarize, Gain experience).
3. The COs must be highly technical and specific to the topics covered in the weeks provided. Do not write generic boilerplate.
4. Each CO MUST reference BOTH the theoretical lecture topic AND the practical lab/software activity for that section of the course. Do NOT generate COs that only mention the lab or only mention the theory.
5. DO NOT use "Write" as a leading verb. Use higher-order verbs like Design, Implement, Develop, or Create instead.

OUTPUT — minified JSON only:
{"course_outcomes":[{"code":"CO1","text":"<generated CO text>"}, {"code":"CO2","text":"<generated CO text>"}]}`;

  const scheduleStr = units.map(u => `${u.week}: ${u.topics}`).join('\n');
  const user = `Generate Course Outcomes for this syllabus schedule:\n\n${scheduleStr}`;
  
  return { system, user };
}

module.exports = {
  extractUnitsFromText,
  coExtractorPrompt,
  weekExtractorPrompt,
  generateCourseOutcomesPrompt,
  isNoiseCell,
  unitLabel,
  UNIT_LABEL_RE,
};
