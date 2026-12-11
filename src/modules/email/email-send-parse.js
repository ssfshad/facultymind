'use strict';
/**
 * email-send-parse.js (EMAIL-SEND, live 2026-12-11) — read "send an email to X saying Y" by rules.
 *
 * Pure: no database, no model, nothing leaves the laptop. The chat (typed or DASH voice) hands the
 * sentence here; the draft, the typed-address follow-up and the Send button live in email-draft.js.
 *
 *   parseSendRequest('send an email to rahim@diu.edu.bd saying the Sunday class is cancelled')
 *     -> { toAddress: 'rahim@diu.edu.bd', toName: null, saying: 'the Sunday class is cancelled', subject: null }
 *   parseSendRequest('email the dean about the lab budget')
 *     -> { toAddress: null, toName: 'the dean', saying: 'the lab budget', subject: null }
 *   addressIn('rahim at gmail dot com')  -> 'rahim@gmail.com'   (a spoken address)
 */

const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/i;

/** The email address written (or said: "rahim at gmail dot com") in the text, or null. */
function addressIn(text) {
  const s = String(text || '').trim();
  const m = ADDRESS.exec(s);
  if (m) return m[0].replace(/[.,;:]+$/, '').toLowerCase();
  // spoken: words " at " and " dot " between address parts, "underscore" / "dash" inside names
  const spoken = s.toLowerCase()
    .replace(/\s+underscore\s+/g, '_').replace(/\s+(?:dash|hyphen)\s+/g, '-')
    .replace(/\s+at\s+(?:the\s+rate\s+)?/g, '@').replace(/\s*\bdot\b\s*/g, '.').replace(/\s+/g, '');
  const sm = ADDRESS.exec(spoken);
  return sm ? sm[0] : null;
}

const SAY = '(?:saying|that says|to say|and say|and tell (?:him|her|them)|telling (?:him|her|them)|tell (?:him|her|them)|about|regarding|asking(?: (?:him|her|them))?|to ask(?: (?:him|her|them))?|that)';
const MAIL = '(?:e-?mail|mail|message|note)';
const ART = '(?:an?\\s+|the\\s+)?(?:quick\\s+|short\\s+|new\\s+|formal\\s+)?';
const LEAD = '^(?:(?:hey|ok|okay|hi|dash|please|kindly|can you|could you|would you|will you|just|now)[\\s,]+)*';

const SHAPES = [
  // "send an email to X [saying Y]", "send a message to X about Y"
  new RegExp(LEAD + '(?:send|shoot|fire off|write and send|draft and send|compose and send)\\s+' + ART + MAIL + '\\s+(?:out\\s+)?to\\s+(.+?)(?:\\s+' + SAY + '\\s*:?\\s*(.+))?$', 'i'),
  // "send X an email [saying Y]"
  new RegExp(LEAD + '(?:send|shoot)\\s+(.+?)\\s+' + ART + MAIL + '(?:\\s+' + SAY + '\\s*:?\\s*(.+))?$', 'i'),
  // "email X saying Y", "mail the registrar about Y"
  new RegExp(LEAD + '(?:e-?mail|mail|message)\\s+(.+?)\\s+' + SAY + '\\s*:?\\s*(.+)$', 'i'),
];

const TITLE = /^(?:the\s+|my\s+)?(?:dr\.?|prof\.?|professor|mr\.?|mrs\.?|ms\.?|sir|madam)\s+/i;
const NOT_A_PERSON = /^(?:it|this|that|them|him|her|me|myself|everyone|all|the class|the students|students)$/i;

/** Pull "with subject X" / "subject: X" out of the body words. -> { saying, subject } */
function splitSubject(saying) {
  const s = String(saying || '').trim();
  const m = /^(.*?)[,;.]?\s*\b(?:with (?:the )?subject(?: line)?|subject(?: line)?)\s*(?:is|:|-|as)?\s*["“]?([^"”]{2,120})["”]?\s*\.?$/i.exec(s);
  if (m && m[1].trim()) return { saying: m[1].trim(), subject: m[2].trim() };
  const lead = /^(?:with (?:the )?subject(?: line)?|subject(?: line)?)\s*(?:is|:|-|as)?\s*["“]?([^"”,]{2,120})["”]?\s*[,;:]\s*(.+)$/i.exec(s);
  if (lead) return { saying: lead[2].trim(), subject: lead[1].trim() };
  return { saying: s, subject: null };
}

/**
 * Read a send request. -> { toAddress, toName, saying, subject } or null when the sentence is not one.
 * The recipient is an address when one is written or said; otherwise the words after "to" (a name the
 * caller looks up, or asks the person to type an address for).
 */
function parseSendRequest(text) {
  const s = String(text || '').trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (!s || /\b(reply|respond|forward|resend)\b/i.test(s)) return null;
  for (const re of SHAPES) {
    const m = re.exec(s);
    if (!m) continue;
    let who = m[1].trim().replace(/[,;:]+$/, '');
    const body = (m[2] || '').trim();
    // QA: "email from the dean about the budget" (a search), "send me the latest email", "send the marks sheet by email"
    if (!who || NOT_A_PERSON.test(who) || /^(?:from\b|me\b|us\b|an?$|the$)|\b(?:by|as|via|my|sheet|report|filter|summary)$/i.test(who)) return null;
    const toAddress = addressIn(who);
    let toName = null;
    if (!toAddress) {
      toName = who.replace(TITLE, (t) => t).replace(/[^\p{L}\p{N}\s.'@-]/gu, '').trim();
      if (!toName || toName.split(/\s+/).length > 5) return null;   // "send an email to whoever is on duty this week" is not a recipient
    } else {
      // "Rahim <rahim@x>" / "rahim rahim@x": keep a display name when one is written beside the address
      const name = who.replace(ADDRESS, '').replace(/[<>()]/g, '').trim();
      if (name && !/\b(at|dot)\b/i.test(name)) toName = name;
    }
    const { saying, subject } = splitSubject(body);
    return { toAddress, toName, saying: saying || '', subject };
  }
  return null;
}

/** A short subject line from what the teacher wants to say ("the Sunday class is cancelled" -> "Sunday class cancelled"). */
function subjectFrom(saying, fallback = 'Message from your teacher') {
  const s0 = String(saying || '').replace(/^(?:that|please|kindly)\s+/i, '').split(/[.!?;:\n,]/)[0].trim();
  let s = s0;
  if (!s) return fallback;
  const words = s.split(/\s+/);
  s = words.slice(0, 8).join(' ') + (words.length > 8 ? '…' : '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = { parseSendRequest, addressIn, subjectFrom, splitSubject, ADDRESS };
