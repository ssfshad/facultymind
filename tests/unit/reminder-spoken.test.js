'use strict';
// REMINDER-SPOKEN (bug 11-2 photo, 2026-12-11): "Remind me at 3 a. m. to submit the marks" asked "when?", and
// "remind me at three AM today ..." was set for 09:00 with the text "At three AM to submit the marks". Whisper
// writes times as "3 a. m.", "three AM", "10 o'clock", "at four": all of them must become the time, and the
// reminder text must not carry them.
const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const F = h.src('modules/ai/entity-fixups');
const router = h.src('modules/ai/module-router');
const NOW = new Date(2026, 11, 11, 22, 30);   // Fri 11 Dec 2026, 22:30

const CASES = [
  ['Remind me at 3 a. m. to submit the marks', '2026-12-12T03:00:00', 'Submit the marks'],
  ['Remind me at three AM today to submit the marks', '2026-12-11T03:00:00', 'Submit the marks'],
  ['remind me at 3 p.m. to submit the marks', '2026-12-12T15:00:00', 'Submit the marks'],
  ['remind me at 3 P. M. to submit the marks', '2026-12-12T15:00:00', 'Submit the marks'],
  ['remind me at four to call the office', '2026-12-12T16:00:00', 'Call the office'],
  ['remind me at 10 o\'clock tomorrow to print the paper', '2026-12-12T10:00:00', 'Print the paper'],
  ['remind me tonight at 8 to grade the quiz', '2026-12-11T20:00:00', 'Grade the quiz'],
  ['remind me at 9 tomorrow morning to print the question paper', '2026-12-12T09:00:00', 'Print the question paper'],
  ['Remind me at three thirty PM to go to the lab', '2026-12-12T15:30:00', 'Go to the lab'],
  ['remind me at half past three to leave', '2026-12-12T15:30:00', 'Leave'],
  ['remind me at quarter to five to call home', '2026-12-12T16:45:00', 'Call home'],
  ['remind me tomorrow at 9am to take the attendance', '2026-12-12T09:00:00', 'Take the attendance'],
  ['set a reminder for the 4 pm meeting', '2026-12-12T16:00:00', 'The meeting'],
  ['remind me at 2:30 about the faculty meeting', '2026-12-12T14:30:00', 'The faculty meeting'],
];

for (const [said, when, what] of CASES) {
  test(`"${said}" -> ${when} / "${what}"`, () => {
    assert.equal(F.parseWhen(said, NOW), when);
    const q = F.quickEntities('REMINDER_SET', said, NOW);
    assert.ok(q, 'instant entities');
    assert.equal(q.datetime, when);
    assert.equal(q.reminder_text, what);
  });
}

test('"I am late" and "a man" are not times', () => {
  assert.equal(F.normTimeWords('tell him I am late, a man is waiting'), 'tell him I am late, a man is waiting');
  assert.equal(F.parseWhen('remind me to call a man about the car', NOW), null);
});

test('through the reminder handler: the photo\'s sentence sets 03:00 today with a clean title', async () => {
  const { db } = h.freshDb();
  const said = 'Remind me at three AM today to submit the marks';
  const entities = F.quickEntities('REMINDER_SET', said, NOW);
  const r = await router.route({ intent: 'REMINDER_SET', raw_query: said, entities }, { db, vaultDir: null, now: NOW });
  assert.doesNotMatch(r.text, /When should I remind you/, r.text);
  assert.match(r.text, /Reminder set/i);
  const row = db.prepare('SELECT title, due_datetime FROM tasks ORDER BY id DESC').get();
  assert.ok(row, 'a reminder row (reminders live in tasks)');
  assert.match(row.title, /^Submit the marks$/i);
  assert.equal(new Date(row.due_datetime).getTime(), new Date(2026, 11, 11, 3, 0).getTime());
});
