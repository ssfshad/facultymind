/**
 * module-router.js — Intent → Module dispatcher
 *
 * Receives a classified intent object from model-router.js (PROMPT-001)
 * and routes it to the correct module handler.
 *
 * All handlers return: { text: string, data?: any }
 * The text is shown in the chat UI. data is optional structured payload.
 */

'use strict';

// ─── Handler registry ─────────────────────────────────────────────────────────
// Each handler receives: (intent, db, apiKey, activeModel)
// Stub handlers are used for modules not yet built (Sprint 2+).
const studentCrypto = require('../security/student-crypto');
const dash = require('./dash-commands');
const { parseJsonLoose } = require('../../utils/json-loose');   // BUG-MR1: small models wrap JSON in prose

const handlers = {

  SCHEDULE_QUERY:   handleScheduleQuery,
  REMINDER_SET:     handleReminderSet,
  BLOOM_GENERATE:   handleBloomRedirect,
  BLOOM_CLO_MAP:    handleBloomCloMap,
  SHADSYNC_QUERY:   handleShadsyncQuery,
  SHADSYNC_UPDATE:  handleDataAdd,
  EMAIL_FETCH:      handleEmailFetch,
  EMAIL_SEARCH:     handleEmailSearch,
  EMAIL_FOCUS:      (intent, deps) => require('../email/email-open').handle(intent, deps),   // EMAIL-FOCUS: open / show / summarise "it"
  EMAIL_RULE:       handleEmailRule,
  EMAIL_DRAFT:      handleEmailDraft,
  // EMAIL-REPLY: reply to a real email (draft shown, sent only on approval) and its follow-ups
  EMAIL_REPLY:          (intent, deps) => require('../email/email-draft').handleReply(intent, deps),
  EMAIL_REPLY_FOLLOWUP: (intent, deps) => require('../email/email-draft').handleFollowUp(intent, deps),
  EMAIL_SEND:           (intent, deps) => require('../email/email-draft').handleSend(intent, deps),        // EMAIL-SEND: a new email, typed address when needed
  EMAIL_MEMORY:     (intent, { db }) => require('../email/email-memory').answerAsk(db, intent.raw_query || ''),   // EMAIL-MEMORY
  VAULT_SAVE:       handleVaultSave,
  VAULT_SEARCH:     handleVaultSearch,
  VAULT_DELETE:     (intent, { db }) => (db ? dash.vaultDeleteAsk(db, intent.raw_query || '') : { text: 'The database is not ready yet.' }),
  REMINDER_CANCEL:  (intent, { db }) => (db ? dash.reminderCancelAsk(db, intent.raw_query || '') : { text: 'The database is not ready yet.' }),
  EMAIL_ATTACHMENT_SAVE: (intent, deps) => require('../email/attachment-save').ask(intent.raw_query || '', deps),
  REMINDER_LIST:    (intent, { db }) => (db ? dash.reminderList(db) : { text: 'The database is not ready yet.' }),
  LESSON_LOG:       (intent, { db }) => (db ? dash.lessonLog(db, intent.raw_query || '', intent.entities?.course_code) : { text: 'The database is not ready yet.' }),
  PORTAL_OPEN:      handlePortalOpen,
  DIU_PORTAL_QUERY: handleDiuPortalQuery,
  DIU_PORTAL_NAV:   handleDiuPortalNav,
  MODEL_SWITCH:     handleModelSwitch,
  MEMORY_STATUS:    handleMemoryStatus,
  DATA_ADD:         handleDataAdd,
  DATA_EDIT:        handleDataEdit,
  DATA_DELETE:      handleDataDelete,
  GENERAL_CHAT:     handleGeneralChat,
};

// ─── Main dispatch ────────────────────────────────────────────────────────────

/**
 * Route an intent to its handler and return a response.
 *
 * @param {object} intent    - Parsed intent from PROMPT-001
 * @param {object} deps      - { db, apiKey, activeModel, aiRouter }
 * @returns {{ text: string, data?: any }}
 */
// S2: refusals from the local-only policy / PII guard go to the user as-is
const isPolicyError = (e) => !!e && (e.code === 'LOCAL_ONLY_UNAVAILABLE' || e.code === 'PII_GUARD_BLOCKED');
const HANDLER_FAILED = 'Sorry, that did not work: FacultyMind ran into a problem while answering. Please ask again. '
  + 'If the same thing happens again, restart FacultyMind and ask once more.';

async function route(intent, deps) {
  const handler = handlers[intent.intent] || handlers.GENERAL_CHAT;
  // PRIV-EMAIL-HISTORY: every EMAIL_* reply (summary, whole email, draft, search list, memory answer) is marked;
  // main.js keeps it out of the chat history any cloud model receives.
  const fromEmail = /^EMAIL_/.test(String(intent.intent || ''));
  const mark = (r) => (fromEmail && r && typeof r === 'object' ? { ...r, emailDerived: true } : r);
  try {
    return mark(await handler(intent, deps));
  } catch (err) {
    if (isPolicyError(err)) return mark({ text: err.message, data: { action: 'local_ai_required', code: err.code } });
    // CHAT-HISTORY-ERR: no raw error text for the teacher (a broken chat-history entry gave "Cannot read properties
    // of undefined ..."), and none in the log either (it can quote what was asked): the error's class and code only
    console.error(`[module-router] Handler error for ${intent.intent}:`, (err && err.name) || 'Error', (err && err.code) || '');
    return mark({ text: HANDLER_FAILED });
  }
}

// ─── Schedule Query ───────────────────────────────────────────────────────────

async function handleScheduleQuery(intent, { db }) {
  if (!db) return { text: 'Schedule data is not available yet. The database is still initialising.' };

  try {
    const { getSchedule } = require('../../database/queries');
    const schedule = getSchedule(db);

    if (!schedule.length) {
      return { text: 'You have no classes scheduled yet. Go to the Schedule view to add your timetable.' };
    }

    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const today = new Date().getDay();
    const raw   = (intent.raw_query || '').toLowerCase();

    // Detect which day the user is asking about
    let targetDay = today;
    let dayLabel  = 'today';

    if (raw.includes('tomorrow')) {
      targetDay = (today + 1) % 7;
      dayLabel  = DAYS[targetDay];
    } else {
      const namedDay = DAYS.findIndex(d => raw.includes(d.toLowerCase()));
      if (namedDay !== -1) {
        targetDay = namedDay;
        dayLabel  = DAYS[namedDay];
      }
    }

    const classes = schedule.filter(c => c.day_of_week === targetDay);

    if (!classes.length) {
      return { text: `You have no classes ${dayLabel === 'today' ? 'today' : 'on ' + dayLabel}.` };
    }

    const list = classes
      .sort((a, b) => a.start_time.localeCompare(b.start_time))
      .map(c => `• **${String(c.course_code || '').toUpperCase()}** — ${c.start_time}–${c.end_time}${c.room ? ` (${c.room})` : ''}`)
      .join('\n');

    return {
      text: `Your classes ${dayLabel === 'today' ? 'today' : 'on ' + dayLabel}:\n\n${list}`,
      data: classes,
    };
  } catch (err) {
    return { text: `Could not load schedule: ${err.message}` };
  }
}

// ─── Reminder Set ─────────────────────────────────────────────────────────────

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * REMINDER-CLASS: "remind me 30 minutes before the class on Saturday" -> the class is found in the timetable and
 * the reminder lands N minutes before its start (live 2026-12-11: it was saved for Saturday 09:00).
 * -> { due: Date, title, lead } | { text, data? } (no such class / several classes: ask) | null (no timetable)
 */
function reminderBeforeClass(db, before, now = new Date()) {
  const { getSchedule } = require('../../database/queries');
  let schedule;
  try { schedule = getSchedule(db); } catch (_) { return null; }
  const course = before.course ? before.course.toUpperCase() : null;
  let wanted = schedule.filter(c => !course || String(c.course_code || '').toUpperCase().replace(/[\s-]/g, '') === course);
  let day = before.day;
  if (day === null && before.relative) day = (now.getDay() + (before.relative === 'tomorrow' ? 1 : 0)) % 7;
  if (day !== null) wanted = wanted.filter(c => Number(c.day_of_week) === day);

  // the next real start of each candidate, as a Date, with the reminder still in the future
  const occurrences = wanted.map(c => {
    const [h, m] = String(c.start_time || '09:00').split(':').map(Number);
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0, 0, 0);
    const ahead = ((Number(c.day_of_week) - now.getDay()) + 7) % 7;
    d.setDate(d.getDate() + ahead);
    if (d.getTime() - before.minutes * 60000 <= now.getTime()) d.setDate(d.getDate() + 7);   // already started: next week
    return { c, start: d };
  }).sort((a, b) => a.start - b.start);

  if (!occurrences.length) {
    const dayName = DAY_NAMES[day === null ? now.getDay() : day];
    const what = course ? `${course} class` : 'class';
    const when = day !== null ? `on ${dayName}` : 'in your timetable';
    return { text: `I couldn't find a ${what} ${when}. Add it in the Schedule view (or say "add class ${course || 'ICE301'} on ${dayName} 11:00-13:30") and ask me again.` };
  }
  // several different classes that day and none named: ask which one, never guess
  const first = occurrences[0];
  const sameDay = occurrences.filter(o => o.start.toDateString() === first.start.toDateString());
  const codeOf = (o) => String(o.c.course_code || '').toUpperCase();
  const distinct = [...new Set(sameDay.map(codeOf))].filter(Boolean);
  if (!course && distinct.length > 1) {
    const dayName = DAY_NAMES[first.start.getDay()];
    return {
      text: `You have ${distinct.length} classes on ${dayName}: ${sameDay.map(o => `**${codeOf(o)}** at ${o.c.start_time}`).join(', ')}. Which one should I remind you before?`,
      data: { buttons: sameDay.slice(0, 4).map(o => ({ label: `${codeOf(o)} at ${o.c.start_time}`, action: `ask:remind me ${before.minutes} minutes before my ${codeOf(o)} class on ${dayName}` })) },
    };
  }
  const code = codeOf(first) || 'Class';
  const room = first.c.room ? ` in room ${first.c.room}` : '';
  const title = `${code} class at ${first.c.start_time}${room}`;
  const due = new Date(first.start.getTime() - before.minutes * 60000);
  const lead = before.minutes % 60 === 0 && before.minutes >= 60 ? `${before.minutes / 60} hour${before.minutes === 60 ? '' : 's'}` : `${before.minutes} minutes`;
  return { due, title, lead: `${lead} before ${code} starts at ${first.c.start_time}` };
}

async function handleReminderSet(intent, { db }) {
  let { reminder_text, datetime } = intent.entities || {};
  const raw = intent.raw_query || '';
  // "30 minutes before the class on Saturday": the timetable decides the time, not the day's default 09:00
  const before = require('./entity-fixups').parseBeforeClass(raw);
  let lead = '';
  if (before && db) {
    const r = reminderBeforeClass(db, before);
    if (r && r.text) return r;
    if (r && r.due) { datetime = r.due; reminder_text = r.title; lead = ` (${r.lead})`; }
  }
  if (!reminder_text) {
    return { text: 'What would you like me to remind you about? Please describe the task.' };
  }

  if (!db) {
    return { text: `Got it — I'd save "${reminder_text}" as a reminder but the database isn't ready yet.` };
  }

  try {
    // BUG-RM1: a time the model wrote as words ("next Friday 5pm") was an Invalid Date and crashed the save
    let due = datetime ? new Date(datetime) : null;
    if (!due || isNaN(due)) {
      const when = require('./entity-fixups').parseWhen(`${datetime || ''} ${raw}`);
      due = when ? new Date(when) : null;
    }
    if (!due) {
      return { text: `When should I remind you about "${reminder_text}"? For example: "remind me tomorrow at 9am to ${reminder_text.toLowerCase()}" or "in 30 minutes".` };
    }
    const id = db.prepare(`
      INSERT INTO tasks (title, due_datetime, reminder_datetime)
      VALUES (?, ?, ?)
    `).run(reminder_text, due.toISOString(), due.toISOString()).lastInsertRowid;

    return {
      text: `⏰ Reminder set for **${dash.fmtWhen(due)}**${lead}:\n\n**${reminder_text}**\n\nI will pop up here and send a Windows notification at that time.`,
      data: { buttons: [{ label: 'Cancel reminder', action: `reminder:done:${id}` }, { label: 'All reminders', action: 'ask:what are my reminders' }] },
    };
  } catch (err) {
    return { text: `Could not save reminder: ${err.message}` };
  }
}

// ─── Portal Open ──────────────────────────────────────────────────────────────

// ─── Bloom's Redirect ─────────────────────────────────────────────────────────

async function handleBloomRedirect() {
  return {
    text: `📚 To use the **Bloom's Taxonomy Engine**, go to the **Bloom's** section in the sidebar, upload a PDF lecture, and I'll generate a full lesson plan with CLO mappings and quiz questions.`,
    data: { action: 'navigate', view: 'blooms' },
  };
}

// ─── Vault Save ───────────────────────────────────────────────────────────────

// "this link", "the link you just copied", "what I copied", "from the clipboard"
function refersToClipboard(q) {
  return /\b(copied|clipboard|this (link|url|page|address)|that (link|url)|the (link|url) (i|you) (just )?(copied|have))\b/i.test(q);
}
// VAULT-CLIP2 (live 2026-12-11: "copy the video link" worked, then "save it in the vault" asked what to
// save): "it / that / the link / the video link" with nothing else named means what was just copied,
// as long as the sentence is not about a note, a password or a file.
function pointsAtCopiedLink(q) {
  const t = String(q || '');
  if (/\b(note|password|credential|login|username|file|document)\b/i.test(t)) return false;
  return /\b(it|that|this|the (link|url|address)|(the |this |that )?(video|youtube|yt|page|site|website|web page|article)( link| url)?)\b/i.test(t);
}
function readClipboardText() {
  try { return String(require('electron').clipboard.readText() || '').trim(); } catch (_) { return ''; }
}

async function handleVaultSave(intent, { db, vaultDir }) {
  if (!db) return { text: 'The database is not ready yet.' };
  if (intent.entities?.type === 'file') {
    try { return dash.vaultSave(db, intent.entities, vaultDir); }
    catch (e) { return { text: `⚠️ Couldn't create the file: ${e.message}` }; }
  }
  let raw        = intent.entities?.content || intent.entities?.text || '';
  let url        = intent.entities?.url  || '';
  const password = intent.entities?.password || '';
  const username = intent.entities?.username || '';

  // VAULT-CLIP2: the model sometimes echoes the words ("the youtube link") as the url; that is not a link.
  if (url && !/^(https?:\/\/|www\.)/i.test(String(url).trim())) url = '';
  if (raw && /^(it|that|this|the (video |youtube |yt )?(link|url|video))$/i.test(String(raw).trim())) raw = '';
  // "save it in the vault" right after "copy the link": a web link on the clipboard is what is meant.
  if (!raw && !url && !password && !refersToClipboard(intent.raw_query || '') && pointsAtCopiedLink(intent.raw_query || '')) {
    const m = readClipboardText().match(/^\s*(https?:\/\/\S+)\s*$/i);
    if (m) url = m[1];
  }

  // "save this link / the link you just copied": nothing named, so take it from the clipboard.
  if (!raw && !url && !password && refersToClipboard(intent.raw_query || '')) {
    const clip = readClipboardText();
    const m = clip.match(/^\s*(https?:\/\/\S+)\s*$/i);
    const vc = require('./vault-clip');
    if (m && vc.wantsFile(intent.raw_query)) return vc.saveLinkFile(dash, db, vaultDir, m[1], intent.raw_query, intent.entities);
    if (m) url = m[1];
    else if (/\b(link|url|address)\b/i.test(intent.raw_query || '')) {
      return { text: clip
        ? `What I copied isn't a web link, so I haven't saved it. Say "copy the link" with the page open, then ask again.`
        : `Nothing is copied yet. Say "copy the link" with the page open, then ask again.` };
    } else if (clip && clip.length <= 20000 && !/password|passwd|pwd/i.test(clip)) raw = clip;
    else return { text: `I couldn't use what's copied, so nothing was saved.` };
  }

  if (!raw && !url && !password) {
    return { text: `What would you like to save to the vault? Tell me the content, link, note, or credential.` };
  }

  // Detect type: password > link > note
  let type = 'note';
  if (password || /password|credential|login|pwd/i.test(raw)) type = 'password';
  else if (url) type = 'link';

  // BUG-V1: the title is stored in plain text — never build it from a secret.
  // Credentials get a neutral title unless the user named one.
  const host = url ? url.replace(/^https?:\/\//, '').slice(0, 60) : '';
  let title = (intent.entities?.title || '').trim() || host
    || (type === 'password' ? `Saved password (${new Date().toISOString().slice(0, 10)})` : raw.slice(0, 60));
  for (const secret of [password, username]) {
    if (secret && title.includes(secret)) title = title.split(secret).join('••••');
  }

  try {
    const sc = require('../security/student-crypto');
    const contentEnc  = raw      ? sc.vaultEncrypt(raw)      : '';
    const passwordEnc = password ? sc.vaultEncrypt(password) : '';
    const usernameEnc = username ? sc.vaultEncrypt(username) : '';

    const id = db.prepare(`
      INSERT INTO vault_items (title, type, content_enc, password_enc, username_enc, url, is_favorite)
      VALUES (?, ?, ?, ?, ?, ?, 0)
    `).run(title, type, contentEnc, passwordEnc, usernameEnc, url || '').lastInsertRowid;
    const buttons = [{ label: 'Show in Vault', action: `vault:open:${id}` }];
    if (type === 'link' && url) buttons.unshift({ label: '🔗 Open link', action: `vault:link:${id}` });
    return { text: `✅ Saved to your vault as a **${type}**: "${title}"`, data: { action: 'vault:changed', buttons } };
  } catch (e) {
    return { text: `⚠️ Couldn't save to vault: ${e.message}` };
  }
}

// ─── Vault Search ─────────────────────────────────────────────────────────────

async function handleVaultSearch(intent, { db }) {
  if (!db) return { text: 'The database is not ready yet.' };
  // BUG-V2: read raw_query (the field the router sets), not intent.raw
  const query = intent.entities?.query || require('./entity-fixups').vaultQuery(intent.raw_query || '');
  try {
    return dash.vaultSearch(db, query, { open: /^\s*(please\s+)?(open|fetch|get)\b/i.test(intent.raw_query || '') });
  } catch (e) {
    return { text: `⚠️ Vault search failed: ${e.message}` };
  }
}

// ─── DIU Teachers Portal — Data Query ────────────────────────────────────────

async function handleDiuPortalQuery(intent, { db }) {
  if (!db) return { text: 'Database is not ready yet, Sir.' };

  try {
    const raw = (intent.raw_query || '').toLowerCase();

    const rows = db.prepare(`
      SELECT dm.*, s.name_enc, s.name_anon, s.student_id_enc, s.student_id_anon, c.code, c.name as course_name
      FROM diu_marks dm
      JOIN students s ON s.id = dm.student_id
      JOIN courses  c ON c.id = dm.course_id
    `).all();

    if (!rows.length) return { text: 'No marks data found in the DIU Teachers Portal yet, Sir. Please enter marks first.' };

    const gradeOf = (m) => {
      const ct = (m.ct1 + m.ct2 + m.ct3) / 3;
      const gt = m.attendance + ct + m.presentation + m.assignment + m.midterm + m.final_exam;
      const g  = gt>=80?'A+':gt>=75?'A':gt>=70?'A-':gt>=65?'B+':gt>=60?'B':gt>=55?'B-':gt>=50?'C+':gt>=45?'C':gt>=40?'D':'F';
      const name = studentCrypto.reveal(m.name_enc, m.name_anon);
      return { gt: Math.round(gt*100)/100, grade: g, name };
    };

    const results = rows.map(r => ({ ...gradeOf(r), courseCode: r.code }));
    const totals  = results.map(r => r.gt);
    const avg     = Math.round(totals.reduce((a,b)=>a+b,0)/totals.length * 10)/10;
    const passing = results.filter(r => r.gt >= 40);
    const failing = results.filter(r => r.gt < 40);
    const apPlus  = results.filter(r => r.grade === 'A+');
    const gradeCounts = {};
    results.forEach(r => { gradeCounts[r.grade] = (gradeCounts[r.grade]||0)+1; });
    const gradeStr = ['A+','A','A-','B+','B','B-','C+','C','D','F']
      .filter(g => gradeCounts[g])
      .map(g => `**${g}**: ${gradeCounts[g]}`)
      .join(' | ');

    // Route by query intent
    if (raw.includes('fail') || raw.includes('below') || raw.includes('f grade')) {
      if (!failing.length) return { text: 'No students are currently failing, Sir. All students have a Grand Total ≥ 40.' };
      const list = failing.map(r => `• ${r.name} — ${r.gt}/100 (${r.grade})`).join('\n');
      return { text: `**${failing.length} student(s) currently failing** (Grand Total < 40):\n\n${list}` };
    }

    if (raw.includes('pass')) {
      return { text: `**${passing.length} of ${results.length} students are passing** (Grand Total ≥ 40).\n\nClass average: **${avg}/100**` };
    }

    if (raw.includes('a+') || raw.includes('top') || raw.includes('best') || raw.includes('highest')) {
      if (!apPlus.length) return { text: `No A+ students yet. Highest grades:\n\n${results.sort((a,b)=>b.gt-a.gt).slice(0,5).map(r=>`• ${r.name} — ${r.gt} (${r.grade})`).join('\n')}` };
      const list = apPlus.sort((a,b)=>b.gt-a.gt).map(r=>`• ${r.name} — ${r.gt}/100`).join('\n');
      return { text: `**${apPlus.length} student(s) with A+** (≥ 80/100):\n\n${list}` };
    }

    if (raw.includes('attendance') || raw.includes('irregular') || raw.includes('absent')) {
      const attRows = db.prepare(`
        SELECT s.name_enc, s.name_anon,
          COUNT(CASE WHEN a.present=1 THEN 1 END) as present,
          COUNT(a.id) as total
        FROM students s
        LEFT JOIN attendance a ON a.student_id=s.id
        GROUP BY s.id HAVING total > 0
      `).all();
      const irregular = attRows.filter(r => r.total > 0 && (r.present/r.total) < 0.75);
      if (!irregular.length) return { text: 'All students have ≥ 75% attendance. No irregular students, Sir.' };
      const list = irregular.map(r => {
        const name = studentCrypto.reveal(r.name_enc, r.name_anon);
        const pct  = Math.round(r.present/r.total*100);
        return `• ${name} — ${pct}% (${r.present}/${r.total} classes)`;
      }).join('\n');
      return { text: `**${irregular.length} student(s) with irregular attendance** (< 75%):\n\n${list}` };
    }

    if (raw.includes('average') || raw.includes('avg') || raw.includes('mean')) {
      return { text: `**Class average: ${avg}/100**\n\nGrade distribution: ${gradeStr}\n\nPassing: ${passing.length} | Failing: ${failing.length}` };
    }

    if (raw.includes('grade') || raw.includes('distribution') || raw.includes('result')) {
      const top3 = results.sort((a,b)=>b.gt-a.gt).slice(0,3).map(r=>`• ${r.name} — ${r.gt} (${r.grade})`).join('\n');
      return {
        text: `**DIU Portal Grade Summary**\n\nClass average: **${avg}/100**\nGrade distribution: ${gradeStr}\nPassing: ${passing.length} | Failing: ${failing.length}\n\nTop 3:\n${top3}`,
        data: { action: 'navigate', view: 'diu-portal' },
      };
    }

    // Default summary
    return {
      text: `**DIU Teachers Portal — Current Standing**\n\nStudents: ${results.length} | Class Avg: **${avg}/100**\nGrade distribution: ${gradeStr}\nPassing: ${passing.length} | At risk: ${failing.length}\n\nWant me to show failing students, top performers, or attendance irregulars?`,
      data: { action: 'navigate', view: 'diu-portal' },
    };

  } catch (e) {
    return { text: `Could not query portal data: ${e.message}` };
  }
}

// ─── DIU Teachers Portal — Navigation ─────────────────────────────────────────

async function handleDiuPortalNav(intent) {
  const raw = (intent.raw_query || '').toLowerCase();
  const sections = {
    marks:      ['mark', 'marks entry', 'ct', 'grade entry'],
    attendance: ['attendance', 'present', 'absent'],
    result:     ['result', 'grade sheet', 'gradesheet', 'final grade'],
    'course-reg': ['course reg', 'register course', 'add course'],
    dashboard:  ['dashboard', 'overview', 'summary'],
  };

  let target = 'dashboard';
  for (const [sec, keywords] of Object.entries(sections)) {
    if (keywords.some(k => raw.includes(k))) { target = sec; break; }
  }

  const labels = {
    marks: 'Marks Entry', attendance: 'Student Attendance', result: 'Result',
    'course-reg': 'Course Registration', dashboard: 'Dashboard',
  };

  return {
    text: `Opening **${labels[target]}** in the DIU Teachers Portal, Sir.`,
    data: { action: 'navigate', view: 'diu-portal', section: target },
  };
}

// ─── Portal Open ──────────────────────────────────────────────────────────────

async function handlePortalOpen(intent) {
  const portal = intent.entities?.portal;
  const urls = {
    diu: 'https://teacherportal.diu.edu.bd/',
    blc: 'https://elearn.daffodilvarsity.edu.bd',
  };

  if (portal && urls[portal]) {
    // Signal the renderer to open the portal tab (data.action is handled in renderer/js)
    const names = { diu: 'the DIU Teachers Portal', blc: 'BLC' };
    return {
      text: `Opening ${names[portal]} in the Quick Portal tab.`,
      // 'navigate' is what the renderer's DashActions.showResult understands; it switches to the
      // Quick Portal view and selects the DIU or BLC webview (BUG-MR2).
      data: { action: 'navigate', view: 'portal', portal, url: urls[portal] },
    };
  }

  return {
    text: `Which portal would you like to open?\n• **DIU Teacher Portal** — say "open DIU portal"\n• **BLC** — say "open BLC"`,
  };
}

// ─── Model Switch ─────────────────────────────────────────────────────────────

// ─── ShadSync Query ───────────────────────────────────────────────────────────

async function handleShadsyncQuery(intent, { db }) {
  if (!db) {
    return { text: 'ShadSync is unavailable. Database is not initialised.' };
  }
  try {
    const shadsyncRouter = require('../shadsync/shadsync-router');
    const courseCode = intent.entities?.course_code || 'ICE301'; // Default
    const responseText = await shadsyncRouter.handleNlQuery(db, intent.raw_query, courseCode);
    
    return { 
      text: responseText,
      data: { action: 'open_shadsync', course_code: courseCode, buttons: [{ label: 'Open ShadSync OBE', action: 'nav:shadsync' }] }
    };
  } catch (err) {
    if (isPolicyError(err)) throw err;
    console.error('[module-router] ShadSync error:', err);
    return { text: `ShadSync encountered an error: ${err.message}` };
  }
}

async function handleModelSwitch(intent, { aiRouter }) {
  const model = intent.entities?.model;
  const valid = { claude: 'Claude', gpt4o: 'GPT-4o', gemini: 'Gemini', openrouter: 'OpenRouter', ollama: 'the local model (Ollama)' };

  if (!model || !valid[model]) {
    return { text: 'Which AI model would you like to switch to?\n• **Claude** (default)\n• **GPT-4o**\n• **Gemini**\n• **OpenRouter**\n• **Local (Ollama)**' };
  }

  if (aiRouter) aiRouter.setActiveModel(model);
  return {
    text: `Switched to **${valid[model]}**. All subsequent responses will use ${valid[model]}.`,
    data: { action: 'model_switch', model },
  };
}

// ─── General Chat ─────────────────────────────────────────────────────────────

async function handleGeneralChat(intent, { aiRouter, apiKey, activeModel, db }) {
  if (!aiRouter || (!apiKey && activeModel !== 'ollama' && activeModel !== 'claude-login')) {
    return { text: 'AI is not available. Please set your API key in Settings.' };
  }
  // Forward conversation history so the AI keeps full context in multi-turn chats
  const resp = await aiRouter.send(intent.raw_query, { db }, {
    apiKey,
    model: activeModel,
    history: intent.history || [],
  });
  return { text: resp.text };
}

// ─── Stub handler factory ─────────────────────────────────────────────────────

function _timeAgo(isoStr) {
  const diff = Math.round((Date.now() - new Date(isoStr)) / 1000);
  if (diff < 60)   return `${diff}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  return `${Math.round(diff / 86400)}d ago`;
}

// EMAIL-COUNT (live 2026-12-11): "how many emails came to me today" answered with the latest email.
// Counts the cached inbox (today's, or all of it) by category; no model, no network.
const COUNT_ASK = /\b(how many|count|number of|koyta|kotogula|koto ?gula|kota)\b/i;
function emailCountReply(emails, raw) {
  const t = String(raw || '').toLowerCase();
  const today = /\b(today|tonight|ajke|aj)\b/.test(t);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const pool = today ? emails.filter(e => e.received_at && new Date(e.received_at) >= start) : emails;
  const EF = require('../email/email-filter');
  const by = {};
  for (const e of pool) { const c = EF.categoryOf(e) || 'Other'; by[c] = (by[c] || 0) + 1; }
  const ORDER = ['Students', 'Work', 'Personal', 'Payments', 'OTP', 'Advertisement', 'Other'];
  const LABEL = { Students: 'from students', Work: 'work', Personal: 'personal', Payments: 'payments', OTP: 'login codes', Advertisement: 'advertisements', Other: 'not yet categorised' };
  const parts = ORDER.filter(k => by[k]).map(k => `${by[k]} ${LABEL[k]}`);
  if (!pool.length) {
    if (!today) return 'Your inbox cache is empty. Want me to do a fresh sync?';
    const last = emails[0] && emails[0].received_at ? _timeAgo(emails[0].received_at) : 'a while ago';
    return `No email has come in today. The latest of the ${emails.length} I have is from ${last}.`;
  }
  // the cache holds only the last fetch: when every cached email is from today the true count may be higher
  const atLeast = today && pool.length === emails.length ? 'At least ' : '';
  const n = pool.length;
  return `${atLeast}**${n}** email${n === 1 ? '' : 's'} ${today ? 'came in today' : 'in your recent inbox'}${parts.length ? ': ' + parts.join(', ') : ''}. Want me to open your inbox?`;
}

// EMAIL-SEARCH-DATES: an answer from the cached inbox says how old it is when Gmail has not been read lately
// (notifications.getSyncStatus: the last good sync, and why there was none since). The poll runs every 2 minutes.
const EMAIL_STALE_MS = 10 * 60 * 1000;
const EMAIL_WHY_OLD = {
  offline: 'Gmail cannot be reached right now',
  rate: 'Gmail is limiting requests right now',
  expired: 'the Gmail sign-in has ended. Open the Email screen and click Reconnect',
  scope: 'FacultyMind is no longer allowed to read this Gmail. Open the Email screen and click Reconnect',
  'signed-out': 'Gmail is not connected. Connect it in the Email screen',
  error: 'the last check of Gmail failed',
};
function emailStaleNote(notif, now = Date.now()) {
  let s;
  try { s = notif.getSyncStatus(); } catch (_) { return ''; }
  if (!s || !s.lastSync) return '';
  const why = EMAIL_WHY_OLD[s.state] || '';
  if (!why && now - s.lastSync <= EMAIL_STALE_MS) return '';
  const t = new Date(s.lastSync);
  const at = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  return `\n\n_This is from the last check of your inbox at ${at} (${_timeAgo(t.toISOString())})${why ? `: ${why}` : ''}._`;
}

async function handleEmailFetch(intent, { db }) {
  let summary = '';
  try {
    const notif = require('../email/notifications');
    const emails = notif.getRecentEmails();

    if (!emails || emails.length === 0) {
      summary = "I haven't fetched your inbox yet this session. Pulling it now…";
    } else if (COUNT_ASK.test(intent.raw_query || '')) {
      summary = emailCountReply(emails, intent.raw_query);
    } else {
      const important = emails.filter(e => !['Advertisement', 'OTP'].includes(e.ai_category));
      const last      = emails[0];
      const lastTime  = last.received_at ? _timeAgo(last.received_at) : 'recently';
      const lastName  = last.from_name || last.from_email || 'Unknown';

      if (important.length === 0) {
        summary = `Nothing important — last email was **${lastTime}** from **${lastName}** (${last.ai_category || 'filtered'}). Want me to do a fresh sync?`;
      } else {
        const top      = important[0];
        const topTime  = top.received_at ? _timeAgo(top.received_at) : 'recently';
        const topName  = top.from_name || top.from_email || 'Unknown';
        const topSubj  = top.subject || '(no subject)';
        const more     = important.length > 1 ? ` (+${important.length - 1} more)` : '';
        summary = `Latest: **${topName}** — "${topSubj}" (${topTime})${more}. Want me to open your inbox or draft a reply?`;
      }
    }
    if (emails && emails.length) summary += emailStaleNote(notif);
  } catch (_) {
    summary = 'Syncing your inbox now…';
  }

  return {
    text: summary,
    data: { action: 'email:refresh' },
  };
}

// EMAIL-SEARCH: "find the email from Rahim". Code only: the sentence becomes a Gmail q string, Gmail answers,
// nothing goes to an AI model, and neither the query nor the results are logged.
async function handleEmailSearch(intent, deps = {}) {
  const { parseEmailSearch } = require('../email/email-search-parse');
  const parsed = parseEmailSearch(intent.raw_query || '');
  if (!parsed) return { text: 'What should I search your email for? For example: "find the email from the dean about the exam".' };
  const notif = require('../email/notifications');
  const keychain = deps.keychain || notif.getKeychain();
  let list;
  try {
    list = await require('../email/email-backend').searchEmails(keychain, parsed.q, { max: 5, gmail: deps.gmail });
  } catch (e) {
    if (/not connected/i.test(e.message || '')) return { text: 'Gmail is not connected. Connect it in the Email screen and I can search your mail.' };
    return { text: 'I could not search Gmail just now. Please try again in a moment.' };
  }
  if (!list.length) return { text: 'I found no emails matching that.', data: { action: 'email:search', count: 0 } };
  require('../email/email-focus').setList(list, { source: 'search' });   // EMAIL-FOCUS: one hit = "it"; several = "the second one"
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const lines = list.map((m, i) => {
    // EMAIL-SEARCH-DATES: the day on this PC's clock (toISOString gave the UTC day: wrong before 06:00 in Dhaka)
    const when = require('../email/email-text').localDate(m.received_at) || 'unknown date';
    return `${i + 1}. **${clip(m.from_name || m.from_email || 'Unknown', 30)}**: ${clip(m.subject || '(no subject)', 70)} (${when})`;
  });
  // one Summarise / Show whole email pair per result, labelled by its number
  const buttons = [];
  list.slice(0, 3).forEach((m, i) => {
    buttons.push({ label: `Summarise #${i + 1}`, action: `email:summary:${m.id}` });
    buttons.push({ label: `Show whole email #${i + 1}`, action: `email:full:${m.id}` });
  });
  return {
    text: `Found ${list.length === 5 ? 'the latest 5' : list.length} matching email${list.length > 1 ? 's' : ''}:\n${lines.join('\n')}`
      + (list.length > 1 ? '\nSay "open number 1", "summarise the second one" or "reply to number 2".' : '\nSay "open it", "summarise it" or "reply to it".'),
    data: { action: 'email:search', count: list.length, buttons },
  };
}

// EMAIL-FILTER / EMAIL-P9 (audit D4): every email rule ("only student mails today", "only show me emails from
// Rahim today", "mute X", "make the dean a VIP", "what are my email rules", "clear my email rules") is read by
// code, saved locally and applied to the inbox list and alerts at once. No model is ever called: a teacher's
// sentence can name a student. A sentence that does not read as a rule gets the list of forms, nothing saved.
async function handleEmailRule(intent) {
  const R = require('../email/rule-engine');
  let said;
  try { said = R.applyRuleCommand(intent.raw_query || ''); }
  catch (e) {
    console.error('[EmailRule]', e.name);   // no words of the sentence in the log
    return { text: 'Your email rules could not be read or saved just now (the database is not ready). Nothing was changed.' };
  }
  if (!said) return { text: R.notUnderstood() };
  if (!said.changed) return { text: said.text };
  try { require('../email/notifications').republish(); } catch (_) { /* no window yet */ }
  return { text: said.text, data: { action: 'email:refresh' } };
}

// EMAIL-P4 (audit D3): "draft / write / compose an email …" goes to the one drafting path in email-draft.js
// (a reply when a person is named, a new email when a recipient is named, otherwise one question back).
// The draft card has [Send]; nothing is sent without it. The old stub here wrote unsendable text.
function handleEmailDraft(intent, deps = {}) {
  return require('../email/email-draft').handleDraft(intent, deps);
}

function stubHandler(message) {
  return async () => ({ text: message });
}

// ─── Memory Status (self-learning rate + health score) ────────────────────────

async function handleMemoryStatus(intent, { db }) {
  if (!db) return { text: 'Memory system is not available.' };

  try {
    const knowledge   = db.prepare(`SELECT COUNT(*) as n, AVG(confidence) as avg_conf, SUM(reinforced) as total_reinforced FROM ai_knowledge`).get();
    const rules       = db.prepare(`SELECT COUNT(*) as n FROM faculty_rules_memory WHERE active = 1`).get();
    const thoughts    = db.prepare(`SELECT COUNT(*) as n FROM ai_thoughts`).get();
    const reflections = db.prepare(`SELECT COUNT(*) as n FROM ai_reflections`).get();
    const patterns    = db.prepare(`SELECT COUNT(*) as n FROM behavioral_memory WHERE active = 1`).get();
    const lastTrained = db.prepare(`SELECT value FROM cortex_state WHERE key = 'last_trained_date'`).get();
    const profile     = db.prepare(`SELECT COUNT(*) as n FROM faculty_profile`).get();
    const activityDays = db.prepare(`SELECT COUNT(DISTINCT session_date) as n FROM activity_log`).get();
    const identity    = db.prepare(`SELECT COUNT(*) as n FROM ai_identity`).get();

    const kCount    = knowledge?.n     || 0;
    const avgConf   = knowledge?.avg_conf ? (knowledge.avg_conf * 100).toFixed(0) : 0;
    const reinf     = knowledge?.total_reinforced || 0;
    const rCount    = rules?.n         || 0;
    const tCount    = thoughts?.n      || 0;
    const refCount  = reflections?.n   || 0;
    const patCount  = patterns?.n      || 0;
    const profCount = profile?.n       || 0;
    const days      = activityDays?.n  || 0;
    const idCount   = identity?.n      || 0;
    const trained   = lastTrained?.value || 'never';

    // ── Learning Health Score (0–100%) ──────────────────────────────────────
    // Weighted components:
    //   Identity seeded         (20) — permanent, always full if migration ran
    //   Faculty profile filled  (15) — based on rows present (max 5 expected)
    //   Knowledge base          (20) — scales with kCount (saturates at 30 facts)
    //   Confidence level        (15) — avg confidence of knowledge
    //   Daily training done     (15) — at least 1 reflection = 15, scales to 5
    //   Rules defined           (10) — at least 1 rule = full score
    //   Behavioural patterns    (5)  — at least 3 patterns = full

    const identityScore  = idCount >= 8  ? 20 : Math.round((idCount / 8) * 20);
    const profileScore   = Math.min(15, Math.round((profCount / 5) * 15));
    const knowledgeScore = Math.min(20, Math.round((kCount / 30) * 20));
    const confScore      = Math.round((parseFloat(avgConf) / 100) * 15);
    const trainingScore  = Math.min(15, refCount * 3);
    const rulesScore     = rCount >= 1 ? 10 : 0;
    const patternScore   = patCount >= 3 ? 5 : Math.round((patCount / 3) * 5);

    const total = identityScore + profileScore + knowledgeScore + confScore + trainingScore + rulesScore + patternScore;

    const healthLabel = total >= 80 ? 'Excellent' : total >= 60 ? 'Good' : total >= 40 ? 'Developing' : total >= 20 ? 'Early stage' : 'Just started';
    const bar = '█'.repeat(Math.round(total / 10)) + '░'.repeat(10 - Math.round(total / 10));

    // Model-agnostic note
    const modelNote = `Memory is fully model-agnostic — it lives in the database and works identically with Claude, GPT-4o, Gemini, or any OpenRouter model.`;

    return {
      text: `**FacultyMind Learning Health Report**\n\n` +
        `**Overall Score: ${total}/100 — ${healthLabel}**\n` +
        `[${bar}] ${total}%\n\n` +
        `**Memory Components:**\n` +
        `• Identity core: ${idCount} permanent records seeded ✓\n` +
        `• Faculty profile: ${profCount} profile entries\n` +
        `• Knowledge base: **${kCount} facts** learned (avg confidence: ${avgConf}%)\n` +
        `• Reinforced facts: ${reinf} confirmations across all knowledge\n` +
        `• Behavioural patterns: ${patCount} active patterns observed\n` +
        `• Faculty rules: ${rCount} active rules I follow\n` +
        `• AI observations: ${tCount} thoughts in journal\n` +
        `• Daily reflections: ${refCount} (last trained: ${trained})\n` +
        `• Activity tracked: ${days} day(s) of logged usage\n\n` +
        `**Self-Learning Rate:**\n` +
        `I train once per day from the previous day's activity log. Each session adds new patterns, open loops, and durable knowledge facts to my database. Confidence grows as facts are reinforced across sessions.\n\n` +
        `*${modelNote}*`,
    };
  } catch (err) {
    return { text: `Could not read memory stats: ${err.message}` };
  }
}

// ─── Pending delete confirmations (in-memory, per session) ───────────────────

const _pendingDeletes = {};

// ─── Data Add ─────────────────────────────────────────────────────────────────

async function handleDataAdd(intent, { db, aiRouter, apiKey, activeModel }) {
  if (!db) return { text: 'Database not available.' };

  const raw = intent.raw_query || '';
  // DASH-3: "add class ICE301 on Sunday 10:00-11:30 in room 405" is read directly (it said "be more specific" before)
  if (!/\bstudent\b/i.test(raw)) {
    const cls = dash.classAdd(db, raw);
    if (cls) return cls;
  }

  const prompt = `The faculty wants to add data to FacultyMind. Their request: "${raw}"

Extract the intent and respond with JSON only (no markdown, no explanation):
{
  "target": "rule|course|schedule|student|reminder",
  "summary": "one-line description",
  "fields": {
    "name": "full student name if student, else null",
    "course_code": "course code e.g. ICE420, else null",
    "attendance_pct": "attendance percentage as integer if mentioned, else null",
    "rule_text": "rule text if target is rule, else null",
    "course_name": "course name if target is course, else null",
    "reminder_text": "reminder text if target is reminder, else null"
  }
}`;

  try {
    // Student records: local model only (S2 local-only policy)
    const resp   = await aiRouter.send(prompt, {}, { apiKey, model: activeModel, maxTokens: 250, localOnly: true });
    const parsed = parseJsonLoose(resp.text);
    const fields = parsed.fields || {};

    // ── Add rule ──────────────────────────────────────────────────────────────
    if (parsed.target === 'rule' && fields.rule_text) {
      const { addRule } = require('../cortex/rules-engine');
      addRule(db, 'general', fields.rule_text, {}, 'chat');
      return { text: `Done. I've added this rule:\n\n**"${fields.rule_text}"**\n\nI'll follow it from now on.` };
    }

    // ── Add student ───────────────────────────────────────────────────────────
    if (parsed.target === 'student' && fields.name && fields.course_code) {
      const { getAllCourses, saveStudent } = require('../../database/queries/index');
      const courses = getAllCourses(db);
      const course  = courses.find(c =>
        c.code.replace(/\s/g,'').toUpperCase() === fields.course_code.replace(/\s/g,'').toUpperCase()
      );

      if (!course) {
        return { text: `I couldn't find course **${fields.course_code}** in ShadSync. Check the course code or add the course first.` };
      }

      const studentId = saveStudent(db, studentCrypto.newStudentColumns(db, course.id, { name: fields.name }));

      try { db.prepare('INSERT OR IGNORE INTO marks (student_id, course_id) VALUES (?, ?)').run(studentId, course.id); } catch (_) {}

      let attendanceNote = '';
      const pct = parseInt(fields.attendance_pct);
      if (!isNaN(pct) && pct >= 0 && pct <= 100) {
        const today = new Date().toISOString().slice(0, 10);
        try {
          db.prepare('INSERT OR IGNORE INTO attendance (student_id, course_id, date, present) VALUES (?, ?, ?, ?)').run(studentId, course.id, today, pct >= 50 ? 1 : 0);
          db.prepare('INSERT OR REPLACE INTO cortex_state (key, value) VALUES (?, ?)').run(`attendance_pct_${studentId}`, String(pct));
        } catch (_) {}
        attendanceNote = ` Attendance noted as **${pct}%**.`;
      }

      return {
        text: `Done. **${fields.name}** has been added to **${course.code}** (${course.name || course.code}).${attendanceNote}\n\nView and edit their marks in the ShadSync view.`,
        data: { action: 'nav:shadsync' },
      };
    }

    // ── Add course ────────────────────────────────────────────────────────────
    if (parsed.target === 'course' && fields.course_code) {
      const { saveCourse } = require('../../database/queries/index');
      saveCourse(db, {
        code: fields.course_code.toUpperCase(),
        name: fields.course_name || fields.course_code.toUpperCase(),
        section: 'A', semester: 'Spring', year: new Date().getFullYear(),
      });
      return { text: `Course **${fields.course_code.toUpperCase()}** added to ShadSync.`, data: { action: 'nav:shadsync' } };
    }

    // ── Add reminder ──────────────────────────────────────────────────────────
    if (parsed.target === 'reminder' && fields.reminder_text) {
      db.prepare('INSERT INTO tasks (title) VALUES (?)').run(fields.reminder_text);
      return { text: `Reminder set: **"${fields.reminder_text}"**` };
    }

    return {
      text: `I understood: **${parsed.summary}**\n\nCould you be more specific? Example: "add student John Doe to ICE420 with 85% attendance" or "add course CSE401".`,
    };
  } catch (err) {
    if (isPolicyError(err)) throw err;
    return { text: `Couldn't process that: ${err.message}. Try: "add student [name] to [course code]".` };
  }
}

// ─── Data Edit ────────────────────────────────────────────────────────────────

async function handleDataEdit(intent, { db, aiRouter, apiKey, activeModel }) {
  const raw = intent.raw_query || '';

  const prompt = `The faculty wants to edit/update data in FacultyMind. Request: "${raw}"

Identify what they want to edit:
{
  "target": "rule|course|schedule|student|profile",
  "summary": "what will be changed",
  "suggestion": "how to do it in the app"
}`;

  try {
    const resp = await aiRouter.send(prompt, {}, { apiKey, model: activeModel, localOnly: true });
    const parsed = parseJsonLoose(resp.text);
    return {
      text: `I understand you want to update: **${parsed.summary}**\n\n${parsed.suggestion}\n\nNote: you can also tell me to edit specific fields and I'll handle it directly once full CRUD chat mode is enabled.`
    };
  } catch (e) {
    if (isPolicyError(e)) throw e;
    return { text: `What would you like to change? Be specific — for example: "change my ICE301 class room to 301B" or "update my name in profile to Dr. Shad".` };
  }
}

// ─── Data Delete (requires explicit confirmation) ─────────────────────────────

async function handleDataDelete(intent, { db, aiRouter, apiKey, activeModel }) {
  const raw   = (intent.raw_query || '').toLowerCase().trim();
  if (db && !/\b(rule|student)\b/.test(raw)) {
    const cls = dash.classDelete(db, intent.raw_query || '');
    if (cls) return cls;
  }
  const userId = 'session'; // single-user app

  // Check if this is a confirmation of a pending delete
  const confirmPhrases = ['yes i\'m sure', 'yes im sure', 'confirm delete', 'yes delete it', 'proceed'];
  const isConfirming = confirmPhrases.some(p => raw.includes(p));

  if (isConfirming && _pendingDeletes[userId]) {
    const pending = _pendingDeletes[userId];
    delete _pendingDeletes[userId];

    try {
      if (pending.target === 'rule' && pending.id) {
        const { deleteRule } = require('../cortex/rules-engine');
        deleteRule(db, pending.id);
        return { text: `Done. The rule has been permanently deleted.` };
      }
      // DASH-3: other targets were answered "Deleted" without deleting anything
      return { text: `I can't delete "${pending.summary}" from chat yet. Please delete it on its screen (Schedule, ShadSync or Vault).` };
    } catch (err) {
      return { text: `Delete failed: ${err.message}` };
    }
  }

  // Not a confirmation — identify what they want to delete and stage it
  const prompt = `The faculty wants to delete data from FacultyMind. Request: "${raw}"

Identify what they want to delete:
{
  "target": "rule|course|schedule|student|thought",
  "summary": "plain English description of what will be deleted",
  "warning": "what will be lost"
}`;

  try {
    const resp = await aiRouter.send(prompt, {}, { apiKey, model: activeModel, localOnly: true });
    const parsed = parseJsonLoose(resp.text);

    // Stage the pending delete
    _pendingDeletes[userId] = { target: parsed.target, summary: parsed.summary, raw };

    return {
      text: `⚠️ **Delete Confirmation Required**\n\nYou are about to delete: **${parsed.summary}**\n\n${parsed.warning ? `This will also remove: ${parsed.warning}\n\n` : ''}**This cannot be undone.**\n\nType **"yes I'm sure"** to confirm, or just ignore this to cancel.`
    };
  } catch (e) {
    if (isPolicyError(e)) throw e;
    return { text: `What would you like to delete? Be specific — for example: "delete the rule about Fridays" or "remove course CSE401". I'll ask for confirmation before deleting anything.` };
  }
}

// ─── Bloom's CLO Mapper ───────────────────────────────────────────────────────

async function handleBloomCloMap(intent, { db, aiRouter, apiKey, activeModel }) {
  if (!db) return { text: 'Database not available.' };
  if (!aiRouter || (!apiKey && activeModel !== 'ollama' && activeModel !== 'claude-login')) return { text: 'AI is not available. Please set your API key in Settings.' };

  const courseCode = intent.entities?.course_code || 'ICE301';

  // Try inline CLO text from the message first
  let cloText = intent.entities?.clo_text || '';

  // If no inline text, try fetching CLOs from the database for the course
  if (!cloText) {
    try {
      const course = db.prepare('SELECT id FROM courses WHERE code = ? COLLATE NOCASE').get(courseCode);
      if (course) {
        const clos = db.prepare('SELECT code, description FROM clos WHERE course_id = ?').all(course.id);
        if (clos.length > 0) {
          cloText = clos.map(c => `${c.code}: ${c.description}`).join('\n');
        }
      }
    } catch (_) {}
  }

  // Neither inline text nor DB CLOs — guide the user to the UI
  if (!cloText) {
    return {
      text: `I don't have CLOs stored for **${courseCode}** yet. You can:\n\n` +
        `1. Go to **Bloom's → CLO Mapper** and upload a document or paste your CLOs directly\n` +
        `2. Tell me the CLOs inline: "Map these CLOs: CLO1: Students will be able to..."`,
      data: { action: 'navigate', view: 'blooms', tab: 'clo-mapper' },
    };
  }

  try {
    const bloomsEngine = require('../blooms/blooms-engine');
    const result = await bloomsEngine.mapCLOsToBlooms(cloText, courseCode, db, apiKey, activeModel);

    // Format result for chat display
    const mappings = (result.clo_mappings || []).map(m => {
      const verbSuggestions = (m.suggested_verbs || []).join(', ');
      const alignWarn = m.alignment_issue ? `\n  ⚠️ ${m.alignment_note}` : '';
      return `• **${m.clo_code}** → ${m.bloom_level} (${m.bloom_name})\n  _"${(m.clo_text || '').substring(0, 80)}..."_\n  Suggested verbs: ${verbSuggestions}${alignWarn}`;
    }).join('\n\n');

    const dist = result.level_distribution || {};
    const distStr = Object.entries(dist)
      .filter(([, v]) => v > 0)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');

    const recs = (result.recommendations || []).map(r => `💡 ${r}`).join('\n');

    return {
      text: `**CLO → Bloom's Mapping for ${courseCode}**\n\n${mappings}\n\n**Distribution:** ${distStr || 'N/A'}\n\n${recs}`,
      data: { action: 'navigate', view: 'blooms', tab: 'clo-mapper', result },
    };
  } catch (e) {
    return { text: `CLO mapping failed: ${e.message}` };
  }
}

module.exports = { route };
