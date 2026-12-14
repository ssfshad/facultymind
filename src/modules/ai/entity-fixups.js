'use strict';
/**
 * Deterministic repairs for entities a small local model often drops or mangles.
 * Runs after the model in classifyIntent, never overrides a clean model value.
 *  - REMINDER_SET: fills `datetime` from "tomorrow", "ajke 3tay", "on Friday at 2pm" ...
 *  - VAULT_SAVE:   fills `password` from "password hunter42", "... it is Tiger2026".
 */

const pad = (n) => String(n).padStart(2, '0');
const iso = (d, h, m) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(h)}:${pad(m)}:00`;

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// ── numbers said as words ("thirty", "forty five", "an hour", "half an hour") ──
const ONES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUM_WORD = '(?:\\d{1,3}|(?:twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|' +
  'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine|an?|half an?|half)';

/** "30" / "thirty" / "forty five" / "a" / "half an" -> a number (half = 0.5), or null. */
function wordNumber(s) {
  const t = String(s || '').toLowerCase().trim().replace(/-/g, ' ');
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  if (/^(a|an|one)$/.test(t)) return 1;
  if (/^half( an?)?$/.test(t)) return 0.5;
  if (ONES[t] != null) return ONES[t];
  if (TENS[t] != null) return TENS[t];
  const m = /^(\w+) (\w+)$/.exec(t);
  if (m && TENS[m[1]] != null && ONES[m[2]] != null && ONES[m[2]] < 10) return TENS[m[1]] + ONES[m[2]];
  return null;
}

/** "N minutes/hours" said in digits or words -> minutes, or null. */
function minutesOf(numWord, unit) {
  const n = wordNumber(numWord);
  if (n == null) return null;
  return Math.round(/^h/.test(unit) ? n * 60 : n);
}

/**
 * REMINDER-CLASS (live 2026-12-11): "remind me thirty minutes before the class on Saturday" was saved for
 * Saturday 09:00, the day's default time. This reads the "before the class" shape so the handler can look the
 * class up in the timetable. -> { minutes, day: 0-6 | null, relative: 'today'|'tomorrow'|null, course: 'ICE420'|null } or null
 */
function parseBeforeClass(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ');
  const re = new RegExp('\\b(' + NUM_WORD + ')\\s*(min(?:ute)?s?|hours?|hrs?|h)\\s+(?:before|ahead of|prior to|earlier than)\\s+' +
    '(?:the |my |each |every |that )?(?:next |first |upcoming )?(?:([a-z]{2,4}\\s?-?\\d{3,4}[a-z]?)\\s+)?(class|lecture|lab|session|course|exam|viva)\\b');
  const m = re.exec(t);
  if (!m) return null;
  const minutes = minutesOf(m[1], m[2]);
  if (!minutes) return null;
  // a course code anywhere in the sentence ("before class ICE420"), but not "room 405" / "at 1100"
  const code = m[3] || (t.match(/\b((?!room|hall|block|floor|lab|at|on|in)[a-z]{2,4})\s?-?(\d{3,4}[a-z]?)\b/) || [])[0] || null;
  const wd = t.match(/\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?(?:'s)?\b/);
  const relative = /\b(tomorrow|kal)\b/.test(t) ? 'tomorrow' : /\b(today|ajke|aj|tonight)\b/.test(t) ? 'today' : null;
  return {
    minutes,
    day: wd ? WEEKDAYS.indexOf(wd[1].slice(0, 3)) : null,
    relative,
    course: code ? code.replace(/[\s-]/g, '').toUpperCase() : null,
  };
}

// REMINDER-SPOKEN (bug 11-2, 2026-12-11): whisper writes "3 a. m.", "three AM", "10 o'clock"; "at four" has no marker.
const HOUR_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
function normTimeWords(text) {
  return String(text || '')
    .replace(/\b([ap])\.?\s?m\.?(?![a-z])/gi, (m, x) => x.toLowerCase() + 'm')                      // "a. m.", "p.m.", "A M" -> am / pm
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(?::\d{2}|am|pm|o'?clock|tay|thirty|fifteen|forty[ -]five|today|tonight|tomorrow|in the (?:morning|afternoon|evening)|\b))/gi,
      (m, w, off, s) => (/\b(?:at|around)\s*$/i.test(s.slice(0, off)) || /^\s*(?::\d{2}|am|pm|o'?clock|tay)/i.test(s.slice(off + m.length)) ? String(HOUR_WORDS[w.toLowerCase()]) : m))
    .replace(/\b(\d{1,2})\s*(?:thirty|30)\s*(?=am|pm|o'?clock|\b)/gi, (m, h, off, s) => (/^\s*(?:am|pm|o'?clock)/i.test(s.slice(off + m.length)) || /\b(?:at|by|around)\s*$/i.test(s.slice(0, off)) ? h + ':30 ' : m))
    .replace(/\b(\d{1,2})(?::(\d{2}))?\s*o'?clock\b/gi, (m, h, mm) => h + ':' + (mm || '00'))
    .replace(/\bhalf past (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (m, h) => 'at ' + (HOUR_WORDS[h.toLowerCase()] || h) + ':30')
    .replace(/\b(?:a )?quarter past (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (m, h) => 'at ' + (HOUR_WORDS[h.toLowerCase()] || h) + ':15')
    .replace(/\b(?:a )?quarter to (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (m, h) => { const n = Number(HOUR_WORDS[h.toLowerCase()] || h); return 'at ' + (n === 1 ? 12 : n - 1) + ':45'; })
    .replace(/\bat at\b/gi, 'at');
}

/** "tomorrow", "ajke 3tay", "on Friday at 2pm" -> local ISO date-time, or null when there is no day/time cue. Default time is 09:00. */
function parseWhen(text, now = new Date()) {
  const t = normTimeWords(String(text || '').toLowerCase());
  // "in 30 minutes", "in thirty minutes", "in half an hour", "20 minutes from now"
  const rel = t.match(new RegExp('\\b(?:in|after)\\s+(' + NUM_WORD + ')\\s*(min(?:ute)?s?|hours?|hrs?|h)\\b'))
    || t.match(new RegExp('\\b(' + NUM_WORD + ')\\s*(min(?:ute)?s?|hours?|hrs?)\\s+(?:later|from now|pore)\\b'));
  if (rel && minutesOf(rel[1], rel[2])) {
    const ms = minutesOf(rel[1], rel[2]) * 60000;
    const d = new Date(now.getTime() + ms);
    return iso(d, d.getHours(), d.getMinutes()) .replace(/:00$/, ':' + pad(d.getSeconds()));
  }
  let dayOffset = null;
  let defaultHour = 9;

  if (/\b(tomorrow|kal)\b/.test(t)) dayOffset = 1;
  else if (/\btonight\b/.test(t)) { dayOffset = 0; defaultHour = 20; }
  else if (/\b(today|ajke|aj)\b/.test(t)) dayOffset = 0;
  else {
    const wd = t.match(/\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)day\b/);
    if (wd) {
      const target = WEEKDAYS.indexOf(wd[1].slice(0, 3));
      dayOffset = (target - now.getDay() + 7) % 7 || 7;                 // "on Wednesday" said on a Wednesday = next week
    }
  }

  if (/\bafternoon\b/.test(t)) defaultHour = 15;
  else if (/\bevening\b/.test(t)) defaultHour = 18;

  let hour = null, minute = 0;
  const en = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  const bn = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*tay\b/);                // Banglish "3tay" = at 3 o'clock
  // "at four", "at 10:30", "at 3 today" with no am/pm: 1-6 is the afternoon, 7-11 the morning (as the Banglish "3tay")
  // QA: only after "at / around", and never when a noun follows ("look at 3 papers", "at 5 students")
  const bare = t.match(/\b(?:at|around)\s+(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:am|pm|tay|min|hour|hr|%|percent|o'?clock|:))(?!\s+(?!to\b|for\b|and\b|about\b|today\b|tonight\b|tomorrow\b|in\b|at\b|on\b|this\b|sharp\b|please\b|next\b|every\b)[a-z]{3,})/);
  if (en) {
    hour = Number(en[1]) % 12 + (en[3] === 'pm' ? 12 : 0);
    minute = Number(en[2] || 0);
  } else if (bn || bare) {
    const h = Number((bn || bare)[1]);
    if (h >= 0 && h <= 23) {
      const later = /\b(tonight|evening|afternoon|night|noon|dupur|bikal|rat)\b/.test(t);
      hour = h >= 1 && h <= 6 ? h + 12 : (later && h < 12 ? h + 12 : h);  // 1-6 -> afternoon, 7-11 -> morning unless "tonight / evening"
      minute = Number((bn || bare)[2] || 0);
    }
  }
  if (hour !== null && (hour > 23 || minute > 59)) return null;
  if (dayOffset === null && hour === null) return null;

  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (dayOffset !== null) {
    day.setDate(day.getDate() + dayOffset);
  } else if (new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute) <= now) {
    day.setDate(day.getDate() + 1);                                        // time only, already passed today -> tomorrow
  }
  return iso(day, hour !== null ? hour : defaultHour, hour !== null ? minute : 0);
}

const NOT_A_PASSWORD = new Set(['in', 'to', 'for', 'the', 'of', 'on', 'a', 'an', 'and', 'is', 'it', 'my', 'as', 'with', 'from', 'at',
  'into', 'here', 'there', 'that', 'this', 'now', 'please', 'also', 'safe', 'safely', 'securely', 'somewhere']);

/** The password value written in the message, or null. */
function parsePassword(text) {
  const m = String(text || '');
  const re = /\bpassword\s*(?:is|=|:)?\s*["']?([^\s"',;]+)/gi;
  let hit;
  while ((hit = re.exec(m))) {
    if (!NOT_A_PASSWORD.has(hit[1].toLowerCase())) return hit[1];
  }
  const tail = m.match(/\b(?:it is|it's)\s+["']?([^\s"',;]+)["']?\s*[.!]?\s*$/i);
  return tail && /password/i.test(m) ? tail[1] : null;
}

function fixEntities(intent, text, entities, now = new Date()) {
  const e = { ...(entities || {}) };
  if (intent === 'REMINDER_SET' && !e.datetime) {
    const when = parseWhen(text, now);
    if (when) e.datetime = when;
  }
  if (intent === 'VAULT_SAVE') {
    const clean = typeof e.password === 'string' && e.password && !/\s/.test(e.password);
    if (!clean) {
      const pw = parsePassword(text);
      if (pw) e.password = pw;
    }
  }
  return e;
}

// ── Instant entities for clear commands (DASH-2/4): no model call, works offline ──
const URL_RE = /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+/i;

/** Search words of "find my ICE301 outline in the vault" -> "ICE301 outline". */
function vaultQuery(text) {
  return String(text || '')
    .replace(/[?!.]+$/g, ' ')
    .replace(/\b(can you|could you|please|dash|hey|okay|ok|now|just|for me|i (saved|stored|kept|put)( it)?|did i (just )?(save|store|keep)|have i (just )?(saved|stored|kept)|i have saved|do i have|are there|is there|which|tell me|show me|anything)\b/gi, ' ')
    .replace(/\b(find|search( for)?|look (up|for)|locate|where('s| is| did)|what did i save( about)?|what'?s|what is|what do i have|list|show( me)?|open|get|fetch|khuje dao|ber koro|kothay rakhsilam|dekhao)\b/gi, ' ')
    .replace(/\b(in|inside|from|on|at)\s+(my\s+|the\s+)?(local\s+)?vault\b/gi, ' ')
    .replace(/\b(my|the|a|an|any|all|saved|stored|vault|item|items|called|named|titled|about|for|it|is|are|in|what|whats|save kora)\b/gi, ' ')
    .replace(/[,:;!?]+/g, ' ')   // DEMO-CORPUS: "hey dash, what link ..." left a comma behind
    .replace(/\s+/g, ' ').trim();
}

/** Title given with "called / named / titled / as X". */
function titleFrom(text) {
  const m = String(text).match(/\b(?:called|named|titled|title|as)\s*[:\-]?\s*["“']([^"”']{1,80})["”']/i)
        || String(text).match(/\b(?:called|named|titled|title)\s*[:\-]?\s*([^,.;:\n]{1,60})/i)
        || String(text).match(/\bas\s+([^,.;:\n]{1,60}?)\s*$/i);
  return m ? m[1].trim() : null;
}

/**
 * Entities read straight from a clear command, or null when the model is still needed
 * (passwords with a username, free-form wording). The intent itself already comes from the rules.
 */
function quickEntities(intent, text, now = new Date()) {
  const m = String(text || '').trim();
  if (intent === 'VAULT_SEARCH') {
    const q = vaultQuery(m);
    return q ? { query: q } : null;
  }
  if (intent === 'REMINDER_SET') {
    const datetime = parseWhen(m, now);
    if (!datetime) return null;
    let what = normTimeWords(m)
      .replace(new RegExp('\\b(?:in|after)\\s+' + NUM_WORD + '\\s*(?:min(?:ute)?s?|hours?|hrs?|h)\\b', 'gi'), ' ')            // QA: "in thirty minutes", "in half an hour"
      .replace(new RegExp('\\b' + NUM_WORD + '\\s*(?:min(?:ute)?s?|hours?|hrs?)\\s+(?:later|from now|pore)\\b', 'gi'), ' ')
      .replace(/\b(?:at|around)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm|tay)?\b(?!\s*(?:min|hour|hr|%|percent))(?!\s+(?!to\b|for\b|and\b|about\b|today\b|tonight\b|tomorrow\b|in\b|at\b|on\b|this\b|sharp\b|please\b|next\b|every\b)[a-z]{3,})/gi, ' ')   // REMINDER-SPOKEN: "at four", "at 10:30", "at 3 am"
      .replace(/\b(?:at |in the |this |tomorrow |today )?(?:morning|afternoon|evening|night)\b/gi, ' ')
      .replace(/^.*?\b(remind me|set (a |an )?(reminder|alarm)|reminder (set|dao|koro)|notify me|alert me|ping me|don'?t let me forget)\b\s*(?:(?:to|about|that|of|for)\b)?\s*/i, '')
      .replace(/\b(?:in|after)\s+(an?|one|\d{1,3})\s*(min(?:ute)?s?|hours?|hrs?|h)\b/gi, ' ')
      .replace(/\b\d{1,3}\s*(min(?:ute)?s?|hours?|hrs?)\s+(later|from now|pore)\b/gi, ' ')
      .replace(/\b(today|tomorrow|tonight|this (morning|afternoon|evening)|(on |next )?(sun|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?)day)\b/gi, ' ')
      .replace(/\b(at|by|around)?\s*\d{1,2}(:\d{2})?\s*(am|pm|tay)\b/gi, ' ')
      .replace(/\b(at|by|around)\s+\d{1,2}(:\d{2})?\b/gi, ' ')
      .replace(/\s+/g, ' ').replace(/^[\s,:\-]+|[\s,.:\-]+$/g, '').replace(/^(to|about|that|of)\s+/i, '').trim();
    if (!what || what.length < 2) return null;
    return { reminder_text: what.charAt(0).toUpperCase() + what.slice(1), datetime };
  }
  if (intent === 'VAULT_SAVE') {
    if (/\b(password|login|credential|username|pwd)\b/i.test(m)) return null;   // the model splits user / password / site
    // "create a file named todo.txt with: buy chalk"
    const file = m.match(/\b(?:file|document)\s+(?:named|called|titled)?\s*["“']?([\w\- ]{1,60}\.[a-z0-9]{1,5})["”']?\s*(?:with|containing|that says|saying|content)?\s*[:\-]?\s*([\s\S]*)$/i);
    const body = file ? file[2].replace(/^\s*(?:(?:in|to|into|inside)\s+(?:my\s+|the\s+)?(?:local\s+)?vault\s*)?(?:with|containing|that says|saying|content)?\s*[:\-]?\s*/i, '').trim() : '';
    if (file && body) return { type: 'file', filename: file[1].trim(), content: body, title: file[1].trim() };
    const url = (m.match(URL_RE) || [])[0];
    if (url) {
      const clean = url.replace(/[).,;]+$/, '');
      return { url: /^www\./i.test(clean) ? 'https://' + clean : clean, title: titleFrom(m.replace(url, ' ')) };
    }
    // "create a note called Exam duty with room 405 at 9am"
    const called = m.match(/\bnote\s+(?:called|named|titled)\s+["“']?(.{1,60}?)["”']?\s+(?:with|saying|that says|containing)\s*[:\-]?\s*([\s\S]{2,})$/i);
    if (called) return { title: called[1].trim(), content: called[2].trim() };
    // "save a note: ...", "note in vault - ...", "save this to my vault: ..."
    // a colon wins over a dash ("save a note for ICE-301: week 3 lab")
    const note = m.match(/\b(?:note|vault)\b[^:]{0,40}?:\s*([\s\S]{2,})$/i) || m.match(/\b(?:note|vault)\b[^:\-–]{0,40}?\s[\-–]\s*([\s\S]{2,})$/i);
    if (note) {
      const content = note[1].trim();
      return { content, title: titleFrom(m.slice(0, m.length - note[1].length)) || content.split(/[\n.]/)[0].slice(0, 60) };
    }
    return null;
  }
  return null;
}

/**
 * DASH-UI5: mid-conversation "find chalkfile" has no rule hit, so the chat model answered it and made up
 * a vault result. A short find whose search words all appear in one saved vault title is a vault search.
 * Returns a full rule-style classification, or null. Titles are plain text; nothing leaves the machine.
 */
function vaultTitleHit(db, text) {
  const m = String(text || '').trim();
  const t = m.toLowerCase().replace(/\s+/g, ' ');
  if (!db || !m || t.split(' ').length > 6) return null;
  if (!/^(please\s+)?(find|search( for)?|look (up|for)|locate|where is|where's)\b/.test(t)) return null;
  if (/\b(e-?mails?|mail|inbox|portal|blc)\b/.test(t)) return null;
  const q = vaultQuery(m);
  const words = q.toLowerCase().split(/\s+/).filter(w => w.length >= 3 && !/^(notes?|files?|links?|passwords?|documents?|docs?|pdfs?)$/.test(w));
  if (!words.length) return null;
  let titles;
  try { titles = db.prepare('SELECT title FROM vault_items').all().map(r => String(r.title || '').toLowerCase()); } catch (_) { return null; }
  if (!titles.some(title => words.every(w => title.includes(w)))) return null;
  return {
    intent: 'VAULT_SEARCH', confidence: 1,
    entities: { course_code: null, student_name: null, datetime: null, reminder_text: null, model: null, email_category: null, portal: null, clo_text: null, query: q },
    raw_query: m, source: 'rule',
  };
}

module.exports = { normTimeWords, fixEntities, parseWhen, parsePassword, quickEntities, vaultQuery, vaultTitleHit, wordNumber, parseBeforeClass, NUM_WORD };
