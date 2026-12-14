'use strict';
/**
 * dash-commands.js — what DASH does with clear commands, without any AI call (DASH-2..4, 2026-12-07).
 * Vault: save notes / links / files, find and open items. Reminders: list. Schedule: add a class,
 * delete a class (with a confirm button), log the lesson covered.
 *
 * Replies are { text, data } where data.buttons = [{ label, action }] become clickable buttons
 * in both chats (renderer js/dash-actions.js runs them), and data.action = 'vault:changed'
 * refreshes the Vault screen.
 */

const sc = require('../security/student-crypto');
const { courseCode } = require('./intent-rules');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ICON = { link: '🔗', password: '🔑', note: '📝', file: '📎', post: '💬' };

// ── Vault ─────────────────────────────────────────────────────────────────────

function vaultSave(db, entities, vaultDir) {
  const e = entities || {};
  if (e.type === 'file' && e.filename) {
    const vf = require('../vault/vault-files');
    let name = vf.safeName(e.filename);
    let note = '';
    if (!/\.(txt|md|csv|json|html?|log)$/i.test(name)) {
      note = `\nI can only write text files, so I saved it as a .txt file. Word, Excel or PDF files: drop them on the Vault screen.`;
      name = name.replace(/\.[a-z0-9]{1,5}$/i, '') + '.txt';
    }
    const id = vf.saveFile(db, vaultDir, { name, bytes: Buffer.from(String(e.content || ''), 'utf8'), title: name });
    return {
      text: `✅ Created the file **${name}** in your vault (${Buffer.byteLength(String(e.content || ''))} bytes, encrypted).${note}`,
      data: { action: 'vault:changed', buttons: [{ label: '📎 Open file', action: `vault:file:${id}` }, { label: 'Show in Vault', action: `vault:open:${id}` }] },
    };
  }
  return null;   // notes / links / passwords: module-router's handleVaultSave
}

function searchableRows(db) {
  return db.prepare('SELECT id, title, type, url, content_enc, created_at FROM vault_items ORDER BY id DESC').all().map(r => {
    let content = '';
    let body = '';   // VAULT-TEXT: the full text searched word by word (a note's text, the words inside a file)
    if (r.content_enc && r.type !== 'password') {
      try {
        content = sc.vaultDecrypt(r.content_enc);
        if (r.type === 'file') { const m = JSON.parse(content); content = m.name; body = m.text || ''; }
        else body = content;
      } catch (_) { content = ''; }
    }
    const norm = (x) => String(x || '').replace(/[_\-.]+/g, ' ');
    return { id: r.id, title: r.title, type: r.type, url: r.url || '', content: content.slice(0, 2000), body, words: `${norm(r.title)} ${r.type === 'file' ? norm(content) : ''}` };
  });
}

// VAULT-TEXT: a query word matches inside text when a word there starts with it ("normal" finds "Normalization")
const wordRe = (w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu');
function snippet(body, w) {
  const m = wordRe(w).exec(body);
  if (!m) return '';
  const at = m.index + m[1].length;
  const from = Math.max(0, at - 40);
  const to = Math.min(body.length, at + 70);
  return `${from ? '…' : ''}${body.slice(from, to).replace(/\s+/g, ' ').trim()}${to < body.length ? '…' : ''}`;
}

const TYPE_WORDS = { files: 'file', file: 'file', notes: 'note', note: 'note', links: 'link', link: 'link', passwords: 'password', password: 'password' };

function vaultSearch(db, query, { open = false } = {}) {
  const rows = searchableRows(db);
  if (!rows.length) return { text: 'Your vault is empty. Tell me "save a note: …" or drop a file on the Vault screen.' };
  const q = String(query || '').trim();
  let hits;
  let label;
  let terms = [];
  let insideIds = new Set();
  const typeOnly = TYPE_WORDS[q.toLowerCase()];
  if (!q || /^(everything|all|items?|stuff)$/i.test(q)) {
    hits = rows.slice(0, 8); label = 'Your latest vault items';
  } else if (typeOnly) {
    hits = rows.filter(r => r.type === typeOnly).slice(0, 8); label = `Your ${typeOnly}s`;
  } else {
    const Fuse = require('fuse.js');
    // each word must match somewhere (fuzzy); type words ("file", "pdf") only narrow the type
    const words = q.toLowerCase().split(/[\s_\-]+/).filter(w => w && !/^(file|files|document|doc|note|notes|link|links|the|my|a)$/.test(w));
    const wantType = /\b(note|notes)\b/i.test(q) ? 'note' : /\b(link|links)\b/i.test(q) ? 'link' : null;
    const pool = wantType ? rows.filter(r => r.type === wantType) : rows;
    const fuse = new Fuse(pool, { keys: [{ name: 'title', weight: 3 }, { name: 'words', weight: 3 }, { name: 'content', weight: 1 }, { name: 'url', weight: 1 }],
      threshold: 0.34, ignoreLocation: true, includeScore: true, useExtendedSearch: true });
    terms = (words.length ? words : [q.toLowerCase()]).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
    const expr = terms.join(' ');
    const found = expr ? fuse.search(expr) : [];
    // VAULT-TEXT: items whose text holds every query word come after the title matches
    const inside = terms.length ? pool.filter(r => r.body && terms.every(t => wordRe(t).test(r.body))) : [];
    insideIds = new Set(inside.map(r => r.id));
    const ranked = found.map(r => r.item);
    for (const r of inside) if (!ranked.includes(r)) ranked.push(r);
    hits = ranked.slice(0, 5);
    const top = found.length ? found[0].item : (inside.length === 1 ? inside[0] : null);
    const clear = found.length ? (found.length === 1 || found[1].score - found[0].score > 0.15) : !!top;
    if (open && top && top.type === 'file' && clear) {
      return { text: `📎 Opening **${top.title}** from your vault…`, data: { autoRun: `vault:file:${top.id}`, buttons: [{ label: 'Show in Vault', action: `vault:open:${top.id}` }] } };
    }
    label = `Found ${hits.length} vault item${hits.length === 1 ? '' : 's'} for "${q}"`;
  }
  if (!hits.length) return { text: `Nothing in your vault matches "${q}". Try another word.` };
  // VAULT-TEXT: when the words were found inside (not in the title), show where
  const where = (r) => {
    if (!insideIds.has(r.id) || terms.every(t => wordRe(t).test(r.title))) return '';
    const s = snippet(r.body, terms[0]);
    return s ? `\n   “${s}”` : '';
  };
  const list = hits.map(r => `• ${ICON[r.type] || '📋'} **${r.title}** (${r.type})${where(r)}`).join('\n');
  const buttons = [];
  for (const r of hits.slice(0, 4)) {
    if (r.type === 'file') buttons.push({ label: `📎 Open ${short(r.title)}`, action: `vault:file:${r.id}` });
    else if (r.type === 'link' && r.url) buttons.push({ label: `🔗 Open ${short(r.title)}`, action: `vault:link:${r.id}` });
    else buttons.push({ label: `${ICON[r.type] || '📋'} Show ${short(r.title)}`, action: `vault:open:${r.id}` });
  }
  return { text: `${label}:\n\n${list}`, data: { buttons } };
}

/** VAULT-TEXT: ids of items whose text holds every word of `query`, with where (for the Vault's search box). */
function vaultTextMatches(db, query) {
  const terms = String(query || '').toLowerCase().split(/[\s_\-]+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  if (!terms.length) return [];
  return searchableRows(db)
    .filter(r => r.body && terms.every(t => wordRe(t).test(r.body)))
    .slice(0, 20)
    .map(r => ({ id: r.id, snippet: snippet(r.body, terms[0]) }));
}

function vaultDeleteAsk(db, raw) {
  const q = String(raw || '').replace(/^\s*(please\s+)?(delete|remove|erase|drop|muche dao|bad dao)\s+/i, '');
  const r = vaultSearch(db, require('./entity-fixups').vaultQuery(q));
  if (!r.data) return r;
  const ids = r.data.buttons.map(b => Number(String(b.action).split(':')[2])).filter(Boolean);
  const titles = Object.fromEntries(db.prepare(`SELECT id, title FROM vault_items WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`).all(...ids).map(x => [x.id, x.title]));
  return {
    text: `${ids.length === 1 ? 'Delete this vault item?' : 'Which one should I delete?'}\n\n${r.text.split('\n\n').slice(1).join('\n\n')}\n\nNothing is deleted until you press a button.`,
    data: { buttons: ids.map(id => ({ label: `🗑 Delete ${short(titles[id])}`, action: `vault:delete:${id}` })) },
  };
}

function reminderCancelAsk(db, raw) {
  const rows = db.prepare('SELECT id, title, reminder_datetime FROM tasks WHERE done = 0 ORDER BY reminder_datetime IS NULL, reminder_datetime LIMIT 20').all();
  if (!rows.length) return { text: 'You have no open reminders.' };
  const q = String(raw || '').replace(/^\s*(please\s+)?(delete|remove|erase|cancel|drop)\s+(the\s+|my\s+)?(reminders?)?\s*(about|for|to)?\s*/i, '').trim();
  let pick = rows;
  if (q && !/^(all|every|them)$/i.test(q)) {
    const Fuse = require('fuse.js');
    const f = new Fuse(rows, { keys: ['title'], threshold: 0.4, ignoreLocation: true }).search(q).map(x => x.item);
    if (f.length) pick = f;
  }
  return {
    text: `Which reminder should I cancel?\n\n${pick.slice(0, 5).map(r => `• **${r.title}**${r.reminder_datetime ? ` (${fmtWhen(r.reminder_datetime)})` : ''}`).join('\n')}`,
    data: { buttons: pick.slice(0, 5).map(r => ({ label: `✕ Cancel ${short(r.title)}`, action: `reminder:done:${r.id}` })) },
  };
}

function short(s) { s = String(s || ''); return s.length > 24 ? s.slice(0, 23) + '…' : s; }

// ── Reminders ─────────────────────────────────────────────────────────────────

function fmtWhen(isoLocal) {
  const d = new Date(isoLocal);
  if (isNaN(d)) return '';
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function reminderList(db) {
  const rows = db.prepare(`SELECT id, title, reminder_datetime FROM tasks WHERE done = 0 ORDER BY reminder_datetime IS NULL, reminder_datetime LIMIT 10`).all();
  if (!rows.length) return { text: 'You have no open reminders. Say "remind me tomorrow at 9am to …" to add one.' };
  const list = rows.map(r => `• **${r.title}**${r.reminder_datetime ? ` (${fmtWhen(r.reminder_datetime)})` : ''}`).join('\n');
  return {
    text: `Your open reminders:\n\n${list}`,
    data: { buttons: rows.slice(0, 4).map(r => ({ label: `✓ Done: ${short(r.title)}`, action: `reminder:done:${r.id}` })) },
  };
}

// ── Schedule ──────────────────────────────────────────────────────────────────

function dayFrom(t) {
  const m = String(t).toLowerCase().match(/\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/);
  if (!m) return null;
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(m[1].slice(0, 3));
}

function hhmm(h, m, ap) {
  let hour = Number(h);
  if (ap) hour = hour % 12 + (/p/i.test(ap) ? 12 : 0);
  else if (hour >= 1 && hour <= 6) hour += 12;             // "2:30" for a class = afternoon
  return `${String(hour).padStart(2, '0')}:${String(Number(m || 0)).padStart(2, '0')}`;
}

function timesFrom(t) {
  const m = String(t).match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|to|till|until)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b/i);
  if (!m) return null;
  const endAp = m[6] || null;
  const startAp = m[3] || (endAp && Number(m[1]) <= Number(m[4]) ? endAp : null);
  const start = hhmm(m[1], m[2], startAp);
  let end = hhmm(m[4], m[5], endAp);
  const eh = Number(end.slice(0, 2));
  if (!endAp && end <= start && eh < 12) end = `${String(eh + 12).padStart(2, '0')}${end.slice(2)}`;   // "11-1" = 11:00-13:00, "5-7" = 17:00-19:00
  return { start, end };
}

// "room 405" is not a course code
const codeOf = (raw) => courseCode(String(raw).replace(/\broom\s*[A-Za-z]*\s*-?\s*\d+[A-Za-z]?\b/gi, ' '));

function findCourse(db, code) {
  if (!code) return null;
  const c = db.prepare("SELECT id, code FROM courses WHERE replace(upper(code),' ','') = replace(upper(?),' ','')").get(code);
  return c ? { id: c.id, code: String(c.code).toUpperCase() } : null;
}

function classAdd(db, raw) {
  if (!/\b(class|classes|lecture|schedule|routine)\b/i.test(raw)) return null;   // not a class: other DATA_ADD paths
  const code = codeOf(raw);
  const day = dayFrom(raw);
  const times = timesFrom(raw);
  const missing = [];
  if (!code) missing.push('the course code');
  if (day === null) missing.push('the day');
  if (!times) missing.push('the start and end time');
  if (missing.length) {
    return { text: `To add a class I need ${missing.join(', ')}. Example: "add class ICE301 on Sunday 10:00-11:30 in room 405".` };
  }
  const course = findCourse(db, code);
  if (!course) return { text: `There is no course **${code}** yet. Add it in ShadSync OBE first, then tell me the class again.` };
  if (times.end <= times.start) return { text: `The end time (${times.end}) must be after the start time (${times.start}).` };
  const room = (String(raw).match(/\broom\s*([A-Za-z0-9\-/]+)/i) || [])[1] || null;
  const clash = db.prepare('SELECT s.start_time, s.end_time, c.code FROM schedule s LEFT JOIN courses c ON c.id=s.course_id WHERE day_of_week=? AND start_time < ? AND end_time > ?')
    .get(day, times.end, times.start);
  const id = require('../../database/queries').saveScheduleEntry(db, { course_id: course.id, day_of_week: day, start_time: times.start, end_time: times.end, room, zoom_link: null });
  return {
    text: `✅ Added **${course.code}** on **${DAYS[day]}**, ${times.start}–${times.end}${room ? ` in room ${room}` : ''}.`
      + (clash ? `\n\nHeads-up: it overlaps ${clash.code || 'another class'} (${clash.start_time}–${clash.end_time}).` : '')
      + '\nI will remind you 30 minutes before it starts.',
    data: { action: 'schedule:changed', buttons: [{ label: 'Open Schedule', action: 'nav:schedule' }, { label: 'Undo', action: `schedule:delete:${id}` }] },
  };
}

// DASH-UI7: the start time named in a delete ("on Wednesday 2pm", "at 14:00", "at 2", "2-3pm"), or null
function startFrom(raw) {
  const range = timesFrom(raw);
  if (range) return range.start;
  const t = String(raw).replace(/\broom\s*[A-Za-z]*\s*-?\s*\d+[A-Za-z]?\b/gi, ' ');
  const m = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i) || t.match(/\b(\d{1,2})[:.](\d{2})\b/) || t.match(/\bat\s+(\d{1,2})\b(?![:.]?\d)/i);
  if (!m || Number(m[1]) > 23) return null;
  return hhmm(m[1], m[2], m[3]);
}

function classDelete(db, raw) {
  if (!/\b(class|classes|lecture|schedule|routine)\b/i.test(raw)) return null;
  const code = codeOf(raw);
  const day = dayFrom(raw);
  const all = db.prepare('SELECT s.id, s.day_of_week, s.start_time, s.end_time, s.room, c.code FROM schedule s LEFT JOIN courses c ON c.id=s.course_id ORDER BY s.day_of_week, s.start_time').all()
    .filter(r => (!code || String(r.code || '').replace(/\s/g, '').toUpperCase() === code.replace(/\s/g, '').toUpperCase()) && (day === null || r.day_of_week === day));
  // a named time picks the class starting then (else the one running then); no match keeps the whole list
  const at = all.length > 1 ? startFrom(raw) : null;
  const exact = at ? all.filter(r => r.start_time === at) : [];
  const during = at && !exact.length ? all.filter(r => r.start_time <= at && at < r.end_time) : [];
  const rows = exact.length ? exact : during.length === 1 ? during : all;
  if (!code && day === null) return { text: 'Which class? Tell me the course code and the day, e.g. "delete my ICE301 class on Sunday".' };
  if (!rows.length) return { text: `I found no ${code || ''} class${day !== null ? ` on ${DAYS[day]}` : ''} in your schedule.` };
  const list = rows.map(r => `• **${String(r.code || "").toUpperCase()}** ${DAYS[r.day_of_week]} ${r.start_time}–${r.end_time}${r.room ? ` (room ${r.room})` : ''}`).join('\n');
  return {
    text: `${rows.length === 1 ? 'Delete this class?' : 'Which one should I delete?'}\n\n${list}\n\nNothing is deleted until you press a button.`,
    data: { buttons: rows.slice(0, 5).map(r => ({ label: `🗑 Delete ${String(r.code || "").toUpperCase()} ${DAYS[r.day_of_week].slice(0, 3)} ${r.start_time}`, action: `schedule:delete:${r.id}` })) },
  };
}

function lessonLog(db, raw, code) {
  const course = findCourse(db, code || courseCode(raw));
  if (!course) return { text: `There is no course **${code || courseCode(raw) || '?'}** yet. Add it in ShadSync OBE first.` };
  let topic = String(raw)
    .replace(/^\s*(i\s+)?(covered|taught|finished|completed|did)\s+/i, '')
    .replace(/\b(log|record|save)\s+(the\s+|a\s+|today'?s\s+)?(lesson|topic|class topic)\s*(for|in|of)?\s*/i, '')
    .replace(new RegExp(`\\b(in|for|of|at)?\\s*${course.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), ' ')
    .replace(/\b(today|this class|in class)\b/gi, ' ')
    .replace(/\bnext(?: time| class)?\s*[:\-]?\s*.*$/i, ' ')
    .replace(/^[\s:,\-]+|[\s:,.\-]+$/g, '').replace(/\s+/g, ' ').trim();
  const next = (String(raw).match(/\bnext(?: time| class)?\s*[:\-]?\s*(.+)$/i) || [])[1] || null;
  if (!topic) return { text: `What did you cover in ${course.code}? Example: "covered sampling theorem in ${course.code} today".` };
  const date = new Date().toLocaleDateString('en-CA');
  require('../../database/queries').saveLessonLog(db, { course_id: course.id, date, topic_covered: topic, topic_next: next, notes: null });
  return {
    text: `✅ Logged for **${course.code}** (${date}): ${topic}${next ? `\nNext time: ${next}` : ''}`,
    data: { buttons: [{ label: 'Open Schedule', action: 'nav:schedule' }] },
  };
}

module.exports = { vaultSave, vaultSearch, vaultTextMatches, vaultDeleteAsk, reminderCancelAsk, reminderList, classAdd, classDelete, lessonLog, timesFrom, dayFrom, fmtWhen };
