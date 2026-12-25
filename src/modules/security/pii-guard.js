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
 *     (decrypted from the local DB at request time), and each part of a
 *     name on its own ("Karim's marks" for Karim Hossain)
 *   - anything shaped like a DIU student ID (e.g. 201-15-1234)
 *   - a capitalised name written right after "student"/"named"/"name:"
 *     (catches students that aren't in the DB yet: "add student Karim Hossain")
 *   - PRIV-PATTERNS (createRedactor({ shapes: true }), which sendCloud uses for every
 *     cloud request): email addresses ([EMAIL_1]), phone numbers, Bangladeshi and
 *     international ([PHONE_1]), and numbers that are clearly roll or registration
 *     numbers ([ROLL_1]). Marks, years, course codes, amounts, times and dates stay.
 * Matching is whole-word and case-insensitive, and works for Bangla script.
 * Each value becomes a placeholder ([STUDENT_1], [SID_1], [ENR_1], ...) and the
 * response is mapped back locally. The mapping lives only for that request.
 *
 * Fail closed: if the student list can't be read or decrypted, knownIdentifiers()
 * throws and the cloud call is blocked (model-router sendCloud).
 *
 * Local-only policy helpers (isStudentDataText, looksLikeStudentTable,
 * isSpreadsheet) decide which requests must never go to a cloud model.
 *
 * Turns that stay on this computer (createTurnRegistry, PRIV-EMAIL-HISTORY): main.js
 * records every chat reply that came out of an email. When such a text comes back as
 * chat history, main marks the entry keepLocal and sendCloud sends a placeholder instead.
 */

const crypto = require('crypto');
const sc = require('./student-crypto');

const STORED_TOKEN = /^(?:Student_)?[SE]\d+$/;     // seed/anon tokens — not identifiers
const DIU_ID       = /\b\d{3}-\d{2}-\d{3,5}\b/g;
// Word characters for boundaries: letters, combining marks (Bangla vowel signs), digits
const WORD_CHAR    = String.raw`[\p{L}\p{M}\p{N}]`;
// Name words: Capitalised then lower-case (so course codes like ICE301/CLO1 aren't names)
const NAME_WORD    = String.raw`\p{Lu}\p{Ll}[\p{L}.'-]*(?![\p{L}\p{N}])`;
// No 'i' flag: with /iu, \p{Lu} would also match lower-case letters
// Same line only ([ \t], not \s): a heading or list item on the next line is not a name
const NAME_AFTER   = new RegExp(String.raw`\b(?:[Ss]tudents?|[Nn]amed|[Cc]alled|[Nn]ame[ \t]*(?::|is))[ \t]+((?:${NAME_WORD})(?:[ \t]+${NAME_WORD}){0,3})`, 'gu');
// Words that follow "student" but are not names
const NOT_NAMES    = new Set(['ID', 'IDs', 'Id', 'List', 'Data', 'Marks', 'Records', 'Record', 'Attendance', 'Name', 'Names', 'Report', 'Reports', 'Performance', 'Results', 'Result', 'Who', 'With', 'In', 'To', 'From', 'The', 'A', 'An', 'All', 'Each', 'Every', 'Of', 'And',
  'Professor', 'Prof', 'Sir', 'Madam', 'Dr', 'Mr', 'Mrs', 'Ms', 'Teacher', 'Lecturer', 'Faculty', 'Course', 'Courses',
  'Section', 'Batch', 'Can', 'Should', 'Must', 'Will', 'Has', 'Have', 'Is', 'Are', 'Was', 'Were']);
// Name parts too common or too short to stand alone as an identifier
const NAME_PART_SKIP = new Set(['md', 'md.', 'mohammad', 'mohammed', 'muhammad', 'mohd', 'mst', 'mst.', 'mosammat', 'most', 'mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'miss', 'dr', 'dr.', 'sk', 'sk.', 'abu', 'al', 'bin', 'binte', 'bint', 'and', 'the']);

let _dbSource = null;

/** Where to read students from (main.js passes () => dbHandle). */
function setDbSource(fn) { _dbSource = fn; }

function currentDb() {
  if (_dbSource) return _dbSource();
  try { return require('../../database/db').getDb(); } catch (_) { return null; }
}

class PiiGuardError extends Error {
  constructor(reason) {
    super(`Cloud AI call blocked: student names could not be checked (${reason}). Nothing was sent. Use the local AI (Ollama), or restore the student data key in Settings.`);
    this.code = 'PII_GUARD_BLOCKED';
  }
}

/**
 * Real identifiers of every student in the local DB: [{ value, kind }].
 * Throws PiiGuardError when the list can't be built completely (no DB,
 * query error, key missing, value that won't decrypt).
 */
function knownIdentifiers(db = currentDb()) {
  if (!db) throw new PiiGuardError('database not available');
  let rows;
  try { rows = db.prepare('SELECT name_enc, student_id_enc, enrollment_no_enc, name_anon, student_id_anon, enrollment_no_anon FROM students').all(); }
  catch (e) { throw new PiiGuardError(`could not read students: ${e.message}`); }
  const UNREADABLE = Symbol('unreadable');
  const out = [];
  const add = (v, kind) => {
    const s = v == null ? '' : String(v).trim();
    if (s.length >= 3 && !STORED_TOKEN.test(s)) out.push({ value: s, kind });
  };
  for (const r of rows) {
    const plain = (c) => {
      const v = r[c];
      if (v && sc.CIPHERTEXT.test(v)) {
        if (!sc.isReady()) throw new PiiGuardError('student data key not loaded');
        const p = sc.reveal(v, UNREADABLE);
        if (p === UNREADABLE) throw new PiiGuardError('a student record could not be decrypted');
        return p;
      }
      return sc.reveal(v, null);
    };
    const name = plain('name_enc');
    add(name, 'STUDENT');
    add(plain('student_id_enc'), 'SID');
    add(plain('enrollment_no_enc'), 'ENR');
    // pre-S1 form path stored real values in the *_anon columns
    add(r.name_anon, 'STUDENT'); add(r.student_id_anon, 'SID'); add(r.enrollment_no_anon, 'ENR');
    // each part of the name on its own: "Karim's marks"
    for (const n of [name, r.name_anon]) {
      if (!n || STORED_TOKEN.test(n)) continue;
      const parts = String(n).split(/\s+/);
      if (parts.length < 2) continue;
      for (const p of parts) {
        const w = p.replace(/[.,]+$/, '');
        if ([...w].length >= 3 && !NAME_PART_SKIP.has(w.toLowerCase())) add(w, 'STUDENT');
      }
    }
  }
  return out;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * A redactor for one request. redact() can be called on several strings; the
 * same value always gets the same placeholder. restore() maps placeholders in
 * the response back to the real values.
 * shapes: email addresses, phone numbers and roll numbers too (PRIV-PATTERNS). sendCloud turns it on for
 * every cloud request; off, the redactor behaves exactly as before (local checks, existing callers).
 */
function createRedactor({ db, identifiers, shapes = false } = {}) {
  const known = identifiers || knownIdentifiers(db);
  const toToken = new Map();          // lower-cased value → placeholder
  const toValue = new Map();          // placeholder → real value
  const counters = { STUDENT: 0, SID: 0, ENR: 0, EMAIL: 0, PHONE: 0, ROLL: 0 };

  const tokenFor = (value, kind) => {
    const key = value.toLowerCase();
    if (!toToken.has(key)) {
      const t = `[${kind}_${++counters[kind]}]`;
      toToken.set(key, t);
      toValue.set(t, value);
    }
    return toToken.get(key);
  };

  // Longest first so "Karim Hossain" wins over "Karim"; duplicates dropped
  const seen = new Set();
  const patterns = [...known].sort((a, b) => b.value.length - a.value.length)
    .filter(({ value }) => !seen.has(value.toLowerCase()) && seen.add(value.toLowerCase()))
    .map(({ value, kind }) => ({ value, kind, re: new RegExp(`(?<!${WORD_CHAR})${escapeRe(value)}(?!${WORD_CHAR})`, 'giu') }));

  function redact(text) {
    if (typeof text !== 'string' || !text) return text;
    let out = text;
    // PRIV-PATTERNS: email addresses come out first, as markers no name pattern can touch (a student's name
    // inside an address does not split it); they get their placeholder at the end
    const emails = [];
    if (shapes) out = out.replace(EMAIL_RE, (m) => emailMarker(emails.push(m) - 1));
    for (const p of patterns) out = out.replace(p.re, () => tokenFor(p.value, p.kind));
    out = out.replace(DIU_ID, m => tokenFor(m, 'SID'));
    out = out.replace(NAME_AFTER, (m, name) => {
      const words = name.split(/[ \t]+/);
      while (words.length && NOT_NAMES.has(words[0])) words.shift();
      if (!words.length) return m;
      const real = words.join(' ');
      return m.slice(0, m.length - name.length) + name.replace(real, () => tokenFor(real, 'STUDENT'));
    });
    if (shapes) out = redactShapes(out, tokenFor, emails);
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

// ─── Local-only policy ────────────────────────────────────────────────────────

const STUDENT_DATA_WORDS = /\b(?:students?|marks?|attendance|absent|present|roll|ct\s?-?\d|class\s?tests?|quiz(?:zes)?|mid-?term|finals?|grades?|c?gpa|results?|enrol(?:l)?(?:ment)?s?|re-?sit|retake)\b/i;
const BANGLA_STUDENT_WORDS = /(?:ছাত্র|ছাত্রী|শিক্ষার্থী|নম্বর|উপস্থিতি|রোল|ফলাফল)/u;

/** Does a chat message deal with student records? (→ classify locally) */
function isStudentDataText(text, { db, identifiers } = {}) {
  const t = String(text || '');
  if (STUDENT_DATA_WORDS.test(t) || BANGLA_STUDENT_WORDS.test(t)) return true;
  DIU_ID.lastIndex = 0;
  if (DIU_ID.test(t)) { DIU_ID.lastIndex = 0; return true; }
  DIU_ID.lastIndex = 0;
  // Mentions a known student by name or ID
  try { const g = createRedactor({ db, identifiers }); g.redact(t); return g.size > 0; }
  catch (_) { return true; }   // can't check → treat as student data (fail closed)
}

// Narrower than isStudentDataText: true only when the text holds a real student identifier
// (a DIU student ID, or a name/ID that is in the student table). Everyday academic words such as
// "marks" or "result" do NOT count. Used where Shad allowed the cloud model for ordinary mail
// (email reply drafts, 2026-12-09); redaction in sendCloud still removes any identifier it knows.
function hasStudentIdentifier(text, { db, identifiers } = {}) {
  const t = String(text || '');
  DIU_ID.lastIndex = 0;
  if (DIU_ID.test(t)) { DIU_ID.lastIndex = 0; return true; }
  DIU_ID.lastIndex = 0;
  try { const g = createRedactor({ db, identifiers }); g.redact(t); return g.size > 0; }
  catch (_) { return true; }   // can't check: fail closed
}

const SPREADSHEET_EXT  =/\.(xlsx?|xlsm|xlsb|ods|csv|tsv)$/i;
const SPREADSHEET_MIME = /spreadsheet|ms-excel|text\/csv|tab-separated|opendocument\.spreadsheet/i;

function isSpreadsheet(mimeType, fileName) {
  return SPREADSHEET_MIME.test(mimeType || '') || SPREADSHEET_EXT.test(fileName || '');
}

// ─── Turns that stay on this computer (PRIV-EMAIL-HISTORY) ────────────────────

const LINE_MIN = 24;   // shorter lines ("No action needed") are too common to mark a turn by themselves
const normText = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const digest = (s) => crypto.createHash('sha256').update(s).digest('base64');

/**
 * What main.js remembers about chat replies that must never reach a cloud model as history.
 * add(text, kind) records a reply; kindOf(text) is that kind for a history entry, or null.
 * Only hashes are kept: of the whole text (whitespace folded) and of each line of 24+ characters,
 * so a copy that was trimmed, re-wrapped or cut short is still recognised. Bounded (oldest dropped).
 */
function createTurnRegistry({ max = 500 } = {}) {
  const whole = new Map();   // hash -> kind
  const lines = new Map();
  const put = (m, h, kind, cap) => { m.delete(h); m.set(h, kind); while (m.size > cap) m.delete(m.keys().next().value); };
  const longLines = (text) => String(text == null ? '' : text).split(/\r?\n/).map(normText).filter(l => l.length >= LINE_MIN);
  function add(text, kind = 'email') {
    const t = normText(text);
    if (!t) return;
    put(whole, digest(t), kind, max);
    for (const l of longLines(text)) put(lines, digest(l), kind, max * 40);
  }
  function kindOf(text) {
    const t = normText(text);
    if (!t) return null;
    const k = whole.get(digest(t));
    if (k) return k;
    for (const l of longLines(text)) { const lk = lines.get(digest(l)); if (lk) return lk; }
    return null;
  }
  return { add, kindOf, get size() { return whole.size; } };
}

/**
 * Tabular text with a name column and an ID/roll column, or many rows that
 * carry student-ID-shaped values → a roster or marks sheet.
 */
function looksLikeStudentTable(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  const cells = (l) => l.split(/\t|,|;|\|/).map(c => c.trim().toLowerCase()).filter(Boolean);
  const header = lines.slice(0, 5).map(cells).find(c => c.length >= 2) || [];
  const hasName = header.some(c => /\bname\b|নাম/.test(c));
  const hasId   = header.some(c => /\b(?:id|roll|reg(?:istration)?|enrol(?:l)?ment|student\s*no)\b|আইডি|রোল/.test(c));
  if (hasName && hasId) return true;
  const idRows = lines.filter(l => /\b\d{3}-\d{2}-\d{3,5}\b/.test(l)).length;
  return idRows >= 3;
}

// ─── Pictures (PRIV-IMAGE) ────────────────────────────────────────────────────
// A picture goes to a cloud model only after the teacher said yes to that picture (main.js asks). main.js puts
// a function under this symbol in the send options: (pictureKey, provider) -> true when the teacher said yes.
// A renderer cannot set it: a symbol does not survive IPC. Without it, sendCloud sends no picture.
const IMAGE_CONSENT = Symbol('pii-guard.imageConsent');
/** A short fingerprint of a picture (its base64 data), the same for every copy of it. */
function imageKey(dataUrl) {
  const s = String(dataUrl || '');
  return digest(s.slice(s.indexOf(',') + 1));
}

// ─── Shapes: email addresses, phone numbers, roll numbers (PRIV-PATTERNS) ─────
// Replaced in everything sent to a cloud model, whoever the person is: the text may be about a student who is
// not in the student table yet. Ordinary numbers stay: marks, years, course codes, amounts, times, dates, rooms.
const DIG = '[0-9০-৯]';   // ASCII and Bangla digits
const SEP = '[ .\\-]?';   // one optional separator inside a phone number
const digitCount = (s) => (String(s).match(/[0-9০-৯]/g) || []).length;
const toAscii = (s) => s.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - 0x09E6));
const DATE_LIKE = /^\d{1,4}[.\-/]\d{1,2}[.\-/]\d{1,4}$/;

const EMAIL_RE = /(?<![\p{L}\p{N}._%+-])[A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}(?![\p{L}\p{N}@])/gu;
// Bangladeshi mobile: 01[3-9] and 8 digits, in its usual spellings, with or without +88 / 0088 / 88
const BD_MOBILE = new RegExp(String.raw`(?<![\p{L}\p{N}+])(?:(?:\+|00)?(?:88|৮৮)${SEP}[0০]?${SEP}|[0০])[1১][3-9৩-৯](?:${SEP}${DIG}){8}(?![\p{N}])`, 'gu');
// International: a + country code, then groups (8 to 15 digits in all, checked when replacing)
const INTL_PHONE = new RegExp(String.raw`(?<![\p{L}\p{N}])\+${DIG}{1,3}(?:[ .\-]?(?:\(${DIG}{1,4}\)|${DIG}{1,4})){2,6}(?![\p{N}])`, 'gu');
// North American spelling without a country code: (415) 555-2671, 415-555-2671
const NANP_PHONE = /(?<![\p{L}\p{N}])(?:\([2-9]\d{2}\)[ .\-]?|[2-9]\d{2}[ .\-])\d{3}[ .\-]\d{4}(?![\p{N}])/gu;
// Any number after a phone word: "phone: 9123456", "Tel 02-9123456", "call me at ..."
const PHONE_KEY = new RegExp(String.raw`(\b(?:phone|mobile|mob|cell|cellphone|tel|telephone|contact(?:[ \t]+(?:no|number))?|whats[ \t]?app|call[ \t]+me[ \t]+(?:at|on))\b|ফোন|মোবাইল)`
  + String.raw`(\.?[ \t]*(?:no\.?|number|num|#)?[ \t]*[:#.-]?[ \t]*)(\+?\(?${DIG}[0-9০-৯ \-().]{5,20}${DIG}\)?)`, 'giu');
// Clearly a roll or registration number: a number after "roll", "reg(istration) no", "enrolment no", "student ID/no"
// (3+ digits, dashes or slashes allowed: "Roll: 101", "Reg. No 2019-1-60-001"; after a bare "registration" or
// "enrolment", 6+ digits, since "enrolment 120" is a head count), or 10-20 digits standing alone
// ("0242310005101234"). Not: a phone number, an amount ("Tk 1500000000"), an ISBN, a decimal, a date.
const ROLL_KEY = new RegExp(String.raw`(\b(?:roll|reg(?:istration)?|enrol(?:l)?ment|student[ \t]*(?:id|no|number)|matric(?:ulation)?)\b|রোল|রেজিস্ট্রেশন|রেজি)`
  + String.raw`(\.?[ \t]*(no\.?|number|num|#|id)?[ \t]*[:#.-]?[ \t]*)`
  + String.raw`([A-Za-z]{0,4}[-/]?${DIG}[0-9০-৯/-]{1,24}${DIG}(?![\p{L}\p{N}])|${DIG}{3,}(?![\p{L}\p{N}]))`, 'giu');
const ROLL_LONG = new RegExp(String.raw`(?<![\p{L}\p{N}.,/+-])${DIG}{10,20}(?![\p{L}\p{N}]|[.,/-]${DIG})`, 'gu');
const MONEY_BEFORE = /(?:tk|bdt|taka|usd|inr|rs|eur|gbp|[$৳€£₹]|isbn(?:-1[03])?)\.?[ \t:]*$/i;
const BD_MOBILE_DIGITS = /^(?:0088|88)?0?1[3-9]\d{8}$/;

/** A number after a roll / registration word that really is one. */
function isRollValue(key, noTok, value) {
  const n = digitCount(value);
  if (n < 3 || DATE_LIKE.test(toAscii(value))) return false;
  return !(/^(?:registration|enrol)/i.test(key) && !noTok) || n >= 6;
}

/** A context-free long number that is not an amount, an ISBN or a Bangladeshi mobile number. */
function isLongRoll(match, offset, text) {
  if (BD_MOBILE_DIGITS.test(toAscii(match))) return false;
  return !MONEY_BEFORE.test(text.slice(Math.max(0, offset - 12), offset));
}

/** Does the text hold a roll or registration number? */
function hasRollNumber(text) {
  const t = String(text || '');
  for (const m of t.matchAll(ROLL_KEY)) if (isRollValue(m[1], m[3], m[4])) return true;
  for (const m of t.matchAll(ROLL_LONG)) if (isLongRoll(m[0], m.index, t)) return true;
  return false;
}

// Email addresses wait in the text as markers made of private-use characters (no letter, digit or mark, so no
// name or ID pattern can match inside one) until the other patterns have run.
const MARK_OPEN = String.fromCharCode(0xE000), MARK_CLOSE = String.fromCharCode(0xE001), MARK_DIGIT0 = 0xE010;
const EMAIL_MARK = new RegExp(`${MARK_OPEN}([${String.fromCharCode(MARK_DIGIT0)}-${String.fromCharCode(MARK_DIGIT0 + 9)}]+)${MARK_CLOSE}`, 'gu');
const emailMarker = (i) => MARK_OPEN + [...String(i)].map(d => String.fromCharCode(MARK_DIGIT0 + Number(d))).join('') + MARK_CLOSE;
const markerIndex = (code) => Number([...code].map(c => c.charCodeAt(0) - MARK_DIGIT0).join(''));

/** Phones, then roll numbers, then the held email addresses, as placeholders (tokenFor from the redactor). */
function redactShapes(text, tokenFor, emails) {
  let out = text.replace(BD_MOBILE, m => tokenFor(m, 'PHONE'));
  out = out.replace(INTL_PHONE, (m) => { const n = digitCount(m); return n >= 8 && n <= 15 ? tokenFor(m, 'PHONE') : m; });
  out = out.replace(PHONE_KEY, (m, key, gap, value) => (digitCount(value) >= 7 && !DATE_LIKE.test(toAscii(value).trim()) ? key + gap + tokenFor(value, 'PHONE') : m));
  out = out.replace(NANP_PHONE, m => tokenFor(m, 'PHONE'));
  out = out.replace(ROLL_KEY, (m, key, gap, noTok, value) => (isRollValue(key, noTok, value) ? key + gap + tokenFor(value, 'ROLL') : m));
  out = out.replace(ROLL_LONG, (m, offset, str) => (isLongRoll(m, offset, str) ? tokenFor(m, 'ROLL') : m));
  return out.replace(EMAIL_MARK, (m, code) => { const v = emails[markerIndex(code)]; return v ? tokenFor(v, 'EMAIL') : m; });
}

// ─── Student files in a chat turn (PRIV-ATTACH) ───────────────────────────────

// The floating chat sends a text/CSV/PDF attachment as this message (floating-chat.js)
const ATTACHED = /^I've attached a file: "([^\r\n]{0,260}?)"\r?\n\r?\nContent:\r?\n/;

/**
 * Must this chat turn stay on the local model? True when it carries a file (the floating chat's attachment
 * message, or meta = { name, mime } from the renderer) that is a spreadsheet or CSV, or whose text looks like a
 * student table or holds a student identifier (DIU ID, a name/ID in the student table, a roll number); and for
 * any turn whose text is a pasted roster or marks table.
 */
function isStudentFileTurn(message, meta) {
  const text = String(message || '');
  if (looksLikeStudentTable(text)) return true;
  const m = ATTACHED.exec(text);
  const name = String((meta && meta.name) || (m && m[1]) || '');
  const mime = String((meta && meta.mime) || '');
  if (!m && !name && !mime) return false;
  return isSpreadsheet(mime, name) || hasStudentIdentifier(text) || hasRollNumber(text);
}

module.exports = {
  setDbSource, knownIdentifiers, createRedactor, PiiGuardError,
  isStudentDataText, hasStudentIdentifier, looksLikeStudentTable, isSpreadsheet,
  createTurnRegistry, hasRollNumber, isStudentFileTurn, IMAGE_CONSENT, imageKey,
};
