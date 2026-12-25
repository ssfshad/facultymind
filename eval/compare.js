#!/usr/bin/env node
/**
 * AI-COMPARE — `npm run compare`: Claude and the local model on the same tasks, side by side.
 *
 * Runs the five tasks in eval/compare/tasks.js through each model that can be reached and writes
 * eval/COMPARISON.md (the table a supervisor reads) and eval/comparison.json (raw numbers, merged with earlier
 * runs so the cloud half and the local half can be measured on different days and machines; every cell carries
 * its machine, date and commit).
 *
 *   npm run compare                     both halves (a half that cannot be reached is marked, not failed)
 *   npm run compare -- --only cloud     Claude only (keeps the stored local numbers)
 *   npm run compare -- --only local     the local model only (run it on a PC with Ollama running)
 *   npm run compare -- --max-calls 160  hard cap on model calls per half (default: 160 for Claude, the owner's own
 *                                       quota; none for the local model, which needs 163 for the full set)
 *   npm run compare -- --fresh          ask again instead of reusing answers kept in eval/.cache from an earlier run
 *   npm run compare -- --tasks bloom,plain
 *   npm run compare -- --render-only    rewrite eval/COMPARISON.md from eval/comparison.json (no model asked)
 *
 * Claude is reached the way the app reaches it by default: the model router (so the PII guard removes student
 * identifiers first) and the signed-in `claude` command-line tool (claude-pool.js). Nothing here calls an API of
 * its own. Synthetic eval data only; the PII guard reads the seeded demo database, never the real profile.
 */
'use strict';

const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

if (require.main === module && process.env.FM_COMPARE_CHILD !== '1') {   // required by a test: no child, no run
  // Under Electron's Node (native modules), like eval/run.js. The variables a Claude Code session sets in its
  // shell (CLAUDECODE, CLAUDE_EFFORT, CLAUDE_CODE_*) are left out: the app never has them, and they change how
  // the command-line tool answers (CLAUDE_EFFORT=max makes every answer think at length).
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^CLAUDE/i.test(k)) env[k] = v;
  Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', FM_TEST: '1', FM_COMPARE_CHILD: '1' });
  const res = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { cwd: ROOT, stdio: 'inherit', env });
  process.exit(res.status ?? 1);
}

const h = require('../tests/helpers/harness');   // before any src/ module: fake electron app, temp userData
const { runCompare } = require('./compare/tasks');
const { merge, render } = require('./compare/report');

const STORE = path.join(__dirname, 'comparison.json');
const REPORT = path.join(__dirname, 'COMPARISON.md');
const CACHE_DIR = path.join(__dirname, '.cache');
const LOCAL_LIMIT_MS = 120000;   // the router waits up to 10 min for Ollama; one item never needs 2

function git(args) { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (_) { return 'unknown'; } }

function argValue(args, name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }

function machine() {
  const cpus = os.cpus() || [];
  return { name: os.hostname(), cpu: String((cpus[0] && cpus[0].model) || 'unknown CPU').replace(/\s+/g, ' ').trim(), cores: cpus.length,
           ramGb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}` };
}

function withLimit(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not answer within the time limit (${ms / 1000} s)`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Answers kept between runs (eval/.cache is gitignored): a crash or a re-render does not spend the quota again.
function cached(backend, fresh) {
  const file = path.join(CACHE_DIR, `compare-${backend.side}.json`);
  let store = {};
  try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {}
  return {
    ...backend,
    async ask(user, opts = {}) {
      const k = crypto.createHash('sha1').update(JSON.stringify([backend.side, backend.modelKey(), opts.systemPrompt || '', user, !!opts.jsonSchema, opts.maxTokens || 0])).digest('hex');
      if (!fresh && store[k]) return { ...store[k], cached: true };
      const r = await backend.ask(user, opts);
      store[k] = { text: r.text, ms: r.ms, firstMs: r.firstMs ?? null, tokens: r.tokens ?? null, model: r.model || null, at: new Date().toISOString() };
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(store));
      return r;
    },
  };
}

// Claude: model router -> sendCloud (PII guard) -> sendClaudeLogin -> the app's one claude-pool -> `claude -p`.
// The pool's run() is observed, never bypassed: the request it is given is unchanged; the observer adds a
// local callback that notes when the first words arrive, and reads back which model answered and its tokens.
function cloudBackend(router) {
  const pool = h.src('modules/ai/claude-pool').getPool();
  const seen = { first: null, model: '', usage: null };
  const run0 = pool.run;
  pool.run = (o = {}) => run0({ ...o, onDelta: (d) => { if (seen.first == null) seen.first = Date.now(); if (o.onDelta) o.onDelta(d); } })
    .then((r) => { seen.model = (r && r.model) || seen.model; seen.usage = (r && r.usage) || null; return r; });
  const tokensOf = (u) => (u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0) : null);
  return {
    side: 'cloud',
    modelKey: () => 'claude-login',
    async available() { return { ok: true }; },   // the first call tells; createMeter stops the half if it cannot reach Claude
    async ask(user, opts) {
      seen.first = null; seen.usage = null;
      const t0 = Date.now();
      try {
        const r = await router.send(user, {}, { ...opts, model: 'claude-login' });
        return { text: r.text, ms: Date.now() - t0, firstMs: seen.first != null ? seen.first - t0 : null, tokens: tokensOf(seen.usage) ?? r.tokens, model: seen.model || 'claude-login' };
      } catch (e) { e.ms = Date.now() - t0; throw e; }
    },
  };
}

function localBackend(router) {
  return {
    side: 'local',
    modelKey: () => router.getOllamaModel(),
    async available() {
      if (router.resetOllamaCheck) router.resetOllamaCheck();
      return (await router.isOllamaAvailable()) ? { ok: true } : { ok: false, why: 'Ollama is not running on this machine' };
    },
    // the first call loads the model into memory (not timed), as eval/components/bloom-hybrid.js does
    async warm() { await withLimit(router.send('hello', {}, { model: 'ollama', maxTokens: 8 }), LOCAL_LIMIT_MS, 'The local model'); },
    async ask(user, opts) {
      const t0 = Date.now();
      try {
        const r = await withLimit(router.send(user, {}, { ...opts, model: 'ollama' }), LOCAL_LIMIT_MS, 'The local model');
        // The router reads Ollama's "model not found" reply as an empty answer, not an error: a table of empty
        // answers would look measured. Count it as a failed call that says what to do (3 in a row stop the half).
        if (!String((r && r.text) || '').trim()) {
          throw new Error(`The local model gave an empty answer. Is ${router.getOllamaModel()} installed? Run: ollama pull ${router.getOllamaModel()}`);
        }
        return { text: r.text, ms: Date.now() - t0, firstMs: null, tokens: r.tokens, model: r.model };
      } catch (e) { e.ms = Date.now() - t0; throw e; }
    },
  };
}

module.exports = { cloudBackend, localBackend, withLimit };

if (require.main === module) (async () => {
  const args = process.argv.slice(2);
  const only = argValue(args, '--only');
  if (only && !['cloud', 'local'].includes(only)) { console.error('--only takes cloud or local'); process.exit(2); }
  const sides = only ? [only] : ['cloud', 'local'];
  const cap = Number(argValue(args, '--max-calls')) || null;
  const maxCalls = { cloud: cap || 160, local: cap || Infinity };   // the local half costs no quota: no cap unless asked
  const tasks = argValue(args, '--tasks') ? argValue(args, '--tasks').split(',').map(s => s.trim()) : null;
  const fresh = args.includes('--fresh');
  if (args.includes('--render-only')) {   // rewrite COMPARISON.md from the stored numbers; no model is asked
    fs.writeFileSync(REPORT, render(JSON.parse(fs.readFileSync(STORE, 'utf8'))));
    process.stdout.write(`Wrote ${path.relative(ROOT, REPORT)} from ${path.relative(ROOT, STORE)}\n`);
    process.exit(0);
  }

  // The PII guard checks every cloud-bound text against the students it knows: here the seeded demo students.
  const { db } = h.freshDb();
  h.src('modules/security/pii-guard').setDbSource(() => db);
  const router = h.src('modules/ai/model-router');
  router.setActiveModel('claude-login');

  const commit = git(['rev-parse', '--short', 'HEAD']) + (git(['status', '--porcelain', '--untracked-files=no']) ? ' (+ uncommitted changes)' : '');
  const backends = { cloud: cached(cloudBackend(router), fresh), local: cached(localBackend(router), fresh) };
  const quiet = { log: console.log, warn: console.warn, error: console.error };
  const say = (m) => process.stdout.write(`${m}\n`);
  console.log = console.warn = console.error = () => {};   // module chatter (router, mapper) stays out of the output
  let run;
  try {
    run = await runCompare({ sides, backends, tasks, maxCalls, machine: machine(), commit, labels: { local: `Local model (Ollama, ${router.getOllamaModel()})` }, onProgress: (m) => say(`  ${m}`) });
  } finally { Object.assign(console, quiet); }

  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch (_) {}
  const merged = merge(stored, run);
  fs.writeFileSync(STORE, JSON.stringify(merged, null, 1) + '\n');
  fs.writeFileSync(REPORT, render(merged));

  for (const c of run.cells) {
    const acc = c.n && c.correct != null ? ` ${c.correct}/${c.n}${c.test ? ` (test ${c.test.correct}/${c.test.n})` : ''}` : '';
    const t = c.medianS != null ? ` median ${c.medianS} s, p90 ${c.p90S} s` : '';
    say(`${c.side.padEnd(5)} ${c.task.padEnd(8)} ${c.status}${acc}${t}${c.note && c.status !== 'measured' ? ` - ${c.note}` : ''}`);
  }
  for (const [side, n] of Object.entries(run.calls)) say(`${side}: ${n} model calls`);
  if (sides.includes('local') && run.cells.some(c => c.side === 'local' && c.status === 'not-measured')) {
    say('Local model: not measured on this machine. To fill that column, run `npm run compare` on a PC with Ollama running (or `npm run compare -- --only local`).');
  }
  say(`Wrote ${path.relative(ROOT, REPORT)} and ${path.relative(ROOT, STORE)}`);
  db.close();
  process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
