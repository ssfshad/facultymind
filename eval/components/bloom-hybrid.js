'use strict';
// Bloom's level, HYBRID (eval-only arm, not wired into the app): the rule engine answers its
// high-confidence questions; every other question (medium / low / flag / none) goes to the local
// model with the SAME compact prompt the app already uses for its low-confidence residue
// (blooms-clo-mapping.js → bloomsCloMappingPromptCompact). Rejected objectives stay rejected.
//
// Same items and the same frozen split as `bloom-level` (no new split, no peeking: only DEV
// failures are printed). Reported on TEST:
//   - hybrid exact (headline) vs rules alone vs model alone
//   - the pass bar: model must get >= 17/20 of the medium-confidence test items for the hybrid to reach 90%
//   - rules-right → model-wrong on the routed items (what the hybrid would break)
//   - latency: one question per call, and the app's batching (4 per call), plus an estimate per 10-question paper
// Skipped (not failed) when Ollama is not running. Answers cached in eval/.cache (gitignored).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const h = require('../../tests/helpers/harness');
const router = h.src('modules/ai/model-router');
const { bloomsCloMappingPromptForModel } = require('../../src/prompts/templates/blooms-clo-mapping');
const { predict } = require('./bloom-level');
const items = require('../data/bloom-questions.json');
const { loadSplit } = require('../lib/split');

const CACHE_DIR = path.join(__dirname, '..', '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'bloom-llm.json');
const BATCH = 4; // blooms-engine.js CHUNK_SIZE when routing to Ollama

function loadCache() { try { return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch (_) { return {}; } }
function saveCache(c) { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(c)); }

function parseLevels(text, n) {
  let s = String(text || '').trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try {
    const maps = (JSON.parse(s).clo_mappings || []);
    return Array.from({ length: n }, (_, i) => {
      const m = String((maps[i] && maps[i].bloom_level) || '').toUpperCase().match(/C[1-6]/);
      return m ? m[0] : null;
    });
  } catch (_) {
    // Small local models often emit near-JSON (e.g. a missing "]"). Read the bloom_level
    // values in order instead of discarding answers that are right but malformed.
    const found = [...String(text || '').matchAll(/"bloom_level"\s*:\s*"(C[1-6])/gi)].map(m => m[1].toUpperCase());
    return Array.from({ length: n }, (_, i) => found[i] || null);
  }
}
const strictJsonOk = (text) => { try { JSON.parse(String(text || '').trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '')); return true; } catch (_) { return false; } };

// LEAN variant (eval-only): the app's compact prompt, same verb list and rules, but the
// output asks only for level + verb. Most of the ~565 output tokens per answer are
// suggested_verbs / justification / level_distribution, which the hybrid never uses.
const LEAN_SCHEMA = `JSON schema (one entry per question, same order, nothing else):
{"clo_mappings":[{"clo_code":"1","bloom_level":"C1|C2|C3|C4|C5|C6","verb":"string"}]}`;
function leanPrompt(list) {
  const p = bloomsCloMappingPromptForModel(list, 'EVAL', [], true);
  const cut = p.system.indexOf('JSON schema:');
  return { system: (cut > 0 ? p.system.slice(0, cut) : p.system + '\n\n') + LEAN_SCHEMA, user: p.user };
}

// texts → { levels: [..], ms } ; cached by (prompt, model, texts)
async function ask(texts, cache, model, lean = false) {
  const list = texts.map((t, i) => `${i + 1}. ${t}`).join('\n');
  const p = lean ? leanPrompt(list) : bloomsCloMappingPromptForModel(list, 'EVAL', [], true);
  const k = crypto.createHash('sha1').update(`${p.system}|${model}|${p.user}`).digest('hex');
  const parsed = (c) => ({ levels: parseLevels(c.text, texts.length), strict: strictJsonOk(c.text), ms: c.ms });
  if (cache[k] && typeof cache[k].text === 'string') return { ...parsed(cache[k]), cached: true };
  const t0 = Date.now();
  let text = '';
  try {
    const r = await router.send(p.user, {}, { model: 'ollama', systemPrompt: p.system, isJson: true,
      maxTokens: lean ? 64 + 48 * texts.length : 512 + 160 * texts.length, preferLocal: true, numCtx: 8192 });
    text = (r && r.text) || '';
  } catch (e) { text = ''; }
  cache[k] = { text, ms: Date.now() - t0 }; // raw text, so parsing can change without re-running the model
  return parsed(cache[k]);
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : 'n/a');

module.exports = async function run() {
  const NAME = "Bloom's level, hybrid (rules high-conf + local model)";
  if (router.resetOllamaCheck) router.resetOllamaCheck();
  if (!(await router.isOllamaAvailable())) {
    return { skipped: true, name: NAME, metric: 'exact level agreement (test)', target: 0.9, value: 0, n: 0, unit: '',
             note: 'SKIPPED: Ollama is not running.', failures: [] };
  }
  router.setActiveModel('ollama');
  const model = router.getOllamaModel();
  const split = loadSplit('bloom-level', items.map(i => i.id));
  const cache = loadCache();
  let warmed = false;
  const warm = async () => { if (!warmed) { warmed = true; await router.send('hello', {}, { model: 'ollama', maxTokens: 8, preferLocal: true }).catch(() => {}); } };

  await warm(); // first call loads the model into memory; not timed
  const singleMs = [], leanMs = [];
  let calls = 0, badJson = 0, leanCalls = 0, leanBad = 0;
  // Lean variant on routed items only (it is only ever used for those). Scored on DEV always;
  // on TEST only with FM_LEAN_TEST=1, so the prompt is settled on dev before test is seen once.
  const scoreLean = async (set) => {
    const s = { routed: 0, ok: 0, verboseOk: 0, single: 0, hybrid: 0 };
    for (const it of set) {
      if (it.gold === 'REJECT' || it.ambiguous) continue;
      const r = predict(it.text);
      const rulesGot = r.confidence === 'rejected' ? null : r.level;
      const routed = r.confidence !== 'high' && r.confidence !== 'rejected';
      s.single++;
      if (!routed) { if (rulesGot === it.gold) s.hybrid++; continue; }
      s.routed++;
      const m = await ask([it.text], cache, model, true);
      if (!m.cached) leanMs.push(m.ms);
      leanCalls++; if (!m.strict) leanBad++;
      if (m.levels[0] === it.gold) { s.ok++; s.hybrid++; }
      const v = await ask([it.text], cache, model);
      if (v.levels[0] === it.gold) s.verboseOk++;
    }
    return s;
  };
  const score = async (set) => {
    const s = { single: 0, rules: 0, model: 0, hybrid: 0, med: 0, medRules: 0, medModel: 0, routed: 0, highRight: 0, broke: 0, fixed: 0,
                ambN: 0, ambOk: 0, fails: [], items: [] };
    for (const it of set) {
      if (it.gold === 'REJECT') continue; // refusals stay with the rule gate (bloom-level reports them)
      const r = predict(it.text);
      const rulesGot = r.confidence === 'rejected' ? null : r.level;
      const routed = r.confidence !== 'high' && r.confidence !== 'rejected';
      const m = await ask([it.text], cache, model);
      if (!m.cached) singleMs.push(m.ms);
      calls++; if (!m.strict) badJson++;
      const modelGot = m.levels[0];
      const hybridGot = routed ? modelGot : rulesGot;
      s.items.push({ it, r, routed });
      const ok = (g) => (it.ambiguous ? (it.accept || []).includes(g) : g === it.gold);
      if (it.ambiguous) { s.ambN++; if (ok(hybridGot)) s.ambOk++; continue; }
      s.single++;
      if (ok(rulesGot)) s.rules++;
      if (ok(modelGot)) s.model++;
      if (ok(hybridGot)) s.hybrid++;
      if (r.confidence === 'medium') { s.med++; if (ok(rulesGot)) s.medRules++; if (ok(modelGot)) s.medModel++; }
      if (!routed && ok(rulesGot)) s.highRight++;
      if (routed) {
        s.routed++;
        if (ok(rulesGot) && !ok(modelGot)) s.broke++;
        if (!ok(rulesGot) && ok(modelGot)) s.fixed++;
      }
      if (!ok(hybridGot)) s.fails.push(`${it.id} expected ${it.gold} got ${hybridGot} (${routed ? 'model' : 'rules'}; rules said ${rulesGot}/${r.confidence}): ${it.text.slice(0, 80)}`);
    }
    return s;
  };

  const dev = await score(items.filter(i => split.dev.includes(i.id)));
  const test = await score(items.filter(i => split.test.includes(i.id)));

  // App-style batching on the routed TEST items (4 per call): accuracy of batched answers + time per call
  const routedTest = test.items.filter(x => x.routed && !x.it.ambiguous);
  const batchMs = []; let batchOk = 0;
  for (let i = 0; i < routedTest.length; i += BATCH) {
    const chunk = routedTest.slice(i, i + BATCH);
    const m = await ask(chunk.map(x => x.it.text), cache, model);
    if (!m.cached) batchMs.push(m.ms);
    chunk.forEach((x, j) => { if (m.levels[j] === x.it.gold) batchOk++; });
  }
  const leanDev = await scoreLean(items.filter(i => split.dev.includes(i.id)));
  const leanTest = process.env.FM_LEAN_TEST === '1' ? await scoreLean(items.filter(i => split.test.includes(i.id))) : null;
  saveCache(cache);
  const lMed = median(leanMs);
  const leanNote = `LEAN prompt (level + verb only, eval-only): dev routed ${leanDev.ok}/${leanDev.routed} vs verbose ${leanDev.verboseOk}/${leanDev.routed}` +
    (leanTest ? `; TEST routed ${leanTest.ok}/${leanTest.routed} vs verbose ${leanTest.verboseOk}/${leanTest.routed}, hybrid ${leanTest.hybrid}/${leanTest.single} (${pct(leanTest.hybrid, leanTest.single)})` : '; test not run (FM_LEAN_TEST=1)') +
    `; malformed JSON ${leanBad}/${leanCalls}` + (leanMs.length ? `; median ${(lMed / 1000).toFixed(1)} s per call (n=${leanMs.length})` : '') + '. ';

  const share = test.routed / Math.max(1, test.single);           // fraction of questions sent to the model
  const perPaper = Math.round(10 * share);                          // routed questions in a 10-question paper
  const sMed = median(singleMs), bMed = median(batchMs);
  const latency = singleMs.length
    ? `latency (${model}, fresh calls only): 1 question/call median ${(sMed / 1000).toFixed(1)} s (n=${singleMs.length})` +
      (batchMs.length ? `, ${BATCH}/call median ${(bMed / 1000).toFixed(1)} s (n=${batchMs.length})` : '') +
      `; a 10-question paper routes ~${perPaper} → ~${(perPaper * sMed / 1000).toFixed(0)} s sequential` +
      (batchMs.length ? ` or ~${(Math.ceil(perPaper / BATCH) * bMed / 1000).toFixed(0)} s batched` : '') + '.'
    : 'latency: all answers came from the cache (delete eval/.cache/bloom-llm.json to re-time).';

  return {
    name: NAME,
    metric: 'exact level agreement (test split, unambiguous items)',
    target: 0.90, value: test.hybrid / test.single, n: test.single, unit: 'questions (test)',
    note: `test: hybrid ${test.hybrid}/${test.single} (${pct(test.hybrid, test.single)}) vs rules alone ${test.rules}/${test.single} vs model alone ${test.model}/${test.single}. ` +
      `Medium-confidence items: model ${test.medModel}/${test.med}, rules ${test.medRules}/${test.med} (bar for 90%: the model must get ${Math.max(0, Math.ceil(0.9 * test.single) - test.highRight)} of the ${test.routed} routed items right; got ${test.hybrid - test.highRight}). ` +
      `Routed to the model: ${test.routed}/${test.single}; rules-right → model-wrong ${test.broke}, rules-wrong → model-right ${test.fixed}. ` +
      `Batched ${BATCH}/call on routed items: ${batchOk}/${routedTest.length} right. Ambiguous ${test.ambOk}/${test.ambN}. ` +
      `Malformed JSON (strict JSON.parse fails, as in blooms-engine.js): ${badJson}/${calls} single-question answers; levels recovered by reading "bloom_level" in order. ` +
      `dev: hybrid ${dev.hybrid}/${dev.single} (${pct(dev.hybrid, dev.single)}), rules ${dev.rules}, model ${dev.model}. ${latency} ` + leanNote,
    failures: dev.fails.map(f => `[dev] ${f}`),
  };
};
