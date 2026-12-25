'use strict';
// SWEEP-EMPTY: a screen with no data must say what to do next.
// - Schedule with no classes showed only a dash under each day.
// - ShadSync showed "Error: <raw error>" (as HTML) when the attainment could not be worked out.
// Runs the real renderTimetable (schedule.js) against a small fake DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const SCH = read('schedule.js');
const SS = read('shadsync.js');
const RENDER = SCH.match(/ {2}function renderTimetable\(\) \{[\s\S]*?\n {2}\}\n/);
assert.ok(RENDER, 'renderTimetable not found');

function run(schedule) {
  const els = {};
  const mk = (id) => {
    const cls = new Set();
    return {
      id, textContent: '', className: '', innerHTML: '', inserted: [],
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      querySelectorAll: () => [],
      insertAdjacentElement(where, node) { this.inserted.push(node); if (node.id) els[node.id] = node; },
    };
  };
  els['timetable-grid'] = mk('timetable-grid');
  const ctx = {
    document: { getElementById: (id) => els[id] || null, createElement: () => mk('') },
    DAYS: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], _schedule: schedule,
    classCard: (c) => '<div class="class-card">' + c.course_code + '</div>', openScheduleModal() {},
  };
  vm.createContext(ctx);
  vm.runInContext(RENDER[0] + '\nrenderTimetable();', ctx);
  return els;
}

test('an empty week says what to do next; a week with classes does not', () => {
  const empty = run([]);
  const note = empty['timetable-empty'];
  assert.ok(note, 'a note is shown');
  assert.match(note.textContent, /No classes yet\. Press Add Class .* Import routine/);
  assert.equal(note.classList.contains('hidden'), false);

  const full = run([{ id: 1, course_code: 'ICE301', day_of_week: 1 }]);
  assert.equal(full['timetable-empty'], undefined, 'no note when there are classes');
});

test('ShadSync shows a plain next step, not a raw error, when attainment fails', () => {
  assert.doesNotMatch(SS, /Error: \$\{res\.error\}/);
  assert.match(SS, /could not be worked out\. Check that the course has students and marks \(Manage Data\), then press Refresh Data\./);
});

// PORTAL-EMPTY (2026-12-25): the DIU Teachers Portal dashboard on a fresh profile read "Passing 0, At Risk 35,
// Class Avg 0" because nobody has entered marks in the portal's own sheet yet. Seen in the real app.
test('PORTAL-EMPTY: with no marks entered the portal dashboard says so, and raises no alarm', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', 'diu-portal.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src, /const hasMarks = totals\.some\(t => Number\(t\) > 0\);/);
  assert.match(src, /noneSub = 'No marks entered yet'/);
  for (const v of ['passing', 'at_risk', 'avg']) assert.ok(src.includes('${hasMarks ? ' + v + ' : none}'), v + ' is shown as a number even when there are no marks');
});
