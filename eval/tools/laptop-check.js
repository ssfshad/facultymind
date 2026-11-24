// 8 GB laptop check: runs the Bloom's hybrid on a 10-question paper with the installed local model
// and prints timings + memory. Needs Ollama running. Uses no student data.
//   node eval/tools/laptop-check.js [model]      e.g. gemma4:e2b  or  qwen2.5:3b-instruct
const os = require('os');
const { execSync } = require('child_process');
const mr = require('../../src/modules/ai/model-router');
const engine = require('../../src/modules/blooms/blooms-engine');
const fast = require('../../src/modules/blooms/clo-mapper-fast');

const PAPER = [
  'Q1. Define a deadlock.', 'Q2. Explain how paging works.', 'Q3. Understand the concept of recursion.',
  'Q4. Calculate the Fourier series of a square wave.', 'Q5. Design a 4-bit synchronous counter.',
  'Q6. Compare TCP and UDP for video streaming.', 'Q7. Fourier series of a square wave.',
  'Q8. Evaluate the trade-offs of microservices.', 'Q9. List the layers of the OSI model.',
  'Q10. Apply Kirchhoff\'s laws to find the branch currents.',
].join('\n');

const gb = (b) => (b / 1073741824).toFixed(2);
function ollamaPs() { try { return execSync('ollama ps', { encoding: 'utf8' }).trim(); } catch (e) { return '(ollama ps failed)'; } }

(async () => {
  const model = process.argv[2];
  if (model) mr.setOllamaModel && mr.setOllamaModel(model);
  console.log(`Machine: ${gb(os.totalmem())} GB RAM, ${gb(os.freemem())} GB free before start`);
  if (!(await mr.isOllamaAvailable())) { console.log('Ollama is not running. Start it and retry.'); process.exit(1); }
  console.log(`Model: ${mr.getOllamaModel()}`);
  const times = [];
  for (let run = 1; run <= 3; run++) {
    const t0 = Date.now();
    const r = await engine.applyLocalHybrid(fast.mapDeterministic(PAPER, 'X'), 'X');
    const s = ((Date.now() - t0) / 1000).toFixed(1);
    times.push(+s);
    console.log(`Run ${run}${run === 1 ? ' (cold, includes model load)' : ''}: ${s} s, engine=${r._engine}, ai_resolved=${(r.confidence_summary || {}).ai_resolved}`);
  }
  if (!times.length || !((await engine.applyLocalHybrid(fast.mapDeterministic(PAPER, 'X'), 'X')).confidence_summary || {}).ai_resolved) console.log('
*** WARNING: the model answered 0 questions. Is it installed? (ollama list)  Results above are NOT valid. ***
');
  console.log(`Free RAM after runs: ${gb(os.freemem())} GB`);
  console.log(ollamaPs());
  console.log(`Warm runs avg: ${((times[1] + times[2]) / 2).toFixed(1)} s (hero flow target: whole pipeline < 60 s)`);
  console.log('Watch for: "engine=deterministic" (model not used), warm runs far above cold, disk thrash/swap.');
})().catch(e => { console.error(e); process.exit(1); });
