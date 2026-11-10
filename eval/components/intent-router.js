'use strict';
// Intent router: the app's own classifyIntent() on the LOCAL model (Ollama qwen2.5:3b-instruct),
// 100 teacher commands incl. typos and Banglish (QUALITY.md: >= 90%).
// Headline = held-out TEST split. Failures are printed for DEV only (no peeking).
// Ambiguous commands (two reasonable intents) are listed but not scored (QUALITY.md rule 6).
// Skipped (not failed) when Ollama is not running.

const h = require('../../tests/helpers/harness');
const router = h.src('modules/ai/model-router');
const commands = require('../data/intent-commands.json');
const { loadSplit } = require('../lib/split');

async function classify(text) {
  const t0 = Date.now();
  try {
    const r = await router.classifyIntent(text, { model: 'ollama' });
    return { got: (r && r.intent) || 'NONE', confidence: r && r.confidence, ms: Date.now() - t0 };
  } catch (e) { return { got: `ERROR: ${e.message}`.slice(0, 60), confidence: null, ms: Date.now() - t0 }; }
}

module.exports = async function run() {
  if (router.resetOllamaCheck) router.resetOllamaCheck();
  if (!(await router.isOllamaAvailable())) {
    return { skipped: true, name: 'Intent router (local model)', metric: 'agreement with intended intent', target: 0.9, value: 0, n: 0, unit: '',
             note: 'SKIPPED: Ollama is not running (start it with `ollama serve`; model qwen2.5:3b-instruct).', failures: [] };
  }
  router.setActiveModel('ollama');
  const split = loadSplit('intent-router', commands.map(c => c.id));
  await classify('hello'); // warm-up: the first call loads the model into memory

  const results = [];
  for (const c of commands) results.push({ id: c.id, text: c.text, tag: c.tag, ambiguous: !!c.ambiguous, expected: c.intent, ...(await classify(c.text)) });

  const inSplit = (ids) => results.filter(r => ids.includes(r.id));
  const scoredOf = (rs) => rs.filter(r => !r.ambiguous);
  const accOf = (rs) => (rs.length ? rs.filter(r => r.got === r.expected).length / rs.length : 0);
  const test = scoredOf(inSplit(split.test)), dev = scoredOf(inSplit(split.dev));
  const byTag = (rs) => ['clean', 'typo', 'banglish'].map(t => {
    const x = rs.filter(r => r.tag === t); return `${t} ${x.filter(r => r.got === r.expected).length}/${x.length}`;
  }).join(', ');
  const ms = results.map(r => r.ms).sort((a, b) => a - b);

  return {
    name: 'Intent router (local model)', metric: 'agreement with intended intent (ambiguous excluded)',
    target: 0.9, value: accOf(test), n: test.length, unit: 'commands (test)',
    note: `test ${test.filter(r => r.got === r.expected).length}/${test.length} (${byTag(test)}); dev ${dev.filter(r => r.got === r.expected).length}/${dev.length} = ` +
          `${(accOf(dev) * 100).toFixed(1)}% (${byTag(dev)}); ${results.filter(r => r.ambiguous).length} ambiguous not scored; ` +
          `median ${ms[Math.floor(ms.length / 2)]} ms per command`,
    failures: dev.filter(r => r.got !== r.expected).map(r => `[dev] "${r.text}" (${r.tag}): expected ${r.expected}, got ${r.got}`),
  };
};
