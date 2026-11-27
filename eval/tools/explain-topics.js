'use strict';
// Weak-CLO explanations with and without the question topic (what each question asks), on per-question papers.
//   MODEL=qwen2.5:3b-instruct ELECTRON_RUN_AS_NODE=1 electron eval/tools/explain-topics.js
// Same request as the app (explain.js): prompt, schema, maxTokens 900, local Ollama only.
// Measures, per arm:
//   passed   : the reply passes the fact-check (explain-check.js) on the first try
//   specific : every weak CLO's actions name a content word of its weakest question's topic
//              (a word of 5+ letters that is not a stop word) — "Reteach Thevenin's theorem" vs "revise Q3"
//   rightQuestion : every weak CLO's "why" names its weakest question (lowest avg_pct)
// Scenarios: eval/data/explain-question-scenarios.json (raw question text; topicOf() cleans it exactly as the app does).
// Writes eval/model-compare/explain-topics_<model>.json.

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const h = require(path.join(ROOT, 'tests/helpers/harness'));
const router = h.src('modules/ai/model-router');
const { checkExplanation, failingClos } = h.src('modules/shadsync/explain-check');
const { topicOf } = h.src('modules/shadsync/explain');
const { cloGapExplanationPrompt, cloGapExplanationSchema } = require(path.join(ROOT, 'src/prompts/templates/clo-gap-explanation'));

const MODEL = process.env.MODEL || 'qwen2.5:3b-instruct';
const scenarios = require(path.join(ROOT, 'eval/data/explain-question-scenarios.json'));
const STOP = new Set(['which', 'their', 'there', 'given', 'using', 'whether', 'between', 'example', 'least', 'following', 'explain',
  'state', 'write', 'define', 'design', 'apply', 'compare', 'analyze', 'analyse', 'evaluate', 'identify', 'trace', 'solve', 'derive',
  'expression', 'circuit', 'should', 'where', 'justifying', 'starting']);
const words = (t) => (String(t).toLowerCase().match(/[a-z][a-z'’-]{4,}/g) || []).map(w => w.replace(/['’]s$/, '')).filter(w => !STOP.has(w));

function facts(sc, withTopic) {
  return { ...sc, clos: sc.clos.map(c => ({ ...c, assessments: c.assessments.map(({ text, bloom, ...a }) =>
    (withTopic ? { ...a, topic: topicOf(text), bloom } : a)) })) };
}

async function run(sc, withTopic) {
  const f = facts(sc, withTopic);
  const prompt = cloGapExplanationPrompt(f);
  const t0 = Date.now();
  let text = '';
  try {
    text = (await router.send(prompt.user, {}, { ollamaModel: MODEL, model: 'ollama', systemPrompt: prompt.system, isJson: true,
      jsonSchema: cloGapExplanationSchema(f), maxTokens: 900 })).text;
  } catch (_) {}
  const ms = Date.now() - t0;
  const check = checkExplanation(f, text);
  let obj = null; try { obj = JSON.parse(/\{[\s\S]*\}/.exec(text)[0]); } catch (_) {}
  const weak = failingClos(f);
  const specificPerClo = weak.map(c => {
    const worst = [...sc.clos.find(x => x.code === c.code).assessments].sort((a, b) => a.avg_pct - b.avg_pct)[0];
    const topicWords = words(topicOf(worst.text));
    const out = obj && (obj.clos || []).find(x => String(x.code).toUpperCase() === c.code);
    const actions = out ? (out.actions || []).join(' ').toLowerCase() : '';
    const why = out ? String(out.why || '') : '';
    return { specific: topicWords.some(w => actions.includes(w)), rightQuestion: (why.match(/\bQ\d+\b/g) || []).includes(worst.name) };
  });
  return { ok: check.ok, unsupported: check.unsupported, specific: specificPerClo.every(x => x.specific),
    rightQuestion: specificPerClo.every(x => x.rightQuestion), ms, reply: obj };
}

(async () => {
  if (!(await router.isOllamaAvailable())) throw new Error('Ollama is not running');
  await router.send('hi', {}, { ollamaModel: MODEL, model: 'ollama', maxTokens: 5 }).catch(() => {});   // load the model
  const out = { model: MODEL, at: new Date().toISOString(), arms: {} };
  for (const arm of ['without_topic', 'with_topic']) {
    const rows = [];
    for (const sc of scenarios) rows.push({ id: sc.id, ...(await run(sc, arm === 'with_topic')) });
    const ms = rows.map(r => r.ms).sort((a, b) => a - b);
    out.arms[arm] = { n: rows.length, passed: rows.filter(r => r.ok).length, specific: rows.filter(r => r.specific).length, rightQuestion: rows.filter(r => r.rightQuestion).length,
      specificAndPassed: rows.filter(r => r.ok && r.specific).length, medianMs: ms[Math.floor(ms.length / 2)], rows };
    console.log(arm, JSON.stringify({ ...out.arms[arm], rows: undefined }));
  }
  const file = path.join(ROOT, 'eval', 'model-compare', `explain-topics_${MODEL.replace(/[:/]/g, '_')}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log('wrote', path.relative(ROOT, file));
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
