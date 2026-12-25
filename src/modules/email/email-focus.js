'use strict';
/**
 * email-focus.js (EMAIL-FOCUS, 2026-12-09) — which email "it" means, shared by every route.
 *
 * DASH's conversation focus: ONE current email { id, threadId, from, subject, at, source }, set
 * whenever an email is SHOWN to the person (Email screen click, alert Summarise / Show whole
 * email, a search with one result, a pick from a list, "open the email from X", a reply draft),
 * plus the last numbered LIST shown (search results, a "Which email?" question, a multi-email
 * alert) so "reply to the second one" / "open number 3" work.
 *
 * Every pronoun command ("reply to it", "summarise it", "its attachment") reads focus FIRST. No
 * fresh focus (older than 30 minutes, or a newer list was shown after it) -> the caller ASKS
 * "Which email?" with the list or the 3 newest; it never guesses silently.
 *
 * Voice (dash2-app-router -> handleAiSend) and typed chat run in the same main process, so this one
 * module instance is the single shared state. Memory only: nothing is written to disk, and nothing
 * here is logged. Pure: no electron, no I/O.
 */

const FRESH_MS = 30 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

const state = { focus: null, list: null, seq: 0, now: () => Date.now() };

function configure(o = {}) { if (typeof o.now === 'function') state.now = o.now; }
function reset() { state.focus = null; state.list = null; state.seq = 0; state.now = () => Date.now(); }

/** The short record kept for one email (from a getEmail / searchEmails / inbox row). */
function brief(e) {
  if (!e) return null;
  if (typeof e === 'string') return ID_RE.test(e) ? { id: e, threadId: null, from: '', subject: '' } : null;
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) return null;
  return {
    id: e.id,
    threadId: e.threadId || null,
    from: String(e.from || e.from_name || e.from_email || '').slice(0, 120),
    subject: String(e.subject || '').slice(0, 200),
    ai_category: e.ai_category || null,
  };
}

/**
 * An email was shown. source: 'open' | 'pick' | 'search' | 'reply' | 'summary' | 'alert'.
 * An 'alert' (DASH announcing new mail on its own) never replaces a fresh focus the person chose.
 * Returns true when the focus changed.
 */
function set(email, source = 'open') {
  const b = brief(email);
  if (!b) return false;
  const cur = get();
  if (source === 'alert' && cur && cur.source !== 'alert' && cur.id !== b.id) return false;
  // keep what we already know about this id (email:get passes the full email, some callers only the id)
  const known = (state.focus && state.focus.id === b.id) ? state.focus
    : (state.list && state.list.items.find(x => x.id === b.id)) || null;
  state.focus = {
    ...b,
    threadId: b.threadId || (known && known.threadId) || null,
    from: b.from || (known && known.from) || '',
    subject: b.subject || (known && known.subject) || '',
    at: state.now(), source, seq: ++state.seq,
  };
  return true;
}

/** The current email, or null when there is none, it is stale, or a newer list was shown after it. */
function get(maxAgeMs = FRESH_MS) {
  const f = state.focus;
  if (!f || state.now() - f.at > maxAgeMs) return null;
  const l = state.list;
  if (l && l.shadows && l.seq > f.seq && state.now() - l.at <= maxAgeMs) return null;
  return f;
}

/**
 * A numbered list was shown (1 = first). One item and auto !== false: it becomes the focus too.
 * An alert's list does not hide a fresh focus the person chose.
 */
function setList(items, { source = 'search', auto = true } = {}) {
  const list = (Array.isArray(items) ? items : []).map(brief).filter(Boolean).slice(0, 10);
  if (!list.length) return null;
  const cur = get();
  const shadows = !(source === 'alert' && cur && cur.source !== 'alert');
  state.list = { items: list, at: state.now(), seq: ++state.seq, source, shadows };
  if (list.length === 1 && auto) set(list[0], source === 'alert' ? 'alert' : 'search');
  return state.list;
}

function getList(maxAgeMs = FRESH_MS) {
  const l = state.list;
  return l && state.now() - l.at <= maxAgeMs ? l : null;
}

/** FacultyMind has an email in view lately (a focus or a list): "this email" by voice means FacultyMind's. */
function active(maxAgeMs = FRESH_MS) { return !!(get(maxAgeMs) || getList(maxAgeMs)); }

// ── words ───────────────────────────────────────────────────────────────────

const ORD = { first: 0, '1st': 0, one: 0, second: 1, '2nd': 1, two: 1, third: 2, '3rd': 2, three: 2,
  fourth: 3, '4th': 3, four: 3, fifth: 4, '5th': 4, five: 4, sixth: 5, '6th': 5, six: 5,
  seventh: 6, '7th': 6, seven: 6, eighth: 7, '8th': 7, eight: 7, ninth: 8, '9th': 8, nine: 8, tenth: 9, '10th': 9, ten: 9 };
const ORD_WORD = '(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|last)';
const NUM_WORD = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)';
const ITEM = '(?:one|e-?mail|mail|message|result)';
const SAYING = /\s+(?:saying|and say|to say|telling|tell (?:him|her|them)|that says|with)\b.*$/;

/** The words of a command: lower case, no wake word / politeness / end punctuation. */
function clean(text) {
  let s = String(text || '').toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s.replace(/^(?:hey|hi|ok|okay)?\s*dash[,!.:]?\s+/, '').replace(/^(?:hey|ok|okay|now|so|and)[,]?\s+/, '')
      .replace(/^(?:please|kindly|can you|could you|would you|will you|just)\s+/, '');
    if (s === before) break;
  }
  return s.replace(/[\s,]*(?:please|for me|dash)?[\s.!?।]*$/, '').trim();
}

/** 0-based index for "the second one" / "number 3" / "#2" / "2nd email" / "the last one", or null. */
function ordinalIn(text) {
  const head = clean(text).replace(SAYING, '');
  let m = new RegExp(`(?:^|\\s)(?:number|no\\.?|#)\\s*${NUM_WORD}\\b`).exec(head) || new RegExp(`(?:^|\\s)#${NUM_WORD}\\b`).exec(head);
  if (m) { const n = /^\d+$/.test(m[1]) ? Number(m[1]) - 1 : ORD[m[1]]; return n >= 0 && n < 10 ? n : null; }
  m = new RegExp(`\\b(?:the )?${ORD_WORD}(?: ${ITEM})?$`).exec(head) || new RegExp(`\\b${ORD_WORD} ${ITEM}\\b`).exec(head);
  if (!m) return null;
  // "the last one" = the bottom of the list; "the last email" usually means the newest, so it is not an ordinal
  if (m[1] === 'last') return /\blast(?: one)?$/.test(m[0]) ? 'last' : null;
  return ORD[m[1]];
}

// "open/show/read" + what
const SHOW = '(?:open(?: up)?|show(?: me)?|read(?: out)?|display|pull up|bring up|view)';
const PRON = '(?:it|that|this|this one|that one|(?:the|that|this)(?: (?:whole|full|same))? (?:e-?mail|mail|message))';
const MAIL = /\b(?:e-?mails?|mails?|messages?)\b/;

/**
 * What a sentence asks of the focus, by words only (no state): { op, kind, ... } or null.
 *   op 'open'    + search: "open the email from Rahim", "show me Rahim's email", "rahim er mail ta kholo"
 *   op 'full'    "open it", "show that email", "what does it say", "open number 3", "show the second one"
 *   op 'summary' "summarise it", "summarize that email", "summarise the first one"
 * kind: 'search' | 'ordinal' | 'pronoun' | 'named' (pronoun naming an email, e.g. "that email")
 */
function parseCommand(text) {
  const t = clean(text);
  if (!t || t.length > 200) return null;
  let m;
  // open the email from X / about X
  if ((m = new RegExp(`^${SHOW}\\s+(?:the |that |an? |my )?(?:(?:last|latest|new|newest|recent) )?(?:e-?mail|mail|message)\\s+(?:from|about|regarding|sent by)\\s+(.+)$`).exec(t))) {
    return { op: 'open', kind: 'search', what: m[1] };
  }
  // names keep their Bangla vowel signs (\p{M}, audit D16)
  if ((m = new RegExp(`^${SHOW}\\s+(?:the )?(?:(?:last|latest|new|recent) )?([\\p{L}\\p{M}.' -]{2,40}?)(?:'s|’s|s') (?:(?:last|latest|new|recent) )?(?:e-?mail|mail|message)$`, 'u').exec(t))) {
    if (!/^(?:my|his|her|their|its|your|that|this|the)$/.test(m[1].trim())) return { op: 'open', kind: 'search', from: m[1].trim() };
  }
  if ((m = /^([\p{L}\p{M}.' -]{2,40}?) (?:er|ar) (?:e-?mail|mail)(?: ta| ti| gula)? (?:kholo|khulo|dekhao|open koro|poro)$/u.exec(t))) {
    return { op: 'open', kind: 'search', from: m[1].trim() };
  }
  // ordinals: "open number 3", "show the second one", "summarise the first one"
  const ord = ordinalIn(t);
  if (ord !== null) {
    if (new RegExp(`^${SHOW}\\s+(?:me\\s+)?(?:the |email |mail )?(?:number|no\\.?|#|${ORD_WORD})`).test(t)
      || new RegExp(`^${SHOW}\\s+#`).test(t)) return { op: 'full', kind: 'ordinal', n: ord };
    if (/^(?:summari[sz]e|sum up|give me (?:a )?summary of|summary of)\s+/.test(t)) return { op: 'summary', kind: 'ordinal', n: ord };
  }
  // pronouns
  const kind = MAIL.test(t) ? 'named' : 'pronoun';
  if (new RegExp(`^${SHOW}\\s+${PRON}(?: again| in full| here| in the chat)?$`).test(t)
    || new RegExp(`^show(?: me)? the (?:whole|full) (?:e-?mail|mail|message|thing)$`).test(t)
    || /^what (?:does|did) (?:it|that|this|(?:the|that|this) (?:e-?mail|mail|message)) say$/.test(t)
    || /^(?:eta|oita|ei mail ?ta|oi mail ?ta) (?:kholo|dekhao|poro)$/.test(t)) return { op: 'full', kind };
  if (new RegExp(`^(?:summari[sz]e|sum up|give me (?:a )?summary of|summary of|brief me on|tl;?dr(?: of)?)\\s+${PRON}$`).test(t)
    || /^(?:eta|oita|ei mail ?ta|oi mail ?ta) (?:summari[sz]e|summary) (?:koro|dao)$/.test(t)) return { op: 'summary', kind };
  return null;
}

/**
 * The intent for a focus command, or null. Gated by state so ordinary chat is not taken over:
 *   ordinals need a fresh list; bare pronouns ("open it", "summarise it") need a fresh focus or list.
 */
function commandIntent(text) {
  const c = parseCommand(text);
  if (!c) return null;
  if (c.kind === 'ordinal' && !getList()) return null;
  if (c.kind === 'pronoun' && !active()) return null;
  return c;
}

/** "reply to the second one" / "reply to number 2" (only after a list was shown). */
function isOrdinalReply(text) {
  const t = clean(text);
  if (!/^(?:reply|respond|answer)(?: back)? to\b/.test(t)) return false;
  return ordinalIn(t) !== null && !!getList();
}

// ── which email ────────────────────────────────────────────────────────────

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/** The "Which email?" question: the shown list if fresh, else the 3 newest non-advert inbox emails. */
function askWhich(recent = [], verb = 'reply to', lead = 'Which email do you mean?') {
  let list = getList();
  let items = list && list.items.length > 1 ? list.items.slice(0, 5) : null;
  if (!items) {
    const newest = (Array.isArray(recent) ? recent : []).filter(e => e && !['Advertisement', 'OTP'].includes(e.ai_category)).slice(0, 3);
    if (!newest.length) return { ask: `${lead} Open it first (in the Email screen, or say "open the email from <name>"), then ask again.`, buttons: [] };
    setList(newest, { source: 'ask', auto: false });
    items = getList().items;
  }
  const lines = items.map((e, i) => `${i + 1}. **${clip(e.from || 'Unknown', 30)}**: ${clip(e.subject || '(no subject)', 70)}`);
  return {
    ask: `${lead}\n${lines.join('\n')}\nSay "${verb} number 1" (or the second one, …).`,
    buttons: items.slice(0, 3).map((e, i) => ({ label: `${i + 1}. ${clip(e.from || 'Unknown', 20)}`, action: `ask:${verb} number ${i + 1}` })),
  };
}

/**
 * Which email a command means: an ordinal against the last list, else the focus, else ask.
 * Returns { id, via } or { ask, buttons }. A picked ordinal becomes the focus.
 */
function resolve(text, { recent = [], verb = 'reply to' } = {}) {
  const n = ordinalIn(text);
  if (n !== null) {
    const list = getList();
    if (list) {
      const item = n === 'last' ? list.items[list.items.length - 1] : list.items[n];
      if (item) { set(item, 'pick'); return { id: item.id, via: 'ordinal' }; }
      return askWhich(recent, verb, `There is no number ${n === 'last' ? 'last' : n + 1} in the list.`);
    }
  }
  const f = get();
  if (f) return { id: f.id, via: 'focus' };
  return askWhich(recent, verb);
}

module.exports = {
  configure, reset, set, get, setList, getList, active, brief,
  clean, ordinalIn, parseCommand, commandIntent, isOrdinalReply, askWhich, resolve, FRESH_MS,
};
