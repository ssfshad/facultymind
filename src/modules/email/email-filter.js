'use strict';
/**
 * email-filter.js: "only student mails today", "no advertisements today".
 *
 * Pure functions, no database, no model call: the sentence is parsed by rules (so it also works
 * offline and nothing the teacher says leaves the laptop), and the filter is applied to the
 * inbox list and to new-email alerts.
 *
 * A filter is { mode: 'only' | 'hide', categories: [...], until: ISO string | null }.
 *   only  -> keep just these categories (an email with no category yet is held back)
 *   hide  -> drop these categories
 * Categories are the ones email notifications use: Students, Advertisement, OTP, Payments, Work, Personal.
 *
 * EMAIL-P9 (2026-12-25, audit D4): rules by sender and a VIP list, read by rules too (parseRuleCommand):
 *   { kind: 'sender', mode: 'only' | 'hide', senders: [{ label, words, address }], until }
 *       "only show me emails from Rahim today", "mute emails from Facebook"
 *   { kind: 'vip', senders: [...] }   "make the dean a VIP": a VIP's email passes every filter
 * A sender matches by its address, or when every word of the name is a whole word of the sender's name or
 * address ("Rahim" matches "Rahim Uddin" and "abdur.rahim@…", never "Rahima"); Bangla keeps its vowel signs.
 */

const CATEGORY_WORDS = [
  ['Students', /\bstudents?\b/],
  ['Advertisement', /\b(ads?|adverts?|advertisements?|advertising|promo|promos|promotions?|promotional|marketing|newsletters?|spam)\b/],
  ['OTP', /\b(otp|otps|verification codes?|login codes?|security codes?)\b/],
  ['Payments', /\b(payments?|bills?|bkash|nagad|invoices?|receipts?)\b/],
  ['Work', /\b(work|office|staff|colleagues?|official)\b/],
  ['Personal', /\bpersonal\b/],
];
// Categories that mean the same thing whatever else is in the sentence (safe without the word "mail").
const UNAMBIGUOUS = new Set(['Advertisement', 'OTP', 'Payments']);

const MAIL_WORD = /\b(e-?mails?|mails?|inbox|messages)\b/;
const ONLY = /\b(only|just|shudhu|shudhumatro)\b/;
const HIDE = /\b(no|hide|without|skip|ignore|mute|block|don'?t show|dont show|never show|stop showing|filter out|remove|dekhabe na|dekhaba na|ignore koro|lagbe na)\b/;
const CLEAR = /\b(show (me )?(all|everything)|show all|clear|remove|reset|stop|turn off|cancel|disable|unfilter)\b/;
const FILTER_WORD = /\b(filters?|filtering)\b/;
// "show me (all) the advertisement emails": see just those (live 2026-12-11: it used to CLEAR the filters,
// because "show me all" read as "show all emails" even with a category named).
const SHOW = /\b(show( me)?|list|see|display|give me|pull up|bring up|open|dekhao)\b/;

function endOfLocalDay(now) {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

// "today" / "for 3 hours" / "this week" -> an ISO end time; null = until cleared.
const HOUR_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
function untilFrom(t, now) {
  if (/\b(today|tonight|aj|ajke|for the day|for today)\b/.test(t)) return endOfLocalDay(now);
  const h = /\bfor (\d{1,3}|an?|one|two|three|four|five|six) ?(hours?|hrs?)\b/.exec(t);
  if (h) {
    const n = /^\d/.test(h[1]) ? Number(h[1]) : HOUR_WORDS[h[1]] || 1;
    return new Date(now + n * 3600 * 1000).toISOString();
  }
  if (/\bthis week\b/.test(t)) return new Date(now + 7 * 24 * 3600 * 1000).toISOString();
  return null;
}
const HAS_TIME = /\b(today|tonight|aj|ajke|this week|for the day|for (\d{1,3}|an?|one) ?(hours?|hrs?)|from now on|for now|right now)\b/;

function normalise(text) {
  return String(text || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^\w\s'@.-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Read one sentence. Returns:
 *   { clear: true }                           "show all emails", "clear the email filter"
 *   { mode, categories, until }               a filter
 *   null                                      not a filter sentence (the caller may try something else)
 */
function parseFilterCommand(text, now = Date.now()) {
  const t = normalise(text);
  if (!t) return null;
  const mail = MAIL_WORD.test(t);
  const categories = CATEGORY_WORDS.filter(([, re]) => re.test(t)).map(([name]) => name);

  // "show all emails", "clear the email filter": a clear names no category ("clear the ad filter" is still a clear)
  if (CLEAR.test(t) && (FILTER_WORD.test(t) || (mail && /\b(all|everything)\b/.test(t)) || /\bshow (me )?everything\b/.test(t))) {
    if (!(mail || FILTER_WORD.test(t))) return null;
    if (!categories.length || FILTER_WORD.test(t)) return { clear: true };
  }

  if (!categories.length) return null;
  const hide = HIDE.test(t);
  // QA: showing a category needs the plural ("show me the advertisement emails"); opening or summarising one email does not filter
  const only = ONLY.test(t) || (mail && !hide && SHOW.test(t) && /\b(e-?mails|mails|messages)\b/.test(t) && !/\b(summary|summari[sz]e|open)\b/.test(t));
  if (!only && !hide) return null;
  // "only"/"no" with a category word, but no mention of mail: take it only when it clearly is about
  // adverts/codes/payments AND says for how long (so "no advertisements today" works, "only students" does not).
  if (!mail) {
    if (only) return null;
    if (!categories.every((c) => UNAMBIGUOUS.has(c)) || !HAS_TIME.test(t)) return null;
  }
  return { mode: only ? 'only' : 'hide', categories, until: untilFrom(t, now) };
}

// The category an email counts as for filtering.
// EMAIL-P8 (D23): with no category yet, a student's address still makes it a student email (student-mail.js),
// so "only student mails today" does not hold back students writing from @diu.edu.bd while the model is off.
function categoryOf(e) {
  if (e && e.ai_category) return e.ai_category;
  const labels = (e && e.labels) || [];
  if (labels.includes('CATEGORY_PROMOTIONS') || labels.includes('CATEGORY_SOCIAL')) return 'Advertisement';
  if (e && require('./student-mail').isStudentAddress(e.from_email)) return 'Students';
  return null;
}

function isLive(f, now) {
  return !!f && !(f.until && Date.parse(f.until) <= now);
}

// ── senders (EMAIL-P9) ──────────────────────────────────────────────────────

const tokens = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const TLD = new Set(['com', 'org', 'net', 'edu', 'gov', 'ac', 'co', 'bd', 'uk', 'io', 'info', 'biz']);
const SKIP = new Set(['the', 'my', 'our', 'a', 'an', 'of', 'from', 'dr', 'prof', 'professor', 'mr', 'mrs', 'ms', 'miss', 'sir', 'madam',
  'email', 'emails', 'mail', 'mails', 'message', 'messages', 'all', 'any']);
const BN_GENITIVE = /(?:ের|এর|র)$/u;   // "রহিমের" (Rahim's) -> "রহিম"
const ADDRESS_ONLY = /^[^\s@<>(),;:"[\]\\]+@[\w-]+(?:\.[\w-]+)+$/;

/** "the dean" / "Rahim" / "rahim@x.edu" -> { label, words, address }; null when nothing is left to match on. */
function senderKey(name) {
  const label = String(name || '').replace(/[“”"<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!label) return null;
  const addr = label.toLowerCase().replace(/^mailto:/, '');
  if (ADDRESS_ONLY.test(addr)) return { label: addr, words: [], address: addr };
  const words = tokens(label).filter(w => !SKIP.has(w));
  return words.length ? { label, words, address: null } : null;
}

/**
 * Is `key` this email's sender? By address, or every word of the name as a whole word of the sender's name or
 * address. opts.domains: the domain's labels count too ("only emails from diu"); drafting looks up people without.
 */
function senderMatches(key, e, { domains = true } = {}) {
  if (!key || !e) return false;
  const from = String(e.from_email || '').toLowerCase();
  if (key.address) return from === key.address;
  if (!key.words || !key.words.length) return false;
  const [local, domain = ''] = from.split('@');
  const toks = new Set([...tokens(e.from_name), ...tokens(local), ...(domains ? tokens(domain).filter(t => !TLD.has(t)) : [])]);
  return key.words.every(w => toks.has(w)
    || (w.length > 3 && w.endsWith('s') && toks.has(w.slice(0, -1)))                   // "rahims email"
    || ([...w].length > 2 && BN_GENITIVE.test(w) && toks.has(w.replace(BN_GENITIVE, ''))));
}

/** Emails the person should see right now. `filters` is the active list; expired ones are ignored. A VIP passes all. */
function applyFilters(emails, filters, now = Date.now()) {
  const live = (filters || []).filter((f) => isLive(f, now));
  const rules = live.filter((f) => f.kind !== 'vip');
  if (!rules.length || !Array.isArray(emails)) return emails;
  const vips = live.filter((f) => f.kind === 'vip').flatMap((f) => f.senders || []);
  return emails.filter((e) => {
    if (vips.some((s) => senderMatches(s, e))) return true;
    const c = categoryOf(e);
    for (const f of rules) {
      if (f.kind === 'sender') {
        const hit = (f.senders || []).some((s) => senderMatches(s, e));
        if (f.mode === 'only' && !hit) return false;
        if (f.mode === 'hide' && hit) return false;
        continue;
      }
      if (f.mode === 'only' && !(c && f.categories.includes(c))) return false;
      if (f.mode === 'hide' && c && f.categories.includes(c)) return false;
    }
    return true;
  });
}

const LABEL = { Students: 'student', Advertisement: 'advertisement', OTP: 'code', Payments: 'payment', Work: 'work', Personal: 'personal' };
function list(cats) {
  const w = cats.map((c) => LABEL[c] || c.toLowerCase());
  return w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] : w[0];
}
function untilWords(f, now) {
  if (!f.until) return 'until you clear it';
  const end = new Date(f.until);
  const sameDay = end.toDateString() === new Date(now).toDateString();
  return sameDay ? 'until tonight' : 'until ' + end.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}
/** “Rahim”, “Rahim” and “Karim” */
function names(senders) {
  const q = (senders || []).map((s) => `“${s.label}”`);
  return q.length > 1 ? q.slice(0, -1).join(', ') + ' and ' + q[q.length - 1] : q[0] || '';
}

/** One plain sentence for the reply and the banner: "Showing only student emails until tonight." */
function describeFilter(f, now = Date.now()) {
  if (f.kind === 'vip') return `VIPs (always shown): ${names(f.senders)}.`;
  if (f.kind === 'sender') return (f.mode === 'only' ? `Showing only emails from ${names(f.senders)}` : `Hiding emails from ${names(f.senders)}`) + ' ' + untilWords(f, now) + '.';
  return (f.mode === 'only' ? `Showing only ${list(f.categories)} emails` : `Hiding ${list(f.categories)} emails`) + ' ' + untilWords(f, now) + '.';
}
/** The banner: the filters in force ('' when none; VIPs alone filter nothing). */
function describeFilters(filters, now = Date.now()) {
  const live = (filters || []).filter((f) => isLive(f, now));
  const shown = live.filter((f) => f.kind !== 'vip');
  if (!shown.length) return '';
  return shown.map((f) => describeFilter(f, now)).join(' ') + (live.some((f) => f.kind === 'vip') ? ' VIPs always show.' : '');
}

// ── rule sentences (EMAIL-P9): read by rules, never by a model ───────────────

const RULE_FORMS = [
  '"only show me emails from Rahim today"',
  '"mute emails from Facebook" (and "unmute Facebook")',
  '"make the dean a VIP" (and "remove the dean from my VIPs")',
  '"only student emails today", "no advertisements today"',
  '"what are my email rules", "clear my email rules"',
];

const MAILS = '(?:e-?mails?|mails?|messages?)';
const TIME_HEAD = /^(?:today|tonight|for today|this week|from now on|for now|for the rest of the day|ajke|aj)[\s,]+/i;
const TIME_TAIL = /[\s,]+(?:today|tonight|for today|for the day|for the rest of (?:the day|today)|this week|for (?:\d{1,3}|an?|one|two|three|four|five|six) ?(?:hours?|hrs?)|until (?:tonight|tomorrow|further notice)|from now on|for now|right now|ajke|aj)$/i;
// "only emails from students today" is the Students category, not a person called "students"
const CATEGORY_WHO = { students: 'Students', student: 'Students', 'my students': 'Students', colleagues: 'Work', staff: 'Work',
  advertisers: 'Advertisement', advertisements: 'Advertisement', ads: 'Advertisement', promotions: 'Advertisement', newsletters: 'Advertisement' };
// "mute the volume" is the PC's (DASH's), not a sender
const NOT_SENDER = /^(?:it|this|that|these|those|me|myself|you|yourself|dash|everything|all|everyone|everybody|(?:the |my )?(?:volume|sound|audio|mic|microphone|speakers?|headphones?|video|videos|music|songs?|tab|tabs|calls?|meeting|notifications?|alerts?|chat|pc|computer|laptop|tv|system|browser|youtube|spotify|zoom|teams|whatsapp|messenger))$/i;

/** The words of a rule sentence: no wake word or politeness in front, no end punctuation. Case kept. */
function ruleWords(text) {
  let s = String(text || '').replace(/[‘’]/g, "'").replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s.replace(/^(?:hey|hi|ok|okay|so|now|and|dash|ড্যাশ)[,!.:]?\s+/i, '')
      .replace(/^(?:please|kindly|can you|could you|would you|will you|i want to|i'd like to|i would like to|let's)\s+/i, '');
    if (s === before) break;
  }
  return s.replace(/[\s,]*(?:please|for me|thanks|thank you)?[\s.!?।]*$/i, '').trim();
}

function withoutTime(who) {
  let w = String(who || '').trim(), m;
  while ((m = TIME_TAIL.exec(w))) w = w.slice(0, m.index).trim();
  return w.replace(/^(?:all\s+)?(?:the\s+)?(?:e-?mails?|mails?)\s+from\s+/i, '').trim();
}
/** "Rahim and Karim" is two senders; "Faculty of Science and Information Technology" is one. */
function splitSenders(who) {
  const parts = who.split(/\s*(?:,|&|\band\b|\bor\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.every((p) => p.split(/\s+/).length <= 2) ? parts : [who];
}
function keysOf(who) { return splitSenders(withoutTime(who)).map(senderKey).filter(Boolean); }

function senderRule(mode, who, t, now) {
  const plain = withoutTime(who).toLowerCase().replace(/^(?:the|my|our|all|all the)\s+/, '');
  if (CATEGORY_WHO[plain]) return { type: 'filter', filter: { kind: 'visibility', mode, categories: [CATEGORY_WHO[plain]], until: untilFrom(t, now) } };
  const senders = keysOf(who);
  return senders.length ? { type: 'filter', filter: { kind: 'sender', mode, senders, until: untilFrom(t, now) } } : null;
}

/**
 * Read one rule sentence. Returns null when it is not one, else:
 *   { type: 'list' } | { type: 'clearAll' } | { type: 'clear' }          (clear = "show all emails": filters off, VIPs stay)
 *   { type: 'filter', filter }                                           a category or sender filter
 *   { type: 'vip' | 'unvip' | 'unmute', senders: [{ label, words, address }] }
 */
function parseRuleCommand(text, now = Date.now()) {
  const raw = ruleWords(text);
  if (!raw || raw.length > 200) return null;
  const s = raw.replace(TIME_HEAD, '');
  const t = normalise(raw);
  let m;
  const R = (src) => new RegExp(src, 'iu');
  // what is there
  if (R(`^(?:what(?:'s| is| are)?|which|show(?: me)?|list|tell me|see|view|read(?: me)?|do i have|are there|have i (?:set|got)|any)\\b.*\\b(?:e-?mail|mail|inbox)\\s+(?:rules?|filters?)\\b`).test(s)
    || /^(?:my|the)\s+(?:e-?mail|mail|inbox)\s+(?:rules|filters)$/i.test(s)
    || /^(?:who(?:'s| is| are)|what(?:'s| is| are)|show(?: me)?|list|tell me|see|view)\b.*\b(?:my|the)\s+vips?(?:\s+list)?$/i.test(s)
    || /^(?:my )?vip(?:s| list)$/i.test(s)) return { type: 'list' };
  // everything off
  if (/^(?:clear|delete|remove|reset|wipe|drop|cancel|turn off|get rid of)\s+(?:all\s+)?(?:of\s+)?(?:my\s+|the\s+)?(?:e-?mail|mail|inbox)\s+(?:rules?|rules and filters|filters and rules)$/i.test(s)
    || /^(?:clear|delete|remove|reset|wipe)\s+(?:all\s+)?(?:my\s+|the\s+)?(?:rules|rules and filters|filters and rules)\s+(?:for|on)\s+(?:my\s+)?(?:e-?mails?|mails?|inbox)$/i.test(s)) return { type: 'clearAll' };
  // VIPs
  if ((m = /^(?:remove|delete|take|drop)\s+(.+?)\s+(?:from|off|out of)\s+(?:my|the)\s+vips?(?:\s+list)?$/i.exec(s))
    || (m = /^(.+?)\s+is\s+(?:no longer|not)\s+(?:a\s+|my\s+)?vip(?:\s+any ?more)?$/i.exec(s))
    || (m = /^(?:unmark|un-?vip)\s+(.+?)(?:\s+as\s+(?:a\s+)?vip)?$/i.exec(s))
    || (m = R(`^(?:stop prioriti[sz]ing|don'?t prioriti[sz]e)\\s+(?:the\\s+)?(?:${MAILS}\\s+from\\s+)?(.+)$`).exec(s))) {
    const senders = keysOf(m[1]);
    return senders.length ? { type: 'unvip', senders } : null;
  }
  if ((m = /^(?:make|set|mark|add|put)\s+(.+?)\s+(?:as\s+)?(?:a\s+|an\s+|my\s+)?vip$/i.exec(s))
    || (m = /^(?:add|put)\s+(.+?)\s+(?:to|on|in|into)\s+(?:my|the)\s+vips?(?:\s+list)?$/i.exec(s))
    || (m = /^(.+?)\s+is\s+(?:a\s+|my\s+)vip$/i.exec(s))
    || (m = R(`^(?:always\\s+show(?:\\s+me)?|prioriti[sz]e|give priority to)\\s+(?:all\\s+)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = /^prioriti[sz]e\s+(.+?)(?:'s|s')\s+(?:e-?mails?|mails?)$/i.exec(s))) {
    const senders = keysOf(m[1]);
    return senders.length ? { type: 'vip', senders } : null;
  }
  // unmute
  if ((m = R(`^(?:unmute|unhide|unblock|stop (?:muting|hiding|ignoring|blocking))\\s+(?:all\\s+)?(?:the\\s+)?(?:${MAILS}\\s+from\\s+)?(.+)$`).exec(s))
    || (m = R(`^show\\s+(?:me\\s+)?${MAILS}\\s+from\\s+(.+?)\\s+again$`).exec(s))) {
    if (NOT_SENDER.test(m[1].trim())) return null;
    const senders = keysOf(m[1]);
    return senders.length ? { type: 'unmute', senders } : null;
  }
  // only / hide by sender
  if ((m = R(`^(?:only|just)\\s+(?:show\\s+(?:me\\s+)?)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = R(`^show\\s+(?:me\\s+)?(?:only|just)\\s+(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = R(`^show\\s+(?:me\\s+)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+?)\\s+only$`).exec(s))
    || (m = /^(?:only|just)\s+show\s+(?:me\s+)?(.+?)(?:'s|s')\s+(?:e-?mails?|mails?|messages?)$/iu.exec(s))
    || (m = /^show\s+(?:me\s+)?(?:only|just)\s+(.+?)(?:'s|s')\s+(?:e-?mails?|mails?|messages?)$/iu.exec(s))
    || (m = /^(?:shudhu|shudhumatro)\s+(.+?)\s+(?:er|ar|theke)\s+(?:e-?mail|mail)(?:\s+gula)?(?:\s+dekhao)?(?:\s+(?:ajke|aj))?$/iu.exec(s))) {
    return senderRule('only', m[1], t, now);
  }
  if ((m = R(`^(?:mute|hide|block|ignore|silence|filter out)\\s+(?:all\\s+)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = R(`^(?:don'?t|do not|never)\\s+show\\s+(?:me\\s+)?(?:any\\s+)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = R(`^stop\\s+showing\\s+(?:me\\s+)?(?:the\\s+)?${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = R(`^no\\s+${MAILS}\\s+from\\s+(.+)$`).exec(s))
    || (m = /^(?:mute|hide|block|ignore)\s+(.+?)(?:'s|s')\s+(?:e-?mails?|mails?|messages?)$/iu.exec(s))) {
    return senderRule('hide', m[1], t, now);
  }
  if ((m = /^mute\s+(.+)$/i.exec(s))) {   // bare "mute Facebook": a short name that is not the PC's sound
    const who = withoutTime(m[1]);
    if (!who || NOT_SENDER.test(who) || /^(?:for|until)\b/i.test(who) || who.split(/\s+/).length > 4) return null;
    return senderRule('hide', m[1], t, now);
  }
  // categories ("only student mails today", "no advertisements today") and "show all emails"
  const f = parseFilterCommand(text, now);
  if (f) return f.clear ? { type: 'clear' } : { type: 'filter', filter: { kind: 'visibility', ...f } };
  return null;
}

module.exports = { parseFilterCommand, parseRuleCommand, applyFilters, describeFilter, describeFilters, categoryOf, isLive, endOfLocalDay,
  senderKey, senderMatches, tokens, RULE_FORMS };
