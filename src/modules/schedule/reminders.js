'use strict';
/**
 * reminders.js — reminders that actually go off (DASH-4, 2026-12-07).
 * DASH saved reminders into `tasks`, but nothing ever fired them. main.js polls dueReminders()
 * every 20 s; each one fires once (ids kept in the setting `reminders_fired`, no migration).
 */

const FIRED_KEY = 'reminders_fired';

function firedIds(db) {
  try { return new Set(JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(FIRED_KEY)?.value || '[]')); }
  catch (_) { return new Set(); }
}

function saveFired(db, set) {
  const list = [...set].slice(-500);
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FIRED_KEY, JSON.stringify(list));
}

/** Open reminders whose time has come and that have not fired yet. */
const STALE_MS = 12 * 3600 * 1000;   // missed by more than 12 h (app closed): marked, not announced

function dueReminders(db, now = new Date()) {
  const firstRun = !db.prepare('SELECT 1 FROM settings WHERE key=?').get(FIRED_KEY);
  const fired = firedIds(db);
  const due = db.prepare('SELECT id, title, reminder_datetime FROM tasks WHERE done = 0 AND reminder_datetime IS NOT NULL').all()
    .filter(r => !fired.has(r.id))
    .filter(r => { const t = new Date(r.reminder_datetime); return !isNaN(t) && t <= now; });
  // First run of this build, or reminders long past: never a flood of old notifications at start-up
  const silent = due.filter(r => firstRun || now - new Date(r.reminder_datetime) > STALE_MS);
  if (silent.length || firstRun) {
    for (const r of silent) fired.add(r.id);
    saveFired(db, fired);
  }
  return due.filter(r => !silent.includes(r));
}

function markFired(db, id) {
  const fired = firedIds(db);
  fired.add(Number(id));
  saveFired(db, fired);
}

function markDone(db, id) {
  const row = db.prepare('SELECT id, title FROM tasks WHERE id=?').get(Number(id));
  if (!row) return null;
  db.prepare('UPDATE tasks SET done = 1 WHERE id=?').run(row.id);
  return row;
}

function snooze(db, id, minutes = 10, now = new Date()) {
  const row = db.prepare('SELECT id, title FROM tasks WHERE id=?').get(Number(id));
  if (!row) return null;
  const at = new Date(now.getTime() + minutes * 60000);
  db.prepare('UPDATE tasks SET reminder_datetime=?, done=0 WHERE id=?').run(at.toISOString(), row.id);
  const fired = firedIds(db);
  fired.delete(row.id);
  saveFired(db, fired);
  return { ...row, at };
}

module.exports = { dueReminders, markFired, markDone, snooze };
