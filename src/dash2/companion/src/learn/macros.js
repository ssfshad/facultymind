'use strict';
// Saved runs of tasks that Hands finished: the same words next time replay the same steps with no model call
// (idea 6), and after three clean replays the phrase becomes a shortcut of its own (idea 7).
//
// Only steps that mean the same thing every time are kept: open an app or address, search, press keys, type
// short text, and the file actions with explicit paths. Never anything aimed at a spot on the screen (clicks,
// drags, scrolls), never deleting, never a command, never the clipboard. Replays still go through the same
// approval cards as a live run, so a rename or a move is still asked about.
const { trimTo } = require('./store');

const REPLAYABLE = new Set(['open_app', 'open_url', 'web_search', 'open_path', 'reveal_file', 'press', 'type', 'file_mkdir', 'file_copy', 'file_move', 'file_rename']);
const NEEDS_WINDOW = new Set(['press', 'type']);          // these go to whatever is in front: the same app must be
const NO_OPS = new Set(['look', 'wait', 'list_files', 'list_windows']);
const MAX_STEPS = 8;
const MAX_MACROS = 60;
const PROMOTE_AFTER = 3;
const MAX_TYPE_CHARS = 300;

const LEAD = /^(?:(?:hey|ok|okay|so|um|uh|please|dash|can you|could you|would you|will you|just|now|go ahead and)[\s,]+)*/i;
const TAIL = /(?:[\s,]+(?:please|for me|thanks|thank you|now|real quick))*[\s.!?]*$/i;
function normGoal(text) {
  return String(text || '').toLowerCase().replace(/[’]/g, "'").replace(LEAD, '').replace(TAIL, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function stepOk(s) {
  if (!s || !REPLAYABLE.has(s.name)) return false;
  const a = s.args || {};
  if (s.name === 'type') return typeof a.text === 'string' && a.text.length > 0 && a.text.length <= MAX_TYPE_CHARS && !/^\s*$/.test(a.text);
  if (s.name === 'press') return typeof a.keys === 'string' || Array.isArray(a.keys);
  if (s.name === 'open_app') return typeof a.name === 'string' || typeof a.app === 'string';
  if (s.name === 'open_url') return typeof a.url === 'string';
  if (s.name === 'web_search') return typeof a.query === 'string' || typeof a.text === 'string';
  if (s.name === 'file_mkdir' || s.name === 'open_path' || s.name === 'reveal_file') return typeof a.path === 'string' && a.path.length > 1;
  if (s.name === 'file_rename') return typeof a.path === 'string' && typeof a.new_name === 'string' && !a.kind;
  if (s.name === 'file_move' || s.name === 'file_copy') return typeof a.from === 'string' && typeof a.to === 'string' && !a.kind && a.overwrite !== true;
  return false;
}

function createMacros({ store, now = () => Date.now(), sensitive = () => false } = {}) {
  const d = () => { const o = store.get(); if (!Array.isArray(o.macros)) o.macros = []; return o; };
  const find = (goal) => { const k = normGoal(goal); return k ? d().macros.find((m) => m.k === k) || null : null; };

  // ran: [{ name, args, app }] in order. -> { ok } | { ok: false, why }
  function record(goal, rawRan, { clean = true } = {}) {
    const ran = Array.isArray(rawRan) ? rawRan.filter((s) => s && !NO_OPS.has(s.name)) : rawRan;   // looking and waiting change nothing
    const k = normGoal(goal);
    if (!k || k.length < 4 || k.length > 120) return { ok: false, why: 'goal' };
    if (!clean) return { ok: false, why: 'the run had a failed step' };
    if (!Array.isArray(ran) || !ran.length || ran.length > MAX_STEPS) return { ok: false, why: 'steps' };
    if (!ran.every(stepOk)) return { ok: false, why: 'not repeatable' };
    if (ran.some((s) => s.name === 'type' && sensitive(s.args.text))) return { ok: false, why: 'private text' };
    const steps = ran.map((s) => ({ name: s.name, args: JSON.parse(JSON.stringify(s.args || {})), app: NEEDS_WINDOW.has(s.name) ? (s.app || null) : null }));
    const o = d();
    const i = o.macros.findIndex((m) => m.k === k);
    const same = i >= 0 && JSON.stringify(o.macros[i].steps) === JSON.stringify(steps);
    const m = i >= 0 && same ? o.macros[i] : { k, goal: String(goal).trim().slice(0, 120), steps, uses: 0, fails: 0, promoted: false, at: now() };
    m.steps = steps; m.at = now(); m.goal = String(goal).trim().slice(0, 120);
    if (i >= 0) o.macros[i] = m; else o.macros.push(m);
    trimTo(o.macros, MAX_MACROS, (x) => (x.uses || 0) * 2 + (x.promoted ? 5 : 0) + x.at / 1e13);
    store.touch();
    return { ok: true, macro: m };
  }

  // A replay finished cleanly. -> true the first time it becomes a shortcut.
  function replayed(goal) {
    const m = find(goal); if (!m) return false;
    m.uses = (m.uses || 0) + 1; m.fails = 0; m.usedAt = now();
    let promotedNow = false;
    if (!m.promoted && m.uses >= PROMOTE_AFTER) { m.promoted = true; promotedNow = true; }
    store.touch();
    return promotedNow;
  }
  // A replay stopped at a step. Two in a row and it is dropped: the world has changed.
  function replayFailed(goal) {
    const m = find(goal); if (!m) return;
    m.fails = (m.fails || 0) + 1;
    if (m.fails >= 2) { const o = d(); o.macros = o.macros.filter((x) => x !== m); }
    store.touch();
  }

  const forget = (goal) => { const k = normGoal(goal), o = d(), n = o.macros.length; o.macros = o.macros.filter((m) => m.k !== k); if (o.macros.length !== n) { store.touch(); return true; } return false; };
  const clear = () => { const o = d(), n = o.macros.length; o.macros = []; store.touch(); return n; };

  return { find, record, replayed, replayFailed, forget, clear, list: () => d().macros.slice(), count: () => d().macros.length, promoted: (goal) => { const m = find(goal); return Boolean(m && m.promoted); } };
}

module.exports = { createMacros, normGoal, stepOk, REPLAYABLE, NEEDS_WINDOW, PROMOTE_AFTER };
