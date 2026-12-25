'use strict';
/**
 * dash2-shield.js (DASH-SHIELD, 2026-12-25) — DASH's cloud calls get the student guard FacultyMind's
 * own AI path has had since BUG-S2 (modules/security/pii-guard.js, used by model-router's sendCloud).
 *
 *   - text(): every string of one request (system prompt, prompt, turns) goes through ONE redactor,
 *     so a name gets the same placeholder everywhere in it; restore() and restoreStream() put the real
 *     values back in the reply here, on the PC. A request with nothing to redact is passed through as
 *     it is: no copy, no wrapped callback, streaming untouched.
 *   - imageAllowed(): a screenshot may go to a cloud model only when the text that travels with it
 *     (the window title, the controls Windows reports, the ask) names no student and does not read
 *     like a roster or marks table. Pixels are not read: a record that is only in the picture passes.
 *   - Fail closed: when the student list cannot be read, text() throws (code student_shield) and the
 *     caller sends nothing to a cloud model.
 * The local model is never shielded: nothing leaves the PC (model-router's rule). The host wires this
 * into completeWithFallback (Claude) and llm.js (every own-key cloud provider, Gemini included).
 */

const piiGuard = require('../modules/security/pii-guard');
// The person's lines live with DASH's other plain lines (ask-error.js), so the bubble recognises them.
const { SHIELD_IMAGE_LINE: IMAGE_LINE, SHIELD_UNCHECKED_LINE: UNCHECKED_LINE } = require('../dash2/companion/src/ask-error');

const CODE = 'student_shield';
const TOKEN = /\[(?:STUDENT|SID|ENR)_\d+\]/g;   // pii-guard's placeholders

function shieldError(line, cause) {
  const e = new Error(line);
  e.code = CODE;
  if (cause) e.cause = cause;
  return e;
}

const unchanged = (t) => t;
const passStream = (onDelta) => ({ onDelta, flush() {} });
function passThrough(parts) { return { ...parts, size: 0, restore: unchanged, restoreStream: passStream }; }

// Streamed text, restored piece by piece. A placeholder can arrive split ("[STU", "DENT_1]"): the end of
// the text that could still grow into one of this request's placeholders is held back, released as soon
// as it cannot, and flushed at the end. Nothing else waits.
function streamRestorer(restore, tokens) {
  const longest = Math.max(...tokens.map((t) => t.length));
  const pending = (s) => {
    const i = s.lastIndexOf('[');
    if (i < 0 || s.length - i >= longest) return 0;
    const tail = s.slice(i);
    return tokens.some((t) => t.length > tail.length && t.startsWith(tail)) ? s.length - i : 0;
  };
  return (onDelta) => {
    if (typeof onDelta !== 'function') return passStream(onDelta);
    let held = '';
    const emit = (s) => { if (s) onDelta(restore(s)); };
    return {
      onDelta: (piece) => {
        const s = held + (piece == null ? '' : String(piece));
        const n = pending(s);
        held = n ? s.slice(s.length - n) : '';
        emit(n ? s.slice(0, s.length - n) : s);
      },
      flush: () => { const s = held; held = ''; emit(s); },
    };
  };
}

// pii-guard's table check reads the first lines of a text as a header row. DASH's own prompts put a heading
// over the controls list, "Controls in the front window (id | type | name | box ...):", which reads as a
// name + id header, so every guide step counted as a roster (measured 2026-12-25 on buildPointRequest). A line
// ending in ':' is a heading, not a row: those are left out, and each block between blank lines is judged on
// its own, so a pasted roster further down is still found.
function looksLikeTable(guard, text) {
  return String(text || '').split(/\r?\n[ \t]*\r?\n/).some((block) =>
    guard.looksLikeStudentTable(block.split(/\r?\n/).filter((l) => !/:\s*$/.test(l)).join('\n')));
}

/**
 * guard: pii-guard by default (tests hand their own). enabled(): the on/off switch, read at every call
 * (DASH settings' studentShield); a switch that throws leaves the shield on.
 */
function createShield({ guard = piiGuard, enabled = () => true, strict = () => false, log = () => {} } = {}) {
  const on = () => { try { return enabled() !== false; } catch (_) { return true; } };

  // { system, prompt, turns:[{ role, text }] } -> the same shapes redacted, plus size, restore(text), restoreStream(onDelta).
  // The system prompt is redacted first, so its placeholders depend on it alone (a warm Claude spare and the prompt
  // cache are matched by the system prompt).
  function text({ system, prompt, turns } = {}) {
    if (!on()) return passThrough({ system, prompt, turns });
    let r, out;
    try {
      r = guard.createRedactor();
      out = { system: r.redact(system) };
      out.turns = Array.isArray(turns) ? turns.map((t) => (t && typeof t.text === 'string' ? { ...t, text: r.redact(t.text) } : t)) : turns;
      out.prompt = r.redact(prompt);
    } catch (e) {
      log('shield: the student list could not be read (' + String((e && e.message) || e).slice(0, 120) + '); nothing goes to a cloud AI');
      throw shieldError(UNCHECKED_LINE, e);
    }
    if (!r.size) return passThrough({ system, prompt, turns });
    const tokens = new Set();
    for (const s of [out.system, out.prompt, ...(Array.isArray(out.turns) ? out.turns.map((t) => t && t.text) : [])]) {
      if (typeof s === 'string') for (const m of s.match(TOKEN) || []) tokens.add(m);
    }
    const restore = (t) => r.restore(t);
    return { ...out, size: r.size, restore, restoreStream: streamRestorer(restore, [...tokens]) };
  }

  // The text that travels with a screenshot (never the system prompt: that is DASH's own words and the
  // person's saved facts, not the screen). False when it names a student (a known name, ID or enrolment
  // number, or a DIU-shaped ID) or reads like a roster / marks table. Can't check: false (fail closed).
  //
  // What counts as a student record on a SCREEN (changed 2026-12-25 after the first live runs). The first rule
  // was "any part of any student's name". On a PC with a class list, where a few dozen first names and surnames
  // cover most people, that held back nearly every browser window: a Chrome profile, a bookmark, a search
  // result or a sender shared a name with some student (seen live: a pizza search). A screen is now held for:
  //   1. a student ID or enrolment number (stored, or DIU-shaped);
  //   2. a student's name: the whole name as stored, or two parts of one student's name side by side
  //      ("Karim Hossain" when the list has "Md. Karim Hossain");
  //   3. a roster or marks table;
  //   4. any part of a student's name on a screen that is about student records: it also says marks,
  //      attendance, CGPA, class test and the like, or it names three students and says student, roster,
  //      class list, section or batch.
  // A first name or surname on its own, on a screen with none of that, is not held. The words that travel
  // with the picture still pass text(), so that name leaves as a placeholder in them.
  // strict() (DASH settings' studentShield: 'strict') puts the first rule back.
  function imageAllowed(textWithImage) {
    if (!on()) return true;
    const t = String(textWithImage || '');
    let held;
    try { held = (isStrict() ? (guard.hasStudentIdentifier(t) ? 'names a student' : '') : namesStudentRecord(t)) || (looksLikeTable(guard, t) ? 'reads like a student table' : ''); }
    catch (_) { held = 'could not be checked'; }
    if (held) log('shield: a screenshot stays on this PC (its text ' + held + ')');
    return !held;
  }
  const isStrict = () => { try { return typeof strict === 'function' && strict() === true; } catch (_) { return false; } };

  // The students' identifiers with a whole-word matcher each, kept a few seconds (a Hands task asks at every step):
  //   ids    student IDs and enrolment numbers
  //   names  whole names as stored, each with the single words in it
  //   parts  every single name part, and the name of a student stored under one word
  let idCache = null;
  function identifiers() {
    if (idCache && Date.now() - idCache.at < ID_TTL_MS) return idCache;
    const ids = new Map(), names = new Map(), parts = new Map();
    for (const { value, kind } of guard.knownIdentifiers()) {     // throws when the list cannot be read
      const v = String(value || '').trim(), k = v.toLowerCase();
      if (!v) continue;
      if (kind !== 'STUDENT') { if (!ids.has(k)) ids.set(k, wordRe(v, 'iu')); }
      else if (/\s/.test(v)) { if (!names.has(k)) names.set(k, { re: wordRe(v, 'iu'), words: [...new Set(k.split(/\s+/).map((w) => w.replace(/[.,]+$/, '')))] }); }
      else if (!parts.has(k)) parts.set(k, wordRe(v, 'giu'));
    }
    idCache = { at: Date.now(), ids: [...ids.values()], names: [...names.values()], parts };
    return idCache;
  }
  // '' or why this text is a student record.
  function namesStudentRecord(t) {
    if (DIU_ID.test(t)) return 'carries a student ID';
    // A guard that cannot list its students (a test double) is asked the old way.
    if (typeof guard.knownIdentifiers !== 'function') return guard.hasStudentIdentifier(t) ? 'names a student' : '';
    const known = identifiers();
    if (known.ids.some((re) => re.test(t))) return 'carries a student ID';
    const at = new Map();                                  // name part -> where it shows
    for (const [k, re] of known.parts) {
      const where = [];
      re.lastIndex = 0;
      for (let m = re.exec(t); m && where.length < 8; m = re.exec(t)) where.push(m.index);
      if (where.length) at.set(k, where);
    }
    for (const n of known.names) {
      if (n.re.test(t)) return 'shows a student\'s full name';
      const mine = n.words.filter((w) => at.has(w));
      if (mine.length >= 2 && sideBySide(mine.map((w) => at.get(w)))) return 'shows a student\'s name';
    }
    if (!at.size) return '';
    if (RECORD_WORDS.test(t)) return 'names a student beside words about marks or attendance';
    if (at.size >= RECORDS_AT && CLASS_WORDS.test(t)) return 'names several students of a class';
    return '';
  }

  // DASH-TOOLS (2026-12-25): does a file's text hold student RECORDS: a roster, a marks sheet, a class list?
  // Such a file is not read out to a cloud model at all (hands/docs.js read_file), because the students on it
  // need not be in the database, so there is nothing to make placeholders from. A document that only mentions a
  // student or two is different: its text travels in a prompt like any other and passes text() above, where
  // the names become placeholders. Throws (code student_shield) when the student list cannot be read, and the
  // caller then refuses the file: fail closed.
  function holdsRecords(fileText) {
    if (!on()) return false;
    const t = String(fileText || '');
    if (looksLikeTable(guard, t) || looksLikeMarksSheet(t)) { log('shield: a file reads like a roster or marks sheet; it stays on this PC'); return true; }
    let r;
    try { r = guard.createRedactor(); r.redact(t.length > RECORDS_SCAN ? t.slice(0, RECORDS_SCAN) : t); }
    catch (e) { log('shield: a file could not be checked for student records'); throw shieldError(UNCHECKED_LINE, e); }
    if (r.size >= RECORDS_AT) { log('shield: a file names ' + r.size + ' students; it stays on this PC'); return true; }
    return false;
  }

  // A question for the web leaves the PC twice (to the model, then on to a search engine), and a search cannot
  // be asked in placeholders. So a question that names a student is not sent at all. Can't check: not sent.
  function webQuestionAllowed(question) {
    if (!on()) return true;
    try { return guard.createRedactor().redact(String(question || '')) === String(question || ''); }
    catch (_) { return false; }
  }

  return { on, text, imageAllowed, holdsRecords, webQuestionAllowed, IMAGE_LINE, UNCHECKED_LINE, WEB_LINE, CODE };
}

// A file whose text names this many different students is a class list, whatever its layout. On a screen the
// same count needs a word that says class beside it (imageAllowed, rule 4).
const RECORDS_AT = 3;
const ID_TTL_MS = 15000;
const DIU_ID = /\b\d{3}-\d{2}-\d{3,5}\b/;
const NAME_GAP = 30;              // characters from one part of a name to another that still read as that name
const wordRe = (v, flags) => new RegExp('(?<![\\p{L}\\p{M}\\p{N}])' + String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{M}\\p{N}])', flags);
// Two different words of one name within a few characters of each other: lists[i] holds where word i shows.
function sideBySide(lists) {
  for (let i = 0; i < lists.length; i++) for (let j = i + 1; j < lists.length; j++)
    for (const a of lists[i]) for (const b of lists[j]) if (Math.abs(a - b) <= NAME_GAP) return true;
  return false;
}
// Words that make a screen one about student records. Narrow on purpose: "results", "course" and "mark as read"
// are on every other page; "roll" alone is in "roll back".
const RECORD_WORDS = /\b(?:marks|marks? ?sheets?|attendance|absent(?:ees?)?|roll\s?(?:no|number|#)|ct\s?-?\d|class\s?tests?|quiz(?:zes)?|mid-?terms?|grade ?(?:s|book|sheets?)|c?gpa|enrol(?:l)?ments?|re-?sit|retake|attainment|tabulation|result ?sheets?)\b|ছাত্র|ছাত্রী|শিক্ষার্থী|নম্বর|উপস্থিতি|রোল|ফলাফল/iu;
const CLASS_WORDS = /\b(?:students?|class ?list|roster|participants|section\s+[a-z0-9]{1,3}|batch\s+\d{1,3})\b/i;
const RECORDS_SCAN = 200000;      // characters of a file looked at for names (a marks sheet is far smaller)
const WEB_LINE = 'That question names a student, so I did not send it to the web.';
// A header row with a name column and at least one marks column is a marks sheet even with no ID column
// (pii-guard's table check wants an ID or roll column). Only delimited rows count: a sentence is not a header.
const MARKS_HEAD = /^(?:ct\s?-?\d*|class\s?tests?|quiz(?:zes)?\s?-?\d*|mid(?:-?term)?|final|marks?|total|grade|c?gpa|attendance|result|score|assignment\s?-?\d*|lab\s?-?\d*|viva|presentation)$/i;
function looksLikeMarksSheet(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 8);
  for (const line of lines) {
    const cells = line.split(/\t|,|;|\|/).map((c) => c.trim().toLowerCase()).filter(Boolean);
    if (cells.length < 2) continue;
    if (cells.some((c) => /^(?:student(?:'s)?\s+)?(?:full\s+)?name$|^নাম$/.test(c)) && cells.some((c) => MARKS_HEAD.test(c))) return true;
  }
  return false;
}

module.exports = { createShield, looksLikeMarksSheet, IMAGE_LINE, UNCHECKED_LINE, WEB_LINE, CODE };
