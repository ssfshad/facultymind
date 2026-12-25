'use strict';
// Syllabus Doctor gaps (QUALITY.md: precision AND recall >= 90%).
// Invented course profiles (eval/data/syllabus-profiles.json, made by gen-syllabus-profiles.js), each outcome
// labelled NOT_COVERED / NON_MEASURABLE / WRONG_LEVEL or none. Split by profile with a fixed seed; the split
// is frozen inside the JSON and checked here. Two arms, scored separately:
//   manual  the outcomes and weeks already extracted, pasted one per line, through analyzeManualInput (the
//           function behind blooms:analyze-syllabus-manual): measures the gap judgement alone.
//   raw     the whole profile as document text in one of five layouts, through analyzeSyllabusText (the
//           upload path after text extraction) with NO model available, as on an installed copy without
//           Ollama: measures extraction + judgement. Deterministic; no network, no converter.exe.
// A gap is (profile, outcome, type). An outcome the engine marks NOT_EVALUATED, or a labelled outcome it did
// not return at all, never scores as correct: both are counted separately, and labelled gaps on them are
// misses. Ambiguous labels are left out of precision/recall and counted (QUALITY.md rule 6).
// Headline = the LOWEST of precision and recall over both arms, TEST split. Failure details: DEV only.
// The data and the engine have the same author, so real course profiles will score lower.

const h = require('../../tests/helpers/harness');
const data = require('../data/syllabus-profiles.json');

const TYPES = ['NOT_COVERED', 'NON_MEASURABLE', 'WRONG_LEVEL'];
// engine gap_type -> label. DOMAIN_MISMATCH (engines before 25 Dec) claimed off-course content: the nearest label.
const TYPE_OF = { NOT_COVERED: 'NOT_COVERED', DOMAIN_MISMATCH: 'NOT_COVERED', NON_MEASURABLE_VERB: 'NON_MEASURABLE', LEVEL_MISMATCH: 'WRONG_LEVEL' };
const OFFLINE = { async send() { throw new Error('eval: no model on the deterministic path'); }, getActiveModel: () => 'claude-login' };

const num = (code) => { const m = String(code ?? '').match(/(\d+)\s*$/); return m ? Number(m[1]) : null; };
const ratio = (a, b, empty) => (b ? a / b : empty);
const pct = (v) => (v == null ? 'n/a' : (100 * v).toFixed(1) + '%');

function checkSplit() {
  const s = data.split || {};
  const ids = data.profiles.map(p => p.id);
  const known = new Set([...(s.dev || []), ...(s.test || [])]);
  if (known.size !== ids.length || !ids.every(i => known.has(i))) {
    throw new Error('syllabus-gaps: the profiles no longer match the frozen split in syllabus-profiles.json. ' +
      'Adding or removing profiles needs a deliberate new split (regenerate with gen-syllabus-profiles.js and say so in the commit).');
  }
  return s;
}

function blank() {
  const z = () => ({ NOT_COVERED: 0, NON_MEASURABLE: 0, WRONG_LEVEL: 0 });
  // sure: NOT_COVERED findings by how they are said (SYL-CERTAIN): 'none' = firmly, 'part' = "please check".
  return { tp: z(), fp: z(), fn: z(), sure: { none: { tp: 0, fp: 0 }, part: { tp: 0, fp: 0 } }, outcomes: 0, exact: 0, notEvaluated: 0, missing: 0, extra: 0, ambiguous: [],
           profiles: 0, crashed: 0, weeksExact: 0, fails: [] };
}

function scoreProfile(p, r, s, keepFails) {
  s.profiles++;
  const pred = new Map();
  for (const o of (r && r.courseOutcomes) || []) { const n = num(o.code); if (n != null && !pred.has(n)) pred.set(n, o); }
  const gaps = new Map();
  const said = new Map();                     // outcome number -> how its NOT_COVERED finding is said
  for (const g of (r && r.alignmentGaps) || []) {
    const n = num(g.co), t = TYPE_OF[g.gap_type];
    if (n == null || !t) continue;
    if (!gaps.has(n)) gaps.set(n, new Set());
    gaps.get(n).add(t);
    if (t === 'NOT_COVERED') said.set(n, g.certainty === 'part' ? 'part' : 'none');
  }
  if (r && (r.weeklyTopics || []).length === p.weeks.length) s.weeksExact++;
  const gold = new Set();
  for (const o of p.outcomes) {
    const n = num(o.code);
    gold.add(n);
    s.outcomes++;
    const got = pred.get(n);
    const g = gaps.get(n) || new Set();
    const status = !got ? 'MISSING' : (got.status || (g.size ? 'GAP' : 'ALIGNED'));
    if (status === 'MISSING') s.missing++;
    if (status === 'NOT_EVALUATED') s.notEvaluated++;
    let same = status !== 'MISSING' && status !== 'NOT_EVALUATED';
    for (const t of TYPES) {
      if (o.ambiguous.includes(t)) { s.ambiguous.push(`${p.id} ${o.code} ${t} (predicted: ${g.has(t) ? 'yes' : 'no'})`); continue; }
      const want = o.gaps.includes(t), have = g.has(t);
      if (want && have) s.tp[t]++;
      else if (have) s.fp[t]++;
      else if (want) s.fn[t]++;
      if (t === 'NOT_COVERED' && have) s.sure[said.get(n) || 'none'][want ? 'tp' : 'fp']++;
      if (want !== have) same = false;
    }
    if (same) s.exact++;
    else if (keepFails) {
      const note = status === 'MISSING' ? 'outcome not extracted' : status === 'NOT_EVALUATED' ? `not evaluated (${got.status_reason || 'no reason'})` : '';
      s.fails.push(`${p.id} ${o.code} want [${o.gaps.join(',') || '-'}] got [${[...g].join(',') || '-'}] ${note} :: ${o.text.slice(0, 70)}`);
    }
  }
  for (const [n, set] of gaps) {
    if (gold.has(n)) continue;
    s.extra++;
    for (const t of set) s.fp[t]++;
  }
}

function totals(s) {
  const sum = (k) => TYPES.reduce((a, t) => a + s[k][t], 0);
  const tp = sum('tp'), fp = sum('fp'), fn = sum('fn');
  const P = ratio(tp, tp + fp, fn ? 0 : 1), R = ratio(tp, tp + fn, 1);
  const byType = TYPES.map(t => `${t} P ${s.tp[t]}/${s.tp[t] + s.fp[t]} R ${s.tp[t]}/${s.tp[t] + s.fn[t]}`).join('; ');
  const sure = ['none', 'part'].map(k => (k === 'none' ? 'said firmly' : 'said as "please check"') + ' ' + s.sure[k].tp + ' right of ' + (s.sure[k].tp + s.sure[k].fp)).join(', ');
  return { tp, fp, fn, P, R, byType: byType + '; NOT_COVERED ' + sure, gold: tp + fn };
}

const runManual = (mapper, p) => mapper.analyzeManualInput(p.manual.cosText, p.manual.weeksText);
const runRaw = (mapper, p) => mapper.analyzeSyllabusText(p.raw, { modelRouter: OFFLINE });

/** Score one engine module on a set of profiles. Exported so a script can score another engine version. */
async function evaluate(mapper, profiles, { raw = runRaw, keepFails = false } = {}) {
  const arms = { manual: blank(), raw: blank() };
  for (const p of profiles) {
    for (const [arm, run] of [['manual', runManual], ['raw', raw]]) {
      let r = null;
      try { r = await run(mapper, p); } catch (e) { arms[arm].crashed++; if (keepFails) arms[arm].fails.push(`${p.id} threw: ${e.message}`); }
      scoreProfile(p, r, arms[arm], keepFails);
    }
  }
  return { manual: { ...arms.manual, ...totals(arms.manual) }, raw: { ...arms.raw, ...totals(arms.raw) } };
}

function describe(label, a) {
  return `${label}: precision ${pct(a.P)} (${a.tp}/${a.tp + a.fp}), recall ${pct(a.R)} (${a.tp}/${a.gold}) [${a.byType}]; ` +
    `outcomes exactly right ${a.exact}/${a.outcomes}, not evaluated ${a.notEvaluated}, not extracted ${a.missing}, ` +
    `extra ${a.extra}, crashed ${a.crashed}, week count exact ${a.weeksExact}/${a.profiles}`;
}

async function run() {
  const split = checkSplit();
  const syl = h.src('modules/blooms/syllabus-mapper');
  const pick = (ids) => data.profiles.filter(p => ids.includes(p.id));
  const dev = await evaluate(syl, pick(split.dev), { keepFails: true });
  const test = await evaluate(syl, pick(split.test));
  const value = Math.min(test.manual.P, test.manual.R, test.raw.P, test.raw.R);
  const amb = [...new Set([...test.manual.ambiguous, ...dev.manual.ambiguous])];
  return {
    name: 'Syllabus Doctor gaps (invented course profiles)',
    metric: 'gap precision AND recall (test split; lowest of P and R over manual and raw-text inputs)',
    target: 0.90, value, n: test.manual.gold, unit: `labelled gaps (test, ${split.test.length} profiles)`,
    note: `${describe('TEST manual', test.manual)}. ${describe('TEST raw text, no model', test.raw)}. ` +
      `${describe('dev manual', dev.manual)}. ${describe('dev raw text', dev.raw)}. ` +
      `Ambiguous labels left out (${amb.length}): ${amb.join('; ') || 'none'}. ` +
      `${data.profiles.length} invented profiles (computing, electronics, mathematics, business, language) written by the engine's author: ` +
      `real course profiles will score lower.`,
    failures: [...dev.manual.fails.map(f => `[dev manual] ${f}`), ...dev.raw.fails.map(f => `[dev raw] ${f}`)],
  };
}

module.exports = run;
module.exports.evaluate = evaluate;
module.exports.checkSplit = checkSplit;
