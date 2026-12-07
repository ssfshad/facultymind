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
    const id = vf.saveFile(db, vaultDir, { name: e.filename, bytes: Buffer.from(String(e.content || ''), 'utf8'), title: e.title || e.filename });
    return {
      text: `✅ Created the file **${vf.safeName(e.filename)}** in your vault (${Buffer.byteLength(String(e.content || ''))} bytes, encrypted).`,
      data: { action: 'vault:changed', buttons: [{ label: '📎 Open file', action: `vault:file:${id}` }, { label: 'Show in Vault', action: `vault:open:${id}` }] },
    };
  }
  return null;   // notes / links / passwords: module-router's handleVaultSave
}

function searchableRows(db) {
  return db.prepare('SELECT id, title, type, url, content_enc, created_at FROM vault_items ORDER BY id DESC').all().map(r => {
    let content = '';
    if (r.content_enc && r.type !== 'password') {
      try {
        content = sc.vaultDecrypt(r.content_enc);
        if (r.type === 'file') { const m = JSON.parse(content); content = m.name; }
      } catch (_) { content = ''; }
    }
    return { id: r.id, title: r.title, type: r.type, url: r.url || '', content: content.slice(0, 2000) };
  });
}

const TYPE_WORDS = { files: 'file', file: 'file', notes: 'note', note: 'note', links: 'link', link: 'link', passwords: 'password', password: 'password' };

function vaultSearch(db, query) {
  const rows = searchableRows(db);
  if (!rows.length) return { text: 'Your vault is empty. Tell me "save a note: …" or drop a file on the Vault screen.' };
  const q = String(query || '').trim();
  let hits;
  let label;
  const typeOnly = TYPE_WORDS[q.toLowerCase()];
  if (!q || /^(everything|all|items?|stuff)$/i.test(q)) {
    hits = rows.slice(0, 8); label = 'Your latest vault items';
  } else if (typeOnly) {
    hits = rows.filter(r => r.type === typeOnly).slice(0, 8); label = `Your ${typeOnly}s`;
  } else {
    const Fuse = require('fuse.js');
    const fuse = new Fuse(rows, { keys: [{ name: 'title', weight: 3 }, { name: 'content', weight: 1 }, { name: 'url', weight: 1 }], threshold: 0.38, ignoreLocation: true });
    hits = fuse.search(q).slice(0, 5).map(r => r.item);
    label = `Found ${hits.length} vault item${hits.length === 1 ? '' : 's'} for "${q}"`;
  }
  if (!hits.length) return { text: `Nothing in your vault matches "${q}". Try another word from the title.` };
  const list = hits.map(r => `• ${ICON[r.type] || '📋'} **${r.title}** (${r.type})`).join('\n');
  const buttons = [];
  for (const r of hits.slice(0, 4)) {
    if (r.type === 'file') buttons.push({ label: `📎 Open ${short(r.title)}`, action: `vault:file:${r.id}` });
    else if (r.type === 'link' && r.url) buttons.push({ label: `🔗 Open ${short(r.title)}`, action: `vault:link:${r.id}` });
    else buttons.push({ label: `${ICON[r.type] || '📋'} Show ${short(r.title)}`, action: `vault:open:${r.id}` });
  }
  return { text: `${label}:\n\n${list}`, data: { buttons } };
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
  return { start: hhmm(m[1], m[2], startAp), end: hhmm(m[4], m[5], endAp) };
}

function findCourse(db, code) {
  if (!code) return null;
  const c = db.prepare("SELECT id, code FROM courses WHERE replace(upper(code),' ','') = replace(upper(?),' ','')").get(code);
  return c ? { id: c.id, code: String(c.code).toUpperCase() } : null;
}

function classAdd(db, raw) {
  if (!/\b(class|classes|lecture|schedule|routine)\b/i.test(raw)) return null;   // not a class: other DATA_ADD paths
  const code = courseCode(raw);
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

function classDelete(db, raw) {
  if (!/\b(class|classes|lecture|schedule|routine)\b/i.test(raw)) return null;
  const code = courseCode(raw);
  const day = dayFrom(raw);
  const rows = db.prepare('SELECT s.id, s.day_of_week, s.start_time, s.end_time, s.room, c.code FROM schedule s LEFT JOIN courses c ON c.id=s.course_id ORDER BY s.day_of_week, s.start_time').all()
    .filter(r => (!code || String(r.code || '').replace(/\s/g, '').toUpperCase() === code.replace(/\s/g, '').toUpperCase()) && (day === null || r.day_of_week === day));
  if (!code && day === null) return { text: 'Which class? Tell me the course code and the day, e.g. "delete my ICE301 class on Sunday".' };
  if (!rows.length) return { text: `I found no ${code || ''} class${day !== null ? ` on ${DAYS[day]}` : ''} in your schedule.` };
  const list = rows.map(r => `• **${r.code}** ${DAYS[r.day_of_week]} ${r.start_time}–${r.end_time}${r.room ? ` (room ${r.room})` : ''}`).join('\n');
  return {
    text: `${rows.length === 1 ? 'Delete this class?' : 'Which one should I delete?'}\n\n${list}\n\nNothing is deleted until you press a button.`,
    data: { buttons: rows.slice(0, 5).map(r => ({ label: `🗑 Delete ${r.code} ${DAYS[r.day_of_week].slice(0, 3)} ${r.start_time}`, action: `schedule:delete:${r.id}` })) },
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

module.exports = { vaultSave, vaultSearch, reminderList, classAdd, classDelete, lessonLog, timesFrom, dayFrom, fmtWhen };
