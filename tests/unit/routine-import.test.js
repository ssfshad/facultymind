'use strict';
// ROUTINE-1 (Shad, 2026-12-11): upload the department class routine (the "Class Routine" Google Sheet,
// downloaded as PDF / Excel / CSV) in the Schedule tab, answer "what is your teacher initial?", get the
// whole week in the timetable.
//
// The fixtures are the real ICE Fall-2026 routine downloaded from Google Sheets twice: as PDF and as
// Excel. A public document: course codes, rooms and teacher initials only, no student data. The
// expected week for "DB" below was read off the sheet by hand.

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const R = h.src('modules/schedule/routine-import');
const FIX = (f) => fs.readFileSync(path.join(h.ROOT, 'tests', 'fixtures', f));

// [day, start, end, course, room, batch, kind]  (0 = Sunday … 6 = Saturday)
const DB_WEEK = [
  [6, '09:50', '11:20', 'ICE2341', '403', 'L2T3', 'class'],
  [6, '13:10', '14:40', 'ICE4151', '402', 'L4T1', 'class'],
  [0, '13:10', '14:40', 'ICE2341', '404', 'L2T3', 'tutorial'],
  [1, '08:20', '09:50', 'ICE3143', '402', 'L3T1', 'class'],
  [1, '11:20', '12:50', 'ICE4151', '403', 'L4T1', 'class'],
  [2, '13:10', '14:40', 'ICE3143', '403', 'L3T1', 'class'],
  [2, '14:40', '16:10', 'ICE2341', '402', 'L2T3', 'class'],
  [3, '09:00', '13:00', 'ICE3144', '304', 'L3T1', 'class'],      // "ICE 3144 (304) DB (09:00AM-01:00PM)": its own time wins over the slot
  [3, '13:10', '14:40', 'ICE4151', '402', 'L4T1', 'tutorial'],
  [3, '14:40', '16:10', 'ICE3143', '403', 'L3T1', 'tutorial'],
];
const row = (c) => [c.day_of_week, c.start_time, c.end_time, c.course_code, c.room, c.batch, c.kind];
const sorted = (rows) => [...rows].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
const key = (c) => [c.initial, c.course_code, c.day_of_week, c.start_time, c.end_time, c.room, c.batch, c.kind].join('|');

describe('ROUTINE-1: one cell of the routine', () => {
  test('course (room) initial, tutorial, own time, two courses in one cell', () => {
    assert.deepEqual(R.parseCell('ICE 2341 (403) DB'), [{ code: 'ICE2341', room: '403', initial: 'DB', kind: 'class', start: null, end: null }]);
    assert.deepEqual(R.parseCell(' ICE 2341 (404) DB  tutorial class')[0], { code: 'ICE2341', room: '404', initial: 'DB', kind: 'tutorial', start: null, end: null });
    assert.deepEqual(R.parseCell('EEE 2243(404)SMN tutorial class')[0], { code: 'EEE2243', room: '404', initial: 'SMN', kind: 'tutorial', start: null, end: null });
    assert.deepEqual(R.parseCell('ICE 3144 (304) DB (09:00AM-01:00PM)')[0], { code: 'ICE3144', room: '304', initial: 'DB', kind: 'class', start: 9 * 60, end: 13 * 60 });
    assert.deepEqual(R.parseCell('ICE 1144 (302) AKP (08:30 AM-12:30 AM)')[0], { code: 'ICE1144', room: '302', initial: 'AKP', kind: 'class', start: 8 * 60 + 30, end: 12 * 60 + 30 });
    assert.deepEqual(R.parseCell('ENG 1000 (304) HJ ((10:00 AM-12:00 AM)')[0], { code: 'ENG1000', room: '304', initial: 'HJ', kind: 'class', start: 10 * 60, end: 12 * 60 });
    const two = R.parseCell('ICE 435 (402) MAH/ICE 431 (402) MAH Tutorial class');
    assert.deepEqual(two.map(c => [c.code, c.room, c.initial, c.kind]), [['ICE435', '402', 'MAH', 'tutorial'], ['ICE431', '402', 'MAH', 'tutorial']]);
    const mixed = R.parseCell('ICE 1141 (402) AIF/   MAT 1031 (402) MN Tutorial class');
    assert.deepEqual(mixed.map(c => [c.code, c.initial]), [['ICE1141', 'AIF'], ['MAT1031', 'MN']]);
  });
  test('cells without a teacher, breaks and off days give no class', () => {
    assert.equal(R.parseCell('PHY 1021 (404)')[0].initial, '');
    assert.equal(R.parseCell('ICE 322(CL1)(01:10-03:10)')[0].initial, '');
    assert.equal(R.parseCell('ICE 4998 Industrial Training')[0].initial, '');
    assert.equal(R.parseCell('ICE 324 (CL2) DB (02:40 - 04:40)')[0].kind, 'lab');
    assert.deepEqual(R.parseCell('Prayer Break'), []);
    assert.deepEqual(R.parseCell('Off Day'), []);
    assert.deepEqual(R.parseCell(''), []);
  });
  test('time slots: 12-hour without am/pm, am/pm variants, noon written as "12:30 AM"', () => {
    assert.deepEqual(R.parseRange('8:20-09:50'), { start: 8 * 60 + 20, end: 9 * 60 + 50 });
    assert.deepEqual(R.parseRange('01:10-02:40'), { start: 13 * 60 + 10, end: 14 * 60 + 40 });
    assert.deepEqual(R.parseRange('04:10-05:40'), { start: 16 * 60 + 10, end: 17 * 60 + 40 });
    assert.deepEqual(R.parseRange('12:50-01:10'), { start: 12 * 60 + 50, end: 13 * 60 + 10 });
    assert.deepEqual(R.parseRange('(01:50 PM- 03:50PM)'), { start: 13 * 60 + 50, end: 15 * 60 + 50 });
    assert.deepEqual(R.parseRange('(08:45--12:45)'), { start: 8 * 60 + 45, end: 12 * 60 + 45 });
    assert.deepEqual(R.parseRange('(1:30-3:30)'), { start: 13 * 60 + 30, end: 15 * 60 + 30 });
    assert.deepEqual(R.parseRange('(12:20 PM- 02:20 PM)'), { start: 12 * 60 + 20, end: 14 * 60 + 20 });
    assert.equal(R.parseRange('Prayer Break'), null);
    assert.equal(R.parseRange('Level-Term'), null);
  });
  test('day words, including the sheet\'s "Thrusday"', () => {
    assert.equal(R.dayIndexOf('Saturday'), 6);
    assert.equal(R.dayIndexOf(' sunday '), 0);
    assert.equal(R.dayIndexOf('Thrusday'), 4);
    assert.equal(R.dayIndexOf('Thu'), 4);
    assert.equal(R.dayIndexOf('L1T1'), null);
    assert.equal(R.dayIndexOf(''), null);
  });
});

describe('ROUTINE-1: a grid built by hand (merged lab, slash cell, off day, no Level-Term column)', () => {
  const header = ['Day', '08:20-09:50', '09:50-11:20', '11:20-12:50', 'Prayer Break', '01:10-02:40', '02:40-04:10'];
  const rows = [
    ['Batch L1T1', '', '', '', '', '', ''],
    header,
    ['Saturday', 'ICE 1144 (CL) TA', '', '', '', 'PHY 1021 (404) XY', 'MAT 1031 (404) US'],
    ['Sunday', '', 'ENG 1000 (403) SSM', 'ICE 1143 (403) TA', '', 'MAT1031 (403) US/ICE 1141 (403) RT', ''],
    ['Wednesday', 'Off Day', '', '', '', '', ''],
    ['Thrusday', 'Off Day', '', '', '', '', ''],
  ];
  // the Saturday lab is one merged cell across the first three slots, with no time of its own
  const merges = [{ r0: 2, r1: 2, c0: 1, c1: 3 }];
  test('a merged cell runs to the end of the last slot it covers; the batch comes from the sheet title', () => {
    const p = R.classesFromGrids([{ name: 'L1T1', rows, merges }], { source: 'excel' });
    const ta = R.forInitial(p.classes, 'ta');
    assert.deepEqual(ta.map(row), [
      [0, '11:20', '12:50', 'ICE1143', '403', 'L1T1', 'class'],
      [6, '08:20', '12:50', 'ICE1144', 'CL', 'L1T1', 'lab'],
    ]);
    assert.deepEqual(R.forInitial(p.classes, 'US').map(row), [
      [0, '13:10', '14:40', 'MAT1031', '403', 'L1T1', 'class'],
      [6, '14:40', '16:10', 'MAT1031', '404', 'L1T1', 'class'],
    ]);
    assert.deepEqual(R.forInitial(p.classes, 'RT').map(row), [[0, '13:10', '14:40', 'ICE1141', '403', 'L1T1', 'class']]);
    assert.deepEqual(p.initials.map(i => i.initial), ['TA', 'US', 'RT', 'SSM', 'XY']);
    assert.equal(p.title, 'Batch L1T1');
  });
  test('back-to-back slots of the same course are one class', () => {
    const r2 = [header, ['Tuesday', '', '', '', '', 'PHY 1021 (407) NT', 'PHY 1021 (407) NT']];
    const p = R.classesFromGrids([{ name: 'L1T2', rows: r2, merges: [] }], { source: 'csv' });
    assert.deepEqual(R.forInitial(p.classes, 'NT').map(row), [[2, '13:10', '16:10', 'PHY1021', '407', 'L1T2', 'class']]);
  });
  test('a file without the slot header is refused with a plain message', () => {
    assert.throws(() => R.classesFromGrids([{ name: 'x', rows: [['hello', 'world']], merges: [] }], { source: 'excel' }), /No class routine found/);
  });
});

describe('ROUTINE-1: the real routine as Excel', () => {
  let p;
  before(async () => { p = await R.parseRoutine(FIX('class-routine-ice-fall2026.xlsx'), 'Class Routine.xlsx'); });
  test('uses the combined sheet only and reads the whole department', () => {
    assert.equal(p.source, 'excel');
    assert.deepEqual(p.sheets, ['All Routine-New Schedule']);      // not the eight per-batch sheets that repeat it
    assert.match(p.title, /Class Routine\(Fall-2026\)/);
    assert.equal(p.total, 114);
    assert.equal(p.warnings.length, 0);
    assert.deepEqual(p.initials.slice(0, 2), [{ initial: 'AIF', count: 13 }, { initial: 'DB', count: 10 }]);
    assert.equal(p.initials.length, 14);
    assert.ok(!p.initials.some(i => /^(AM|PM|CL)$/.test(i.initial)), 'am/pm and room markers are not teachers');
  });
  test('DB\'s week is exactly the ten classes on the sheet', () => {
    assert.deepEqual(sorted(p.byInitial.DB.map(row)), sorted(DB_WEEK));
    assert.deepEqual(R.forInitial(p.classes, ' db ').map(row), p.byInitial.DB.map(row));
  });
  test('the week is sorted by day then time, nothing is invalid', () => {
    for (const c of p.classes) assert.ok(R.validEntry(c), JSON.stringify(c));
    const db = p.byInitial.DB;
    for (let i = 1; i < db.length; i++) assert.ok(db[i - 1].day_of_week < db[i].day_of_week || (db[i - 1].day_of_week === db[i].day_of_week && db[i - 1].start_time <= db[i].start_time));
    assert.equal(R.weekSummary(db), '10 classes: Sat 2, Sun 1, Mon 2, Tue 2, Wed 3');
  });
});

describe('ROUTINE-1: the real routine as PDF (text positions, not plain text)', () => {
  let p, x;
  before(async () => {
    p = await R.parseRoutine(FIX('class-routine-ice-fall2026.pdf'), 'Class Routine.pdf');
    x = await R.parseRoutine(FIX('class-routine-ice-fall2026.xlsx'), 'Class Routine.xlsx');
  });
  test('DB\'s week from the PDF is the same ten classes', () => {
    assert.equal(p.source, 'pdf');
    assert.match(p.title, /Class Routine\(Fall-2026\)/);
    assert.deepEqual(sorted(p.byInitial.DB.map(row)), sorted(DB_WEEK));
  });
  test('every class of every teacher matches the Excel reading', () => {
    assert.deepEqual(new Set(p.classes.map(key)), new Set(x.classes.map(key)));
    assert.deepEqual(p.initials, x.initials);
  });
  test('a PDF is recognised by its bytes even with the wrong extension', async () => {
    const q = await R.parseRoutine(FIX('class-routine-ice-fall2026.pdf'), 'routine');
    assert.equal(q.source, 'pdf');
    assert.equal(q.total, 114);
  });
});

describe('ROUTINE-1: the routine as CSV', () => {
  test('a CSV export of the combined sheet reads the same (its own times carry the labs)', async () => {
    const XLSX = require('xlsx');
    const wb = XLSX.read(FIX('class-routine-ice-fall2026.xlsx'), { type: 'buffer' });
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets['All Routine-New Schedule']);
    const p = await R.parseRoutine(Buffer.from(csv, 'utf8'), 'routine.csv');
    assert.equal(p.source, 'csv');
    assert.deepEqual(sorted(p.byInitial.DB.map(row)), sorted(DB_WEEK));
    assert.equal(p.total, 114);
  });
  test('a file that is not a routine is refused', async () => {
    await assert.rejects(R.parseRoutine(Buffer.from('name,marks\nx,1\n'), 'marks.csv'), /No class routine found/);
    await assert.rejects(R.parseRoutine(Buffer.alloc(0), 'empty.xlsx'), /empty/);
  });
});

describe('ROUTINE-1: through the app (IPC, the real database)', () => {
  let db, parsed;
  before(async () => {
    await h.bootMain();
    db = h.src('database/db').getDb();
  });
  test('schedule:routine-parse reads the uploaded bytes the way the renderer sends them', async () => {
    const bytes = FIX('class-routine-ice-fall2026.pdf');
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);   // file.arrayBuffer()
    parsed = await h.invoke('schedule:routine-parse', { buffer: ab, fileName: 'Class Routine.pdf' });
    assert.equal(parsed.ok, true, parsed.error);
    assert.equal(parsed.total, 114);
    assert.equal(parsed.byInitial.DB.length, 10);
    const bad = await h.invoke('schedule:routine-parse', { buffer: Buffer.from('hello'), fileName: 'notes.csv' });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /No class routine found/);
    const none = await h.invoke('schedule:routine-parse', {});
    assert.equal(none.ok, false);
  });
  test('schedule:routine-apply with "replace" leaves exactly DB\'s ten classes; applying again adds nothing', async () => {
    const before = (await h.invoke('schedule:get')).data.length;
    assert.ok(before > 0, 'the seeded timetable has classes to replace');
    const r = await h.invoke('schedule:routine-apply', { entries: parsed.byInitial.DB, replace: true });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual([r.added, r.skipped, r.total], [10, 0, 10]);
    const got = (await h.invoke('schedule:get')).data;
    assert.deepEqual(sorted(got.map(c => [c.day_of_week, c.start_time, c.end_time, c.course_code, c.room])), sorted(DB_WEEK.map(w => w.slice(0, 5))));
    const again = await h.invoke('schedule:routine-apply', { entries: parsed.byInitial.DB, replace: false });
    assert.deepEqual([again.added, again.skipped, again.total], [0, 10, 10]);
    const courses = db.prepare('SELECT code, COUNT(*) n FROM courses GROUP BY code HAVING n > 1').all();
    assert.deepEqual(courses, [], 'one course row per code');
  });
  test('a broken entry is refused before anything is written', async () => {
    const r = await h.invoke('schedule:routine-apply', { entries: [{ course_code: 'ICE2341', day_of_week: 9, start_time: '09:50', end_time: '11:20' }], replace: false });
    assert.equal(r.ok, false);
    assert.equal((await h.invoke('schedule:get')).data.length, 10);
    const empty = await h.invoke('schedule:routine-apply', { entries: [], replace: true });
    assert.equal(empty.ok, false);
    assert.equal((await h.invoke('schedule:get')).data.length, 10, '"replace" with nothing to add does not wipe the timetable');
  });
  test('the imported week drives the class reminders: 30 minutes before ICE2341 on Saturday is 09:20', async () => {
    const router = h.src('modules/ai/module-router');
    const fixups = h.src('modules/ai/entity-fixups');
    const msg = 'remind me 30 minutes before my ICE2341 class on Saturday';
    const r = await router.route({ intent: 'REMINDER_SET', raw_query: msg, entities: fixups.quickEntities('REMINDER_SET', msg) },
      { db, aiRouter: h.fakeAiRouter({ active: 'ollama' }), apiKey: null, activeModel: 'ollama' });
    assert.match(r.text, /09:20/);
    assert.match(r.text, /ICE2341/);
    const task = db.prepare('SELECT title, reminder_datetime FROM tasks ORDER BY id DESC LIMIT 1').get();
    const when = new Date(task.reminder_datetime);
    assert.equal(when.getDay(), 6);
    assert.equal(when.getHours() * 60 + when.getMinutes(), 9 * 60 + 20);
    assert.match(task.title, /ICE2341 class at 09:50 in room 403/);
  });
});
