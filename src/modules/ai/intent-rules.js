'use strict';

/**
 * intent-rules.js — deterministic fast path for the intent router.
 *
 * Clear, unambiguous commands are answered instantly (no model call, nothing leaves the machine);
 * everything else returns null and goes to the language model. Precision matters more than coverage:
 * a rule fires only on a pattern that means one thing, and every rule has guards that make it abstain
 * when the message could belong to another intent.
 *
 * Two kinds of answer:
 *  - instant: the handler needs nothing the model would extract -> returned as the final classification
 *  - needsModel: the intent is certain but the handler needs entities only the model extracts (reminder text
 *    and time, vault content, CLO text). The router still calls the model for those, with the intent as a hint
 *    so it cannot mislabel the message.
 * The result carries `raw_query` (module handlers read it) and the entities a handler needs.
 *
 * Typos: a word one edit away from a known key word (launch, portal, emails ...) is corrected before matching,
 * but only when exactly one key word fits. The original text is never changed.
 */

const COURSE_CODE = /\b([A-Za-z]{2,4})\s?(\d{3,4}[A-Za-z]?)\b/;

function courseCode(text) {
  const m = COURSE_CODE.exec(text);
  return m ? (m[1] + m[2]).toUpperCase() : null;
}

// ── typo tolerance ──────────────────────────────────────────────────────────
const KEY_WORDS = [
  'portal', 'website', 'university', 'launch', 'bring', 'start', 'navigate', 'email', 'emails', 'inbox', 'messages', 'unread', 'refresh',
  'class', 'classes', 'lecture', 'lectures', 'timetable', 'schedule', 'routine', 'learned', 'learning', 'memory', 'memorised', 'memorized', 'remember',
  'picked', 'activity', 'getting', 'better', 'remind', 'reminder', 'notify', 'switch', 'change', 'delete', 'remove', 'rename', 'create', 'enrol',
  'student', 'students', 'course', 'section', 'quiz', 'lesson', 'generate', 'worksheet', 'attainment', 'threshold', 'hello', 'thanks', 'morning',
  'evening', 'draft', 'compose', 'reply', 'respond', 'ignore', 'prioritise', 'notes', 'syllabus', 'chapter', 'practice', 'questions', 'attendance',
  'marks', 'scores', 'result', 'results', 'dashboard', 'registration', 'search', 'figure', 'vault', 'password', 'saved', 'stored', 'store', 'record', 'absent',
  'dekhao', 'kholo', 'enrol', 'bujhiye', 'rajdhani', 'machine', 'modify', 'update', 'cancel', 'assignment', 'entry',
];

// true when a and b differ by exactly one insertion, deletion, substitution or adjacent swap
function oneEdit(a, b) {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;                                   // substitution
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);   // swap
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);          // deletion / insertion
}

function fixTypos(text) {
  return text.replace(/[a-z]{5,}/g, (w) => {
    if (KEY_WORDS.includes(w)) return w;
    const near = KEY_WORDS.filter(k => oneEdit(w, k));
    return near.length === 1 ? near[0] : w;
  });
}

// ── shared guards ───────────────────────────────────────────────────────────
// words that signal the message is about something other than the stored records / schedule
const OTHER_THINGS = /\b(vault|password|passwords|note|notes|link|links|file|document|pdf|reminder|remind|rule|rules|e-?mails?|mails?|inbox|quiz|lesson|worksheet|test paper|questions?)\b/i;
const HOW_QUESTION = /^(how (do|can|to|should)|why|what happens|is it possible|should i|explain)\b/i;
const POLITE = '(?:please\\s+|can you\\s+|could you\\s+|would you\\s+|i want to\\s+|i need to\\s+|i\'d like to\\s+|let\'s\\s+|kindly\\s+)*';

const MODEL_NAME = /\b(gemini|claude|gpt-?4o?|gpt|chat\s?gpt|openrouter|open router|ollama|local model|local ai)\b/i;
function normaliseModel(text) {
  const t = text.toLowerCase();
  if (/gemini/.test(t)) return 'gemini';
  if (/claude/.test(t)) return 'claude';
  if (/gpt/.test(t)) return 'gpt4o';
  if (/open\s?router/.test(t)) return 'openrouter';
  return 'ollama';
}

const SECTION = /\b(marks entry|mark entry|attendance|result sheet|results?|dashboard|course registration|registration|grade sheet|gradesheet|ct marks|ct page)\b/i;

// EMAIL-REPLY: a reply to an email that exists (the one just opened/announced, or a sender's)
const EMAIL_REPLY_RE = new RegExp('^(?:(?:hey|ok|okay) )?(?:dash,? )?(?:(?:please|kindly|can you|could you|would you|now|just) )*'
  + '(?:'
  + '(?:(?:reply|respond|answer)(?: back)? to|(?:draft|write|compose|prepare|send) (?:a |the )?(?:reply|response) to) '
  + "(?:(?:this|that|it)(?: (?:e-?mail|mail|message))?|(?:the )?(?:last |latest |new |recent |same |newest |most recent )?(?:e-?mail|mail|message|one)(?! from)"
  + "|(?:the )?[\\p{L}\\p{M}.' -]{2,40}?(?:'s|’s|s')? (?:e-?mail|mail|message)(?! from))"
  + '|(?:reply|respond|answer)(?: back)? to (?:the )?(?:last |latest |new |recent )?(?:e-?mail|mail|message) from \\S+'
  // DEMO-CORPUS: "answer the last email", "answer the latest mail" (no "to")
  + '|answer (?:the )?(?:last |latest |new |recent |newest |most recent )(?:e-?mail|mail|message)'
  + ')(?=$|[\\s,.!?:])', 'u');
const EMAIL_REPLY_BN = /\b(?:eta|eita|oita|ota|ei ?(?:e-?mail|mail)|oi ?(?:e-?mail|mail)|(?:e-?mail|mail)(?: er| ta| tar)?)r? (?:reply|uttor|jobab) (?:dao|daw|koro|likho|lekho)\b/;

// DEMO-CORPUS (2026-12-11): the words people put in front of a command ("hey dash, can you ...", "okay dash please ...").
const POLITE_LEAD = /^(?:(?:hey|hi|ok|okay|so|now|and|then|dash|please|kindly|can you|could you|would you|just)[,\s]+)*/;
// A sentence that starts (after the lead-in) with "remind me" / "set a reminder": a reminder, whatever it is about.
const REMINDER_LEAD = /^(?:(?:hey|hi|ok|okay|so|now|and|then|dash|please|kindly|can you|could you|would you|just)[,\s]+)*(?:remind me|set (?:a |an )?(?:reminder|alarm)|notify me|alert me|ping me|don'?t let me forget)\b/;
// A question about the vault: "what link have I saved", "which links are in my vault", "do I have any link in the vault", "show my saved links"
const VAULT_QUESTION = /^(?:(?:tell|show) me )?(?:what|which|what'?s|do i have|have i|did i|is there|are there|anything|list)\b|^(?:show|list) (?:me )?(?:my |the |all )?(?:saved|stored|kept)\b/;
const VAULT_KEPT = /\bvault\b|\b(?:saved|stored|kept) (?:links?|notes?|files?|items?|passwords?|things?)\b|\b(?:links?|notes?|files?|passwords?|things?|what)\b.*\b(?:did|have|had) i (?:just )?(?:save|saved|store|stored|keep|kept)\b|\b(?:did|have) i (?:just )?(?:save|saved|store|stored|keep|kept)\b/;

// each rule: (original message, corrected lower-case message) -> { intent, entities?, needsModel? } | null
const RULES = [
  (m, t) => {   // EMAIL_ATTACHMENT_SAVE (FILE-OPS): "save the attachment to Documents/Lab", "put that attachment in the lab folder on desktop"
    if (HOW_QUESTION.test(t) || /\?\s*$/.test(t)) return null;
    return require('../email/attachment-save').parseCommand(m) ? { intent: 'EMAIL_ATTACHMENT_SAVE' } : null;
  },
  // EMAIL-FOCUS: "open the email from Rahim", "open it", "what does it say", "summarise it", "open number 3"
  // (before EMAIL_SEARCH, which would read "show the email from X" as a search). Bare pronouns and
  // ordinals match only while an email / a list is in view (email-focus.commandIntent).
  (m) => {
    const c = require('../email/email-focus').commandIntent(m);
    return c ? { intent: 'EMAIL_FOCUS', entities: { op: c.op } } : null;
  },
  // ── MODEL_SWITCH ─────────────────────────────────────────────────────────
  (m, t) => {
    if (!MODEL_NAME.test(t) || /\b(e-?mail|mail|vault)\b/.test(t)) return null;
    if (/\b(what|which|how|why|explain|compare|difference|better|best|vs|versus|cost|price|is it)\b/.test(t)) return null;
    if (/\b(switch|change|swap|set|use|using|run|go back|talk|start using|koro|use koro|diye)\b/.test(t)) {
      return { intent: 'MODEL_SWITCH', entities: { model: normaliseModel(t) } };
    }
    return null;
  },

  // ── DIU_PORTAL_NAV: a named screen inside the portal ─────────────────────
  (m, t) => {
    if (!SECTION.test(t)) return null;
    if (!/\b(go to|open|take me to|navigate|jump|show|bring up|dekhao|kholo|jao|khule dao)\b/.test(t)) return null;
    const words = t.split(/\s+/).length;
    const portal = /\bportal\b/.test(t);
    if (!portal && words > 5) return null;                    // "show attendance of Rahim in ICE301" is a query
    if (!portal && (courseCode(m) || /\b(of|for|in)\b/.test(t))) return null;
    if (/\b(who|how many|which|what|average|total of|list)\b/.test(t)) return null;
    return { intent: 'DIU_PORTAL_NAV' };
  },

  // ── PORTAL_OPEN: the portal website itself ───────────────────────────────
  (m, t) => {
    if (!/\b(diu|blc|portal|university site|live site)\b/.test(t)) return null;
    if (!/\b(open|launch|start|bring up|take me to|go to|navigate to|use|khule dao|khulo|kholo|niye jao|nao)\b/.test(t)) return null;
    if (SECTION.test(t) || OTHER_THINGS.test(t) || HOW_QUESTION.test(t)) return null;
    if (/\b(who|how many|which|what|why|result|grade|pass|fail|page|section|sheet|entry|screen|tab|inside|in the portal|on the portal)\b/.test(t)) return null;
    return { intent: 'PORTAL_OPEN', entities: { portal: /blc/.test(t) ? 'blc' : 'diu' } };
  },

  // ── EMAIL_FETCH count (live 2026-12-11): "how many emails came to me today" is today's inbox, not the memory ──
  (m, t) => {
    if (!/\b(e-?mails?|mails?|messages)\b/.test(t)) return null;
    if (REMINDER_LEAD.test(t)) return null;   // DEMO-CORPUS: "remind me to check the emails in 10 minutes" is a reminder
    if (/\b(memory|history|archive|last (week|month|year|semester)|since|between)\b/.test(t)) return null;
    if (/\b(i (sent|wrote|replied)|did i (send|write|reply))\b/.test(t)) return null;
    if (/\b(how many|count|number of|koyta|kotogula|koto ?gula|kota)\b/.test(t)
      && /\b(today|tonight|ajke|aj|new|unread|came|come|arrived|arrive|in my inbox|do i have|have i got|did i get|have i received|did i receive|got)\b/.test(t)) return { intent: 'EMAIL_FETCH' };
    return null;
  },

  // ── EMAIL_MEMORY: past mail from the local memory (before EMAIL_DRAFT: "did I reply to the registrar") ──
  (m, t) => {
    if (/\b(draft|compose|ignore|hide|mute|block|filter|unsubscribe)\b/.test(t)) return null;
    if (/\b(e-?mail|mail) (memory|history|archive)\b/.test(t)) return { intent: 'EMAIL_MEMORY' };
    if (/\b(did|have) i (ever )?(reply|replied|respond|responded|answer(ed)?|write back|wrote back|get back|e-?mail(ed)?|mail(ed)?|sen[dt]|write|wrote)\b/.test(t)
      && !/^(please |can you |could you )?(reply|respond|write|send)\b/.test(t)) return { intent: 'EMAIL_MEMORY' };
    if (/\b(what|when) did (?!you\b)[a-z][\w.' -]{0,40}? (write|wrote|send|sent|e-?mail(ed)?|mail(ed)?)( to)? (me|us)\b/.test(t)) return { intent: 'EMAIL_MEMORY' };
    if (/\bwhat did i (send|write|e-?mail|mail)\b/.test(t)) return { intent: 'EMAIL_MEMORY' };
    if (/\b(e-?mails?|mails?|messages?)\b/.test(t)
      && /\bi (sent|wrote|replied|received|got)\b|\bi'?ve sent\b|\bsent by me\b|\b(sent|wrote|e-?mailed) (to )?me\b/.test(t)
      && /\b(show|find|search|list|which|what|any|get|pull up|look up|look for|dekhao)\b/.test(t)
      && !/^(please )?(reply|respond|forward|write|send)\b/.test(t)) return { intent: 'EMAIL_MEMORY' };
    return null;
  },

  // ── EMAIL_RULE: which emails to show / hide, by category or sender, and VIPs ──
  // "only student mails today", "no advertisements today", "show all emails", EMAIL-P9: "only show me emails
  // from Rahim today", "mute X", "make the dean a VIP", "what are my email rules": read by rules (email-filter.js).
  // Every rule sentence is classified here, so none of them goes to a model for its intent either.
  (m) => (require('../email/email-filter').parseRuleCommand(m) ? { intent: 'EMAIL_RULE' } : null),
  (m, t) => {
    if (/\b(draft|write|compose|reply|respond)\b/.test(t)) return null;
    // a VIP sentence the rules could not read still goes to the rule handler (it answers with the forms)
    if (/\bvips?\b/.test(t) && /\b(make|add|remove|mark|set|list|show|who|my|delete|unmark)\b/.test(t)) return { intent: 'EMAIL_RULE' };
    if (!/\b(e-?mails?|mails?)\b/.test(t)) return null;
    if (/\b(ignore|hide|mute|unmute|block|filter out|stop showing|don'?t show|never show|only show|prioriti[sz]e|low priority|don'?t notify|dekhabe na|ignore koro|priority dao|shudhu .* dekhao)\b/.test(t)) {
      return { intent: 'EMAIL_RULE' };
    }
    return null;
  },

  // ── EMAIL_REPLY (EMAIL-REPLY) ────────────────────────────────────────────
  // A reply to a real email: "reply to it / this email / Rahim's email / the email from Rahim [saying …]".
  // EMAIL-P4: "reply to the registrar saying …" / "draft a reply to Rahim …" too: email-draft answers the
  // person's newest email, asks "Which Rahim?" when two people match, or asks for an address when none does.
  (m, t) => {
    if (EMAIL_REPLY_RE.test(t) || EMAIL_REPLY_BN.test(t) || require('../email/email-focus').isOrdinalReply(t)) return { intent: 'EMAIL_REPLY' };
    const P = require('../email/email-send-parse');
    return P.isReplyToPerson(m) || P.isReplyToPerson(t) ? { intent: 'EMAIL_REPLY' } : null;
  },

  // ── EMAIL_SEND (EMAIL-SEND, live 2026-12-11): "send an email to X saying Y" / "email the dean about Y" ──
  // Read by email-send-parse.js (rules). Shown as a draft with [Send]; a missing address is asked for, typed.
  // EMAIL-P4: "draft / write / compose an email to X …" is the same new email (it used to reach a stub).
  (m) => (require('../email/email-send-parse').parseSendRequest(m) ? { intent: 'EMAIL_SEND' } : null),

  // ── EMAIL_DRAFT: writing an email with no recipient yet (email-draft asks who it goes to) ──
  (m, t) => {
    if (HOW_QUESTION.test(t)) return null;   // "how do I write an email to a professor" is a question
    if (/\b(ignore|hide|mute|block|filter)\b/.test(t)) return null;
    if (/\b(draft|compose)\b.*\b(e-?mail|mail|reply|message|response|note)\b/.test(t)) return { intent: 'EMAIL_DRAFT' };
    if (/\b(write|prepare|help me write)\b.*\b(e-?mail|mail|message)\b/.test(t)) return { intent: 'EMAIL_DRAFT' };
    if (/\b(reply|respond)\b.*\b(e-?mail|mail|saying|to (the |my )?(dean|department|registrar|supervisor|chairman|dr\.?|hr|exam controller|head))/.test(t)) return { intent: 'EMAIL_DRAFT' };
    if (/\b(e-?mail|mail)\b.*\b(likho|likhe dao|draft koro|reply likh)/.test(t)) return { intent: 'EMAIL_DRAFT' };
    if (/\b(write|message)\b.*\bto (the |my )?(dean|department head|registrar|supervisor|chairman|dr\.? \w+|hr|exam controller)\b.*\b(about|asking|requesting)\b/.test(t)) return { intent: 'EMAIL_DRAFT' };
    return null;
  },

  // ── EMAIL_FETCH ──────────────────────────────────────────────────────────
  (m, t) => {
    if (!/\b(e-?mail(s|ed)?|mails?|inbox|messages)\b/.test(t)) return null;
    if (/\b(draft|write|compose|reply|respond|ignore|hide|mute|block|filter|only show|from now on|prioriti[sz]e|save|vault)\b/.test(t)) return null;
    if (REMINDER_LEAD.test(t)) return null;   // DEMO-CORPUS: a reminder about emails is a reminder
    if (/\b(check|refresh|sync|fetch|pull|update)\b.*\b(e-?mails?|mails?|inbox)\b/.test(t)
      || /\b(any|is there|do i have|have i got)\b.*\b(new|unread)\b/.test(t)
      || /\b(new|unread)\b.*\b(e-?mails?|mails?|messages)\b/.test(t)
      || /\b(what|which) (new )?(e-?mails?|mails?|messages?) (came|come|arrived|have arrived|did i get|do i have|have i got|are there)\b/.test(t)   // DEMO-CORPUS
      || /\b(anything|something|what'?s) new\b.*\b(inbox|e-?mails?|mails?)\b/.test(t)
      || /\b(any|new) (e-?mails?|mails?) (came|come|arrived|for me)\b/.test(t)
      || /\bhas anyone e-?mailed me\b/.test(t)
      || /\bwhat arrived in my inbox\b/.test(t)
      || /\b(e-?mail|mail|inbox)\b.*\b(check koro|refresh koro|ache ki|ashche ki|dekhao)\b/.test(t)
      || /\bnotun (e-?mail|mail)\b/.test(t)) return { intent: 'EMAIL_FETCH' };
    return null;
  },

  // ── EMAIL_SEARCH: find a particular email (after EMAIL_FETCH, which keeps "new/unread/check") ──
  (m, t) => {
    if (!/\b(e-?mails?|mails?|inbox|messages?)\b/.test(t)) return null;
    if (/\b(draft|write|compose|reply|respond|ignore|hide|mute|block|filter|only show|from now on|prioriti[sz]e|save|vault|delete|remove)\b/.test(t)) return null;
    const { parseEmailSearch, looksLikeSearch } = require('../email/email-search-parse');
    if (!looksLikeSearch(t) || !parseEmailSearch(t)) return null;
    return { intent: 'EMAIL_SEARCH' };
  },

  // ── DATA_DELETE ──────────────────────────────────────────────────────────
  (m, t) => {
    if (HOW_QUESTION.test(t) || OTHER_THINGS.test(t)) return null;
    const object = /\b(student|course|class|classes|section|schedule|entry|lecture|session|list)\b|\b[a-z]{2,4}\s?\d{3,4}\b/i;
    const en = new RegExp(`^${POLITE}(delete|remove|drop|erase|get rid of)\\b`).test(t);
    const bn = /\b(delete koro|delete kore dao|muche felo|muchhe felo|remove kore dao|remove koro|bad dao)\b/.test(t);
    if ((en || bn) && object.test(t)) return { intent: 'DATA_DELETE' };
    return null;
  },

  // ── DATA_EDIT ────────────────────────────────────────────────────────────
  (m, t) => {
    if (HOW_QUESTION.test(t) || OTHER_THINGS.test(t)) return null;
    if (/\b(marks?|attendance|scores?|grades?|model)\b/.test(t)) return null;      // marks/attendance edits are SHADSYNC_UPDATE territory
    const object = /\b(name|naam|section|room|class|classes|course|time|id|spelling|schedule|student)\b|\b[a-z]{2,4}\s?\d{3,4}\b/i;
    const en = new RegExp(`^${POLITE}(change|edit|modify|rename|correct|fix|update|move|switch)\\b`).test(t);
    const bn = /\b(change koro|change kore dao|thik koro|soriye dao|e koro)\b/.test(t) || /\bnaam ta\b.*\bkoro\b/.test(t);
    if ((en || bn) && object.test(t)) return { intent: 'DATA_EDIT' };
    return null;
  },

  // ── DATA_ADD ─────────────────────────────────────────────────────────────
  (m, t) => {
    if (HOW_QUESTION.test(t) || OTHER_THINGS.test(t)) return null;
    if (/\b(marks?|scores?|attendance)\b/.test(t)) return null;                      // entering marks/attendance is SHADSYNC_UPDATE
    const object = /\b(student|course|class|classes|section|schedule|entry|list)\b|\b[a-z]{2,4}\s?\d{3,4}\b/i;
    const en = new RegExp(`^${POLITE}(add|create|register|enrol|enroll|set up)\\b`).test(t);
    const bn = (/\b(add koro|banao|jog koro)\b/.test(t) && /\b(notun|student|course|class)\b/.test(t)) || /\benrol koro\b/.test(t);
    if ((en || bn) && object.test(t)) return { intent: 'DATA_ADD' };
    return null;
  },

  // ── MEMORY_STATUS (before SCHEDULE: "how well do you know my schedule") ──
  (m, t) => {
    if (/\b(vault|save|store)\b/.test(t)) return null;
    if (/\byou(r)?\b.*\b(learn(ed|t|ing)?|memor(y|ised|ized)|remember|know (about )?me|know my|picked up|getting better)\b/.test(t)
      || /\bmemory (stats|status)\b|\bself[- ]?learning\b/.test(t)
      || /\b(tumi|tomar)\b.*\b(shikhecho|shikhe|learning|jano|mone ache)\b/.test(t) || /\btomake\b.*\bmone ache\b/.test(t)) return { intent: 'MEMORY_STATUS' };
    return null;
  },

  // ── SHADSYNC_UPDATE: entering marks / attendance (handler parses the raw message) ──
  (m, t) => {
    if (HOW_QUESTION.test(t) || /\b(vault|e-?mail|mail|note|link|password|reminder|remind|portal)\b/.test(t)) return null;
    if (/\b(show|what|what's|how many|who|list|which|average|total|display|compare|change|update|correct|fix|modify|open|go to)\b/.test(t)) return null;
    const subject = /\b(marks?|scores?|attendance|absent|absentees|numbers?)\b/.test(t);
    const verb = /\b(enter|input|record|log|type in|key in|take|save|start|let me type)\b/.test(t);
    const bn = /\b(marks? entry (korbo|koro)|attendance nite chai|input dibo|number gula input)\b/.test(t) || (/\babsent\b/.test(t) && /\brecord koro\b/.test(t));
    const markPresent = /\bmark\b.*\b(present|absent)\b|\b(present|absent)\s+mark koro\b/.test(t);   // "mark all students present"
    if ((verb && subject) || bn || markPresent) return { intent: 'SHADSYNC_UPDATE' };
    return null;
  },

  // ── SCHEDULE_QUERY: reading the timetable ────────────────────────────────
  (m, t) => {
    const myDay = /\bmy day\b.*\blook like\b|\bhow does my day look\b/.test(t);   // QA: "my day was bad" is not a timetable ask
    if (!/\b(class|classes|lectures?|timetable|schedule|routine)\b/.test(t) && !myDay) return null;
    if (/\b(add|delete|remove|change|edit|move|rename|set up|create|cancel|remind|reminder|notify|alert|ping|enter|record|take attendance|marks|attendance|muche|soriye|banao|jog koro)\b/.test(t)) return null;
    if (/\b(clo|co\d|po\d|students?|result|grade|portal|upload|prepare|failing)\b/.test(t)) return null;
    if (/\b(tips|advice|ideas|suggestions|strategies|teaching|teach|how to)\b/.test(t)) return null;
    // DEMO-CORPUS: lead-ins ("hey dash, can you ...") are skipped; "any class today", "read my schedule", "what does my day look like"
    const body = t.replace(POLITE_LEAD, '');
    if (/^(what|which|when|where is|where's|do i have|am i free|is there|are there|any|anything|how many|list|show|read|tell me|give me|what's|amar|my)\b/.test(body)
      || myDay
      || /\b(koyta|kokhon|ache ki|ache\?|dekhao)\b/.test(t)) return { intent: 'SCHEDULE_QUERY' };
    return null;
  },

  // ── SHADSYNC_QUERY: the teacher's own course data ────────────────────────
  (m, t) => {
    if (/\b(portal|enter|input|record|log|take|save|start|type|update|irregular)\b/.test(t)) return null;
    const strong = /\b(clo|co|po)\s?\d?\s*attain/.test(t) || /\battainment\b/.test(t) || /\bbelow \d+\s*%/.test(t) || /\bat-?risk\b/.test(t)
      || /\b(weak|failed|failing)\s+(clos?|cos?)\b|\bfailed clo|\bclo\s?\d\b.*\battained\b|\battained\b.*\bclo/.test(t)
      || /\b(weakest|lowest|strongest|worst)\b.*\b(clo|co|po|outcome)s?\b|\b(clo|co|po|outcome)s?\b.*\b(weakest|lowest|strongest|worst)\b/.test(t)
      || /\bniche\b.*\bstudent|\bstudent\b.*\bniche\b|\battendance koto\b|\bweak clo\b|\bclo\b.*\bweak\b|\bperforming against (the )?threshold\b/.test(t);
    const attendanceOf = /\battendance\b/.test(t) && /\b(what is|what's|show me|koto)\b/.test(t) && courseCode(m) && /'s attendance|\bs attendance\b|\ber attendance\b/.test(t);
    if (strong || attendanceOf) return { intent: 'SHADSYNC_QUERY', entities: { course_code: courseCode(m) } };
    return null;
  },

  // ── DIU_PORTAL_QUERY: results / grades in the DIU portal (handler reads raw_query only) ──
  (m, t) => {
    if (/\b(clo|co\d|po\d|attainment|threshold|below|at-?risk|enter|input|record|log|update|change|open|go to)\b/.test(t)) return null;
    const asks = /\b(who|which students?|how many|list|show|what'?s|what is|give me)\b/.test(t);
    const topic = /\b(fail(ed)?|pass(ed)?|grade [a-f]|lowest|highest|pass rate|grade distribution|grand total|irregular attendance|ct scores?|gpa|cgpa|ranking|scored)\b|(?<![a-z])a\+/.test(t);
    const bn = /\bke ke fail\b|\bkoyjon (pass|fail)\b|\bgrade distribution\b|\bsob theke beshi number\b/.test(t);
    if ((asks && topic) || bn) return { intent: 'DIU_PORTAL_QUERY' };
    return null;
  },

  // ── BLOOM_GENERATE: build a quiz / lesson plan FROM a source document ─────
  (m, t) => {
    const made = /\b(generate|make|create|build|prepare|produce|write|turn|toiri koro|banao|banai dao)\b/.test(t);
    const thing = /\b(quiz|lesson plan|lesson outline|test paper|exam|worksheet|practice questions|multiple choice|mcq|questions?|question paper|test)\b/.test(t);
    const source = /\b(pdf|file|notes|slides|chapter|syllabus|document|outline|textbook|uploaded|attached|bank|theke|diye)\b/.test(t);
    if (made && thing && source) return { intent: 'BLOOM_GENERATE' };
    return null;
  },

  // ── needsModel: the intent is certain, the entities come from the model ───
  (m, t) => {   // REMINDER_SET (reminder text and time)
    if (/\b(vault|don'?t notify)\b/.test(t)) return null;
    if (/\b(e-?mail|mail)\b/.test(t) && !REMINDER_LEAD.test(t)) return null;   // "email me a reminder" is not one; "remind me to check the emails" is
    if (/\b(remind me|set (a |an )?(reminder|alarm)|reminder (set|dao|koro)|notify me|alert me|ping me|don'?t let me forget|mone koriye dio|mone koriye|amake janio|reminder dao|bhule jeno na)\b/.test(t)) return { intent: 'REMINDER_SET', needsModel: true };
    return null;
  },
  (m, t) => {   // REMINDER_LIST (DASH-4): "what are my reminders", "show upcoming reminders"
    if (/\b(remind me|set|add|create|new)\b/.test(t)) return null;
    if (/\breminders?\b/.test(t) && /\b(what|which|show|list|my|upcoming|pending|any|koyta|dekhao)\b/.test(t)) return { intent: 'REMINDER_LIST' };
    return null;
  },
  (m, t) => {   // LESSON_LOG (DASH-3): "covered sampling theorem in ICE301 today", "log lesson for ICE301: ..."
    if (HOW_QUESTION.test(t) || /\b(vault|remind|e-?mail|quiz|generate|plan)\b/.test(t)) return null;
    const code = courseCode(m);
    if (!code || /\?\s*$/.test(t)) return null;
    if ((/^(i\s+|today i\s+)?(covered|taught)\b/.test(t) && /\b(today|in class|in today'?s class|this class|in the lecture)\b/.test(t) && !/\b(grading|marking|checking|for \d+ years?)\b/.test(t)) || /\b(log|record|save)\s+(the\s+|a\s+|today'?s\s+)?(lesson|topic|class topic)\b/.test(t)) return { intent: 'LESSON_LOG', entities: { course_code: code } };
    return null;
  },
  (m, t) => {   // VAULT_DELETE / REMINDER_CANCEL (DASH-2/4): never answered "Deleted" by the plain chat
    if (HOW_QUESTION.test(t)) return null;
    const del = /^(please\s+)?(delete|remove|erase|cancel|drop|muche dao|bad dao)\b/.test(t);
    if (del && /\breminders?\b/.test(t)) return { intent: 'REMINDER_CANCEL' };
    if (del && (/\bvault\b/.test(t) || /\b(note|link|password|file)\b/.test(t) || /\b[\w\-]+\.[a-z0-9]{2,5}\b/.test(t))) return { intent: 'VAULT_DELETE' };
    return null;
  },
  (m, t) => {   // VAULT_SEARCH (query)
    if (/\b(e-?mail|mail)\b/.test(t)) return null;
    if (require('./pc-ask').isWebAsk(t)) return null;   // CHAT-ROUTE: "open google.com" is the browser's, not a vault file
    // DEMO-CORPUS: "what link have I saved in the vault", "which links are in my vault", "what did I just save",
    // "show my saved links": a question about what is kept is a search, never a save.
    // QA: "have I saved the marks", "which students have I kept in section A" are about course data, not the vault
    const courseData = /\b(marks?|attendance|students?|clos?|results?|grades?|sections?|scores?)\b/.test(t) && !/\bvault\b/.test(t);
    if (!courseData && !/^what is an? vault\b/.test(t.replace(POLITE_LEAD, ''))
      && VAULT_QUESTION.test(t.replace(POLITE_LEAD, '')) && VAULT_KEPT.test(t)) return { intent: 'VAULT_SEARCH', needsModel: true };
    const find = /\b(find|search|where is|where's|where did|look up|locate|what did i save|khuje dao|ber koro|kothay rakhsilam|do i have .* saved)\b/.test(t);
    const place = /\b(vault|saved|stored|save kora|rakhsilam|link|password|note|notes|file|files|pdf|document|doc|sheet|slides?)\b/.test(t)
      || /\b[\w\-]+\.(pdf|docx?|xlsx?|pptx?|txt|csv|md|png|jpe?g|zip)\b/.test(t);
    // "open budget.xlsx", "open my midterm file"
    if (/^(please\s+)?(open|show me|fetch|get)\b/.test(t) && (/\b[\w\-]+\.[a-z0-9]{2,5}\b/.test(t) || /\b(my )?[\w\- ]{2,40}\s(file|pdf|document|note)\b/.test(t))
      && !/\b(portal|blc|email|inbox|schedule|settings|bloom|shadsync)\b/.test(t)) return { intent: 'VAULT_SEARCH', needsModel: true };
    if (find && place) return { intent: 'VAULT_SEARCH', needsModel: true };
    // DASH-UI5: "find a3-chalkfile", "search for lab_report_v2": a short find with a file-like name
    // (underscore, or a hyphen next to a letters+digits part). "find a step-by-step guide", "find a COVID-19 article" stay chat.
    const fileLike = /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/.test(t)
      || /(?:^|\s)(?=[a-z0-9-]*\b(?:[a-z]+\d|\d+[a-z])[a-z0-9]*\b)[a-z0-9]+(?:-[a-z0-9]+)+(?=[\s?!.,]|$)/.test(t);
    if (fileLike && t.split(/\s+/).length <= 6
      && /^(please\s+)?(find|search( for)?|look (up|for)|locate|where is|where's)\b/.test(t)) return { intent: 'VAULT_SEARCH', needsModel: true };
    // DASH-2: "open X from the vault", "show my vault files", "what's in my vault"
    if (/\bvault\b/.test(t) && /\b(open|show|list|get|fetch|what'?s in|what is in|dekhao)\b/.test(t) && !/\b(save|store|add|create|make|write|put|keep)\b/.test(t)) return { intent: 'VAULT_SEARCH', needsModel: true };
    return null;
  },
  (m, t) => {   // VAULT_SAVE (content, url, password)
    if (/\b(e-?mail|mail|find|search|where|look up|locate|khuje|ber koro)\b/.test(t)) return null;
    if (VAULT_QUESTION.test(t.replace(POLITE_LEAD, ''))) return null;   // DEMO-CORPUS: "which link did I save" asks
    const save = /\b(save|store|keep|remember|put|add|write down|rakho|jog koro|save koro|save kore rakho)\b/.test(t)
      || (/\b(create|make|write|new)\b/.test(t) && /\b(note|file|link|vault)\b/.test(t));
    const target = /\b(vault|link|password|login|note|document)\b/.test(t) || /\b(file|ta)\b.*\bvault\b/.test(t) || /\bfile\b.*\.[a-z0-9]{1,5}\b/.test(t);
    if (save && target && (/\bvault\b/.test(t) || /\b(link|password|login|note)\b/.test(t) || /\bfile\b/.test(t))) return { intent: 'VAULT_SAVE', needsModel: true };
    return null;
  },
  (m, t) => {   // BLOOM_CLO_MAP (clo_text)
    const outcomes = /\b(clos?|course outcomes?|learning outcomes?|outcomes?)\b/.test(t);
    const bloom = /\b(bloom|bloom's|blooms|cognitive level|action verbs?|measurable|verbs)\b/.test(t);
    if (outcomes && bloom) return { intent: 'BLOOM_CLO_MAP', needsModel: true };
    return null;
  },

  // ── GENERAL_CHAT: greetings, thanks, plain knowledge questions ───────────
  (m, t) => {
    const words = t.split(/\s+/).length;
    if (words <= 6 && /^(hi|hello|hey|good (morning|afternoon|evening)|thanks?|thank you|thanks a lot|you'?re (awesome|great|amazing)|dhonnobad|ki khobor|kemon acho|tumi ke)\b/.test(t)) return { intent: 'GENERAL_CHAT' };
    if (/^(give me tips|any tips|tips for|advice on|how do i stay)\b/.test(t) && !/\b(clo|email|mail|vault|marks|attendance|portal|attainment)\b/.test(t)) return { intent: 'GENERAL_CHAT' };
    if (/(er rajdhani ki|ta ki bujhiye dao)\??$/.test(t)) return { intent: 'GENERAL_CHAT' };
    const appTerms = /\b(clo|co\d|po\d|class|classes|course|student|students|email|mail|vault|password|portal|marks|attendance|schedule|attainment|quiz|result|grade|pass|rate|bloom level|outcome|remind|model)\b/;
    if (/^(explain what|what is|what's|who invented|who was|can you help me understand|tell me about|write a short poem|what's the difference)\b/.test(t) && !appTerms.test(t)) {
      return { intent: 'GENERAL_CHAT' };
    }
    return null;
  },
];

/**
 * @param {string} message
 * @returns {{intent:string, confidence:number, entities:object, raw_query:string, source:'rule', needsModel?:boolean} | null}
 */
function classifyByRules(message) {
  const m = String(message || '').trim();
  if (!m || m.length > 300) return null;
  const t = fixTypos(m.toLowerCase().replace(/\s+/g, ' '));
  for (const rule of RULES) {
    const r = rule(m, t);
    if (r) {
      return {
        intent: r.intent, confidence: 1,
        entities: { course_code: null, student_name: null, datetime: null, reminder_text: null, model: null, email_category: null, portal: null, clo_text: null, ...(r.entities || {}) },
        raw_query: m, source: 'rule', ...(r.needsModel ? { needsModel: true } : {}),
      };
    }
  }
  return null;
}

module.exports = { classifyByRules, courseCode, fixTypos };
