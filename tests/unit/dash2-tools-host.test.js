'use strict';
// DASH-TOOLS, the host's side: what DASH's file and web actions ask of FacultyMind (src/main/dash2-host.js).
//   - a file that holds student records is never read out to a model; one that only mentions a student is,
//     and the name then leaves as a placeholder like any other prompt text;
//   - a question for the web that names a student is not sent, and with no network nothing is asked.
// Students are seeded in a temp database (made-up names), as tests/unit/dash2-shield.test.js does it.
const h = require('../helpers/harness');
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const host = h.src('main/dash2-host');
const { looksLikeMarksSheet, WEB_LINE, UNCHECKED_LINE } = h.src('main/dash2-shield');
const HOST_SRC = fs.readFileSync(path.join(h.ROOT, 'src', 'main', 'dash2-host.js'), 'utf8').replace(/\r\n/g, '\n');

const STUDENTS = [
  { name: 'Nusrat Jahan Mim', studentId: '221-15-4821' }, { name: 'Karim Hossain', studentId: '221-15-4824' },
  { name: 'Tanvir Ahmed Sakib', studentId: '221-15-4830' }, { name: 'Farhana Yasmin', studentId: '221-15-4833' },
];

let db, guard, tmp, asked;
before(() => {
  ({ db } = h.freshDb());
  guard = h.src('modules/security/pii-guard');
  const cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
  const q = h.src('modules/shadsync/shadsync-queries');
  for (const s of STUDENTS) q.saveStudent(db, { courseId: cid, ...s });
  guard.setDbSource(() => db);
});
after(() => { guard.setDbSource(null); db.close(); });
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-dash-tools-')); asked = []; });

// The host's AI sources with a fake Claude: research records what it was asked.
function sources({ shieldOn = true, online = async () => true, withGuard = guard, research } = {}) {
  const store = { getSettings: () => ({ studentShield: shieldOn, apiKeys: {}, models: {}, localModel: '' }), setSettings() {} };
  const ai = { status: async () => ({ cli: true }), signedOutResting: () => false, complete: async () => ({ text: 'ok' }),
    research: research || (async (question, o) => { asked.push([question, o]); return { text: 'Node 26 is the current LTS.\nSources: https://nodejs.org/' }; }) };
  return host._test.aiSources({ dataRoot: tmp, store, ai, guard: withGuard, online });
}

describe('read_file: a file that holds student records is not read out', () => {
  test('a roster, a marks sheet with IDs, and a marks sheet with names only', () => {
    const s = sources();
    assert.equal(s.holdsStudentRecords('Name,ID,CT1\nRafi Islam,231-15-1001,8\nSadia Akter,231-15-1002,9'), true, 'name + ID columns');
    assert.equal(s.holdsStudentRecords('ICE301 Section A\n231-15-1001 8 9\n231-15-1002 7 6\n231-15-1003 9 9'), true, 'three ID-shaped rows');
    assert.equal(s.holdsStudentRecords('Sheet1\nName,CT1,CT2,Mid,Final\nRafi Islam,8,9,22,35\nSadia Akter,7,6,25,31'), true, 'names and marks, no ID column, students not in the database');
    assert.equal(s.holdsStudentRecords('Student Name\tAttendance\nRafi Islam\t92%'), true, 'tab-separated, as pasted from Excel');
  });

  test('a file that names three or more known students is a class list, whatever its layout', () => {
    const s = sources();
    assert.equal(s.holdsStudentRecords('Lab groups for Sunday. Group one: Nusrat Jahan Mim and Karim Hossain. Group two: Farhana Yasmin with whoever is free.'), true);
  });

  test('an ordinary document is read, also when it mentions one student', () => {
    const s = sources();
    assert.equal(s.holdsStudentRecords('Week 1: arrays\nWeek 2: linked lists\nWeek 3: stacks and queues'), false);
    assert.equal(s.holdsStudentRecords('item,cost\npaper,120\nmarkers,80'), false, 'a table that is not about students');
    assert.equal(s.holdsStudentRecords('Minutes of the meeting. The name of the course is Data Structures, and the final exam is in May.'), false, '"name" and "final" in a sentence are not a header');
    assert.equal(s.holdsStudentRecords('Karim Hossain asked whether the lab report can be handed in on Monday.'), false, 'one student mentioned: the text goes on, and the name leaves as a placeholder');
    assert.equal(s.holdsStudentRecords(''), false);
  });

  test('when the student list cannot be read the check throws, so the file is refused; with the shield off nothing is held', () => {
    const broken = sources({ withGuard: Object.assign({}, guard, { createRedactor() { throw new guard.PiiGuardError('student data key not loaded'); } }) });
    assert.throws(() => broken.holdsStudentRecords('Lecture notes about arrays.'), (e) => e.code === 'student_shield' && e.message === UNCHECKED_LINE);
    // A roster is recognised from its shape alone, with or without the list.
    assert.equal(broken.holdsStudentRecords('Name,ID\nRafi Islam,231-15-1001\nSadia Akter,231-15-1002'), true);
    const off = sources({ shieldOn: false });
    assert.equal(off.holdsStudentRecords('Name,ID,CT1\nRafi Islam,231-15-1001,8'), false);
  });

  test('the marks-sheet header rule on its own', () => {
    assert.equal(looksLikeMarksSheet('Name,Quiz 1,Quiz 2,Total\nA,1,2,3'), true);
    assert.equal(looksLikeMarksSheet('Student Name | Mid | Final\nA | 20 | 30'), true);
    assert.equal(looksLikeMarksSheet('নাম,CT1,Final\nক,৮,৩০'), true);
    assert.equal(looksLikeMarksSheet('Name,Email,Department\nDr. Rahman,r@diu.edu.bd,CSE'), false, 'a staff list has no marks column');
    assert.equal(looksLikeMarksSheet('Topic,Week,Marks\nArrays,1,10'), false, 'a marks distribution has no name column');
    assert.equal(looksLikeMarksSheet('The name of the student and the final mark are private.'), false);
  });
});

describe('web_answer: a question leaves the PC only when it names no student', () => {
  test('an ordinary question goes to the web run and its answer comes back', async () => {
    const s = sources();
    const r = await s.research('what is the current Node LTS', { signal: null });
    assert.match(r.text, /Node 26/);
    assert.deepEqual(asked.map((a) => a[0]), ['what is the current Node LTS']);
  });

  test('a question that names a student, or carries a student ID, is never sent', async () => {
    const s = sources();
    for (const q of ['what scholarship can Karim Hossain apply for', 'find the facebook profile of Nusrat Jahan Mim', 'who is 221-15-4821', 'search for student Rafi Islam']) {
      const r = await s.research(q, {});
      assert.deepEqual(r, { error: 'student_shield', detail: WEB_LINE }, q);
    }
    assert.deepEqual(asked, [], 'the web run never started');
  });

  test('when the student list cannot be read, nothing is asked; with the shield off the question goes as it is', async () => {
    const broken = sources({ withGuard: Object.assign({}, guard, { createRedactor() { throw new guard.PiiGuardError('student data key not loaded'); } }) });
    assert.equal((await broken.research('what is the weather in Dhaka', {})).error, 'student_shield');
    assert.deepEqual(asked, []);
    const off = sources({ shieldOn: false });
    await off.research('what scholarship can Karim Hossain apply for', {});
    assert.equal(asked.length, 1);
  });

  test('with no network nothing is asked, and the person is told why', async () => {
    const s = sources({ online: async () => false });
    const r = await s.research('what is the weather in Dhaka', {});
    assert.equal(r.error, 'offline'); assert.match(r.detail, /internet is not reachable/);
    assert.deepEqual(asked, []);
  });
});

// Changed after the first live runs (2026-12-25): with a class list of common names, "any part of any
// student's name" held back most browser windows (a Chrome profile, a bookmark, a search result or a sender
// shared a name with someone). A screen is held for a student RECORD: an ID, a student's name (whole, or two of
// its parts side by side), a roster, or a name part on a screen that is about marks, attendance or a class.
describe('a screenshot is held for a student record, not for a common name on an ordinary screen', () => {
  const { createShield } = h.src('main/dash2-shield');
  const shot = (controls, title = 'Inbox - Gmail - Google Chrome') => 'Goal: open the newest email\nFront window: ' + title + '\nControls in the front window (id | type | name | box x,y,w,h as fractions of the screenshot):\n' + controls.map((c, i) => (i + 1) + ' | Button | ' + c + ' | 0.1,0.1,0.1,0.1').join('\n');

  test('held: a student ID, a DIU-shaped ID nobody has, a whole name, two parts of one name, a roster', () => {
    const s = createShield({ guard });
    assert.equal(s.imageAllowed(shot(['Search', '221-15-4821'])), false, 'a stored student ID');
    assert.equal(s.imageAllowed(shot(['Search', 'Result for 231-99-00123'])), false, 'ID-shaped, whoever it is');
    assert.equal(s.imageAllowed(shot(['Reply', 'From: Karim Hossain'])), false, 'a whole name');
    assert.equal(s.imageAllowed(shot(['Reply', 'From: KARIM HOSSAIN'])), false, 'in capitals');
    // The list has "Nusrat Jahan Mim" and "Tanvir Ahmed Sakib": part of a name, or its words the other way round.
    assert.equal(s.imageAllowed(shot(['Reply', 'From: Nusrat Jahan'])), false, 'two of three parts');
    assert.equal(s.imageAllowed(shot(['Reply', 'Sakib, Tanvir'])), false, 'surname first');
    assert.equal(s.imageAllowed('Name\tID\tCT1\nRafi Islam\t231-15-1001\t8\nSadia Akter\t231-15-1002\t9'), false, 'a roster');
  });

  test('held: a name part on a screen that is about marks, attendance or a class', () => {
    const s = createShield({ guard });
    assert.equal(s.imageAllowed(shot(['Karim', 'Attendance: 62%'])), false, 'one first name beside attendance');
    assert.equal(s.imageAllowed(shot(['Open', 'Farhana'], 'CT-1 marks - Excel')), false, 'one first name in a marks file');
    assert.equal(s.imageAllowed(shot(['Sakib', 'CGPA 3.41'])), false);
    assert.equal(s.imageAllowed(shot(['Nusrat', 'Karim', 'Farhana', 'Students of Section B'])), false, 'three first names and the word students');
  });

  test('not held: first names and surnames on a screen that has nothing to do with student records', () => {
    const s = createShield({ guard });
    assert.equal(s.imageAllowed(shot(['Reply', 'Karim'], 'Karim - Chrome')), true, 'a browser profile that shares a first name with one student');
    assert.equal(s.imageAllowed(shot(['Back', 'Hossain Electronics, Dhaka'])), true, 'a shop that shares a surname');
    assert.equal(s.imageAllowed(shot(['Karim Uddin', 'Yasmin Akter', 'Ahmed Brothers', 'Mark as read'])), true, 'an inbox: three senders who each share one name with some student');
    assert.equal(s.imageAllowed(shot(['Hossain Pizza', 'About 1,200,000 results', 'Bookmarks', 'Roll back'], 'order pizza near me - Google Search - Google Chrome')), true, 'the live case: a pizza search');
    // Two parts of one student's name far apart are two people, not that student.
    assert.equal(s.imageAllowed(shot(['Karim Uddin', 'Compose', 'Sent', 'Drafts', 'Spam', 'Hossain Electronics'])), true);
    assert.equal(s.imageAllowed(shot(['Save', 'Open', 'Find'], 'Untitled - Notepad')), true);
    // The words that travel with that picture still leave as placeholders.
    const red = s.text({ prompt: shot(['Reply', 'Karim'], 'Karim - Chrome') });
    assert.ok(red.size >= 1); assert.doesNotMatch(red.prompt, /Karim/); assert.match(red.prompt, /\[STUDENT_\d+\]/);
  });

  test('strict puts the first rule back; off holds nothing; an unreadable list holds everything', () => {
    const strict = createShield({ guard, strict: () => true });
    assert.equal(strict.imageAllowed(shot(['Reply', 'Karim'], 'Karim - Chrome')), false);
    const off = createShield({ guard, enabled: () => false });
    assert.equal(off.imageAllowed(shot(['From: Karim Hossain'])), true);
    const broken = createShield({ guard: Object.assign({}, guard, { knownIdentifiers() { throw new guard.PiiGuardError('student data key not loaded'); } }) });
    assert.equal(broken.imageAllowed(shot(['Save'], 'Untitled - Notepad')), false, 'cannot check: no screenshot leaves');
    assert.match(HOST_SRC, /strict: \(\) => store\.getSettings\(\)\.studentShield === 'strict'/);
  });
});

describe('the hooks DASH is started with', () => {
  test('the file reader is the app\'s own, the student check and the web run go through the shield', () => {
    assert.match(HOST_SRC, /desktopResearch: \(question, o\) => sources\.research\(question, o\)/);
    assert.match(HOST_SRC, /readFileText: \(buf, name\) => require\('\.\.\/modules\/vault\/vault-text'\)\.fileText\(buf, name\)/);
    assert.match(HOST_SRC, /studentCheck: \(text\) => sources\.holdsStudentRecords\(text\)/);
  });

  test('the app\'s reader turns a text file and a spreadsheet into text without any model', async () => {
    const { fileText } = h.src('modules/vault/vault-text');
    assert.equal(await fileText(Buffer.from('Week 1: arrays\nWeek 2: lists'), 'notes.txt'), 'Week 1: arrays\nWeek 2: lists');
    const XLSX = require('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'CT1'], ['Rafi Islam', 8]]), 'Marks');
    const text = await fileText(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'marks.xlsx');
    assert.match(text, /Name,CT1/);
    // Read, then judged: this sheet is student records and would be refused.
    assert.equal(sources().holdsStudentRecords(text), true);
  });
});
