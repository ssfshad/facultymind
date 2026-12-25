'use strict';
// SAVE-OUTCOMES-COURSE (25 Dec): Bloom's Engine → Lesson Plan → "Save Outcomes to ShadSync" always wrote to
// ICE301 and silently replaced CLOs with the same code. Now it writes to the course in the CLO Mapper's Course
// Code box, the line next to the button says which course, and CLOs the course already has are replaced only
// after the teacher agrees (the question lists their codes). Runs the real src/renderer/js/blooms.js in the
// small fake DOM; window.api.shadsync is a stand-in that records what would be written.

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createDom } = require('../helpers/fake-dom');

const ROOT = path.join(__dirname, '..', '..');

const PLAN = {
  course_topic: 'Sorting', estimated_duration_minutes: 60, clo_coverage_summary: { CLO1: 'covered', CLO4: 'covered' },
  lesson_plan: [
    { topic: 'Bubble sort', bloom_level: 'C3', bloom_name: 'Apply', suggested_clo: 'CLO1', learning_outcome: 'Implement bubble sort on an array.', teaching_activity: 'Trace on the board', quiz_questions: [] },
    { topic: 'Merge sort', bloom_level: 'C4', bloom_name: 'Analyze', suggested_clo: 'CLO4', learning_outcome: 'Analyse the cost of merge sort.', teaching_activity: 'Pairs', quiz_questions: [] },
    { topic: 'Bubble sort again', bloom_level: 'C2', bloom_name: 'Understand', suggested_clo: 'CLO1', learning_outcome: 'A second outcome for CLO1.', teaching_activity: 'Quiz', quiz_questions: [] },
  ],
};

function setup({ course = 'cse220', answer = true, known = { CSE220: [{ code: 'CLO1', description: 'old', bloom_level: 'C2', weight: 2 }] } } = {}) {
  const dom = createDom();
  dom.doc.head = dom.doc.createElement('head');
  dom.el('blooms-clo-course').value = course;
  const seen = { saved: [], asked: [], toasts: [], dataFor: [] };
  const api = {
    blooms: { listAnalyses: async () => ({ ok: true, data: [] }), onSyllabusProgress() {}, onOcrProgress() {} },
    cloKb: { stats: async () => ({ ok: false }), get: async () => ({ ok: false }), onProgress() {} },
    shadsync: {
      data: async (code) => { seen.dataFor.push(code); return known[code] ? { ok: true, data: { clos: known[code] } } : { ok: false, error: 'Course not found' }; },
      saveClo: async (p) => { seen.saved.push(p); return { ok: true, id: seen.saved.length }; },
    },
  };
  const ctx = dom.run('src/renderer/js/blooms.js', { api, extra: {
    innerHeight: 800, innerWidth: 1200,
    confirm: (m) => { seen.asked.push(m); return answer; },
    diuToast: (msg, type) => { seen.toasts.push({ msg, type }); },
  } });
  const M = vm.runInContext('BloomsModule', ctx);
  M._testing.renderPlan(PLAN);
  const press = () => dom.el('btn-blooms-save-shadsync').click();
  return { dom, seen, press, target: () => dom.el('blooms-save-target').textContent };
}

describe('SAVE-OUTCOMES-COURSE: the lesson plan\'s outcomes go to the chosen course', () => {
  test('the line next to the button names the course from the CLO course box', () => {
    const s = setup({ course: 'cse220' });
    assert.equal(s.target(), 'Saves to CSE220');
    const t = setup({ course: '' });
    assert.match(t.target(), /Type the course code in the CLO Mapper tab first/);
  });

  test('it writes to that course, never to ICE301, and asks before replacing the CLOs it already has', async () => {
    const s = setup({ answer: true });
    await s.press();
    assert.deepEqual(s.seen.dataFor, ['CSE220']);
    assert.equal(s.seen.asked.length, 1, 'one question before anything is replaced');
    assert.match(s.seen.asked[0], /CSE220 already has CLO1\./);
    assert.match(s.seen.asked[0], /Cancel to save only the new CLO \(CLO4\)/);
    assert.deepEqual(s.seen.saved.map(p => [p.courseId, p.code]), [['CSE220', 'CLO1'], ['CSE220', 'CLO4']], 'one row per CLO code');
    const clo1 = s.seen.saved[0];
    assert.equal(clo1.description, 'Implement bubble sort on an array.', 'the first outcome for a code is the one saved');
    assert.equal(clo1.bloomLevel, 'C3', 'the level is stored as ShadSync keeps it (C1 to C6)');
    assert.equal(clo1.weight, 2, 'a replaced CLO keeps its weight');
    assert.match(s.seen.toasts.at(-1).msg, /Saved 2 CLOs to CSE220 \(1 replaced\)\./);
    assert.match(s.target(), /Saved 2 CLOs to CSE220/);
  });

  test('Cancel keeps the existing CLOs and saves only the new ones', async () => {
    const s = setup({ answer: false });
    await s.press();
    assert.deepEqual(s.seen.saved.map(p => p.code), ['CLO4']);
    assert.match(s.seen.toasts.at(-1).msg, /Saved 1 CLO to CSE220\./);
  });

  test('when every CLO exists and the teacher cancels, nothing is written and the message says so', async () => {
    const s = setup({ answer: false, known: { CSE220: [{ code: 'CLO1' }, { code: 'CLO4' }] } });
    await s.press();
    assert.match(s.seen.asked[0], /Cancel to save nothing/);
    assert.deepEqual(s.seen.saved, []);
    assert.match(s.seen.toasts.at(-1).msg, /Nothing was saved/);
  });

  test('no course typed, or a course ShadSync does not have: nothing is written, and the message says what to do', async () => {
    const a = setup({ course: '' });
    await a.press();
    assert.deepEqual(a.seen.saved, []);
    assert.match(a.seen.toasts.at(-1).msg, /Type the course code/);
    const b = setup({ course: 'EEE999' });
    await b.press();
    assert.deepEqual(b.seen.saved, []);
    assert.match(b.seen.toasts.at(-1).msg, /There is no course EEE999 in ShadSync yet/);
  });

  test('the save code no longer names ICE301', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/js/blooms.js'), 'utf8');
    assert.doesNotMatch(src, /courseId:\s*'ICE301'/);
  });
});
