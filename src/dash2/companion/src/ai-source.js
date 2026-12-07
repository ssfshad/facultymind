// One place that decides which AI answers: Claude Code, Gemini (free key) or a
// local model (Ollama). Pure Node, no Electron, so it is testable.
//
// The person's choice is saved and stays until that source runs out or is
// unavailable; then the next ready one answers, said once, and the choice
// comes back by itself when the source is back.
//
// Gemini's free tier allows about 20 asks a day (the limit is a setting,
// free-tier numbers change). Every call DASH sends to Gemini is counted, and
// the day rolls over at midnight Pacific, which is when Google resets it.
const fs = require('fs');
const path = require('path');

const SOURCES = ['claude-code', 'gemini', 'local'];
const NAMES = { 'claude-code': 'Claude Code', gemini: 'Gemini', local: 'the local model' };
const DEFAULT_GEMINI_LIMIT = 20;
// A source that failed is left alone this long unless its own reset time is known.
const DOWN_MS = { quota: 60 * 60 * 1000, signedout: 10 * 60 * 1000, unreachable: 2 * 60 * 1000 };

function pacificDay(now) {
  try { return new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); }
  catch (_) { return new Date(now).toISOString().slice(0, 10); }
}
// The next midnight in Pacific time, as a timestamp (for "back tomorrow").
function nextPacificMidnight(now) {
  const day = pacificDay(now);
  let t = now + 60 * 1000;
  while (pacificDay(t) === day && t < now + 26 * 3600 * 1000) t += 60 * 1000;
  return t;
}

function create({ file, now = () => Date.now(), onChange = () => {} } = {}) {
  let state = { choice: null, gemini: { day: '', count: 0, limit: DEFAULT_GEMINI_LIMIT }, down: {}, announced: null };
  try { if (file) state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (_) { /* first run */ }
  state.gemini = { day: '', count: 0, limit: DEFAULT_GEMINI_LIMIT, ...(state.gemini || {}) };
  state.down = state.down || {};
  let ready = { 'claude-code': false, gemini: false, local: false };
  let said = [];

  function save() {
    if (!file) return;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); } catch (_) { /* a counter never breaks an answer */ }
  }
  function rollDay() {
    const d = pacificDay(now());
    if (state.gemini.day !== d) { state.gemini.day = d; state.gemini.count = 0; if (state.down.gemini && state.down.gemini.reason === 'quota') delete state.down.gemini; save(); }
  }
  function geminiUsed() { rollDay(); return state.gemini.count; }
  function geminiLimit() { return state.gemini.limit > 0 ? state.gemini.limit : DEFAULT_GEMINI_LIMIT; }
  function geminiLeft() { return Math.max(0, geminiLimit() - geminiUsed()); }

  // One call went to Gemini. Returns how many are left today.
  function noteGemini() { rollDay(); state.gemini.count += 1; save(); onChange(); return geminiLeft(); }
  function setGeminiLimit(n) { const v = Math.round(Number(n)); if (v >= 1 && v <= 100000) { state.gemini.limit = v; save(); onChange(); } }

  // What is set up right now: { 'claude-code': bool, gemini: bool, local: bool }.
  function setReady(r) { ready = { ...ready, ...r }; }

  function isDown(source) {
    const d = state.down[source];
    if (!d) return false;
    if (d.until && now() >= d.until) { delete state.down[source]; save(); return false; }
    return true;
  }
  function usable(source) {
    if (!ready[source] || isDown(source)) return false;
    if (source === 'gemini' && geminiLeft() <= 0) return false;
    return true;
  }
  // Why a source can't answer, in a word: 'not set up' | 'quota' | 'signedout' | 'unreachable'.
  function why(source) {
    if (!ready[source]) return 'not set up';
    if (source === 'gemini' && geminiLeft() <= 0) return 'quota';
    const d = state.down[source];
    return d ? d.reason : '';
  }

  // The source that answers now. choice = the saved one; falls to the next ready one.
  function active() {
    rollDay();
    const choice = SOURCES.includes(state.choice) ? state.choice : null;
    const order = [];
    if (choice) order.push(choice);
    for (const s of SOURCES) if (!order.includes(s)) order.push(s);
    const pick = order.find(usable) || null;
    return { source: pick, choice, fellBack: !!(choice && pick && pick !== choice), none: !pick };
  }

  function setChoice(source) {
    if (!SOURCES.includes(source)) return false;
    state.choice = source; state.announced = null; delete state.down[source]; save(); onChange(); return true;
  }
  // A call failed in a way that means "this source is out". reason: quota | signedout | unreachable.
  function markDown(source, reason = 'unreachable') {
    if (!SOURCES.includes(source)) return;
    const until = reason === 'quota' && source === 'gemini' ? nextPacificMidnight(now()) : now() + (DOWN_MS[reason] || DOWN_MS.unreachable);
    state.down[source] = { reason, until, at: now() };
    if (reason === 'quota' && source === 'gemini') state.gemini.count = Math.max(state.gemini.count, geminiLimit());
    save(); onChange();
  }
  function markUp(source) { if (state.down[source]) { delete state.down[source]; save(); onChange(); } }

  // The one line to tell the person when the answering source changes: out of
  // Gemini asks, Claude back, and so on. Null when nothing changed since last said.
  function notice() {
    const a = active();
    const key = a.none ? 'none' : (a.fellBack ? a.choice + '>' + a.source : a.source);
    if (state.announced === null) { state.announced = key; save(); return null; }
    if (state.announced === key) return null;
    const before = state.announced;
    state.announced = key; save();
    if (a.none) return 'No AI is available right now. Open DASH settings to set one up.';
    if (a.fellBack) {
      const r = why(a.choice);
      const reason = r === 'quota' ? 'is out for now' : r === 'signedout' ? 'is signed out' : r === 'not set up' ? 'is not set up' : 'is not answering';
      return NAMES[a.choice].replace(/^./, (c) => c.toUpperCase()) + ' ' + reason + ', so ' + NAMES[a.source] + ' is answering. DASH goes back when it is available.';
    }
    if (before.includes('>') || before === 'none') return NAMES[a.source].replace(/^./, (c) => c.toUpperCase()) + ' is back, answering again.';
    return null;
  }

  function status() {
    const a = active();
    return {
      choice: state.choice, active: a.source, fellBack: a.fellBack, none: a.none,
      gemini: { used: geminiUsed(), limit: geminiLimit(), left: geminiLeft() },
      sources: SOURCES.map((s) => ({ id: s, name: NAMES[s], ready: !!ready[s], usable: usable(s), why: usable(s) ? '' : why(s) })),
    };
  }

  return { SOURCES, status, active, setChoice, setReady, markDown, markUp, noteGemini, geminiLeft, geminiUsed, setGeminiLimit, usable, notice, get choice() { return state.choice; } };
}

// Words in a provider failure that mean "out of asks" or "signed out" (as opposed to a one-off hiccup).
function classifyFailure(source, err) {
  const text = String((err && (err.message || err.detail || err.error)) || err || '');
  const status = Number(err && (err.status || err.code));
  if (source === 'gemini') {
    if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit|\b429\b/i.test(text)) return 'quota';
    if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|\b40[13]\b/i.test(text)) return 'signedout';
  }
  if (source === 'claude-code') {
    if (/cli_spend_limit|usage limit|rate limit|quota|limit reached/i.test(text)) return 'quota';
    if (/cli_not_logged_in|not logged in|login|cli_missing|not installed/i.test(text)) return 'signedout';
  }
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|network/i.test(text)) return 'unreachable';
  return null;
}

module.exports = { create, classifyFailure, pacificDay, nextPacificMidnight, SOURCES, NAMES, DEFAULT_GEMINI_LIMIT };
