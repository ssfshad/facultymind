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
function createShield({ guard = piiGuard, enabled = () => true, log = () => {} } = {}) {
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
  function imageAllowed(textWithImage) {
    if (!on()) return true;
    const t = String(textWithImage || '');
    let held;
    try { held = guard.hasStudentIdentifier(t) ? 'names a student' : (looksLikeTable(guard, t) ? 'reads like a student table' : ''); }
    catch (_) { held = 'could not be checked'; }
    if (held) log('shield: a screenshot stays on this PC (its text ' + held + ')');
    return !held;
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

// A file whose text names this many different students is a class list, whatever its layout.
const RECORDS_AT = 3;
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
