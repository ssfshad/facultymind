'use strict';
/**
 * intent-branch.js — which DASH brain branch an intent lights up (DASH-UI2, 2026-12-07).
 *
 * Branches: chat | blooms | shadsync | syllabus | email | vault | schedule
 * Used by ai:peek-intent (instant, rules only) and by ai:send's reply (the real intent),
 * so the brain screen and the floating orb show what DASH is doing.
 * Note: no chat intent routes to Syllabus Doctor today; 'SYLLABUS' is the smart-route
 * document category, and a plain "syllabus / course outline" question falls back to it here.
 */

const BRANCHES = ['chat', 'blooms', 'shadsync', 'syllabus', 'email', 'vault', 'schedule'];

const LABELS = {
  chat:     'Thinking…',
  blooms:   "Checking Bloom's levels…",
  shadsync: 'Checking ShadSync…',
  syllabus: 'Reading the syllabus…',
  email:    'Checking your email…',
  vault:    'Searching your vault…',
  schedule: 'Checking your schedule…',
};

const INTENT_LABELS = {
  VAULT_SAVE:      'Saving to your vault…',
  VAULT_DELETE:    'Finding it in your vault…',
  REMINDER_SET:    'Setting your reminder…',
  REMINDER_LIST:   'Checking your reminders…',
  REMINDER_CANCEL: 'Checking your reminders…',
  LESSON_LOG:      'Logging the lesson…',
  EMAIL_DRAFT:     'Drafting the email…',
  EMAIL_REPLY:     'Reading the email and drafting a reply…',   // EMAIL-REPLY
  EMAIL_REPLY_FOLLOWUP: 'Working on the reply…',
  EMAIL_FOCUS:     'Opening the email…',   // EMAIL-FOCUS
  EMAIL_RULE:      'Setting up the email rule…',
  EMAIL_MEMORY:    'Looking through your remembered emails…',
  SHADSYNC_UPDATE: 'Updating ShadSync…',
};

const SCHEDULE_WORDS = /\b(class|classes|schedule|routine|section|lecture|session|room|timetable)\b/i;
const SYLLABUS_WORDS = /\b(syllabus|syllabi|course outline|course outlines)\b/i;

// DASH-UI4: what a message is about, by its words. Used when the rules have no intent (the model
// classifies it later), and mid-conversation, where ai:send answers most questions as plain chat:
// "which emails need a reply today" must still light Email. First match wins.
const TOPICS = [
  ['syllabus', SYLLABUS_WORDS],
  ['email',    /\b(e-?mails?|e-?mailed|inbox|gmail|mailbox|unread mails?)\b/i],
  ['vault',    /\b(vault|notes?|saved links?|links? i saved|passwords?|my files?|[\w-]+\.(txt|pdf|docx?|xlsx?|pptx?|csv))\b/i],
  ['blooms',   /\b(bloom'?s?|taxonomy|question papers?|cognitive levels?)\b/i],
  ['shadsync', /\b(clos?|clo\d|po\d+|co\d|program outcomes?|attainment|obe|shadsync|marks?|grades?|attendance|students?|ct\s?\d|cgpa|gpa|failing|at risk|results?)\b/i],
  ['schedule', /\b(class|classes|schedule|routine|timetable|remind|reminders?|teach|teaching|lectures?|meetings?|calendar)\b/i],
];
// DASH-UI6: "tips for a good lecture" / "advice on grading" is a general question, not a screen.
const ADVICE_ASK = /^\s*(give me tips|any tips|tips (for|on)|advice (on|for))\b/i;
function topicBranch(message) {
  const m = String(message || '');
  if (ADVICE_ASK.test(m)) return null;
  for (const [b, re] of TOPICS) if (re.test(m)) return b;
  return null;
}

/**
 * @param {string|null} intent  e.g. 'VAULT_SEARCH'
 * @param {string} [message]    the user's text (decides DATA_* and the syllabus fallback)
 * @returns {'chat'|'blooms'|'shadsync'|'syllabus'|'email'|'vault'|'schedule'}
 */
function intentToBranch(intent, message) {
  const i = String(intent || '').toUpperCase();
  const m = String(message || '');
  if (i.startsWith('VAULT_')) return 'vault';
  if (i.startsWith('EMAIL_')) return 'email';
  if (i.startsWith('SHADSYNC_')) return 'shadsync';
  if (i.startsWith('BLOOM_')) return 'blooms';
  if (i === 'SYLLABUS') return 'syllabus';
  if (i.startsWith('REMINDER_') || i === 'SCHEDULE_QUERY' || i === 'SCHEDULE_PLAN' || i === 'LESSON_LOG') return 'schedule';
  if (i === 'DATA_ADD' || i === 'DATA_DELETE' || i === 'DATA_EDIT') {
    // classes / sections / routine → Schedule; students, courses, marks → ShadSync
    return SCHEDULE_WORDS.test(m) && !/\bstudents?\b/i.test(m) ? 'schedule' : 'shadsync';
  }
  if (!i || i === 'GENERAL_CHAT' || i === 'GENERAL') return topicBranch(m) || 'chat';
  return 'chat';
}

/**
 * @param {string} branch
 * @param {string} [intent]  a more exact label for some intents (e.g. VAULT_SAVE → "Saving to your vault…")
 */
function branchLabel(branch, intent) {
  const b = BRANCHES.includes(branch) ? branch : 'chat';
  const i = String(intent || '').toUpperCase();
  if (INTENT_LABELS[i] && intentToBranch(i) === b) return INTENT_LABELS[i];
  return LABELS[b];
}

module.exports = { intentToBranch, branchLabel, topicBranch, BRANCHES };
