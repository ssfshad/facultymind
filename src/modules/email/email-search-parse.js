'use strict';
/**
 * email-search-parse.js: turns a spoken or typed search sentence into a Gmail `q` string.
 * Pure and deterministic (no AI, no I/O). Returns null when the sentence is not an email search
 * or has nothing to search for.
 *
 *   "find the email from Rahim"                -> from:rahim
 *   "search my emails about exam schedule"     -> exam schedule
 *   "emails from the dean this week"           -> from:dean newer_than:7d
 *   "find mail with attachment from registrar" -> from:registrar has:attachment
 *   "Rahim er mail khuj"                       -> from:rahim
 *
 * Typed Gmail operators (from: to: subject: newer_than: has:attachment in:sent) pass through.
 * Every free word is reduced to letters (with their combining marks: Bangla vowel signs are \p{M},
 * audit D16)/digits/@ . _ - so a user cannot inject other operators.
 */

const MAIL_WORD = /\b(e-?mails?|mails?|inbox|messages?)\b/;
const SEARCH_VERB = /\b(find|search|look(?:ing)? (?:up|for)|locate|khuj\w*|khuje)\b/;
const NOISE = /\b(find|search|look(?:ing)? (?:up|for)|locate|khuj\w*|khuje|dao|koro|show|list|get|e-?mails?|mails?|inbox|messages?|me|for|all|any|every|related|amar|ekta|ekti|ke)\b/g;
const STOP = new Set(['in', 'within', 'during', 'since', 'the', 'my', 'a', 'an', 'me', 'our', 'of', 'to', 'er', 'ar', 'ta', 'ti', 'gula', 'please']);
const ENDW = '(?:about|regarding|concerning|on|with|having|containing|mentioning|that|which|where|sent|received|from|this|last|today|yesterday|since|in|during|within|please|and)';
const WORD = '[\\p{L}\\p{M}\\p{N}@._-]+';

function words(s) {
  return String(s || '').split(/\s+/)
    .map(w => w.replace(/[^\p{L}\p{M}\p{N}@._-]+/gu, '').replace(/^[._-]+|[._-]+$/g, ''))
    .filter(w => w && !STOP.has(w));
}
const group = (ws) => (ws.length === 1 ? ws[0] : `(${ws.join(' ')})`);
const isMod = (p) => /^(newer_than:|in:sent$|has:attachment$)/.test(p);

function parseEmailSearch(input) {
  let t = String(input || '').toLowerCase().replace(/[“”"?!,;]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 300 || !MAIL_WORD.test(t)) return null;
  const parts = [];
  const take = (re) => {
    const m = re.exec(t);
    if (m) t = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
    return m;
  };

  // typed Gmail operators pass through (whitelisted)
  let m;
  while ((m = take(/\b(from|to|subject):(\([^)]*\)|[^\s()]+)/))) {
    const ws = words(m[2].replace(/[()]/g, ' '));
    if (ws.length) parts.push(`${m[1]}:${group(ws)}`);
  }
  if ((m = take(/\bnewer_than:(\d{1,3})([dmy])\b/))) parts.push(`newer_than:${m[1]}${m[2]}`);
  if (take(/\bin:sent\b/)) parts.push('in:sent');
  if (take(/\bhas:attachment\b/)) parts.push('has:attachment');

  // time
  let time = null;
  let n;
  if ((n = take(/\b(?:last|past|previous) (\d{1,3}) days?\b/))) time = `${n[1]}d`;
  else if ((n = take(/\b(?:last|past) (\d{1,2}) weeks?\b/))) time = `${n[1] * 7}d`;
  else if (take(/\b(?:this week|past week|ei shoptaho|ei soptaho)\b/)) time = '7d';
  else if (take(/\blast week\b/)) time = '14d';
  else if (take(/\b(?:this month|past month|ei mash|ei mase)\b/)) time = '30d';
  else if (take(/\blast month\b/)) time = '60d';
  else if (take(/\b(?:today|aj|ajke)\b/)) time = '1d';
  else if (take(/\byesterday\b/)) time = '2d';
  if (time) parts.push(`newer_than:${time}`);

  // attachment / sent
  if (take(/\b(?:with |has |have |having |containing )?(?:an? )?attach(?:ment|ments|ed)\b(?: files?)?/)) parts.push('has:attachment');
  if (take(/\b(?:that i sent|i sent|i have sent|sent by me|in (?:my )?sent(?: items| folder| mail)?|sent items|pathiyechi|pathaisi)\b/)) parts.push('in:sent');

  // Bangla-English: "<name> er mail", "<name> theke", "<topic> shomporke mail"
  if ((m = take(new RegExp(`(?:^| )((?:${WORD} ){0,3}?${WORD}) (?:er|ar|theke) (?:e-?mails?|mails?)\\b`, 'u')))
    || (m = take(new RegExp(`(?:^| )(${WORD}) theke\\b`, 'u')))) {
    const ws = words(m[1].replace(NOISE, ' '));
    if (ws.length) parts.push(`from:${group(ws)}`);
  }
  if ((m = take(new RegExp(`(?:^| )((?:${WORD} ){0,3}?${WORD}) (?:shomporke|somporke|niye|bishoye)\\b`, 'u')))) {
    const ws = words(m[1].replace(NOISE, ' '));
    if (ws.length) parts.push(ws.join(' '));
  }

  // from X / sent to X / about X
  if ((m = take(new RegExp(`\\bfrom (${WORD}(?: ${WORD})*?)(?= ${ENDW}\\b|$)`, 'u')))) {
    const ws = words(m[1]);
    if (ws.length) parts.push(`from:${group(ws)}`);
  }
  if (parts.includes('in:sent') && (m = take(new RegExp(`\\bto (${WORD}(?: ${WORD})*?)(?= ${ENDW}\\b|$)`, 'u')))) {
    const ws = words(m[1]);
    if (ws.length) parts.push(`to:${group(ws)}`);
  }
  if ((m = take(/\b(?:about|regarding|concerning|on the topic of|mentioning|containing)\s+(.+)$/u))
    || (m = take(/\bwith (?:the )?subject\s+(.+)$/u))) {
    const ws = words(m[1]);
    if (ws.length) parts.push(ws.join(' '));
  }

  // leftover free words ("search emails exam schedule"): only after an explicit search verb
  if (!parts.some(p => !isMod(p)) && SEARCH_VERB.test(t)) {
    const ws = words(t.replace(SEARCH_VERB, ' ').replace(NOISE, ' '))
      .filter(w => !/^(in|on|with|that|which|is|are|was|were|and|or|i|have|had|got)$/.test(w));
    if (ws.length) parts.push(ws.join(' '));
  }

  if (!parts.length) return null;
  // modifiers alone ("emails this week") are a search only when the user said so
  if (parts.every(isMod) && !/\b(find|search|khuj\w*|show|list)\b/.test(String(input).toLowerCase())) return null;
  const q = [...new Set(parts)].join(' ').trim();
  return q ? { q } : null;
}

/** true when the sentence asks to search (a verb or a filter phrase); used by the intent rule */
function looksLikeSearch(input) {
  const t = String(input || '').toLowerCase();
  if (!MAIL_WORD.test(t)) return false;
  if (SEARCH_VERB.test(t)) return true;
  return /\b(?:e-?mails?|mails?|messages?) (?:from|about|regarding|concerning|with attach\w*|that i sent|i sent|sent to)\b/.test(t)
    || /\b(?:show|list|get|bring up|pull up|dekhao)\b.*\b(?:e-?mails?|mails?)\b.*\b(?:from|about|regarding|with attach\w*)\b/.test(t)
    || /\b\S+ (?:er|theke) (?:e-?mails?|mails?)\b/.test(t)
    || /\b(?:e-?mails?|mails?)\b.*\b(?:shomporke|somporke|niye)\b/.test(t);
}

module.exports = { parseEmailSearch, looksLikeSearch };
