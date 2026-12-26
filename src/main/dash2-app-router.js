'use strict';
/**
 * dash2-app-router.js (DASH2-5) — DASH runs FacultyMind by voice or by a line typed to the overlay.
 *
 * DASH's companion calls hooks.routeToApp(text, { source, heardAt }) before its own routing
 * (dash2-host.js setAppRouter). route() answers in a few milliseconds, with no model call:
 *   true  -> FacultyMind takes the ask: the turn runs in the background through the chat's own
 *            handleAiSend (same handlers, same replies, same confirm buttons), lands in the main and
 *            the floating chat as one DASH turn, the window comes to the front, and a one-line
 *            summary is shown (and, for a spoken ask, said) on DASH's overlay.
 *   false -> DASH's own routing: the screen, PC control, Hands, Guide, general questions.
 *
 * decide() is the whole judgement, rules only:
 *   1. hero phrases (BAETE export, the last analysed question paper)
 *   2. DASH's things: another app named (Chrome, Gmail, Word ...), DASH's own dashboard
 *   3. "open / go to / <screen> kholo": FacultyMind's screens
 *   4. intent-rules + entity-fixups (the chat's instant path), gated so screen talk stays DASH's
 *   5. a saved vault title, an email summary
 *   6. anything else that names a FacultyMind thing (CLO, course code, vault, Bloom's ...) -> FacultyMind
 * Student data: no new model calls here. FacultyMind's handlers keep their pii-guard; nothing in
 * this file sends text anywhere but to FacultyMind's own window and DASH's local overlay.
 */

const rules = require('../modules/ai/intent-rules');
const fixups = require('../modules/ai/entity-fixups');
const emailDraft = require('../modules/email/email-draft');   // EMAIL-REPLY
const emailFocus = require('../modules/email/email-focus');   // EMAIL-FOCUS
const heardNames = require('./dash2-heard-names');            // HEARD-NAMES

// ── words ───────────────────────────────────────────────────────────────────

const SCREENS = [
  { view: 'blooms', mode: 'btn-mode-syllabus', label: 'Syllabus Doctor', re: /^(the )?syllabus( doctor| checker| analy[sz]er)?$/ },
  { view: 'blooms', mode: 'btn-mode-clo', label: 'the CLO Mapper', re: /^(the )?(clo|question paper) (mapper|mapping|analy[sz]er)$/ },
  { view: 'blooms', mode: 'btn-mode-kb', label: 'the Knowledge Base', re: /^(the )?(clo )?knowledge ?base$/ },
  { view: 'blooms', mode: 'btn-mode-lesson', label: 'Lesson Plan', re: /^(the )?lesson plan(ner|s)?$/ },
  { view: 'blooms', label: "Bloom's Engine", re: /^(the )?(bloom'?s?|blooms?)( taxonomy)?( engine)?$/ },
  { view: 'shadsync', label: 'ShadSync OBE', re: /^(the )?(shad ?sync|shad ?sink|obe)( obe)?( engine)?$/ },
  { view: 'schedule', label: 'Schedule', re: /^(the |my )?(schedule|timetable|time table|routine|class schedule|class routine)$/ },
  { view: 'email', label: 'Email', re: /^(the |my )?(e-?mails?|e-?mail intel(ligence)?|inbox|mail ?box|mails?)$/ },
  { view: 'vault', label: 'Vault', re: /^(the |my )?(local )?(vault|stash ?board)$/ },
  { view: 'diu-portal', label: 'DIU Teachers Portal', re: /^(the )?((diu )?teachers?'? portal|diu( teachers?'?)? portal|diu|portal)$/ },
  { view: 'portal', label: 'Quick Portal', re: /^(the )?(quick portals?|portals|blc( portal)?|e-?learning( portal)?)$/ },
  { view: 'settings', label: 'Settings', re: /^(the |my )?(facultymind'?s? |faculty mind'?s? |app )?(settings|preferences)$/ },
  { view: 'chat', label: 'DASH chat', re: /^(the )?(dash( ai)?( chat)?|chat|ai chat)$/ },
];

const NAV_EN = /^(?:open(?: up)?|go to|goto|go back to|take me to|switch to|navigate to|bring up|pull up|jump to|launch|show(?: me)?|display)\s+(.+?)(?:\s+(?:screen|page|tab|module|section|view|window|mode))?$/;
const NAV_BN = /^(?:amar\s+)?(.+?)(?:\s+(?:screen|page|tab))?\s+(?:kholo|khulo|khule dao|open koro|e jao|te jao|ey jao|a jao|e niye jao|niye jao|dekhao)$/;

// Another app on the PC: DASH's Hands / Guide, never FacultyMind (unless the vault is named).
const OTHER_APP = /\b(chrome|google chrome|edge|firefox|browser|gmail|outlook|(ms |microsoft )?word (doc|document|file|app)|in word|open word|excel|powerpoint|notepad|whatsapp|telegram|messenger|facebook|youtube|google|spotify|file explorer|explorer|vs ?code|visual studio|terminal|command prompt|cmd|zoom|ms teams|microsoft teams|skype|windows|desktop|task manager|calculator|camera|photos|discord|slack)\b/;
// The screen in front of the person: DASH can see it, FacultyMind cannot.
const TIME_THIS = /\bthis (morning|afternoon|evening|night|week|weekend|month|semester|term|year|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g;
const DEICTIC = /\b(this|these|those|here)\b|\b(on|in) (my|the) screen\b|\b(selected|highlighted)\b|\bthat (button|window|tab|page|link|text|error|file|word|line|box|field|menu|icon)\b/;
const PC_VERB = /^(click|double click|right click|tap|press|hit|scroll|type|select|highlight|drag|drop|close|minimi[sz]e|maximi[sz]e|copy|paste|undo|redo|zoom|resize|play|pause|mute|unmute|turn (up|down)|volume|read (this|that|the screen))\b/;
// DASH's own window ("open the dashboard"): FacultyMind's DASH tab, opened by DASH's own handler.
const DASH_HOME = /\b(dashboard|home (screen|window|page))\b/;

const DEPT_CODE = /\b(ice|cse|eee|swe|cis|ete|mct|nfe|mat|math|phy|chem|che|eng|bba|ged|txe|law|pha|ece|cs|it|te|ce|me)[\s-]?(\d{3,4}[a-z]?)\b/i;
// A file on the PC ("notes.txt", "Week Plan.docx") or one of its own folders ("in my documents", "a folder called X").
const PC_FILE = /(?:^|[\s"'“(])[\w][\w.()&,+-]{0,80}\.(?:pdf|docx?|xlsx?|xlsm|pptx?|txt|csv|md|json|png|jpe?g|gif|webp|zip|html?)(?=$|[\s"'”),.?!])/i;
const PC_FOLDER = /\b(?:in|inside|into|from|on|to|under) (?:my |the )?(?:downloads?|documents|desktop|pictures|photos|music|videos|recycle bin)\b|\b(?:my|the) (?:downloads?|documents|desktop|pictures) folder\b|\b(?:folder|file) (?:called|named)\b|\b(?:a|the|this|that|another) (?:new )?folder\b/i;
// Strong FacultyMind words: the ask is FacultyMind's even when no rule matched it.
const FM_TERM = /\b(clos?|plos?|course outcomes?|program outcomes?|co\s?\d|po\s?\d|bloom'?s?|blooms|baete|shad ?sync|obe|attainment|syllabus|question papers?|marks? sheets?|lesson plans?|lesson log|vault|reminders?|facultymind|faculty mind|teachers? portal|diu portal|blc)\b|\bmy (class|classes|lectures?|e-?mails?|inbox|marks|attendance|schedule|routine|timetable|students?|courses?|sections?)\b/;

// ── SHELL-P6: a hero phrase typed into FacultyMind's own chat ──
// The hero rules were made for a few spoken words. In the chat people write whole sentences ("write a
// paragraph about the BAETE report for my dean", "my last paper on signal processing got accepted"), and those
// must stay chat. Typed there, a hero phrase is taken only when the sentence is an order for that very thing:
// it starts with a verb of that kind (after "please", "can you" and the like), is short, and does not ask for
// writing about it. The bare name is an order too ("BAETE report for ICE301").
const TYPED_LEAD = /^(?:(?:hey|hi|ok|okay)[,\s]+)?(?:dash[,\s]+)?(?:please[,\s]+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|i'd\s+like\s+(?:you\s+)?to\s+)?/i;
const TYPED_VERB = {
  baete: /^(?:export|download|print|generate|create|make|produce|prepare|save|get|give\s+me|build)\b|^(?:(?:the|my)\s+)?baete\s+(?:report|pdf|export)\b/i,
  lastPaper: /^(?:open|show(?:\s+me)?|bring\s+up|view|display|load|pull\s+up|go\s+to|see)\b/i,
};
const TYPED_WRITING = /\b(?:about|summary|summari[sz]e|paragraph|e-?mail|letter|essay|explain|describe|draft|write|compare)\b/i;
const TYPED_NOT_A_PAPER = /\b(?:attainment|marks?|grades?|results?|shad ?sync|cgpa)\b/i;
/** Is this typed sentence an order for the hero phrase `kind` ('baete' | 'lastPaper')? */
function typedOrder(text, kind) {
  const t = String(text || '').trim().replace(TYPED_LEAD, '');
  if (!TYPED_VERB[kind] || !TYPED_VERB[kind].test(t)) return false;
  if (t.split(/\s+/).length > 14 || TYPED_WRITING.test(t)) return false;
  if (kind === 'lastPaper' && TYPED_NOT_A_PAPER.test(t)) return false;
  return true;
}

// ── DASH2-5c: how offline speech-to-text writes FacultyMind's words (voice asks only) ──
const DIGIT = { zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
const DTOK = '(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine|\\d)';
const DEPT_SPOKEN = '(ice|ic|i c|cse|eee|swe|cis|ete|mct|i c e|c s e|e e e|s w e|c i s|e t e)';
const toDigits = (s) => s.trim().split(/\s+/).map(w => DIGIT[w.toLowerCase()] ?? w).join('');
const BAETE_NEAR = '(?:reports?|exports?|pdfs?|criteria|accreditation)';

function fixSpoken(text) {
  let s = String(text || '');
  s = s.replace(/\b(?:shad|chad|shed)\s?(?:sink|sync|sinc|synch)\b/gi, 'ShadSync');
  s = s.replace(/\b(?:blooms|bloom's|blum's|blums|blumes)\b(?!\s+(?:in|of)\s+(?:the\s+)?(?:garden|spring))/gi, "Bloom's");
  s = s.replace(/\bb\s+a\s+e\s+t\s+e\b|\bbaity\b|\bbaety\b/gi, 'BAETE');
  // "bait" only next to report / export / criteria ("the bait shop" stays)
  s = s.replace(new RegExp('\\bbait\\b(?=\\s+(?:\\w+\\s+)?' + BAETE_NEAR + '\\b)', 'gi'), 'BAETE')
    .replace(new RegExp('(\\b' + BAETE_NEAR + '\\s+(?:\\w+\\s+)?(?:the\\s+)?)bait\\b', 'gi'), '$1BAETE');
  // course codes: "ice three oh one", "ice 3 0 1", "i c e 301", "cse four nine nine"
  s = s.replace(new RegExp('\\b' + DEPT_SPOKEN + '\\s+((?:' + DTOK + '\\s+){2,3}' + DTOK + ')\\b', 'gi'),
    (_, d, n) => d.replace(/\s+/g, '').toUpperCase() + toDigits(n));
  s = s.replace(new RegExp('\\b' + DEPT_SPOKEN + '\\s?(\\d{3,4})\\b', 'gi'), (_, d, n) => d.replace(/\s+/g, '').toUpperCase() + n);
  // "c l o two", "see low 2", "clo three" -> CLO2 / CLO3
  s = s.replace(new RegExp('\\b(?:c\\s+l\\s+o|see\\s+low|sea\\s+low|c\\s+low|clo)\\s+(' + DTOK + ')\\b(?!\\s*(?:prices?|cost))', 'gi'),
    (_, n) => 'CLO' + toDigits(n));
  return s;
}

/** HEARD-NAMES: a spoken ask with FacultyMind's own names put right. isKnown: an app or a site of the PC by that name. */
function fixVoice(text, { db = null, isKnown } = {}) {
  let s = fixSpoken(heardNames.heardClos(heardNames.heardBaete(text)));
  let codes = [];
  if (db && /\d{3}/.test(s)) { try { codes = db.prepare('SELECT DISTINCT code FROM courses').all().map((r) => r.code); } catch (_) { codes = []; } }
  s = heardNames.heardCourse(s, codes);
  const d = decide(s, { db });
  if (!(d.handled && (d.kind !== 'intent' || d.intent))) {
    const whole = heardNames.clippedOpen(s);
    if (whole && decide(whole, { db }).kind === 'nav') return whole;
  }
  if (d.handled && d.kind !== 'intent') return s;                 // understood as it is
  if (d.handled && d.intent) return s;
  return heardNames.heardScreen(s, { isKnown }) || s;
}

// ── the judgement ───────────────────────────────────────────────────────────

/** The words with a wake word / politeness in front and punctuation at the end taken off (case kept). */
function cleanWords(text) {
  let s = String(text || '').trim().replace(/\s+/g, ' ');
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s.replace(/^(?:hey|hi|ok|okay|so|now|and|dash|ড্যাশ)[,!.:]?\s+/i, '')
      .replace(/^(?:please|kindly|can you|could you|would you|will you|i want to|i'd like to|i would like to|let's|lets|just)\s+/i, '');
    if (s === before) break;
  }
  return s.replace(/[\s,]*(?:please|for me|now|dash)?[\s.!?]*$/i, '').trim();
}

function courseIn(t, db) {
  const m = DEPT_CODE.exec(t);
  if (m) return (m[1] + m[2]).toUpperCase();
  if (db) {
    try {
      for (const r of db.prepare('SELECT DISTINCT code FROM courses').all()) {
        const code = String(r.code || '').toLowerCase().replace(/\s+/g, '');
        // DASH-W8: a course code is data, so its regex characters are escaped first ("c++101", "ice(301)")
        const esc = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (code && new RegExp('\\b' + esc.replace(/^([a-z]+)(\d)/, '$1\\s?-?$2') + '\\b').test(t)) return code.toUpperCase();
      }
    } catch (_) { /* no courses table */ }
  }
  return null;
}

/** A vault item whose title holds every search word of the ask. Titles are local plain text. */
function vaultHas(db, text) {
  if (!db) return false;
  const words = fixups.vaultQuery(text).toLowerCase().split(/\s+/)
    .filter(w => w.length >= 3 && !/^(notes?|files?|links?|passwords?|documents?|docs?|pdfs?|delete|remove|erase|cancel|drop)$/.test(w));
  if (!words.length) return false;
  try {
    return db.prepare('SELECT title FROM vault_items').all()
      .some(r => { const title = String(r.title || '').toLowerCase(); return words.every(w => title.includes(w)); });
  } catch (_) { return false; }
}

const no = (why) => ({ handled: false, why });

/**
 * Is this ask FacultyMind's? Rules only, a few milliseconds, never a model call.
 * @returns {{handled:boolean, why:string, kind?:'nav'|'intent'|'baete'|'lastPaper', text?:string,
 *            view?:string, mode?:string, label?:string, intent?:string, presetIntent?:object, course?:string}}
 */
function decide(text, { db = null } = {}) {
  const words = cleanWords(text);
  if (!words) return no('empty');
  const t = words.toLowerCase();
  const base = { handled: true, text: words };
  const course = courseIn(t, db);

  // EMAIL-REPLY: while a reply draft waits for approval, "send it" / "haa pathao" / "make it shorter" /
  // "discard" are about it. With no draft pending this is null, so "send" never reaches email.
  const draftTurn = emailDraft.followUpIntent(words);
  if (draftTurn) return { ...base, kind: 'intent', why: 'email reply draft', intent: draftTurn.intent, presetIntent: draftTurn };

  // 1. hero phrases (BAETE / OBE words win over "desktop": the PDF goes to the Desktop)
  if ((/\bbaete\b/.test(t) && /\b(report|pdf|export|download|print)\b/.test(t) && !/^(what|why|how|explain|tell me)\b/.test(t))
    || (/\b(export|download|print|generate|make|create|prepare)\b/.test(t) && /\b(obe|attainment|accreditation|shad ?sync)\b.*\b(report|pdf)\b/.test(t))) {
    return { ...base, kind: 'baete', why: 'BAETE report', course };
  }
  if (/\b(last|latest|recent|previous|most recent)\b/.test(t) && /\b(question papers?|papers?|bloom'?s? analys[ie]s|analys[ie]s|exam paper|question set)\b/.test(t)
    && !/\b(e-?mails?|mails?|inbox)\b/.test(t)) {
    return { ...base, kind: 'lastPaper', why: 'last analysed paper' };
  }

  // 2. DASH's things
  if (OTHER_APP.test(t) && !/\bvault\b/.test(t)) return no('another app');
  if (DASH_HOME.test(t) && !/\bportal\b/.test(t)) return no("DASH's dashboard");
  // DASH-FILES (2026-12-25): a file named by its extension, or one of the PC's own folders, is the PC's. DASH
  // reads, writes, moves and opens files; FacultyMind's chat cannot reach a path. Seen in the live benchmark:
  // "create a text file called todo.txt ... that says mark the quiz papers" was taken as a Bloom's request and
  // "what does class list.csv ... say" as a timetable question, and DASH then said nothing at all.
  // The vault is FacultyMind's own store, so an ask that names it stays.
  if ((PC_FILE.test(words) || PC_FOLDER.test(t)) && !/\bvault\b/.test(t)) return no('a file or folder on the PC');

  // 3. FacultyMind's screens
  const nav = NAV_EN.exec(t) || NAV_BN.exec(t);
  if (nav) {
    const name = nav[1].replace(/^(?:the |my )?(?:facultymind'?s? |faculty mind'?s? )/, '').trim();
    const screen = SCREENS.find(s => s.re.test(name));
    // "show my schedule" / "schedule dekhao" read the timetable (SCHEDULE_QUERY) instead
    const asks = /^show\b/.test(t) || /\bdekhao$/.test(t);
    if (screen && !(asks && screen.view === 'schedule')) {
      return { ...base, kind: 'nav', why: 'screen', view: screen.view, mode: screen.mode || null, label: screen.label };
    }
  }

  // EMAIL-REPLY: "reply to it / that email / Rahim's email" -> FacultyMind. "reply to THIS email" only when an
  // email was just opened/announced in FacultyMind; otherwise it is the one on screen (Gmail in Chrome): DASH.
  const replyHit = rules.classifyByRules(words);
  if (replyHit && replyHit.intent === 'EMAIL_REPLY' && (!DEICTIC.test(t) || emailDraft.hasRecentEmail())) return { ...base, kind: 'intent', why: 'email reply', intent: 'EMAIL_REPLY', presetIntent: replyHit };
  // EMAIL-FOCUS: 'open the email from X', 'summarise it', 'open number 2' share the chat's focus (same process). By voice a bare
  // 'open it' / 'this one' is FacultyMind's only when an email was in view in the last 5 minutes; otherwise it is the screen's.
  if (replyHit && replyHit.intent === 'EMAIL_FOCUS') {
    const c = emailFocus.parseCommand(words);
    const recent = c && c.kind === 'search' ? true : emailFocus.active(c && c.kind === 'pronoun' ? 5 * 60 * 1000 : undefined);
    if (recent && (c && c.kind === 'search' || !DEICTIC.test(t.replace(TIME_THIS, ' ')) || emailFocus.active())) return { ...base, kind: 'intent', why: 'email focus', intent: 'EMAIL_FOCUS', presetIntent: replyHit };
    return no('email words, no email in view');
  }

  const deictic = DEICTIC.test(t.replace(TIME_THIS, ' '));
  const named = FM_TERM.test(t) || !!course;

  // 4. the chat's rules (instant path)
  const hit = rules.classifyByRules(words);
  if (hit && hit.intent !== 'GENERAL_CHAT') {
    let quick = null;
    try { quick = fixups.quickEntities(hit.intent, words); } catch (_) { quick = null; }
    if (deictic && !quick && !named) return no('screen words (' + hit.intent + ')');
    const ok = (() => {
      switch (hit.intent) {
        case 'MEMORY_STATUS': return named;                       // "what have you learned about me" is DASH's memory
        case 'VAULT_SAVE':    return /\b(save|store|keep|vault|rakho)\b/.test(t) && (!!quick || /\bvault\b/.test(t));
        case 'VAULT_SEARCH':  return /\b(vault|saved?|stored?|kept|keep|save kora|rakhsilam)\b/.test(t) || vaultHas(db, words);
        case 'VAULT_DELETE':  return /\bvault\b/.test(t) || vaultHas(db, words);
        case 'EMAIL_DRAFT':   return !deictic;
        case 'EMAIL_MEMORY':  return true;                        // past mail, from the local memory
        case 'DATA_ADD': case 'DATA_EDIT': case 'DATA_DELETE': case 'SHADSYNC_UPDATE':
          return !PC_VERB.test(t) || named;
        default: return true;
      }
    })();
    if (ok) return { ...base, kind: 'intent', why: 'rule', intent: hit.intent, course: hit.entities?.course_code || course };
    return no('rule not clear enough (' + hit.intent + ')');
  }
  if (hit) return no('general chat');

  // 5. a saved vault title ("find chalkfile"), the inbox in words the rules leave to the model
  const title = db ? fixups.vaultTitleHit(db, words) : null;
  if (title) return { ...base, kind: 'intent', why: 'vault title', intent: 'VAULT_SEARCH', presetIntent: title };
  if (/\b(e-?mails?|inbox|mails?)\b/.test(t) && !deictic
    && (/\b(summar(y|ies|ise|ize)|digest|brief me|catch me up|latest|how many|any|kotogula|koyta)\b/.test(t) || /^(check|read|show|open)\b.*\bmy\b/.test(t))) {
    return { ...base, kind: 'intent', why: 'email', intent: 'EMAIL_FETCH',
      presetIntent: { intent: 'EMAIL_FETCH', confidence: 1, entities: {}, raw_query: words, source: 'rule' } };
  }

  // 6. it names a FacultyMind thing -> FacultyMind (the chat classifies it), else DASH
  if (deictic || PC_VERB.test(t)) return no('the screen');
  if (named) return { ...base, kind: 'intent', why: 'FacultyMind words', intent: null, course };
  return no('not a FacultyMind command');
}

// ── the reply line on the overlay ───────────────────────────────────────────

function summaryLine(result) {
  if (!result) return '';
  const raw = result.ok === false ? String(result.error || 'DASH could not answer.') : String(result.text || '');
  const plain = raw.replace(/\*\*|__|`/g, '').replace(/^[^\p{L}\p{N}"'(]+/u, '');
  const first = plain.split(/\n+/).map(s => s.trim()).find(Boolean) || '';
  if (first.length <= 160) return first;
  const cut = first.slice(0, 160);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 60 ? cut.slice(0, end + 1) : cut.slice(0, 157).trimEnd() + '…';
}

// ── in FacultyMind's window (serialised with toString(); runs in the renderer's main world) ──
/* eslint-disable no-var */
function applyTurn(phase, p) {
  var W = window, cs = W.chatSync, DA = W.DashActions;
  if (!cs) return false;
  W.__fmVoiceTurns = W.__fmVoiceTurns || {};
  W.sharedHistory = W.sharedHistory || [];
  var hist = W.sharedHistory;
  if (phase === 'start') {
    cs.appendUserMsg(p.user);
    hist.push({ role: 'user', content: p.user });
    var busy = null;
    try { busy = DA && DA.startSend ? DA.startSend(p.user, hist.length > 1) : null; } catch (_) { busy = null; }
    W.__fmVoiceTurns[p.id] = { th: cs.appendThinking(), busy: busy };
    return true;
  }
  var r = p.result || {};
  // SHELL-P6: 'act' is a hero phrase typed into the chat itself. The chat has shown the words and shows the
  // reply, so only the screen work below runs: neither may appear a second time.
  if (phase !== 'act') {
    var turn = W.__fmVoiceTurns[p.id];
    delete W.__fmVoiceTurns[p.id];
    if (turn) cs.removeThinking(turn.th);
    else { cs.appendUserMsg(p.user); hist.push({ role: 'user', content: p.user }); }   // the window reloaded mid-turn
    if (r.ok === false) {
      for (var i = hist.length - 1; i >= 0; i--) { if (hist[i].role === 'user' && hist[i].content === p.user) { hist.splice(i, 1); break; } }
      cs.appendAiMsg('⚠️ ' + (r.error || 'DASH could not answer.'));
    } else {
      // PRIV-EMAIL-HISTORY: an email reply is flagged; main also recognises it without the flag
      var entry = { role: 'assistant', content: r.text };
      if (r.keepLocal) entry.keepLocal = r.keepLocal;
      hist.push(entry);
      if (DA && DA.showResult) DA.showResult(r); else cs.appendAiMsg(r.text, (r.data && r.data.buttons) || []);
    }
    while (hist.length > 30) hist.shift();
    try { if (turn && turn.busy) turn.busy.done(r.branch); } catch (_) { /* the brain screen never breaks a turn */ }
  }

  var v = p.voice || {};
  var byId = function (id) { return document.getElementById(id); };
  var nav = function (view) { var el = document.querySelector('.nav-item[data-view="' + view + '"]'); if (el) el.click(); };
  var until = function (test, then, ms) {
    var t0 = Date.now();
    (function tick() {
      var ok = false;
      try { ok = test(); } catch (_) { ok = false; }
      if (ok) { then(); return; }
      if (Date.now() - t0 < (ms || 10000)) setTimeout(tick, 120);
    })();
  };
  if (v.view && !(r.data && r.data.action === 'navigate')) nav(v.view);
  if (v.mode) setTimeout(function () { var b = byId(v.mode); if (b) b.click(); }, 0);
  if (v.analysisId) {
    until(function () { return document.querySelector('.saved-analysis-open[data-id="' + v.analysisId + '"]'); },
      function () { document.querySelector('.saved-analysis-open[data-id="' + v.analysisId + '"]').click(); });
  }
  if (v.shadsync) {
    // ShadSync's own init (run by the nav click) rebuilds the course list and loads ICE301 first:
    // a marker option shows when that rebuild is done, then the course is chosen and, for the
    // BAETE report, the export button is pressed once the attainment has loaded.
    var sel = byId('shadsync-course-sel');
    if (!sel) return true;
    var loading = function () { var l = byId('shadsync-loading'); return !!l && !l.classList.contains('hidden'); };
    var mark = document.createElement('option');
    mark.value = '__fm_voice'; sel.appendChild(mark);
    nav('shadsync');
    var marked = function () { return !!sel.querySelector('option[value="__fm_voice"]'); };
    until(function () { return !marked() && !loading(); }, function () {
      var want = v.course ? String(v.course).toUpperCase() : sel.value;
      var has = [].some.call(sel.options, function (o) { return o.value === want; });
      if (!has) return;
      if (sel.value !== want) { sel.value = want; sel.dispatchEvent(new Event('change')); }
      if (!v.exportBaete) return;
      setTimeout(function () {
        until(function () { return !loading() && sel.value === want; }, function () {
          var b = byId('btn-shadsync-report');
          if (b && !b.disabled) b.click();
        }, 30000);
      }, 60);
    }, 15000);
    setTimeout(function () { if (marked()) mark.remove(); }, 15500);
  }
  return true;
}
/* eslint-enable no-var */

function rendererScript(phase, payload) {
  return '(' + applyTurn.toString() + ')(' + JSON.stringify(phase) + ',' + JSON.stringify(payload) + ')';
}

// ── the router ──────────────────────────────────────────────────────────────

/**
 * @param {object} deps
 *   handleAiSend({message, context, options}, presetIntent?) -> Promise<ai:send result>  (main.js)
 *   isLocked() -> boolean            FacultyMind's PIN lock: nothing runs while it is locked
 *   host  { say(text, ms), speak?(text) }   DASH's overlay (dash2-host.js)
 *   getWindow() -> BrowserWindow     FacultyMind's main window
 *   getDb() -> better-sqlite3 handle
 *   log(line)                        never given the person's words (they can hold student names)
 *   actDelayMs                       heroTurn: how long the screen work waits for the reply to show (tests: 0)
 */
function createAppRouter(deps = {}) {
  const handleAiSend = deps.handleAiSend;
  const isLocked = deps.isLocked || (() => false);
  const host = deps.host || null;
  const getWindow = deps.getWindow || (() => null);
  const getDb = deps.getDb || (() => null);
  const log = deps.log || (() => {});
  const actDelayMs = Number.isFinite(deps.actDelayMs) ? deps.actDelayMs : 250;
  const pending = new Set();
  let seq = 0;

  const liveWindow = () => { const w = getWindow(); return w && !(w.isDestroyed && w.isDestroyed()) ? w : null; };

  function front() {
    const w = liveWindow();
    if (!w) return;
    try {
      if (w.isMinimized && w.isMinimized()) w.restore();
      if (w.show) w.show();
      // Windows does not let a program that is not in front take the focus: asked from another app ("open the
      // schedule" while in Chrome), FacultyMind stayed behind it and only flashed in the taskbar. Being raised
      // above the others for a moment is allowed, and puts it in front (seen in the live benchmark, 2026-12-25).
      if (w.setAlwaysOnTop && w.isFocused && !w.isFocused()) {
        const pinned = Boolean(w.isAlwaysOnTop && w.isAlwaysOnTop());
        w.setAlwaysOnTop(true); if (w.moveTop) w.moveTop(); w.setAlwaysOnTop(pinned);
      }
      if (w.focus) w.focus();
    } catch (_) { /* window closing */ }
  }

  function overlay(line, source, ms) {
    if (!host || !line) return;
    try { host.say(line, ms || 6000); } catch (_) { /* overlay gone */ }
    if (source === 'voice' && typeof host.speak === 'function') { try { host.speak(line); } catch (_) { /* no voice */ } }
  }

  async function inRenderer(phase, payload) {
    const w = liveWindow();
    if (!w || !w.webContents) return false;
    try {
      return (await w.webContents.executeJavaScript(rendererScript(phase, payload), true)) === true;
    } catch (e) {
      log('[dash2-router] renderer: ' + e.message);
      if (phase === 'end' && payload.result) {   // the chat could not take the turn: the reply still shows
        const r = payload.result;
        try { w.webContents.send('ai:proactive', { text: r.ok === false ? '⚠️ ' + (r.error || '') : r.text, buttons: r.data?.buttons || [] }); } catch (_) { /* window gone */ }
      }
      return false;
    }
  }

  /** What FacultyMind answers, and what the window should do after it. */
  async function resultFor(d) {
    const db = getDb();
    if (d.kind === 'nav') {
      return { result: { ok: true, text: `Opening **${d.label}**.`, intent: 'NAV', data: { action: 'navigate', view: d.view }, branch: 'chat' },
        voice: d.mode ? { mode: d.mode } : {} };
    }
    if (d.kind === 'baete') {
      let codes = [];
      try { codes = db ? db.prepare('SELECT DISTINCT code FROM courses').all().map(r => String(r.code || '').toUpperCase().replace(/\s+/g, '')) : []; } catch (_) { codes = []; }
      if (d.course && codes.length && !codes.includes(d.course)) {
        return { result: { ok: true, intent: 'BAETE_EXPORT', text: `I couldn't find **${d.course}** in ShadSync. Your courses: ${codes.join(', ')}.`, data: null }, voice: {} };
      }
      const which = d.course ? `**${d.course}**` : 'the course open in ShadSync';
      return { result: { ok: true, intent: 'BAETE_EXPORT', branch: 'chat',
        // Said before the export runs, so it promises no place: the PDF goes to the real Desktop, or to
        // Documents when there is none (EXPORT-DESKTOP), and ShadSync's own message names the folder.
        text: `Exporting the BAETE report for ${which}. ShadSync is loading the attainment; it will say where the PDF was saved.`, data: null },
        voice: { shadsync: true, course: d.course || null, exportBaete: true } };
    }
    if (d.kind === 'lastPaper') {
      let row = null, full = null;
      try {
        const q = require('../database/queries/blooms-analyses');
        row = db ? q.listAnalyses(db, 1)[0] || null : null;
        full = row ? q.getAnalysis(db, row.id) : null;
      } catch (_) { row = null; }
      if (!row) {
        return { result: { ok: true, intent: 'BLOOM_LAST', text: "No question paper has been analysed yet. Opening Bloom's Engine → CLO Mapper: upload the paper there.",
          data: { action: 'navigate', view: 'blooms' } }, voice: { mode: 'btn-mode-clo' } };
      }
      const dist = (full && full.result && full.result.level_distribution) || {};
      const levels = Object.keys(dist).filter(k => dist[k]).map(k => `${k} ${dist[k]}`).join(' · ');
      const n = row.item_count;
      return { result: { ok: true, intent: 'BLOOM_LAST',
        text: `Your last analysed paper: **${row.course_code}** · ${n} question${n === 1 ? '' : 's'}${row.title ? ` (${row.title})` : ''}.`
          + (levels ? `\nBloom's levels: ${levels}.` : '') + "\nOpening it in Bloom's Engine → CLO Mapper.",
        data: { action: 'navigate', view: 'blooms' } }, voice: { mode: 'btn-mode-clo', analysisId: row.id } };
    }
    // the chat's own path: classify (rules first) -> module handler
    if (typeof handleAiSend !== 'function') return { result: { ok: false, error: 'FacultyMind is still starting.' }, voice: {} };
    const r = await handleAiSend({ message: d.text, context: {}, options: {} }, d.presetIntent || undefined);
    const voice = {};
    if (r && r.ok && r.data && r.data.action === 'open_shadsync') { voice.shadsync = true; voice.course = r.data.course_code || d.course || null; }
    return { result: r || { ok: false, error: 'No answer.' }, voice };
  }

  async function runTurn(d, source) {
    const id = 'fmv' + (++seq) + '-' + Date.now();
    front();
    await inRenderer('start', { id, user: d.text });
    let slow = null;
    if (d.kind !== 'nav') slow = setTimeout(() => overlay('Working on it in FacultyMind…', 'typed', 2500), 700);
    let out;
    try { out = await resultFor(d); } catch (e) { out = { result: { ok: false, error: e.message }, voice: {} }; } finally { if (slow) clearTimeout(slow); }
    await inRenderer('end', { id, user: d.text, result: out.result, voice: out.voice });
    overlay(summaryLine(out.result), source);
    log(`[dash2-router] ${source} -> ${d.kind}${d.intent ? ' ' + d.intent : ''}${d.view ? ' ' + d.view : ''}: ${out.result && out.result.ok === false ? 'error' : 'ok'}`);
    return { decision: d, result: out.result, voice: out.voice };
  }

  /** hooks.routeToApp: true = FacultyMind took the ask (the turn finishes in the background). */
  async function route(text, meta = {}) {
    let d;
    const voiced = !(meta && meta.source === 'typed');
    try { const said = voiced ? fixVoice(text, { db: getDb(), isKnown: meta && meta.isKnown }) : text; if (said !== text) log('[dash2-router] heard "' + String(text).slice(0, 60) + '" as "' + said.slice(0, 60) + '"'); d = decide(said, { db: getDb() }); } catch (e) { log('[dash2-router] decide: ' + e.message); return false; }
    if (!d.handled) return false;
    const source = meta && meta.source === 'typed' ? 'typed' : 'voice';
    if (isLocked()) {
      front();
      overlay('FacultyMind is locked. Enter your PIN in FacultyMind first.', source);
      log('[dash2-router] ' + source + ' -> ' + d.kind + ': locked');
      return true;
    }
    const p = runTurn(d, source).catch(e => { log('[dash2-router] turn: ' + e.message); return null; });
    pending.add(p);
    p.finally(() => pending.delete(p));
    route.last = p;
    return true;
  }

  /**
   * SHELL-P6: a hero phrase typed into FacultyMind's own chat ("export the BAETE report for ICE301", "open my
   * last question paper") does what it does when said to DASH. ai:send asks this first, with the words as typed.
   * Returns the chat's reply, or null (not a hero phrase, locked, or anything failed): the chat then handles the
   * message as before. Rules and a button press only: no model call. The chat shows the words and this reply;
   * the screen work runs a moment later (phase 'act'), once the reply is on screen.
   */
  async function heroTurn(text) {
    try {
      if (typeof text !== 'string' || isLocked()) return null;
      const d = decide(text, { db: getDb() });
      if (!d.handled || (d.kind !== 'baete' && d.kind !== 'lastPaper')) return null;
      if (!typedOrder(text, d.kind)) return null;   // a sentence that only mentions it stays chat
      const out = await resultFor(d);
      if (!out || !out.result) return null;
      const voice = out.voice || {};
      if (Object.keys(voice).length) {
        const p = new Promise((res) => setTimeout(res, actDelayMs))
          .then(() => inRenderer('act', { result: out.result, voice }))
          .catch((e) => { log('[dash2-router] act: ' + e.message); return false; });
        pending.add(p);
        p.finally(() => pending.delete(p));
      }
      log(`[dash2-router] chat -> ${d.kind}: ${out.result.ok === false ? 'error' : 'ok'}`);
      return out.result;
    } catch (e) {
      log('[dash2-router] hero: ' + e.message);
      return null;
    }
  }

  /** Tests / live checks: wait for every turn in flight. */
  // Calibration: do these two ways of saying it already mean the same FacultyMind order?
  route.same = (a, b) => {
    try {
      const x = decide(fixVoice(a, { db: getDb() }), { db: getDb() }), y = decide(fixVoice(b, { db: getDb() }), { db: getDb() });
      return Boolean(x.handled && y.handled && x.kind === y.kind && (x.view || '') === (y.view || '') && (x.mode || '') === (y.mode || '') && (x.intent || '') === (y.intent || '') && (x.course || '') === (y.course || '') && (x.kind !== 'intent' || x.intent));
    } catch (_) { return false; }
  };
  route.idle = () => Promise.all([...pending]);
  route.decide = (text) => decide(text, { db: getDb() });
  // EARLY-FM: while the person is still talking, may these words be FacultyMind's? Then no app is opened early.
  route.claims = (text, meta = {}) => { try { return decide(fixVoice(text, { db: getDb(), isKnown: meta.isKnown }), { db: getDb() }).handled === true; } catch (_) { return false; } };
  return { route, decide: route.decide, runTurn, heroTurn, idle: route.idle };
}

module.exports = { createAppRouter, decide, vaultHas, fixSpoken, fixVoice, cleanWords, summaryLine, applyTurn, rendererScript, SCREENS, typedOrder };
