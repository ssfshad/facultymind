'use strict';
/**
 * email-send-parse.js (EMAIL-SEND, live 2026-12-11; EMAIL-P4 2026-12-25) — read the sentences that
 * start an email, by rules:
 *   - a new email:  "send / draft / write / compose an email to X saying Y", "email X about Y",
 *                   "write X an email about Y", "rahim ke ekta mail likho je …"
 *   - a reply:      "reply to X saying Y", "draft a reply to X about Y",
 *                   "draft a reply to the last email from X", "reply to X's email"
 *
 * Pure: no database, no model, nothing leaves the laptop. The chat (typed or DASH voice) hands the
 * sentence here; the draft, the typed-address follow-up and the Send button live in email-draft.js.
 * Names keep their Bangla vowel signs (\p{M}): "রহিম" stays "রহিম" (D16).
 *
 *   parseSendRequest('send an email to rahim@diu.edu.bd saying the Sunday class is cancelled')
 *     -> { toAddress: 'rahim@diu.edu.bd', toName: null, saying: 'the Sunday class is cancelled', subject: null }
 *   parseSendRequest('draft an email to the dean about the lab budget')
 *     -> { toAddress: null, toName: 'the dean', saying: 'the lab budget', subject: null }
 *   parseReplyRequest('reply to the registrar saying yes')
 *     -> { name: 'the registrar', saying: 'yes', topic: null }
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

// What the email says, after the recipient. The word itself is captured: "asking for X" keeps "asking".
const SAY = '(saying|that says|to say|and say|and tell (?:him|her|them)|telling (?:him|her|them)|tell (?:him|her|them)|about|regarding|concerning|asking(?: (?:him|her|them))?|to ask(?: (?:him|her|them))?|requesting|that)';
const MAIL = '(?:e-?mail|mail|message|note)';
const ART = '(?:an?\\s+|the\\s+)?(?:quick\\s+|short\\s+|new\\s+|formal\\s+|polite\\s+)?';
const LEAD = '^(?:(?:hey|ok|okay|hi|dash|please|kindly|can you|could you|would you|will you|just|now)[\\s,]+)*';
const SEND_VERB = '(?:send|shoot|fire off|write and send|draft and send|compose and send)';
// EMAIL-P4: drafting verbs start the same draft card ("draft an email to the dean about …").
// "write a note to …" is left out: a note is the Vault's.
const DRAFT_VERB = '(?:draft|write|compose|prepare|type up|write up)';

const SHAPES = [
  // "send an email to X [saying Y]", "draft an email to X about Y", "compose a mail to X asking for Y"
  new RegExp(LEAD + '(?:' + SEND_VERB + '\\s+' + ART + MAIL + '|' + DRAFT_VERB + '\\s+' + ART + '(?:e-?mail|mail|message))\\s+(?:out\\s+)?to\\s+(.+?)(?:\\s+' + SAY + '\\s*:?\\s*(.+))?$', 'i'),
  // "send X an email [saying Y]", "write Rahim an email about Y"
  new RegExp(LEAD + '(?:send|shoot|drop|write)\\s+(.+?)\\s+' + ART + '(?:e-?mail|mail|message|note)(?:\\s+' + SAY + '\\s*:?\\s*(.+))?$', 'i'),
  // "email X saying Y", "mail the registrar about Y"
  new RegExp(LEAD + '(?:e-?mail|mail|message)\\s+(.+?)\\s+' + SAY + '\\s*:?\\s*(.+)$', 'i'),
  // Banglish: "rahim ke ekta mail likho je kal class nei"
  new RegExp(LEAD + '(.+?)\\s+ke\\s+(?:ekta\\s+|akta\\s+)?(?:e-?mail|mail)\\s+(?:likho|lekho|likhe dao|pathao|pathiye dao|koro|kore dao|send koro|draft koro)(?:\\s+(je|bolo je|bolo|ar bolo)\\s+(.+))?$', 'i'),
];

const TITLE = /^(?:the\s+|my\s+)?(?:dr\.?|prof\.?|professor|mr\.?|mrs\.?|ms\.?|sir|madam)\s+/i;
const NOT_A_PERSON = /^(?:it|this|that|them|him|her|me|myself|yourself|everyone|everybody|all|all of them|the class|the whole class|my class|the students|my students|all students|all the students|students)$/i;
// Another messaging app is not email: "write a message to Rahim on WhatsApp" is DASH's (or nobody's).
const OTHER_CHANNEL = /\b(?:on|in|via|through|using|over|by)\s+(?:whatsapp|messenger|telegram|facebook|slack|teams|signal|viber|imo|sms|text message)\b/i;

/** Pull "with subject X" / "subject: X" out of the body words. -> { saying, subject } */
function splitSubject(saying) {
  const s = String(saying || '').trim();
  const m = /^(.*?)[,;.]?\s*\b(?:with (?:the )?subject(?: line)?|subject(?: line)?)\s*(?:is|:|-|as)?\s*["“]?([^"”]{2,120})["”]?\s*\.?$/i.exec(s);
  if (m && m[1].trim()) return { saying: m[1].trim(), subject: m[2].trim() };
  const lead = /^(?:with (?:the )?subject(?: line)?|subject(?: line)?)\s*(?:is|:|-|as)?\s*["“]?([^"”,]{2,120})["”]?\s*[,;:]\s*(.+)$/i.exec(s);
  if (lead) return { saying: lead[2].trim(), subject: lead[1].trim() };
  return { saying: s, subject: null };
}

/** "asking for the transcript" keeps its verb; "about the lab budget" is the topic itself. */
function sayingFrom(sep, body) {
  const b = String(body || '').trim().replace(/[\s,]*(?:please|for me)[.!]*$/i, '').trim();
  if (!b) return '';
  const s = String(sep || '').toLowerCase();
  if (/^(?:asking|to ask|requesting)\b/.test(s)) return `${s.replace(/^to /, '')} ${b}`;
  return b;
}

/** Name characters only (letters with their Bangla vowel signs, digits, . ' @ -). */
function cleanName(s) {
  return String(s || '').replace(/[^\p{L}\p{M}\p{N}\s.'@-]/gu, '').replace(/\s+/g, ' ').trim();
}

/**
 * Read a new-email request. -> { toAddress, toName, saying, subject } or null when the sentence is not one.
 * The recipient is an address when one is written or said; otherwise the words after "to" (a name the
 * caller looks up, or asks the person to type an address for).
 */
function parseSendRequest(text) {
  const s = String(text || '').trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (!s || /\b(reply|respond|forward|resend)\b/i.test(s) || OTHER_CHANNEL.test(s)) return null;
  for (let k = 0; k < SHAPES.length; k++) {
    const m = SHAPES[k].exec(s);
    if (!m) continue;
    let who = m[1].trim().replace(/[,;:]+$/, '');
    // QA: "email from the dean about the budget" (a search), "send me the latest email", "send the marks sheet by email"
    if (!who || NOT_A_PERSON.test(who) || /^(?:from\b|me\b|us\b|an?$|the$)|\b(?:by|as|via|my|sheet|report|filter|summary)$/i.test(who)) return null;
    // "write the summary in an email": shape 2 takes only a short name with no preposition in it
    if (k === 1 && (who.split(/\s+/).length > 3 || /\b(?:in|into|on|for|about|with|from|of|to)\b/i.test(who))) return null;
    const toAddress = addressIn(who);
    let toName = null;
    if (!toAddress) {
      toName = cleanName(who);
      if (!toName || toName.split(/\s+/).length > 5) return null;   // "send an email to whoever is on duty this week" is not a recipient
    } else {
      // "Rahim <rahim@x>" / "rahim rahim@x": keep a display name when one is written beside the address
      const name = who.replace(ADDRESS, '').replace(/[<>()"]/g, '').trim();
      if (name && !/\b(at|dot)\b/i.test(name)) toName = name;
    }
    const { saying, subject } = splitSubject(sayingFrom(m[2], m[3]));
    return { toAddress, toName, saying: saying || '', subject };
  }
  return null;
}

// ── replies to a person (EMAIL-P4) ──────────────────────────────────────────

const REPLY_LEAD = LEAD + '(?:(?:draft|write|compose|prepare|send|type up)\\s+(?:a\\s+|an\\s+|the\\s+|my\\s+)?(?:quick\\s+|short\\s+|polite\\s+|formal\\s+)?(?:reply|response|answer)\\s+(?:back\\s+)?to|(?:reply|respond|answer|write back)(?:\\s+back)?\\s+to)\\s+';
const SAY_REPLY = '(saying|and say|to say|and tell (?:him|her|them)|telling (?:him|her|them)|tell (?:him|her|them)|that says|with|about|regarding|concerning|that)';
const REPLY_SHAPES = [
  // "reply to the (last) email from X [saying Y]"
  ['from', new RegExp(REPLY_LEAD + '(?:the\\s+|that\\s+)?(?:(?:last|latest|new|newest|recent|most recent)\\s+)?(?:e-?mail|mail|message)\\s+from\\s+(.+?)(?:\\s+' + SAY_REPLY + '\\s*:?\\s*(.+))?$', 'iu')],
  // "reply to X's email [saying Y]", "reply to rahim email"
  ['possessive', new RegExp(REPLY_LEAD + "(.+?)(?:'s|’s|s')?\\s+(?:(?:last|latest|new|recent)\\s+)?(?:e-?mail|mail|message)s?(?:\\s+" + SAY_REPLY + '\\s*:?\\s*(.+))?$', 'iu')],
  // "reply to X [saying Y]"
  ['name', new RegExp(REPLY_LEAD + '(.+?)(?:\\s+' + SAY_REPLY + '\\s*:?\\s*(.+))?$', 'iu')],
];
// Not a person: pronouns, "the last one", "number 2", the email itself, everyone
const NOT_A_TARGET = /^(?:it|this|that|them|him|her|me|us|all|everyone|everybody|the|a|an|my|your|our|his|their|this one|that one|the same|(?:the |this |that |my )?(?:(?:last|latest|new|newest|recent|first|second|third|fourth|fifth|same|most recent|previous|above|\d{1,2}(?:st|nd|rd|th))\s+)*(?:one|e-?mails?|mails?|messages?|thread|conversation)|(?:the )?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\d{1,2}(?:st|nd|rd|th))(?: one)?|number \S+|no\.? ?\d+|#\d+)$/iu;

/**
 * Read a reply to a named person. -> { name, saying, topic, shape } or null (no person named: "reply to it").
 *   name   the words naming the sender ("the registrar", "Dr. Karim", "রহিম", or an address)
 *   saying what the teacher wants to say ("" when not given; "about X" is kept for the writer)
 *   topic  the X of "about X" (helps choose which of the person's emails), or null
 *   shape  'from' ("the email from X"), 'possessive' ("X's email") or 'name' ("reply to X …")
 */
function parseReplyRequest(text) {
  const s = String(text || '').trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (!s || s.length > 300 || OTHER_CHANNEL.test(s)) return null;
  for (const [shape, re] of REPLY_SHAPES) {
    const m = re.exec(s);
    if (!m) continue;
    const who = cleanName(m[1].replace(/[,;:]+$/, ''));
    if (!who || NOT_A_TARGET.test(who) || /\b(?:e-?mails?|mails?|messages?)\b/i.test(who)) continue;
    if (who.split(/\s+/).length > 5 || !/[\p{L}]/u.test(who)) continue;
    // "reply to Rahim saying check your email": the words before that last "email" are not a name
    if (shape !== 'name' && /\b(?:saying|say|tell|telling|that|with|about|regarding|concerning)\b/i.test(who)) continue;
    const sep = String(m[2] || '').toLowerCase();
    const body = String(m[3] || '').trim().replace(/[\s,]*(?:please|for me)[.!]*$/i, '').trim();
    const isTopic = /^(?:about|regarding|concerning)$/.test(sep);
    return { name: who, saying: body ? (isTopic ? `${sep} ${body}` : body) : '', topic: isTopic && body ? body : null, shape };
  }
  return null;
}

// Things one answers that are not a sender: "respond to the student's question about CLO2" stays chat.
const THING = /\b(?:questions?|comments?|feedback|points?|posts?|reviews?|quer(?:y|ies)|arguments?|requests?|letters?|notices?|texts?|threads?|discussions?|chats?|forums?|surveys?|polls?|forms?|assignments?|quiz(?:zes)?|exams?|papers?|complaints?|concerns?|issues?|problems?|invitations?|invites?|offers?|proposals?|applications?|reports?|statements?|prompts?|tickets?|cases?|situation|criticism|tweets?|calls?)\b/iu;

/**
 * For the intent rule: is this clearly a reply to a PERSON's email? The handlers read more freely
 * (parseReplyRequest); routing is stricter, because an EMAIL_REPLY is taken even mid-conversation.
 */
function isReplyToPerson(text) {
  const r = parseReplyRequest(text);
  if (!r) return false;
  if (r.shape !== 'name') return true;
  if (/['’]s(?![\p{L}\p{M}])|s['’](?![\p{L}\p{M}])/u.test(r.name) || THING.test(r.name)) return false;
  return r.name.split(/\s+/).length <= 4;
}

/** The topic of a draft with no recipient: "draft an email about the exam routine" -> "the exam routine". */
function topicOf(text) {
  const m = /\b(?:about|regarding|concerning|saying|that says)\s+(.+)$/i.exec(String(text || '').trim().replace(/[.!?]+$/, ''));
  return m ? m[1].trim().replace(/[\s,]*(?:please|for me)$/i, '').trim() : '';
}

// ── address lists (EMAIL-P5, audit D6) ──────────────────────────────────────

const ADDR_ONLY = /^[^\s@<>(),;:"[\]\\]+@[\w-]+(?:\.[\w-]+)+$/;

/** RFC 2047 encoded words in a display name ("=?UTF-8?B?…?=", "=?ISO-8859-1?Q?…?=") -> text. */
function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (m, cs, enc, data) => {
    try {
      const buf = /b/i.test(enc) ? Buffer.from(data, 'base64')
        : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (x, hx) => String.fromCharCode(parseInt(hx, 16))), 'latin1');
      return /^utf-?8$/i.test(cs.split('*')[0]) ? buf.toString('utf8') : buf.toString('latin1');
    } catch (_) { return m; }
  });
}

/**
 * An RFC 5322 address list (a To, Cc or Reply-To value) -> [{ name, address }]: addresses lower-cased,
 * duplicates and anything that is not an address dropped. A quoted name may hold commas
 * ("Uddin, Rahim" <r@x>), a comment names a bare address (r@x (Rahim)), a group ("Exam team: a@x, b@y;")
 * gives its members, and encoded-word names are decoded.
 */
function parseAddressList(header) {
  const s = String(header || '').replace(/\r?\n[ \t]+/g, ' ');
  const parts = [];
  let cur = '', quoted = false, angle = 0, paren = 0, esc = false;
  for (const ch of s) {
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\' && (quoted || paren)) { cur += ch; esc = true; continue; }
    if (quoted) { if (ch === '"') quoted = false; cur += ch; continue; }
    if (ch === '"' && !paren) { quoted = true; cur += ch; continue; }
    if (ch === '(') paren++;
    else if (ch === ')' && paren) paren--;
    else if (!paren && ch === '<') angle++;
    else if (!paren && ch === '>' && angle) angle--;
    if (!angle && !paren && (ch === ',' || ch === ';')) { parts.push(cur); cur = ''; continue; }
    if (!angle && !paren && ch === ':') { cur = ''; continue; }   // "Group name:" — only the members count
    cur += ch;
  }
  parts.push(cur);
  const out = [], seen = new Set();
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    let name = '', addr;
    const m = /<([^<>]*)>\s*$/.exec(p) || /<([^<>]*)>/.exec(p);
    if (m) { addr = m[1]; name = p.slice(0, m.index); }
    else {
      const c = /\(([^()]*)\)/.exec(p);
      addr = p.replace(/\([^()]*\)/g, '');
      if (c) name = c[1];
    }
    addr = String(addr).trim().replace(/^mailto:/i, '').toLowerCase();
    if (!ADDR_ONLY.test(addr) || seen.has(addr)) continue;
    seen.add(addr);
    name = decodeWords(name.replace(/\([^()]*\)/g, ' ').trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1')).replace(/\s+/g, ' ').trim();
    out.push({ name: name && name.toLowerCase() !== addr ? name : '', address: addr });
  }
  return out;
}

/** One address to show or to put in a single-recipient To: "Name <addr>" or "addr". */
function formatAddress(a) {
  const name = String((a && a.name) || '').replace(/["<>\r\n]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return name ? `${name} <${a.address}>` : String((a && a.address) || '');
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

module.exports = { parseSendRequest, parseReplyRequest, isReplyToPerson, topicOf, addressIn, subjectFrom, splitSubject, cleanName,
  parseAddressList, formatAddress, decodeWords, ADDRESS };
