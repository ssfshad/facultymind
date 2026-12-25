'use strict';
// AI-COMPARE: `npm run compare` (eval/compare.js) measures Claude and the local model on the same tasks.
// Fake backends only: no model, no network, no quota. Checks: a half that cannot be reached is marked
// "not measured on this machine" and says how to fill it; the weak-CLO explanation is never sent to the cloud;
// student-data commands never reach the cloud backend; held-out test items never appear in the output;
// the call budget and the stop-after-failures guard hold; a later run keeps the other half's cells.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { runCompare, createMeter, bloomSets } = require('../../eval/compare/tasks');
const { merge, render, percentile, timing } = require('../../eval/compare/report');
const piiGuard = h.src('modules/security/pii-guard');
const intentRules = h.src('modules/ai/intent-rules');
const { loadSplit } = require('../../eval/lib/split');
const bloomData = require('../../eval/data/bloom-questions.json');
const intentData = require('../../eval/data/intent-commands.json');

const MACHINE = { name: 'test-pc', cpu: 'Test CPU', cores: 4, ramGb: 8, os: 'TestOS' };

function fakeBackend(side, { fail = false } = {}) {
  const calls = [];
  return {
    side, calls,
    async available() { return { ok: true }; },
    async ask(user, opts = {}) {
      calls.push({ user, opts });
      if (fail) throw new Error('Claude login: Not logged in. Please run /login');   // what sendClaudeLogin throws when signed out
      let text = 'A short plain answer.';
      if (/Bloom's Taxonomy expert/.test(opts.systemPrompt || '')) text = '{"clo_mappings":[{"clo_code":"1","bloom_level":"C2"}]}';
      else if (opts.jsonObject) text = '{"intent":"GENERAL_CHAT","confidence":0.9,"entities":{}}';
      else if (opts.isJson) text = '{"course_outcomes":[]}';
      return { text, ms: 1000 + calls.length, firstMs: 300, tokens: 50, model: side === 'cloud' ? 'claude-test' : 'ollama/test' };
    },
  };
}
const down = { side: 'local', async available() { return { ok: false, why: 'Ollama is not running on this machine' }; }, async ask() { throw new Error('must not be called'); } };
const base = { machine: MACHINE, commit: 'abc1234', at: '2026-12-25T18:00:00.000Z' };

describe('AI-COMPARE: npm run compare', () => {
  let run, cloud, md;

  test('both halves asked, no Ollama: Claude measured, every local cell says not measured on this machine and how to fill it', async () => {
    cloud = fakeBackend('cloud');
    run = await runCompare({ ...base, sides: ['cloud', 'local'], backends: { cloud, local: down }, maxCalls: 1000 });
    const local = run.cells.filter(c => c.side === 'local');
    assert.equal(local.length, 5);
    for (const c of local) { assert.equal(c.status, 'not-measured', c.task); assert.match(c.note, /Ollama is not running/); }
    md = render(merge({}, run));
    assert.match(md, /not measured on this machine/);
    assert.match(md, /run `npm run compare` on a PC with Ollama running/);
    assert.match(md, /- Local model \(Ollama\): not measured yet/, 'an unmeasured column never claims a machine');
    assert.equal((md.match(/_Measured: /g) || []).length, 4, 'provenance only under the four measured Claude cells');
    for (const c of run.cells) { assert.equal(c.machine.name, 'test-pc'); assert.equal(c.commit, 'abc1234'); assert.equal(c.date, base.at); }
  });

  test('the weak-CLO explanation is never sent to the cloud model', () => {
    const c = run.cells.find(x => x.task === 'explain' && x.side === 'cloud');
    assert.equal(c.status, 'not-sent');
    assert.match(c.note, /not sent to a cloud model/);
    assert.ok(!cloud.calls.some(x => x.opts.localOnly === true || x.opts.jsonSchema), 'no local-only request reached the cloud backend');
    assert.match(md, /not sent to a cloud model/);
  });

  test("Bloom's: the medium and low confidence dev questions, each sent once with the app's lean request; the test split as counts only", () => {
    const sets = bloomSets();
    const c = run.cells.find(x => x.task === 'bloom' && x.side === 'cloud');
    assert.equal(c.status, 'measured');
    assert.equal(c.n, sets.unsure.dev.length);
    assert.equal(c.test.n, sets.unsure.test.length);
    assert.ok(c.n > 0 && c.test.n > 0);
    const bloomCalls = cloud.calls.filter(x => /Bloom's Taxonomy expert/.test(x.opts.systemPrompt || ''));
    assert.equal(bloomCalls.length, sets.unsure.dev.length + sets.unsure.test.length);
    assert.ok(bloomCalls.every(x => x.opts.maxTokens === 256 && x.opts.isJson === true), 'the options blooms-engine sends to a cloud model');
    // the fake always answers C2: rules + model is right exactly where the gold is C2
    assert.equal(c.correct, sets.unsure.dev.filter(x => x.it.gold === 'C2').length);
    assert.ok(c.medianS >= 1 && c.p90S >= c.medianS && c.perMin > 0);
  });

  test('no held-out test item (id or text) appears anywhere in the results or the table', () => {
    const split = loadSplit('bloom-level', bloomData.map(i => i.id));
    const all = JSON.stringify(run.cells) + md;
    for (const it of bloomData.filter(i => split.test.includes(i.id))) {
      assert.ok(!new RegExp(`\\b${it.id}\\b`).test(all), `test id ${it.id} leaked`);
      assert.ok(!all.includes(it.text.slice(0, 60)), `test text of ${it.id} leaked`);
    }
    const isplit = loadSplit('intent-router', intentData.map(c => c.id));
    for (const c of intentData.filter(x => isplit.test.includes(x.id) && !intentRules.classifyByRules(x.text))) {
      assert.ok(!all.includes(`"${c.text}"`), 'an intent test command leaked');
    }
  });

  test('a command about student records never reaches the cloud backend', () => {
    const isplit = loadSplit('intent-router', intentData.map(c => c.id));
    const open = intentData.filter(c => isplit.dev.includes(c.id) && !c.ambiguous && !intentRules.classifyByRules(c.text));
    const student = open.filter(c => piiGuard.isStudentDataText(c.text));
    const sent = cloud.calls.filter(x => x.opts.jsonObject).map(x => x.user);
    for (const c of student) assert.ok(!sent.some(u => u.includes(c.text)), `student-data command sent: ${c.text}`);
    const cell = run.cells.find(x => x.task === 'intent' && x.side === 'cloud');
    assert.equal(cell.keptLocal, student.length);
    assert.equal(cell.n + student.length, open.length);
  });

  test('syllabus: the rules read every dev profile, so no model is asked (AI-ROUTE); plain answers report first text and whole answer', () => {
    const syl = run.cells.find(x => x.task === 'syllabus' && x.side === 'cloud');
    assert.equal(syl.status, 'measured');
    assert.equal(syl.calls, 0);
    assert.equal(syl.profiles, 28);
    const plain = run.cells.find(x => x.task === 'plain' && x.side === 'cloud');
    assert.equal(plain.n, 10);
    assert.equal(plain.firstMedianS, 0.3);
  });

  test('the call budget is a hard cap: the half stops and the rest is marked not run', async () => {
    const b = fakeBackend('cloud');
    const r = await runCompare({ ...base, sides: ['cloud'], backends: { cloud: b }, tasks: ['bloom'], maxCalls: 5 });
    const c = r.cells.find(x => x.side === 'cloud');
    assert.equal(b.calls.length, 5);
    assert.equal(c.status, 'stopped');
    assert.match(c.note, /call budget of 5/);
    assert.ok(c.notRun > 0);
  });

  test('a route that keeps failing is stopped, not retried on every item', async () => {
    const b = fakeBackend('cloud', { fail: true });
    const m = createMeter(b, { maxCalls: 100 });
    const first = await m.ask('q', {});
    assert.equal(first.error.includes('Claude login'), true);
    await assert.rejects(m.ask('q2', {}), (e) => e.stop === true);
    assert.equal(b.calls.length, 1, 'an unreachable Claude stops the half after one call');
    const flaky = { side: 'local', calls: 0, async ask() { this.calls++; throw new Error('model returned garbage'); } };
    const m2 = createMeter(flaky, { maxCalls: 100 });
    for (let i = 0; i < 3; i++) await m2.ask('q', {});
    await assert.rejects(m2.ask('q', {}), (e) => e.stop === true);
    assert.equal(flaky.calls, 3);
  });

  test('a later run of one half keeps the other half (each cell carries its own machine, date and commit)', async () => {
    const localCell = { task: 'bloom', side: 'local', status: 'measured', n: 58, correct: 50, machine: { ...MACHINE, name: 'demo-laptop' }, date: '2026-12-26T08:00:00.000Z', commit: 'def5678' };
    const stored = { cells: { 'bloom/local': localCell }, tasks: run.tasks };
    const r = await runCompare({ ...base, sides: ['cloud'], backends: { cloud: fakeBackend('cloud') }, tasks: ['bloom'], maxCalls: 1000 });
    const m = merge(stored, r);
    assert.deepEqual(m.cells['bloom/local'], localCell);
    assert.equal(m.cells['bloom/cloud'].machine.name, 'test-pc');
    assert.match(render(m), /demo-laptop/);
  });

  test('median and 90th percentile are nearest-rank; items per minute from the summed time', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    assert.equal(percentile(xs, 50), 5);
    assert.equal(percentile(xs, 90), 9);
    assert.equal(percentile([], 90), null);
    const t = timing([2000, 2000, 4000]);
    assert.equal(t.medianS, 2);
    assert.equal(t.p90S, 4);
    assert.equal(t.perMin, 22.5);
  });
});
