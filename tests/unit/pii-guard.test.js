'use strict';
// BUG-S2: the redactor used on every cloud-bound request

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const guard = h.src('modules/security/pii-guard');
const ids = [
  { value: 'Nusrat Jahan Mim', kind: 'STUDENT' },
  { value: 'Nusrat', kind: 'STUDENT' },
  { value: '221-15-4821', kind: 'SID' },
  { value: 'ENR-2022-0417', kind: 'ENR' },
  { value: 'Mr. $& Rahman', kind: 'STUDENT' },
];

describe('pii-guard: redact / restore', () => {
  test('known identifiers become placeholders; longest match wins; restore puts them back', () => {
    const g = guard.createRedactor({ identifiers: ids });
    const out = g.redact('Nusrat Jahan Mim (221-15-4821, ENR-2022-0417) and nusrat again');
    assert.equal(out, '[STUDENT_1] ([SID_1], [ENR_1]) and [STUDENT_2] again');
    assert.equal(g.restore('Reply about [STUDENT_1] / [SID_1]'), 'Reply about Nusrat Jahan Mim / 221-15-4821');
  });

  test('same value → same placeholder across the system prompt, history and message', () => {
    const g = guard.createRedactor({ identifiers: ids });
    assert.equal(g.redact('Nusrat Jahan Mim'), g.redact('NUSRAT JAHAN MIM'));
  });

  test('whole words only: "Dashboard" is not the surname "Das"', () => {
    const g = guard.createRedactor({ identifiers: [{ value: 'Das', kind: 'STUDENT' }] });
    assert.equal(g.redact('Open the Dashboard for Das.'), 'Open the Dashboard for [STUDENT_1].');
  });

  test('unknown DIU-style IDs and names written after "student" are caught', () => {
    const g = guard.createRedactor({ identifiers: [] });
    const out = g.redact('add student Karim Hossain to ICE301, ID 201-15-1234; Student Md. Rakib Hasan got 40');
    assert.ok(!/Karim|Hossain|201-15-1234|Rakib|Hasan/.test(out), out);
    assert.match(out, /ICE301/);
  });

  test('course codes, CLOs and ordinary words after "student(s)" are left alone', () => {
    const g = guard.createRedactor({ identifiers: [] });
    const s = 'List all students in ICE301. Students With low CLO1 marks. The student who failed.';
    assert.equal(g.redact(s), s);
  });

  test('BUG-R1 counterpart: a "$&" name round-trips literally', () => {
    const g = guard.createRedactor({ identifiers: ids });
    const out = g.redact('Mr. $& Rahman passed');
    assert.equal(out, '[STUDENT_1] passed');
    assert.equal(g.restore(out), 'Mr. $& Rahman passed');
  });

  test('stored tokens (S001, Student_S001, E001) are not treated as identifiers', () => {
    const { db } = h.freshDb();
    const vals = guard.knownIdentifiers(db).map(i => i.value);
    assert.ok(vals.length > 0);
    assert.ok(!vals.some(v => /^(Student_)?[SE]\d+$/.test(v)), vals.join(','));
  });
});

describe('pii-guard: names as they really appear', () => {
  function dbWith(students) {
    const { db } = h.freshDb();
    const cid = db.prepare("SELECT id FROM courses WHERE lower(code)='ice301'").get().id;
    const q = h.src('modules/shadsync/shadsync-queries');
    for (const s of students) q.saveStudent(db, { courseId: cid, ...s });
    return db;
  }

  test('Bangla-script names from the DB: full name, first name, inside a Bangla sentence', () => {
    const db = dbWith([{ name: 'তানজিলা আক্তার', studentId: '221-15-4822' }]);
    const g = guard.createRedactor({ db });
    const out = g.redact('তানজিলা আক্তার এর নম্বর কত? তানজিলা কি উপস্থিত ছিল?');
    assert.ok(!out.includes('তানজিলা') && !out.includes('আক্তার'), out);
    assert.equal(g.restore(out), 'তানজিলা আক্তার এর নম্বর কত? তানজিলা কি উপস্থিত ছিল?');
  });

  test('Bangla boundaries: a longer word that merely starts with the name is left alone', () => {
    const g = guard.createRedactor({ identifiers: [{ value: 'রহিম', kind: 'STUDENT' }] });
    assert.equal(g.redact('রহিমা এসেছে'), 'রহিমা এসেছে');
    assert.equal(g.redact('রহিম এসেছে'), '[STUDENT_1] এসেছে');
  });

  test('ALL-CAPS names stored in the DB match any casing, and vice versa', () => {
    const db = dbWith([{ name: 'RAFIQUL ISLAM', studentId: '221-15-4823' }, { name: 'Karim Hossain', studentId: '221-15-4824' }]);
    const g = guard.createRedactor({ db });
    const out = g.redact('Rafiqul Islam, rafiqul islam, RAFIQUL; also KARIM HOSSAIN');
    assert.ok(!/rafiqul|islam|karim|hossain/i.test(out), out);
  });

  test('first-name-only and possessive mentions: "Karim\'s marks"', () => {
    const db = dbWith([{ name: 'Karim Hossain', studentId: '221-15-4824' }]);
    const g = guard.createRedactor({ db });
    const out = g.redact("What are Karim's marks? Ask Hossain too.");
    assert.ok(!/Karim|Hossain/.test(out), out);
    assert.match(out, /'s marks\?/);
    assert.equal(g.restore(out), "What are Karim's marks? Ask Hossain too.");
  });

  test('honorifics and very common prefixes are not redacted on their own', () => {
    const db = dbWith([{ name: 'Md. Abdul Karim', studentId: '221-15-4825' }]);
    const vals = guard.knownIdentifiers(db).map(i => i.value);
    assert.ok(vals.includes('Abdul') && vals.includes('Karim'));
    assert.ok(!vals.includes('Md.') && !vals.includes('Md'));
  });

  test('the name heuristic does not cross lines or take titles as names', () => {
    const g = guard.createRedactor({ identifiers: [] });
    const s = 'Summary for students\nProfessor can mark attendance. Ask the student Professor Shad about it.';
    assert.equal(g.redact(s).split('\n')[1].startsWith('Professor can'), true);
  });
});

describe('pii-guard: email addresses, phone numbers and roll numbers (PRIV-PATTERNS)', () => {
  // the redactor as sendCloud builds it for every cloud request
  const only = (s, ids = []) => { const g = guard.createRedactor({ identifiers: ids, shapes: true }); return { g, out: g.redact(s) }; };

  test('email addresses become [EMAIL_n], whole even when a known name is inside, and come back exactly', () => {
    for (const a of ['rahim.uddin.cse@gmail.com', 'Rahim.Uddin@S.DIU.EDU.BD', 'x_y+tag@sub.example.co.uk', 'karim@daffodilvarsity.edu.bd']) {
      const s = `Write to <${a}>, today.`;
      const { g, out } = only(s, [{ value: 'Rahim', kind: 'STUDENT' }, { value: 'Karim', kind: 'STUDENT' }]);
      assert.equal(out, 'Write to <[EMAIL_1]>, today.', a);
      assert.equal(g.restore(out), s);
    }
  });

  test('Bangladeshi phone numbers in their usual spellings, with or without the country code, Bangla digits too', () => {
    for (const p of ['01712345678', '01712-345678', '01712 345 678', '017-1234-5678', '+8801712345678', '+880 1712-345678', '+88 01712 345678',
                     '8801712345678', '00880 1712 345678', '০১৭১২৩৪৫৬৭৮']) {
      const s = `My phone is ${p}. Thanks.`;
      const { g, out } = only(s);
      assert.equal(out, 'My phone is [PHONE_1]. Thanks.', p);
      assert.equal(g.restore(out), s);
    }
  });

  test('international numbers, North American numbers, and any number after a phone word', () => {
    for (const [s, want] of [
      ['Call +1 (415) 555-2671 now', 'Call [PHONE_1] now'], ['UK office +44 20 7946 0958.', 'UK office [PHONE_1].'],
      ['India: +91 98765 43210', 'India: [PHONE_1]'], ['Sydney +61 2 9876 5432', 'Sydney [PHONE_1]'],
      ['US desk (415) 555-2671 or 415-555-2671', 'US desk [PHONE_1] or [PHONE_2]'],
      ['phone: 9123456', 'phone: [PHONE_1]'], ['Tel 02-9123456', 'Tel [PHONE_1]'], ['মোবাইল ০২ ৯১২৩৪৫৬', 'মোবাইল [PHONE_1]'],
    ]) assert.equal(only(s).out, want, s);
  });

  test('numbers that are clearly roll or registration numbers', () => {
    for (const [s, want] of [
      ['Tanvir Hasan, 0242310005101234, 7', 'Tanvir Hasan, [ROLL_1], 7'], ['roll 0242310005101234 is absent', 'roll [ROLL_1] is absent'],
      ['Roll: 101', 'Roll: [ROLL_1]'], ['Reg. No: 2019-1-60-001', 'Reg. No: [ROLL_1]'], ['registration number 1012345678', 'registration number [ROLL_1]'],
      ['student id 2215154821', 'student id [ROLL_1]'], ['Enrolment no 120', 'Enrolment no [ROLL_1]'], ['রোল ১০১', 'রোল [ROLL_1]'],
      ['IDs 0242310005101234 and 0242310005101235', 'IDs [ROLL_1] and [ROLL_2]'],
    ]) assert.equal(only(s).out, want, s);
  });

  test('ordinary numbers and codes come through untouched', () => {
    const ordinary = ['45/50', '12.5', 'CT1 13, CT2 14, Mid 22, Final 35', '92%', 'CGPA 3.75', '2026', '2025-26', 'Spring 2026', '2025-2026',
      'ICE301', 'CSE-499', 'CSE 499', 'ICE-4101', 'CLO1', 'PO12', 'Tk 5,000', 'BDT 1,50,000', '$1,250.50', '5000 taka', '৳ 12,500',
      'Tk 1500000000', '10:30', '10:30-11:45', '2:00 PM', '08:00–09:30', '25/12/2026', '2026-12-25', '25.12.2026', 'Dec 25, 2026',
      'Room 701', 'AB4-702', 'ISBN 978-0-306-40615-7', 'ISBN 9780306406157', 'Roll 15', 'take roll call at 10:30', 'enrolment 120 students',
      'Course registration: 45', 'Registration: 2026-01-05', 'contact: 2026-12-25', '35 students', '1234567', 'version 2.10.3', '3:1',
      'A+ = 80–100 (GPA 4.00)', 'section 61-A', 'Zoom ID 845 1234 5678', 'invoice 2026-001', 'temp 36.6', '1,000,000', 'see you @ 10',
      'user@localhost', 'π = 3.14159265358979', 'ICE301 lab, room 702, 10:30-12:00, 40 marks'];
    for (const s of ordinary) {
      const { g, out } = only(s);
      assert.equal(out, s, s);
      assert.equal(g.size, 0, s);
    }
  });

  test('restore puts every value back, also when the reply repeats or reorders placeholders', () => {
    const { g, out } = only('Rahim: rahim@x.com, 01712345678, roll 0242310005101234', [{ value: 'Rahim', kind: 'STUDENT' }]);
    assert.equal(out, '[STUDENT_1]: [EMAIL_1], [PHONE_1], roll [ROLL_1]');
    assert.equal(g.restore('Reply to [EMAIL_1] ([STUDENT_1]); call [PHONE_1]. Again: [EMAIL_1], [ROLL_1], [PHONE_1].'),
      'Reply to rahim@x.com (Rahim); call 01712345678. Again: rahim@x.com, 0242310005101234, 01712345678.');
    assert.equal(g.redact('rahim@x.com'), '[EMAIL_1]', 'same value, same placeholder across texts');
  });

  test('existing placeholders and behaviour are unchanged; an address or phone alone is not "student data"', () => {
    const { out } = only('Nusrat Jahan Mim (221-15-4821, ENR-2022-0417) and nusrat again', ids);
    assert.equal(out, '[STUDENT_1] ([SID_1], [ENR_1]) and [STUDENT_2] again');
    assert.equal(guard.hasStudentIdentifier('Please call 01712345678 or write to office@x.edu', { identifiers: [] }), false);
    assert.equal(guard.isStudentDataText('Plan my week, office@x.edu, 01712345678', { identifiers: [] }), false);
    const plain = guard.createRedactor({ identifiers: [] });
    assert.equal(plain.redact('rahim@x.com 01712345678'), 'rahim@x.com 01712345678', 'without shapes the redactor is the old one');
  });

  test('sendCloud asks for the shapes on every cloud request', () => {
    const src = require('fs').readFileSync(require('path').join(h.ROOT, 'src/modules/ai/model-router.js'), 'utf8');
    const body = src.slice(src.indexOf('async function sendCloud('), src.indexOf('function localOnlyError('));
    assert.match(body, /piiGuard\.createRedactor\(\{ shapes: true \}\)/);
  });
});

describe('pii-guard: turns that stay on this computer (PRIV-EMAIL-HISTORY)', () => {
  const REPLY = '**CT2 retake request**\nFrom: Rahim Uddin <rahim.uddin.cse@gmail.com>\n\nI missed the CT2 because of fever.\nNo action needed';
  test('a recorded reply is recognised whole, re-wrapped, or cut to its first lines; other text is not', () => {
    const reg = guard.createTurnRegistry();
    reg.add(REPLY, 'email');
    assert.equal(reg.kindOf(REPLY), 'email');
    assert.equal(reg.kindOf(REPLY.replace(/\n+/g, '   ')), 'email', 'whitespace folded');
    assert.equal(reg.kindOf(REPLY.split('\n').slice(0, 2).join('\n')), 'email', 'a long line on its own');
    assert.equal(reg.kindOf('No action needed'), null, 'short common lines do not mark a turn');
    assert.equal(reg.kindOf('Here is a plan for your week.'), null);
    assert.equal(reg.kindOf(''), null);
  });
  test('bounded: the oldest replies are forgotten first', () => {
    const reg = guard.createTurnRegistry({ max: 2 });
    reg.add('first reply, long enough to count as a line', 'email');
    reg.add('second reply, long enough to count as a line', 'email');
    reg.add('third reply, long enough to count as a line', 'student');
    assert.equal(reg.size, 2);
    assert.equal(reg.kindOf('third reply, long enough to count as a line'), 'student');
  });
});

describe('pii-guard: student files in a chat turn (PRIV-ATTACH)', () => {
  const att = (name, content, ask) => `I've attached a file: "${name}"\n\nContent:\n${content}\n\n${ask || 'Please summarise and analyse this file.'}`;
  const { db } = h.freshDb();
  test('a spreadsheet or CSV, a student table, a DIU ID, a known student or a roll number in the file: local only', () => {
    guard.setDbSource(() => db);
    try {
      assert.equal(guard.isStudentFileTurn(att('marks.csv', 'a,b\n1,2')), true, 'CSV by name');
      assert.equal(guard.isStudentFileTurn(att('book1', '', 'who failed?'), { name: 'book1', mime: 'application/vnd.ms-excel' }), true, 'Excel by type');
      assert.equal(guard.isStudentFileTurn(att('notes.txt', 'Name\tRoll\nSadia\t101\nArif\t102')), true, 'student table');
      assert.equal(guard.isStudentFileTurn(att('letter.pdf', 'ID 221-15-4821 asks for a retake.')), true, 'DIU ID');
      assert.equal(guard.isStudentFileTurn(att('letter.pdf', 'Rahman asked for a retake.')), true, 'a student in the DB');
      assert.equal(guard.isStudentFileTurn(att('notice.pdf', 'Roll: 0242310005101234, see the exam office.')), true, 'roll number');
      assert.equal(guard.isStudentFileTurn(att('a "quoted" name.pdf', 'Reg. No 2019-1-60-001')), true, 'a quote in the file name');
      assert.equal(guard.isStudentFileTurn('Here they are:\nName,ID\nSadia,221-15-9010\nArif,221-15-9011'), true, 'a pasted roster');
    } finally { guard.setDbSource(null); }
  });
  test('ordinary files and typed messages are not', () => {
    guard.setDbSource(() => db);
    try {
      assert.equal(guard.isStudentFileTurn(att('week1.txt', 'Week 1: Sampling theorem. The Nyquist rate is twice the bandwidth.')), false);
      assert.equal(guard.isStudentFileTurn(att('syllabus.pdf', 'ICE301, 3 credits, 2026. CLO1: explain sampling. Room 701, 10:30-11:45.')), false);
      assert.equal(guard.isStudentFileTurn('Plan my week. Call the office at 10:30.'), false);
      assert.equal(guard.isStudentFileTurn("What are Karim's marks?"), false, 'typed names are redacted, not routed (design kept)');
    } finally { guard.setDbSource(null); }
  });
});

describe('pii-guard: local-only detectors', () => {
  test('rosters and marks sheets are recognised, with names that are NOT in the DB', () => {
    assert.equal(guard.looksLikeStudentTable('Student ID,Name,CT1\n221-15-9010,Sadia Afrin Lima,12\n221-15-9011,Arif Mahmud,14'), true);
    assert.equal(guard.looksLikeStudentTable('Roll\tStudent Name\tAttendance\n1\tSadia\t80%\n2\tArif\t75%'), true);
    assert.equal(guard.looksLikeStudentTable('ক্রমিক,নাম,রোল\n১,সাদিয়া,১০১\n২,আরিফ,১০২'), true);
    assert.equal(guard.looksLikeStudentTable('x\n221-15-9010 a\n221-15-9011 b\n221-15-9012 c'), true, 'many ID-shaped rows');
    assert.equal(guard.looksLikeStudentTable('Week,Topic\n1,Sampling\n2,Quantisation'), false);
    assert.equal(guard.looksLikeStudentTable('CLO1: Explain sampling.\nCLO2: Apply the DFT.'), false);
  });

  test('spreadsheets by extension or MIME type', () => {
    for (const [m, f] of [['', 'marks.xlsx'], ['', 'ICE415_CIA.xls'], ['text/csv', 'a'], ['application/vnd.ms-excel', 'a'], ['', 'roster.ods']]) {
      assert.equal(guard.isSpreadsheet(m, f), true, `${m} ${f}`);
    }
    assert.equal(guard.isSpreadsheet('application/pdf', 'syllabus.pdf'), false);
  });

  test('student-data chat messages are recognised; ordinary ones are not', () => {
    const ids = [{ value: 'Karim Hossain', kind: 'STUDENT' }, { value: 'Karim', kind: 'STUDENT' }];
    for (const m of ["What are Karim's marks?", 'add student Tanvir to ICE301', 'attendance for ICE301 today', 'CT2 results', 'রোল ১০ এর ফলাফল', 'ID 221-15-4821']) {
      assert.equal(guard.isStudentDataText(m, { identifiers: ids }), true, m);
    }
    for (const m of ['Plan my week', 'Map these CLOs to Bloom levels', 'What is my next class?']) {
      assert.equal(guard.isStudentDataText(m, { identifiers: ids }), false, m);
    }
  });
});
