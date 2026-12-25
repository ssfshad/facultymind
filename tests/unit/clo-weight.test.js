'use strict';
// CLO-WEIGHT (2026-12-25): saving an existing CLO again with no weight (the lesson-plan "Save outcomes" path
// and the data form both can) bound `undefined` in the UPDATE, which throws: the CLO was not updated and the
// teacher saw a raw error. The weight the CLO already has is kept. Seeded demo database.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const q = h.src('modules/shadsync/shadsync-queries');

test('an existing CLO saved again without a weight is updated and keeps its weight', () => {
  const { db } = h.freshDb();
  const course = db.prepare("SELECT id FROM courses WHERE lower(code) = 'ice301'").get();
  const before = db.prepare("SELECT id, weight FROM clos WHERE course_id = ? AND code = 'CLO1'").get(course.id);
  assert.ok(before, 'the demo course has CLO1');
  db.prepare('UPDATE clos SET weight = 2.5 WHERE id = ?').run(before.id);
  const id = q.saveClo(db, { courseId: course.id, code: 'CLO1', description: 'Explain the four pillars of OOP.', bloomLevel: 'C2' });
  assert.equal(id, before.id);
  const after = db.prepare('SELECT description, bloom_level, weight FROM clos WHERE id = ?').get(id);
  assert.deepEqual(after, { description: 'Explain the four pillars of OOP.', bloom_level: 'C2', weight: 2.5 });
  // A weight that is given replaces it; a new CLO still defaults to 1.
  q.saveClo(db, { courseId: course.id, code: 'CLO1', description: 'x', bloomLevel: 'C2', weight: 3 });
  assert.equal(db.prepare('SELECT weight FROM clos WHERE id = ?').get(id).weight, 3);
  const fresh = q.saveClo(db, { courseId: course.id, code: 'CLO9', description: 'New', bloomLevel: 'C3' });
  assert.equal(db.prepare('SELECT weight FROM clos WHERE id = ?').get(fresh).weight, 1);
  db.close();
});
