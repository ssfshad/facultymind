'use strict';
// DASH-TEACH (2026-12-25): what the person taught DASH to do, and what they asked it to learn later.
//
// A how-to is the person's own words for a task DASH could not do: "take attendance" -> "open the DIU
// portal, click Attendance, pick the section, tick everyone, press Save". The next time they ask for the
// same kind of thing, those steps ride along in the prompt and DASH follows them with the actions it has.
// Nothing is replayed blindly: every step still goes through the same approval cards as any other task,
// so a taught task can never do something the person could not have asked for directly.
//
// A wish is an ask DASH could not do and was not taught: kept, in the person's words, on a list they can
// read ("what is on my list") and clear. It is never sent anywhere.
//
// One file on this PC (learn/howtos.json through learn/store.js). Pure: no Electron, no model.
const { trimTo } = require('./store');
const { normGoal } = require('./macros');

const MAX_HOWTOS = 60, MAX_WISHES = 100;
const MIN_GOAL = 4, MAX_GOAL = 160, MIN_STEPS = 8, MAX_STEPS = 1200;
const MATCH_AT = 0.6;              // share of the content words two asks must have in common
// Words that say nothing about which task it is.
const FILLER = new Set(['a', 'an', 'the', 'my', 'your', 'our', 'me', 'i', 'you', 'to', 'for', 'of', 'in', 'on', 'at', 'with', 'and', 'or', 'please', 'can', 'could', 'would', 'will', 'just', 'now', 'it', 'this', 'that', 'some', 'do', 'make', 'get', 'go', 'up', 'out', 'from', 'into', 'is', 'are', 'be']);

function words(text) { return normGoal(text).split(' ').filter((w) => w && !FILLER.has(w)); }
// 0..1: how much of the two asks' content words is shared.
function overlap(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let both = 0; for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}

// What the person said after "Teach me": their steps, or a way out. -> { steps } | { cancel: true } | { error }
const CANCEL_RE = /^(?:(?:ok(?:ay)?|no|nah|hmm+)[,.! ]+)*(?:never ?mind|cancel|forget it|not now|stop|skip(?: it)?|later|no thanks?|nothing)[.!? ]*$/i;
function parseSteps(text) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!t) return { error: 'I did not catch any steps' };
  if (CANCEL_RE.test(t)) return { cancel: true };
  if (t.length < MIN_STEPS) return { error: 'that is too short to be the steps' };
  return { steps: t.slice(0, MAX_STEPS) };
}

// "what is on my list", "what did I ask you to learn": the wish list, read back.
const WISH_LIST_RE = /^(?:(?:hey|ok|okay|so|please|dash)[,\s]+)*(?:what(?:'s| is| are)? (?:on|in) (?:my|the|your) (?:(?:to-?do|wish|teach|learning) ?)?list|(?:show|read|list)(?: me)? (?:my|the|your) (?:(?:to-?do|wish|teach|learning) ?)?list|what (?:did|have) i (?:ask(?:ed)?|want(?:ed)?) you to learn|what (?:can(?:'t| ?not)|could(?:n't| not)) you do(?: yet| for me)?)\s*[.!?]*$/i;
const asksWishList = (text) => WISH_LIST_RE.test(String(text || '').trim());
// "what did I teach you to do", "what tasks have you learned"
const HOWTO_LIST_RE = /^(?:(?:hey|ok|okay|so|please|dash)[,\s]+)*(?:what (?:tasks?|things?) (?:did|have) i (?:teach|taught|show(?:ed|n)?)(?: you)?(?: (?:how )?to do)?|what (?:did|have) i (?:teach|taught|show(?:ed|n)?) you (?:how )?to do|what (?:tasks?|things?) (?:have|did) you learn(?:ed|t)? to do)\s*[.!?]*$/i;
const asksHowtoList = (text) => HOWTO_LIST_RE.test(String(text || '').trim());

function createHowtos({ store, now = () => Date.now(), sensitive = () => false } = {}) {
  const d = () => { const o = store.get(); if (!Array.isArray(o.howtos)) o.howtos = []; if (!Array.isArray(o.wishes)) o.wishes = []; return o; };

  // goal: the ask DASH could not do, in the person's words. steps: how they said to do it.
  function add(goal, steps) {
    const g = String(goal == null ? '' : goal).replace(/\s+/g, ' ').trim();
    const k = normGoal(g);
    if (k.length < MIN_GOAL || g.length > MAX_GOAL || !words(g).length) return { error: 'I could not tell which task that is for' };
    const p = parseSteps(steps);
    if (p.cancel || p.error) return { error: p.error || 'no steps were given' };
    // A password or a card number said while explaining is never kept.
    if (sensitive(p.steps)) return { error: 'those steps hold something private (a password or a number), so I did not keep them' };
    const o = d();
    const i = o.howtos.findIndex((h) => h.k === k);
    const entry = { k, goal: g, steps: p.steps, uses: i >= 0 ? (o.howtos[i].uses || 0) : 0, at: now() };
    if (i >= 0) o.howtos[i] = entry; else o.howtos.push(entry);
    trimTo(o.howtos, MAX_HOWTOS, (x) => (x.uses || 0) * 2 + x.at / 1e13);
    // Taught now: it is no longer something to learn later.
    o.wishes = o.wishes.filter((w) => normGoal(w.text) !== k);
    store.touch();
    return Object.assign({ replaced: i >= 0 }, entry);
  }

  // The how-to for this ask: the same words, else the one that shares most of its content words.
  function find(goal) {
    const k = normGoal(goal);
    if (!k) return null;
    const all = d().howtos;
    const exact = all.find((h) => h.k === k);
    if (exact) return exact;
    let best = null, score = 0;
    for (const h of all) { const s = overlap(goal, h.goal); if (s > score) { best = h; score = s; } }
    // One shared word is a coincidence ("open my mail" / "open my attendance"): two, and most of the ask.
    if (!best || score < MATCH_AT) return null;
    const shared = words(goal).filter((w) => words(best.goal).includes(w)).length;
    return shared >= 2 ? best : null;
  }
  const stepsFor = (goal) => { const h = find(goal); return h ? h.steps : ''; };
  function used(goal) { const h = find(goal); if (!h) return false; h.uses = (h.uses || 0) + 1; h.usedAt = now(); store.touch(); return true; }
  const forget = (id) => { const o = d(), n = o.howtos.length; const k = normGoal(id); o.howtos = o.howtos.filter((h) => h.k !== id && h.k !== k); if (o.howtos.length !== n) { store.touch(); return true; } return false; };
  const clear = () => { const o = d(), n = o.howtos.length; o.howtos = []; store.touch(); return n; };

  // An ask kept for later, once.
  function wish(text) {
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_GOAL);
    const k = normGoal(t);
    if (k.length < MIN_GOAL) return { error: 'there was nothing to keep' };
    if (sensitive(t)) return { error: 'that holds something private, so I did not keep it' };
    const o = d();
    if (o.wishes.some((w) => normGoal(w.text) === k)) return { ok: true, already: true, text: t };
    o.wishes.push({ text: t, at: now() });
    if (o.wishes.length > MAX_WISHES) o.wishes.splice(0, o.wishes.length - MAX_WISHES);
    store.touch();
    return { ok: true, already: false, text: t };
  }
  const forgetWish = (id) => { const o = d(), n = o.wishes.length; const k = normGoal(id); o.wishes = o.wishes.filter((w) => w.text !== id && normGoal(w.text) !== k); if (o.wishes.length !== n) { store.touch(); return true; } return false; };
  const clearWishes = () => { const o = d(), n = o.wishes.length; o.wishes = []; store.touch(); return n; };

  return { add, find, stepsFor, used, forget, clear, list: () => d().howtos.slice(), count: () => d().howtos.length, wish, wishes: () => d().wishes.slice(), forgetWish, clearWishes };
}

module.exports = { createHowtos, parseSteps, asksWishList, asksHowtoList, overlap, words, MATCH_AT, MAX_HOWTOS, MAX_WISHES };
