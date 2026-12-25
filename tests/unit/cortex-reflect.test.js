'use strict';
// CORTEX-REFLECT (2026-12-25, with SHELL-P9): nothing a model writes about the teacher goes back into a prompt without
// the teacher having seen it. The daily trainer (Labs) stores no reflection and no knowledge-base "facts"; what it
// found is kept as thoughts for the Cortex screen, below the memory prompt's 0.6 threshold; context-builder puts no
// reflection and none of the trainer's thoughts into the proactive prompt. Seeded demo database; invented texts.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

// a spy in place of the knowledge-base writer, installed before the trainer loads it
const mm = h.src('modules/memory/memory-manager');
const learned = [];
mm.learnBatch = (items) => { learned.push(...items); };
const trainer = h.src('modules/cortex/daily-trainer');
const context = h.src('modules/cortex/context-builder');

const yesterday = () => { const y = new Date(); y.setDate(y.getDate() - 1); return y.toISOString().split('T')[0]; };

function trainedDb() {
  const { db } = h.freshDb();
  db.prepare(`INSERT OR REPLACE INTO cortex_state (key, value) VALUES ('last_trained_date', '2000-01-01')`).run();
  const day = yesterday();
  const ins = db.prepare(`INSERT INTO activity_log (event_type, module, payload_json, session_date, created_at) VALUES (?, ?, ?, ?, ?)`);
  ins.run('app_open', 'chat', '{}', day, `${day} 08:00:00`);
  ins.run('module_visit', 'email', '{"module":"email"}', day, `${day} 08:05:00`);
  ins.run('module_visit', 'shadsync', '{"module":"shadsync"}', day, `${day} 09:30:00`);
  return { db, day };
}

test('the trainer stores no reflection and no knowledge facts; its findings are thoughts below the prompt threshold', async () => {
  const { db, day } = trainedDb();
  const reflectionsBefore = db.prepare('SELECT COUNT(*) AS n FROM ai_reflections').get().n;
  const router = h.fakeAiRouter({ active: 'ollama', reply: JSON.stringify({
    patterns: ['The teacher opens email before anything else', 'ShadSync is used mid-morning'],
    open_loops: ['Marks entry for the demo course was started and not finished'],
    rule_suggestion: 'Hide newsletters in the morning',
    knowledge: [{ topic: 'email_habits', fact: 'Reads email first thing' }, { topic: 'workload', fact: 'Busiest on Sunday' }],
    daily_summary: 'The teacher seemed rushed and distracted all day.',
  }) });
  await trainer.runDailyTraining(db, router, null, 'ollama');
  assert.equal(router.calls.length, 1, 'the trainer ran');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ai_reflections').get().n, reflectionsBefore, 'no reflection stored');
  assert.deepEqual(learned, [], 'nothing went to the knowledge base');
  const rows = db.prepare('SELECT category, thought, confidence FROM ai_thoughts WHERE triggered_by = ?').all(`daily_training_${day}`);
  assert.deepEqual(rows.map(r => r.category).sort(), ['knowledge', 'knowledge', 'open_loop', 'pattern', 'pattern', 'rule_suggestion']);
  for (const r of rows) assert.ok(r.confidence < 0.6, `${r.category} at ${r.confidence}: the memory prompt takes 0.6 and up`);
  assert.ok(!rows.some(r => /rushed/.test(r.thought)), 'the day summary is not kept anywhere');
});

test('the proactive prompt carries no reflection and none of the trainer\'s thoughts; other thoughts stay', () => {
  const { db, day } = trainedDb();
  db.prepare(`INSERT INTO ai_reflections (reflection_date, synthesis_text, action_items) VALUES (?, ?, ?)`).run(day, 'The teacher seemed rushed and distracted all day.', '');
  db.prepare(`INSERT INTO ai_thoughts (category, thought, triggered_by) VALUES (?, ?, ?)`).run('pattern', 'The teacher opens email before anything else', `daily_training_${day}`);
  db.prepare(`INSERT INTO ai_thoughts (category, thought, triggered_by) VALUES (?, ?, ?)`).run('reminder', 'The ICE301 quiz papers are due on Sunday', 'proactive_engine');
  const prompt = context.buildFullContext(db);
  assert.doesNotMatch(prompt, /REFLECTION|rushed and distracted/);
  assert.doesNotMatch(prompt, /opens email before anything else/);
  assert.match(prompt, /\[reminder\] The ICE301 quiz papers are due on Sunday/);
  assert.match(prompt, /AI THOUGHT JOURNAL \(your own observations\):/);
});

// Rows the daily trainer saved BEFORE this change are still in existing profiles. The chat's memory block
// (memory-manager.buildContext) leaves them out too; facts written by code still count.
test('the chat memory block leaves out what the old trainer had a model write', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(h.ROOT, 'src', 'modules', 'memory', 'memory-manager.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src, /FROM ai_knowledge\s+WHERE confidence >= 0\.5 AND \(source IS NULL OR source NOT LIKE 'daily_train%'\)/);
  assert.match(src, /FROM ai_thoughts\s+WHERE confidence >= 0\.6 AND \(triggered_by IS NULL OR triggered_by NOT LIKE 'daily_train%'\)/);
  // The same filter, run for real on the seeded demo database.
  const { db } = h.freshDb();
  db.prepare(`INSERT INTO ai_knowledge (topic, fact, source, confidence, reinforced) VALUES ('habit', 'Marks quizzes late at night', 'daily_training', 0.9, 3)`).run();
  db.prepare(`INSERT INTO ai_knowledge (topic, fact, source, confidence, reinforced) VALUES ('usage', 'Opens ShadSync in the morning', 'post_response', 0.6, 1)`).run();
  const facts = db.prepare(`SELECT fact FROM ai_knowledge WHERE confidence >= 0.5 AND (source IS NULL OR source NOT LIKE 'daily_train%')`).all().map((r) => r.fact);
  assert.ok(facts.includes('Opens ShadSync in the morning'));
  assert.equal(facts.includes('Marks quizzes late at night'), false);
});
