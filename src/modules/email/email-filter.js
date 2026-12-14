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
function untilFrom(t, now) {
  if (/\b(today|tonight|aj|ajke|for the day|for today)\b/.test(t)) return endOfLocalDay(now);
  const h = /\bfor (\d{1,3}|an?|one) ?(hours?|hrs?)\b/.exec(t);
  if (h) {
    const n = /^\d/.test(h[1]) ? Number(h[1]) : 1;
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
function categoryOf(e) {
  if (e && e.ai_category) return e.ai_category;
  const labels = (e && e.labels) || [];
  if (labels.includes('CATEGORY_PROMOTIONS') || labels.includes('CATEGORY_SOCIAL')) return 'Advertisement';
  return null;
}

function isLive(f, now) {
  return !!f && !(f.until && Date.parse(f.until) <= now);
}

/** Emails the person should see right now. `filters` is the active list; expired ones are ignored. */
function applyFilters(emails, filters, now = Date.now()) {
  const live = (filters || []).filter((f) => isLive(f, now));
  if (!live.length || !Array.isArray(emails)) return emails;
  return emails.filter((e) => {
    const c = categoryOf(e);
    for (const f of live) {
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

/** One plain sentence for the reply and the banner: "Showing only student emails until tonight." */
function describeFilter(f, now = Date.now()) {
  return (f.mode === 'only' ? `Showing only ${list(f.categories)} emails` : `Hiding ${list(f.categories)} emails`) + ' ' + untilWords(f, now) + '.';
}
function describeFilters(filters, now = Date.now()) {
  const live = (filters || []).filter((f) => isLive(f, now));
  return live.length ? live.map((f) => describeFilter(f, now)).join(' ') : '';
}

module.exports = { parseFilterCommand, applyFilters, describeFilter, describeFilters, categoryOf, isLive, endOfLocalDay };
