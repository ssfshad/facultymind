/**
 * pii-guard.js — keep student identifiers out of cloud AI requests (BUG-S2)
 *
 * model-router.js runs every cloud-bound request (Claude, GPT-4o, Gemini,
 * OpenRouter) through a redactor; local Ollama calls are not redacted. The
 * decision is made per call, from the provider that call actually uses.
 *
 * What gets replaced, in every text the request carries (system prompt,
 * history, current message):
 *   - every known student's real name, student ID and enrollment number
 *     (decrypted from the local DB at request time)
 *   - anything shaped like a DIU student ID (e.g. 201-15-1234)
 *   - a capitalised name written right after "student"/"named"/"name:"
 *     (catches students that aren't in the DB yet: "add student Karim Hossain")
 * Each value becomes a placeholder ([STUDENT_1], [SID_1], [ENR_1]) and the
 * response is mapped back locally. The mapping lives only for that request.
 */

const sc = require('./student-crypto');

const STORED_TOKEN = /^(?:Student_)?[SE]\d+$/;     // seed/anon tokens — not identifiers
const DIU_ID       = /\b\d{3}-\d{2}-\d{3,5}\b/g;
// Name words: Capitalised then lower-case (so course codes like ICE301/CLO1 aren't names)
const NAME_WORD    = String.raw`\p{Lu}\p{Ll}[\p{L}.'-]*(?![\p{L}\p{N}])`;
// No 'i' flag: with /iu, \p{Lu} would also match lower-case letters
const NAME_AFTER   = new RegExp(String.raw`\b(?:[Ss]tudents?|[Nn]amed|[Cc]alled|[Nn]ame\s*(?::|is))\s+((?:${NAME_WORD})(?:\s+${NAME_WORD}){0,3})`, 'gu');
// Words that follow "student" but are not names
const NOT_NAMES    = new Set(['ID', 'IDs', 'Id', 'List', 'Data', 'Marks', 'Records', 'Record', 'Attendance', 'Name', 'Names', 'Report', 'Reports', 'Performance', 'Results', 'Result', 'Who', 'With', 'In', 'To', 'From', 'The', 'A', 'An', 'All', 'Each', 'Every', 'Of', 'And']);

let _dbSource = null;

/** Where to read students from (main.js passes () => dbHandle). */
function setDbSource(fn) { _dbSource = fn; }

function currentDb() {
  if (_dbSource) return _dbSource();
  try { return require('../../database/db').getDb(); } catch (_) { return null; }
}

/** Real identifiers of every student in the local DB: [{ value, kind }]. */
function knownIdentifiers(db = currentDb()) {
  if (!db) return [];
  let rows;
  try { rows = db.prepare('SELECT name_enc, student_id_enc, enrollment_no_enc, name_anon, student_id_anon, enrollment_no_anon FROM students').all(); }
  catch (_) { return []; }
  const out = [];
  for (const r of rows) {
    const vals = [
      [sc.reveal(r.name_enc, null), 'STUDENT'],
      [sc.reveal(r.student_id_enc, null), 'SID'],
      [sc.reveal(r.enrollment_no_enc, null), 'ENR'],
      // pre-S1 form path stored real values in the *_anon columns
      [r.name_anon, 'STUDENT'], [r.student_id_anon, 'SID'], [r.enrollment_no_anon, 'ENR'],
    ];
    for (const [v, kind] of vals) {
      const s = v == null ? '' : String(v).trim();
      if (s.length >= 3 && !STORED_TOKEN.test(s)) out.push({ value: s, kind });
    }
  }
  return out;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * A redactor for one request. redact() can be called on several strings; the
 * same value always gets the same placeholder. restore() maps placeholders in
 * the response back to the real values.
 */
function createRedactor({ db, identifiers } = {}) {
  const known = identifiers || knownIdentifiers(db);
  const toToken = new Map();          // lower-cased value → placeholder
  const toValue = new Map();          // placeholder → real value
  const counters = { STUDENT: 0, SID: 0, ENR: 0 };

  const tokenFor = (value, kind) => {
    const key = value.toLowerCase();
    if (!toToken.has(key)) {
      const t = `[${kind}_${++counters[kind]}]`;
      toToken.set(key, t);
      toValue.set(t, value);
    }
    return toToken.get(key);
  };

  // Longest first so "Karim Hossain" wins over "Karim"
  const patterns = [...known].sort((a, b) => b.value.length - a.value.length)
    .map(({ value, kind }) => ({ value, kind, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(value)}(?![\\p{L}\\p{N}])`, 'giu') }));

  function redact(text) {
    if (typeof text !== 'string' || !text) return text;
    let out = text;
    for (const p of patterns) out = out.replace(p.re, () => tokenFor(p.value, p.kind));
    out = out.replace(DIU_ID, m => tokenFor(m, 'SID'));
    out = out.replace(NAME_AFTER, (m, name) => {
      const words = name.split(/\s+/);
      while (words.length && NOT_NAMES.has(words[0])) words.shift();
      if (!words.length) return m;
      const real = words.join(' ');
      return m.slice(0, m.length - name.length) + name.replace(real, () => tokenFor(real, 'STUDENT'));
    });
    return out;
  }

  function restore(text) {
    if (typeof text !== 'string' || !toValue.size) return text;
    let out = text;
    for (const [t, v] of toValue) out = out.split(t).join(v);
    return out;
  }

  return { redact, restore, get size() { return toValue.size; } };
}

module.exports = { setDbSource, knownIdentifiers, createRedactor };
