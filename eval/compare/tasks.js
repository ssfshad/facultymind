'use strict';
// AI-COMPARE tasks: the same items for every model, the app's own requests, scored against the eval's own gold.
// Synthetic eval data only. Dev split: accuracy with failures listed. Held-out test split: counts only, never
// an id or a text (QUALITY.md: no peeking). A backend is { side, label, available(), ask(user, opts), warm?() };
// eval/compare.js builds the real ones (the model router), tests pass fakes.

const h = require('../../tests/helpers/harness');
const { timing } = require('./report');
const { predict } = require('../components/bloom-level');
const { evaluate: scoreGaps } = require('../components/syllabus-gaps');
const { loadSplit } = require('../lib/split');
const bloomData = require('../data/bloom-questions.json');
const intentData = require('../data/intent-commands.json');
const sylData = require('../data/syllabus-profiles.json');
const explainData = require('../data/explain-scenarios.json');
const plainQuestions = require('./plain-questions.json');
const { intentClassifierPrompt } = require('../../src/prompts/templates/intent-classifier');
const { cloGapExplanationPrompt, cloGapExplanationSchema } = require('../../src/prompts/templates/clo-gap-explanation');

const engine = h.src('modules/blooms/blooms-engine');
const syl = h.src('modules/blooms/syllabus-mapper');
const intentRules = h.src('modules/ai/intent-rules');
const piiGuard = h.src('modules/security/pii-guard');
const { checkExplanation } = h.src('modules/shadsync/explain-check');

const UNSURE = new Set(['medium', 'low', 'flag', 'none']);   // rule answers that are not high confidence
const INTENT_NOW = '2026-12-25T10:00:00';                    // fixed, so the prompt (and a cached answer) is stable

// ── Calls: budget, stop after repeated failures, time limit ───────────────────
class Stop extends Error { constructor(why) { super(why); this.stop = true; } }

/**
 * Wraps a backend: counts calls against the budget, never throws except Stop, and stops the side after
 * maxFailsInRow failed calls in a row (or at once when the model is plainly unreachable), so a broken
 * route never loops on the owner's quota.
 */
function createMeter(backend, { maxCalls = 160, maxFailsInRow = 3 } = {}) {
  const m = { calls: 0, cached: 0, failsInRow: 0, stopped: null, models: new Set(), maxCalls };
  m.ask = async (user, opts = {}) => {
    if (m.stopped) throw new Stop(m.stopped);
    if (m.calls >= maxCalls) { m.stopped = `the call budget of ${maxCalls} was reached`; throw new Stop(m.stopped); }
    try {
      const r = await backend.ask(user, opts);
      if (r.cached) m.cached++; else m.calls++;
      if (r.model) m.models.add(r.model);
      m.failsInRow = 0;
      return { text: String(r.text || ''), ms: r.ms, firstMs: r.firstMs ?? null, tokens: r.tokens ?? null, model: r.model || null, cached: !!r.cached };
    } catch (e) {
      if (e && (e.code === 'LOCAL_ONLY_UNAVAILABLE' || e.code === 'PII_GUARD_BLOCKED')) return { policy: e.code };
      m.calls++;
      m.failsInRow++;
      const msg = String((e && e.message) || e);
      const timeout = /timed out|time limit/i.test(msg);
      if (/CLI not available|Claude login:|not reachable|ENOENT/i.test(msg)) m.stopped = `the model could not be reached (${msg.slice(0, 200)})`;
      else if (m.failsInRow >= maxFailsInRow) m.stopped = `${maxFailsInRow} calls in a row failed (last: ${msg.slice(0, 200)})`;
      return { error: timeout ? 'timeout' : msg.slice(0, 200), timeout, ms: e && e.ms };
    }
  };
  return m;
}

// ── Cells ─────────────────────────────────────────────────────────────────────
function baseCell(task, side, ctx, extra = {}) {
  return { task, side, label: ctx.labels[side], machine: ctx.machine, date: ctx.at, commit: ctx.commit, ...extra };
}

function measuredCell(task, side, ctx, meter, rows, extra = {}) {
  const ran = rows.filter(r => !r.notRun && !r.policy);
  const t = timing(ran.map(r => r.ms));
  const firsts = ran.map(r => r.firstMs).filter(x => Number.isFinite(x));
  const ft = firsts.length ? timing(firsts) : null;
  return baseCell(task, side, ctx, {
    status: meter && meter.stopped && rows.some(r => r.notRun) ? 'stopped' : 'measured',
    note: meter && meter.stopped && rows.some(r => r.notRun) ? meter.stopped : undefined,
    model: meter ? [...meter.models].join(', ') || null : null,
    calls: meter ? meter.calls : 0, cached: meter ? meter.cached : 0,
    n: ran.length, ...t,
    ...(ft ? { firstMedianS: ft.medianS, firstP90S: ft.p90S } : {}),
    timeouts: ran.filter(r => r.timeout).length,
    errors: ran.filter(r => r.error && !r.timeout).length,
    notRun: rows.filter(r => r.notRun).length,
    ...extra,
  });
}

async function each(list, fn) {
  const rows = [];
  for (const x of list) {
    try { rows.push(await fn(x)); }
    catch (e) { if (e && e.stop) rows.push({ notRun: true }); else throw e; }
  }
  return rows;
}

// ── 1. Bloom's level, questions the rules are not sure of ──────────────────────
function bloomSets() {
  const split = loadSplit('bloom-level', bloomData.map(i => i.id));
  const single = (part) => bloomData.filter(i => split[part].includes(i.id) && i.gold !== 'REJECT' && !i.ambiguous)
    .map(it => { const r = predict(it.text); return { it, conf: r.confidence, rules: r.confidence === 'rejected' ? null : r.level }; });
  const dev = single('dev'), test = single('test');
  return { dev, test, unsure: { dev: dev.filter(x => UNSURE.has(x.conf)), test: test.filter(x => UNSURE.has(x.conf)) } };
}

/** The request the app sends for one question: the lean prompt, to the local model or (same prompt) to Claude. */
function bloomRequest(side, text) {
  const req = engine.leanRequest(text, 'EVAL');
  // blooms-engine resolveQuestionLocal(text, code, via) sends exactly these options when via is the cloud model
  return side === 'local' ? { user: req.user, opts: req.opts } : { user: req.user, opts: { systemPrompt: req.opts.systemPrompt, isJson: true, maxTokens: 256 } };
}

function bloomCounts(rows, wholeHighRight, wholeN) {
  const ok = (g, x) => g === x.it.gold;
  const routed = rows.filter(x => engine.isRoutedLocal(x.conf));
  return {
    n: rows.length,
    rules: rows.filter(x => ok(x.rules, x)).length,
    hybrid: rows.filter(x => ok(x.hybrid, x)).length,
    answered: rows.filter(x => x.model).length,
    broke: rows.filter(x => ok(x.rules, x) && !ok(x.hybrid, x)).length,
    fixed: rows.filter(x => !ok(x.rules, x) && ok(x.hybrid, x)).length,
    routedN: routed.length, routedRules: routed.filter(x => ok(x.rules, x)).length, routedHybrid: routed.filter(x => ok(x.hybrid, x)).length,
    wholeN, wholeRules: wholeHighRight + rows.filter(x => ok(x.rules, x)).length, wholeHybrid: wholeHighRight + rows.filter(x => ok(x.hybrid, x)).length,
  };
}

const bloomTask = {
  id: 'bloom',
  title: 'Bloom\'s level: questions the rules are not sure of (medium and low confidence)',
  about: 'Each question the rule engine answers with medium or low confidence is sent to the model with the app\'s own one-question request ' +
    '(blooms-engine leanRequest, answer read by parseChunkAnswers). "Rules + model" keeps the rules\' answer when the model gives none, as the app does. ' +
    'Ambiguous questions (two defensible levels) are left out, as in the eval. Since BUG-BL9 (2026-11-28) the app itself sends only the low-confidence ' +
    'questions to a model and keeps the rules\' medium answers; both views are below.',
  async run(side, ctx, meter) {
    const sets = bloomSets();
    const highRight = (part) => sets[part].filter(x => !UNSURE.has(x.conf) && x.rules === x.it.gold).length;
    const runPart = async (part) => each(sets.unsure[part], async (x) => {
      if (!meter) return { ...x, hybrid: x.rules, model: null, ms: null };
      const req = bloomRequest(side, x.it.text);
      const r = await meter.ask(req.user, req.opts);
      const model = r.text != null ? ((engine.parseChunkAnswers(r.text, 1)[0] || {}).bloom_level || null) : null;
      return { ...x, model, hybrid: model || x.rules, ms: r.ms, firstMs: null, error: r.error, timeout: r.timeout, unreadable: r.text != null && !model };
    });
    const devRows = await runPart('dev');
    const testRows = await runPart('test');
    const ran = (rows) => rows.filter(x => !x.notRun);
    const d = bloomCounts(ran(devRows), highRight('dev'), sets.dev.length);
    const t = bloomCounts(ran(testRows), highRight('test'), sets.test.length);
    const who = side === 'rules' ? 'rules' : 'rules + model';
    const details = side === 'rules' ? [
      `dev: ${d.rules}/${d.n} right (these questions were used to tune the rules); held-out test: ${t.rules}/${t.n}.`,
      `Whole split for context (high-confidence questions included): dev ${d.wholeRules}/${d.wholeN}, test ${t.wholeRules}/${t.wholeN}.`,
      `Low-confidence questions (the only ones the app sends to a model today): dev ${d.routedN}, test ${t.routedN}.`,
    ] : [
      `dev: rules alone ${d.rules}/${d.n}, ${who} ${d.hybrid}/${d.n}; the model answered ${d.answered}/${d.n} and changed ${d.broke + d.fixed} rule answers (${d.broke} right to wrong, ${d.fixed} wrong to right).`,
      `held-out test (counts only): rules alone ${t.rules}/${t.n}, ${who} ${t.hybrid}/${t.n}; ${t.broke} right to wrong, ${t.fixed} wrong to right.`,
      `Low-confidence questions only (what the app sends today): dev ${d.routedHybrid}/${d.routedN} (rules ${d.routedRules}), test ${t.routedHybrid}/${t.routedN} (rules ${t.routedRules}).`,
      `Whole split for context: dev rules ${d.wholeRules}/${d.wholeN} vs ${who} ${d.wholeHybrid}/${d.wholeN}; test rules ${t.wholeRules}/${t.wholeN} vs ${who} ${t.wholeHybrid}/${t.wholeN}.`,
      `Unreadable answers (rules kept): ${ran([...devRows, ...testRows]).filter(x => x.unreadable).length}.`,
    ];
    const failures = ran(devRows).filter(x => x.hybrid !== x.it.gold)
      .map(x => `${x.it.id} expected ${x.it.gold}, got ${x.hybrid}${side === 'rules' ? '' : ` (model said ${x.model || 'nothing'}${x.error ? `: ${x.error}` : ''}; rules said ${x.rules}/${x.conf})`}: ${x.it.text.slice(0, 90)}`);
    const correct = side === 'rules' ? d.rules : d.hybrid;
    const rows = [...devRows, ...testRows];
    return side === 'rules'
      ? baseCell('bloom', side, ctx, { status: 'measured', n: d.n, correct, details, failures, test: { n: t.n, correct: t.rules } })
      : measuredCell('bloom', side, ctx, meter, rows, { n: ran(devRows).length, correct, details, failures, test: { n: t.n, correct: t.hybrid }, dev: d, testCounts: t });
  },
};

// ── 2. Syllabus reading: outcomes and weeks from the invented course profiles ──
const OFFLINE = { async send() { throw new Error('no model on the rules-only path'); }, getActiveModel: () => 'claude-login' };
const normText = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const codeNum = (c) => { const m = String(c ?? '').match(/(\d+)\s*$/); return m ? m[1] : null; };

const syllabusTask = {
  id: 'syllabus',
  title: 'Syllabus Doctor: reading outcomes and weeks from a course profile (dev split, 28 invented profiles)',
  about: 'The whole profile text goes through the app\'s upload path (syllabus-mapper analyzeSyllabusText). Since AI-ROUTE (25 Dec 2026) the rules read the ' +
    'outcomes first and the model is asked only when they find none (before, the model was asked first, one call per profile); the weeks are read by rules, ' +
    'and the model is asked for them only when the rules find none. ' +
    'An outcome counts as right when its number and its wording match the profile\'s own (case and punctuation ignored). The Syllabus Doctor gap ' +
    'precision and recall that follow from each reading are given too. Test-split profiles are not sent, to stay within the call budget.',
  async run(side, ctx, meter) {
    const split = sylData.split;
    const profiles = sylData.profiles.filter(p => split.dev.includes(p.id));
    const results = new Map();
    const router = !meter ? OFFLINE : {
      getActiveModel: () => (side === 'local' ? 'ollama' : 'claude-login'),
      async send(user, _c, opts) {
        const r = await meter.ask(user, opts);   // Stop propagates: the mapper then reads by rules, and the row is marked not run
        if (r.text != null) return { text: r.text, model: r.model };
        const e = new Error(r.error || r.policy || 'no answer'); e.timeout = r.timeout; throw e;
      },
    };
    const rows = await each(profiles, async (p) => {
      const callsBefore = meter ? meter.calls : 0;
      const t0 = Date.now();
      const quiet = { log: console.log, warn: console.warn };
      console.log = console.warn = () => {};
      let r;
      try { r = await syl.analyzeSyllabusText(p.raw, { modelRouter: router }); } finally { Object.assign(console, quiet); }
      const ms = Date.now() - t0;
      // stopped (budget, or failures earlier) and no call made for this profile: the rules read it, but the model was never asked
      if (meter && meter.stopped && meter.calls === callsBefore) return { notRun: true };
      results.set(p.id, r);
      const got = r.courseOutcomes || [];
      const right = p.outcomes.filter(o => got.some(g => codeNum(g.code) === codeNum(o.code) && normText(g.text) === normText(o.text))).length;
      const extra = got.filter(g => !p.outcomes.some(o => codeNum(o.code) === codeNum(g.code))).length;
      const src = (r.diagnostics && r.diagnostics.sources) || {};
      return { id: p.id, ms: meter ? ms : null, gold: p.outcomes.length, right, extra, exact: right === p.outcomes.length && extra === 0,
               byModel: src.outcomes === 'llm', weeksBy: src.weeks, weeksExact: (r.weeklyTopics || []).length === p.weeks.length };
    });
    const ran = rows.filter(r => !r.notRun);
    const gaps = await scoreGaps(syl, profiles.filter(p => results.has(p.id)), { raw: async (_m, p) => results.get(p.id) });
    const g = gaps.raw;
    const pc = (x) => `${(100 * x).toFixed(1)}%`;
    const details = [
      `${ran.length} profiles, ${ran.reduce((a, r) => a + r.gold, 0)} outcomes; outcome lists exactly right in ${ran.filter(r => r.exact).length}/${ran.length} profiles.`,
      side === 'rules' ? 'Outcomes read by rules in every profile (no model).'
        : `Outcomes read by the model in ${ran.filter(r => r.byModel).length}/${ran.length} profiles` +
          (ran.some(r => !r.byModel) ? ' (in the rest the model gave nothing usable and the rules read them, as in the app).' : '.'),
      `Weeks: read by ${[...new Set(ran.map(r => r.weeksBy || 'nothing'))].join(' / ')}; week count exact in ${ran.filter(r => r.weeksExact).length}/${ran.length}.`,
      `Syllabus Doctor gaps after this reading: precision ${pc(g.P)} (${g.tp}/${g.tp + g.fp}), recall ${pc(g.R)} (${g.tp}/${g.gold}).`,
    ];
    const failures = ran.filter(r => !r.exact).map(r => `${r.id}: ${r.right}/${r.gold} outcomes right, ${r.extra} extra${side !== 'rules' && !r.byModel ? ' (read by rules: the model gave nothing usable)' : ''}`);
    const correct = ran.reduce((a, r) => a + r.right, 0);
    const n = ran.reduce((a, r) => a + r.gold, 0);
    if (!meter) return baseCell('syllabus', side, ctx, { status: 'measured', n, correct, details, failures, unit: 'outcomes' });
    const cell = measuredCell('syllabus', side, ctx, meter, rows, { details, failures, unit: 'outcomes', timeUnit: 'profile' });
    return { ...cell, n, correct, profiles: ran.length };
  },
};

// ── 3. Intent of a typed command, where the rules do not settle it ─────────────
const intentTask = {
  id: 'intent',
  title: 'Intent of a typed command the rules leave open (dev split)',
  about: 'Commands from the intent eval for which the rule fast path gives no answer (intent-rules classifyByRules returns nothing). The model gets the app\'s ' +
    'classifier request (the one model-router classifyIntent sends). A command about student records is never sent to a cloud model; it is counted apart. ' +
    'With no model the app treats such a command as general chat, which is the "rules alone" figure. Test-split commands are not sent (call budget).',
  async run(side, ctx, meter) {
    const split = loadSplit('intent-router', intentData.map(c => c.id));
    const items = intentData.filter(c => split.dev.includes(c.id) && !c.ambiguous && !intentRules.classifyByRules(c.text));
    const rows = await each(items, async (c) => {
      const studentData = piiGuard.isStudentDataText(c.text);
      if (!meter) return { c, got: 'GENERAL_CHAT' };
      if (side === 'cloud' && studentData) return { c, policy: 'kept local' };
      const p = intentClassifierPrompt(c.text, null, new Date(INTENT_NOW));
      const r = await meter.ask(p.user, { systemPrompt: p.system, isJson: true, jsonObject: true, localOnly: studentData });
      if (r.policy) return { c, policy: r.policy };
      let got = 'GENERAL_CHAT';   // the app's answer when the reply cannot be read or the call fails
      if (r.text != null) { try { got = JSON.parse(String(r.text).trim().replace(/^```json\s*/i, '').replace(/\s*```$/, '')).intent || got; } catch (_) { /* app falls back */ } }
      return { c, got, ms: r.ms, error: r.error, timeout: r.timeout };
    });
    const ran = rows.filter(r => !r.notRun && !r.policy);
    const correct = ran.filter(r => r.got === r.c.intent).length;
    const kept = rows.filter(r => r.policy).length;
    const details = [`${items.length} commands; ${kept ? `${kept} about student records were not sent (local only)` : 'none was held back as student data'}.`];
    const failures = ran.filter(r => r.got !== r.c.intent).map(r => `"${r.c.text}" (${r.c.tag}): expected ${r.c.intent}, got ${r.got}${r.error ? ` (${r.error})` : ''}`);
    if (!meter) return baseCell('intent', side, ctx, { status: 'measured', n: ran.length, correct, details, failures });
    return measuredCell('intent', side, ctx, meter, rows, { correct, details, failures, keptLocal: kept });
  },
};

// ── 4. Plain answers: time only ───────────────────────────────────────────────
const plainTask = {
  id: 'plain',
  title: 'Plain answers to ten short general questions (time only)',
  about: 'Ten short general questions (eval/compare/plain-questions.json) through the model router with the app\'s own chat system prompt, as a chat ' +
    'message is sent. No accuracy is scored. "First text" is when the first words arrive; the router receives a local answer in one piece, so ' +
    'only the whole-answer time exists for the local model on this route.',
  async run(side, ctx, meter) {
    if (!meter) return baseCell('plain', side, ctx, { status: 'not-applicable', note: 'n/a (needs a model)' });
    const rows = await each(plainQuestions, async (q) => {
      const r = await meter.ask(q, { maxTokens: 400 });
      return { ms: r.ms, firstMs: r.firstMs, chars: r.text ? r.text.length : 0, error: r.error, timeout: r.timeout };
    });
    const ran = rows.filter(r => !r.notRun);
    const chars = ran.map(r => r.chars).sort((a, b) => a - b);
    return measuredCell('plain', side, ctx, meter, rows, { details: [`Answer length: median ${chars[Math.floor(chars.length / 2)] || 0} characters.`] });
  },
};

// ── 5. Weak-CLO explanation: local only by design ─────────────────────────────
const explainTask = {
  id: 'explain',
  title: 'Weak-CLO explanation (why a CLO is weak, what to change): local only by design',
  about: 'The explanation is written from a class\'s results, so the app sends it to the local model only (shadsync/explain.js, localOnly). The request is ' +
    'the app\'s (prompt, JSON schema, 900 tokens), one attempt per scenario; "right" means it passed the automatic fact check (explain-check.js: every ' +
    'weak CLO covered, no invented numbers). 8 synthetic scenarios (eval/data/explain-scenarios.json).',
  async run(side, ctx, meter) {
    if (side === 'rules') return baseCell('explain', side, ctx, { status: 'not-applicable', note: 'n/a (with no local model the app writes a plain explanation by code)' });
    if (side === 'cloud') return baseCell('explain', side, ctx, { status: 'not-sent', note: 'not sent to a cloud model: student results stay on this computer' });
    const rows = await each(explainData, async (sc) => {
      const p = cloGapExplanationPrompt(sc);
      const r = await meter.ask(p.user, { systemPrompt: p.system, isJson: true, jsonSchema: cloGapExplanationSchema(sc), maxTokens: 900, localOnly: true });
      const chk = r.text != null ? checkExplanation(sc, r.text) : { ok: false };
      return { sc, ok: !!chk.ok, chk, ms: r.ms, error: r.error, timeout: r.timeout, policy: r.policy };
    });
    const ran = rows.filter(r => !r.notRun && !r.policy);
    const failures = ran.filter(r => !r.ok).map(r => `${r.sc.id}: ${r.error ? r.error : `json ${r.chk.jsonValid ? 'ok' : 'invalid'}, weak CLOs missed ${(r.chk.missing || []).join(',') || 'none'}, invented numbers ${(r.chk.unsupported || []).join(',') || 'none'}`}`);
    return measuredCell('explain', side, ctx, meter, rows, { correct: ran.filter(r => r.ok).length, failures });
  },
};

const TASKS = [bloomTask, syllabusTask, intentTask, plainTask, explainTask];

/**
 * Run the tasks. sides: which model sides to measure now ('cloud', 'local'); the rules-alone column is always
 * computed (no model, no calls). maxCalls: a number for every side, or { cloud, local }; by default the cloud
 * half stops at 160 calls (the owner's own Claude quota) and the local half, which costs nothing, is not capped.
 * Returns { at, tasks, cells, calls }.
 */
async function runCompare({ sides = ['cloud', 'local'], backends = {}, tasks = null, maxCalls = { cloud: 160, local: Infinity }, machine, commit, at = new Date().toISOString(), labels = {}, onProgress = () => {} } = {}) {
  const capOf = (side) => (maxCalls && typeof maxCalls === 'object' ? (maxCalls[side] ?? Infinity) : maxCalls);
  const ctx = { machine, commit, at, labels: { rules: 'Rules alone', cloud: 'Claude (signed-in login)', local: 'Local model (Ollama)', ...labels } };
  const chosen = TASKS.filter(t => !tasks || tasks.includes(t.id));
  const cells = [];
  for (const t of chosen) { onProgress(`rules ${t.id}`); cells.push(await t.run('rules', ctx, null)); }
  const calls = {};
  for (const side of sides) {
    const b = backends[side];
    const avail = b ? await b.available() : { ok: false, why: 'no backend' };
    if (!avail.ok) {
      for (const t of chosen) {
        cells.push(t.id === 'explain' && side === 'cloud' ? await t.run('cloud', ctx, null)
          : baseCell(t.id, side, ctx, { status: 'not-measured', note: avail.why }));
      }
      calls[side] = 0;
      continue;
    }
    if (b.warm) { try { await b.warm(); } catch (_) { /* the first real call reports */ } }
    const meter = createMeter(b, { maxCalls: capOf(side) });
    for (const t of chosen) {
      onProgress(`${side} ${t.id}`);
      const c0 = meter.calls, k0 = meter.cached;
      const cell = await t.run(side, ctx, meter);
      cells.push({ ...cell, calls: meter.calls - c0, cached: meter.cached - k0 });   // this task's calls, not the running total
    }
    calls[side] = meter.calls;
  }
  return { at, tasks: TASKS.map(t => ({ id: t.id, title: t.title, about: t.about })), cells, calls };
}

module.exports = { runCompare, createMeter, TASKS, bloomSets, bloomRequest, UNSURE };
