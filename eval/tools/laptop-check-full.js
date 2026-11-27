#!/usr/bin/env node
/**
 * 8 GB laptop check, FULL hero flow (no UI): question paper → Bloom's (local hybrid) → saved analysis →
 * per-question marks sheet joined to the paper → attainment → weak-CLO explanation by the local model.
 * Samples free RAM and Windows paging (Pages/sec) the whole time, so swapping shows up.
 * Uses a fresh demo database (never your real data) and the two demo files.
 *
 *   npm run laptop-check:full -- [model] [paper.pdf] [marks.xlsx]
 *   e.g. npm run laptop-check:full -- gemma4:e2b
 * Defaults: model = the router default; files = Desktop\demo\ICE301_Midterm_Question_Paper.pdf / _Marks.xlsx
 * Run it with your usual apps open (Chrome, Word) — that is the real test.
 */
'use strict';
const path = require('path');

// Native modules are built for Electron: re-run under Electron's Node when started with plain node.
if (!process.versions.electron) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FM_LOCAL_AI: '1' } });
  process.exit(r.status ?? 1);
}

const fs = require('fs');
const os = require('os');
const { execSync, spawn } = require('child_process');
const ROOT = process.env.FM_ROOT || path.join(__dirname, '..', '..');
const h = require(process.env.FM_HARNESS || path.join(ROOT, 'tests', 'helpers', 'harness'));
const mr = h.src('modules/ai/model-router');
const dropper = h.src('modules/blooms/document-dropper');
const analyses = h.src('database/queries/blooms-analyses');
const importer = h.src('modules/shadsync/marks-importer');
const join = h.src('modules/shadsync/paper-join');
const engine = h.src('modules/shadsync/shadsync-engine');
const explain = h.src('modules/shadsync/explain');

const [model, paperArg, marksArg] = process.argv.slice(2);
const demo = path.join(os.homedir(), 'Desktop', 'demo');
const PAPER = paperArg || path.join(demo, 'ICE301_Midterm_Question_Paper.pdf');
const MARKS = marksArg || path.join(demo, 'ICE301_Midterm_Marks.xlsx');
const gb = (b) => (b / 1073741824).toFixed(2);

// ── memory + paging sampler ────────────────────────────────────────────────
let minFree = os.freemem();
const memTimer = setInterval(() => { minFree = Math.min(minFree, os.freemem()); }, 250);
let pages = null;
if (process.platform === 'win32') {
  // typeperf prints one CSV line per second: "time","value"
  pages = { samples: [], proc: spawn('typeperf', ['\\Memory\\Pages/sec', '-si', '1'], { windowsHide: true }) };
  pages.proc.stdout.on('data', (d) => {
    for (const line of String(d).split(/\r?\n/)) { const m = line.match(/^"[^"]+","([\d.]+)"/); if (m) pages.samples.push(+m[1]); }
  });
  pages.proc.on('error', () => { pages = null; });
}

async function step(name, fn) {
  const t0 = Date.now();
  const out = await fn();
  const s = (Date.now() - t0) / 1000;
  console.log(`${name.padEnd(28)} ${s.toFixed(1).padStart(6)} s   free RAM ${gb(os.freemem())} GB`);
  return { out, s };
}

(async () => {
  if (model) mr.setOllamaModel(model);
  mr.setActiveModel('ollama');
  for (const f of [PAPER, MARKS]) if (!fs.existsSync(f)) { console.log(`Missing demo file: ${f}`); process.exit(1); }
  console.log(`Machine: ${gb(os.totalmem())} GB RAM, ${gb(os.freemem())} GB free before start`);
  if (!(await mr.isOllamaAvailable())) { console.log('Ollama is not running. Start it and retry.'); process.exit(1); }
  console.log(`Model: ${mr.getOllamaModel()}\n`);
  // A wrong or missing model name makes every model call fail and the flow silently use the fallbacks
  // (first laptop run, 2026-11-28: the model came through as "%M"). Stop with a clear message instead.
  try {
    const tags = await (await fetch('http://127.0.0.1:11434/api/tags')).json();
    const names = (tags.models || []).map(m => m.name);
    if (!names.includes(mr.getOllamaModel())) {
      console.log(`Model "${mr.getOllamaModel()}" is not installed in Ollama. Installed: ${names.join(', ') || 'none'}`);
      console.log(`Install it with:  ollama pull ${mr.getOllamaModel()}`);
      process.exit(1);
    }
  } catch (_) { /* could not list models; the run below still reports who wrote the explanation */ }

  const { db } = h.freshDb();
  const course = db.prepare("SELECT id, code FROM courses WHERE lower(code) = 'ice301'").get();
  if (!course) { console.log('Demo course ICE301 missing from the demo DB'); process.exit(1); }

  const tAll = Date.now();
  await step('Load model (warm-up)', () => mr.send('hello', {}, { model: 'ollama', maxTokens: 8, preferLocal: true, numCtx: 4096 }).catch(() => null));
  const tFlow = Date.now();
  const bl = await step("Bloom's (paper upload)", () => dropper.ingestAndMap(fs.readFileSync(PAPER), 'application/pdf', 'ICE301', db, () => {}));
  const analysisId = analyses.saveAnalysis(db, { courseCode: 'ICE301', fileName: path.basename(PAPER), text: null, result: bl.out });
  const imp = await step('Marks import (joined)', () => {
    const buf = fs.readFileSync(MARKS);
    let parsed = importer.parseMarksSheet(buf);
    if (parsed.layout === 'questions') {
      const preview = join.buildJoinPreview(db, 'ICE301', parsed.questionNumbers, analysisId);
      parsed = importer.parseMarksSheet(buf, { paper: join.paperForImport(db, 'ICE301', preview.paper.id, {}) });
    }
    return importer.importMarksSheet(db, parsed, { courseCode: 'ICE301' });
  });
  const ex = await step('Attainment + AI explanation', async () => {
    const att = engine.calculateCourseAttainment(db, course.id);
    return explain.explainWeakClos(explain.buildFacts(db, course.id, att), mr);
  });
  const flowS = (Date.now() - tFlow) / 1000;

  clearInterval(memTimer);
  if (pages && pages.proc) pages.proc.kill();
  const ps = pages ? pages.samples : [];
  const peak = ps.length ? Math.max(...ps) : null;
  const avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;

  console.log(`\nBloom's levels: ${(bl.out.clo_mappings || []).map(m => m.bloom_level).join(' ')}   engine=${bl.out._engine}`);
  console.log(`Import: ${imp.out && imp.out.ok === false ? 'FAILED ' + imp.out.error : 'ok'}`);
  console.log(`Explanation written by: ${ex.out.source === 'ai' ? 'the local model' : ex.out.source + ' (fallback: the model did not deliver a checked answer)'}`);
  console.log(`\nFlow total (after warm-up): ${flowS.toFixed(1)} s   (+ PDF export about 0.5 s in the app)   target < 60 s`);
  console.log(`Including model load: ${((Date.now() - tAll) / 1000).toFixed(1)} s`);
  console.log(`Lowest free RAM during the run: ${gb(minFree)} GB`);
  if (ps.length) console.log(`Paging (Pages/sec): average ${avg.toFixed(0)}, peak ${peak.toFixed(0)}   (sustained > 1000 = swapping)`);
  try { console.log('\n' + execSync('ollama ps', { encoding: 'utf8' }).trim()); } catch (_) {}
  const verdict = flowS < 60 && minFree > 0.3 * 1073741824 && (!ps.length || avg < 1000) && ex.out.source === 'ai';
  console.log(`\nVERDICT: ${verdict ? 'PASS' : 'CHECK'} - under 60 s, > 0.3 GB free, no sustained paging, explanation by the model.`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
