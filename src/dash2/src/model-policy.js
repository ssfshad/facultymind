'use strict';
// Which Claude model answers a request. The person picks one in Home, or leaves it on Auto, and then the
// task decides: a short question gets the fast model, an ordinary screen step the middle one, and a hard
// one (a proof, a long write-up, a big refactor) the deepest. Pure: no Electron, tested on its own.
//
// Prices are USD per million tokens (input, output), used only to estimate a call that came back with
// token counts but no cost of its own. A call through Claude Code reports its own cost, and that wins.

const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', blurb: 'Fastest and cheapest. Short answers.', price: [1, 5] },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', blurb: 'The all-rounder. Screen steps and tasks.', price: [3, 15] },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', blurb: 'Deepest. Hard problems, slowest and dearest.', price: [15, 75] },
];
const PRICES = Object.fromEntries(MODELS.map((m) => [m.id, m.price]));
// Older ids still in the code or in saved settings.
Object.assign(PRICES, { 'claude-sonnet-5': [3, 15], 'claude-sonnet-4-5': [3, 15], 'claude-haiku-4-5': [1, 5] });

const FAST = 'claude-haiku-5-5', BALANCED = 'claude-sonnet-5-5', DEEP = 'claude-opus-5-5';
const AUTO = 'auto';

const HARD_WORDS = /\b(?:prove|proof|derive|derivation|theorem|integral|differential|algorithm|complexity|refactor|architecture|debug|optimi[sz]e|essay|thesis|research|analy[sz]e|in depth|in-depth|step by step|trade-?offs?|compare and contrast|write (?:me )?(?:a|an|the) [\w\s-]{0,30}(?:essay|report|program|script|function|class|paper|article|story|plan|proposal)|explain why|why does|why is)\b/i;

// 0 (trivial) .. 6 (hard). Length, hard words, and how many things are asked at once.
function complexity(text) {
  const t = String(text || '').trim();
  if (!t) return 0;
  let n = 0;
  if (t.length > 160) n += 1;
  if (t.length > 500) n += 1;
  if (t.length > 1500) n += 1;
  if (HARD_WORDS.test(t)) n += 2;
  const parts = t.split(/[?.;]\s|\band then\b|\bthen\b|\balso\b/i).filter((p) => p.trim().length > 12).length;
  if (parts >= 3) n += 1;
  return Math.min(6, n);
}

function known(id) { return MODELS.some((m) => m.id === id); }
function label(id) { const m = MODELS.find((x) => x.id === id); return m ? m.label : String(id || ''); }

// pref: 'auto' or a model id. feature: what is asking ('answer', 'guide', 'hands', 'solve', 'rewrite', 'page').
// text: the person's own words when known. -> { model, why }
function pick({ pref, feature, text, allowOpus = true, struggling = null } = {}) {
  if (known(pref)) return { model: pref, why: 'your choice' };
  let r = pickAuto({ feature, text });
  // A model that has been failing this kind of request (learn/habits.js outcomes) is skipped: one tier up, never down.
  if (struggling && struggling.has(String(feature || '') + '|' + r.model)) r = { model: r.model === FAST ? BALANCED : DEEP, why: r.why + ', ' + label(r.model) + ' has been missing' };
  // "Never use Opus automatically": Auto stays on the middle model instead. A model picked by hand is never changed.
  if (r.model === DEEP && allowOpus === false) return { model: BALANCED, why: r.why + ', Opus is off' };
  return r;
}
function pickAuto({ feature, text }) {
  const score = complexity(text);
  const f = String(feature || '');
  if (f === 'repair') return { model: FAST, why: 'repair a mis-heard command' };
  // A plain spoken answer with no screen: the fast model unless the question is hard.
  if (f === 'answer' || f === 'rewrite') {
    if (score <= 1) return { model: FAST, why: 'short ' + (f === 'rewrite' ? 'rewrite' : 'question') };
    if (score >= 4) return { model: DEEP, why: 'hard question' };
    return { model: BALANCED, why: 'longer question' };
  }
  // Homework solving is careful work: the middle model, the deepest when the problem looks hard.
  if (f === 'solve') return score >= 3 ? { model: DEEP, why: 'hard problem' } : { model: BALANCED, why: 'problem' };
  // Pointing at a control and acting on the screen need the screenshot read well.
  return { model: BALANCED, why: f ? f + ' step' : 'default' };
}

function priceFor(model) {
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => String(model || '').toLowerCase().startsWith(k));
  return key ? PRICES[key] : null;
}

// Cache reads cost a tenth of input, cache writes 1.25x.
function estimateCost(model, usage) {
  const p = priceFor(model);
  if (!p || !usage) return null;
  const input = Number(usage.input_tokens || 0) + Number(usage.cache_read_input_tokens || 0) * 0.1 + Number(usage.cache_creation_input_tokens || 0) * 1.25;
  return Math.round((input * p[0] + Number(usage.output_tokens || 0) * p[1]) / 1e6 * 1e6) / 1e6;
}

module.exports = { MODELS, AUTO, FAST, BALANCED, DEEP, complexity, pick, known, label, priceFor, estimateCost };
