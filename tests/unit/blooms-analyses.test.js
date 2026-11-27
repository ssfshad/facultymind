'use strict';
// Saved Bloom's analyses (migration 008): save → list → get → update → delete, plus the IPC handlers.

const h = require('../helpers/harness');
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');

const q = h.src('database/queries/blooms-analyses');

const RESULT = {
  course_code: 'ICE301',
  clo_mappings: [
    { clo_code: 'Q1', clo_text: 'Define the term encapsulation.', bloom_level: 'C1', bloom_name: 'Remember', suggested_verbs: ['define'] },
    { clo_code: 'Q2', clo_text: 'Design a plugin architecture.',  bloom_level: 'C6', bloom_name: 'Create',   suggested_verbs: ['design'] },
  ],
  level_distribution: { C1: 1, C6: 1 },
};

describe('blooms-analyses queries', () => {
  test('save → list → get round-trips the full result', () => {
    const { db } = h.freshDb();
    const id = q.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'midterm.pdf', text: null, result: RESULT });
    assert.ok(id > 0);
    const [row] = q.listAnalyses(db);
    assert.equal(row.id, id);
    assert.equal(row.course_code, 'ICE301');
    assert.equal(row.title, 'midterm.pdf');
    assert.equal(row.source, 'upload');
    assert.equal(row.item_count, 2);
    assert.equal(row.result_json, undefined, 'list must not ship the full result');
    assert.deepEqual(q.getAnalysis(db, id).result, RESULT);
  });

  test('pasted text gets a short title from its first words', () => {
    const { db } = h.freshDb();
    const text = 'CLO1: Students will be able to recall fundamental networking concepts and explain layered models in depth.';
    const id = q.saveAnalysis(db, { courseCode: 'CSE101', text, result: RESULT });
    const a = q.getAnalysis(db, id);
    assert.equal(a.source, 'paste');
    assert.ok(a.title.startsWith('CLO1: Students'));
    assert.ok(a.title.length <= 60);
  });

  test('update stores the edits; delete removes the row', () => {
    const { db } = h.freshDb();
    const id = q.saveAnalysis(db, { courseCode: 'ICE301', result: RESULT });
    const edited = { ...RESULT, clo_mappings: [{ ...RESULT.clo_mappings[0], bloom_level: 'C2' }] };
    assert.equal(q.updateAnalysis(db, id, edited), true);
    const a = q.getAnalysis(db, id);
    assert.equal(a.result.clo_mappings[0].bloom_level, 'C2');
    assert.equal(a.item_count, 1);
    assert.equal(q.deleteAnalysis(db, id), true);
    assert.equal(q.getAnalysis(db, id), null);
    assert.equal(q.deleteAnalysis(db, id), false);
  });

  test('bad input is refused, not stored', () => {
    const { db } = h.freshDb();
    assert.throws(() => q.saveAnalysis(db, { courseCode: 'X', result: null }));
    assert.equal(q.updateAnalysis(db, 99999, RESULT), false);
    assert.equal(q.listAnalyses(db).length, 0);
  });
});

describe('blooms-analyses IPC', () => {
  before(async () => { await h.bootMain(); });

  test('list / get / update / delete through the handlers', async () => {
    const db = h.src('database/db').getDb();
    const id = q.saveAnalysis(db, { courseCode: 'ICE301', fileName: 'final.pdf', result: RESULT });

    const list = await h.invoke('blooms:analyses-list');
    assert.equal(list.ok, true);
    assert.ok(list.data.some(r => r.id === id));

    const got = await h.invoke('blooms:analysis-get', id);
    assert.equal(got.ok, true);
    assert.equal(got.data.result.clo_mappings.length, 2);

    const edited = { ...RESULT, clo_mappings: RESULT.clo_mappings.map(m => ({ ...m, bloom_level: 'C3' })) };
    assert.deepEqual(await h.invoke('blooms:analysis-update', { id, result: edited }), { ok: true });
    assert.equal((await h.invoke('blooms:analysis-get', id)).data.result.clo_mappings[1].bloom_level, 'C3');

    assert.deepEqual(await h.invoke('blooms:analysis-delete', id), { ok: true });
    assert.equal((await h.invoke('blooms:analysis-get', id)).ok, false);
  });
});

describe('BUG-PJ2: a blank course code is taken from the file name, not filed under ICE301', () => {
  before(async () => { await h.bootMain(); });

  test('upload "CSE412_Final.pdf" with no course typed → saved as CSE412', async () => {
    const mr = h.src('modules/ai/model-router');
    const was = mr.isLocalEnabled();
    mr.setLocalEnabled(false);               // rules only: no AI call in this test
    try {
      const pdf = require('fs').readFileSync(require('path').join(h.ROOT, 'assets/samples/blooms/level1-simple.pdf'));
      const r = await h.invoke('blooms:map-clos', { buffer: pdf, mimeType: 'application/pdf', courseCode: '', fileName: 'CSE412_Final.pdf' });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.result.course_code, 'CSE412');
      const saved = (await h.invoke('blooms:analysis-get', r.analysisId)).data;
      assert.equal(saved.course_code, 'CSE412');
      assert.equal(saved.title, 'CSE412_Final.pdf');
    } finally { mr.setLocalEnabled(was); }
  });
});
