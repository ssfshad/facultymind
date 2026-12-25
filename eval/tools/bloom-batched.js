#!/usr/bin/env node
/**
 * The Bloom's model pass AS SHIPPED, measured: the questions the rules are unsure of, all in ONE request
 * to the chosen cloud model (blooms-engine cloudBatchRequest, the request modelPass sends since AI-ROUTE,
 * 2026-12-25). `npm run compare` measured the older one-question-per-call request; this closes that gap.
 *
 *   node eval/tools/bloom-batched.js            (Claude through the signed-in login, via the model router)
 *
 * QUALITY.md rules: the dev split is reported with its failures; the held-out test split as counts only,
 * no item is printed. Synthetic eval questions only; every call goes through the model router (PII guard).
 * At most ceil(n / 30) requests per split: 3 calls in all with today's data.
 */
'use strict';
const path = require('path');

if (!process.versions.electron) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  process.exit(r.status == null ? 1 : r.status);
}

const ROOT = path.join(__dirname, '..', '..');
const h = require(path.join(ROOT, 'tests', 'helpers', 'harness'));
const { bloomSets } = require(path.join(ROOT, 'eval', 'compare', 'tasks'));
const engine = h.src('modules/blooms/blooms-engine');
const router = h.src('modules/ai/model-router');
const guard = h.src('modules/security/pii-guard');

const PROVIDER = 'claude-login';
const BATCH = 30;                      // blooms-engine CLOUD_BATCH_MAX

async function ask(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const req = engine.cloudBatchRequest(part.map((x) => x.it.text), 'EVAL', PROVIDER, null);
    const t0 = Date.now();
    let answers = [], error = null;
    try { const r = await router.send(req.user, {}, req.opts); answers = engine.parseChunkAnswers(r && r.text, part.length); }
    catch (e) { error = String((e && e.message) || e).slice(0, 160); }
    const ms = Date.now() - t0;
    part.forEach((x, j) => out.push({ ...x, model: (answers[j] && answers[j].bloom_level) || null, ms, batch: part.length, error }));
  }
  return out;
}

function counts(rows) {
  const ok = (g, x) => g === x.it.gold;
  const withModel = rows.map((x) => ({ ...x, hybrid: x.model || x.rules }));
  return {
    n: rows.length,
    rules: withModel.filter((x) => ok(x.rules, x)).length,
    hybrid: withModel.filter((x) => ok(x.hybrid, x)).length,
    answered: withModel.filter((x) => x.model).length,
    agreed: withModel.filter((x) => x.model && x.model === x.rules).length,
    fixed: withModel.filter((x) => !ok(x.rules, x) && ok(x.hybrid, x)).length,
    broke: withModel.filter((x) => ok(x.rules, x) && !ok(x.hybrid, x)).length,
    rows: withModel,
  };
}

(async () => {
  const { db } = h.freshDb();                       // the privacy guard needs a student list to check against
  guard.setDbSource(() => db);
  const sets = bloomSets();
  const dev = counts(await ask(sets.unsure.dev));
  const test = counts(await ask(sets.unsure.test));
  const secs = (rows) => [...new Set(rows.map((x) => x.batch + ' questions in ' + (x.ms / 1000).toFixed(1) + ' s'))].join('; ');
  const line = (name, c) => `${name}: rules alone ${c.rules}/${c.n}; rules + ${PROVIDER} (batched) ${c.hybrid}/${c.n}; the model answered ${c.answered}, agreed with the rules on ${c.agreed}, corrected ${c.fixed}, broke ${c.broke}`;
  console.log(line('dev  (unsure questions)', dev) + '  [' + secs(dev.rows) + ']');
  for (const x of dev.rows.filter((r) => r.it.gold !== (r.model || r.rules))) console.log('  dev miss: gold ' + x.it.gold + ', rules ' + x.rules + ', model ' + x.model + ' :: ' + String(x.it.text).slice(0, 90));
  console.log(line('test (unsure questions)', test) + '  [' + secs(test.rows) + ']');
  const errors = [...new Set([...dev.rows, ...test.rows].map((x) => x.error).filter(Boolean))];
  if (errors.length) console.log('errors: ' + errors.join(' | '));
  guard.setDbSource(null); db.close();
  process.exit(0);
})().catch((e) => { console.error('failed: ' + ((e && e.stack) || e)); process.exit(1); });
