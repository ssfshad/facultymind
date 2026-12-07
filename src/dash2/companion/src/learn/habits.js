'use strict';
// Two small memories of how the person works, both plain counters (no model, microseconds).
//
// Habits (idea 5): what they ask for, in which app, after what, at what time of day. It answers "what do they
// usually do next here?", which feeds the profile in the prompts and the "what DASH learned" page.
//
// Outcomes (idea 14): how each model has been doing on each kind of request. A model that keeps failing on a
// kind of request (an error, or the person saying "undo that" or "I said ...") is skipped for it, so Auto moves
// up a tier instead of repeating a miss. It only ever moves up; the window forgets old results.
const OUTCOME_WINDOW = 12;
const MIN_SAMPLES = 6;
const FAIL_SHARE = 0.34;

const hourBucket = (h) => (h < 6 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'night');

function createHabits({ store, now = () => Date.now() } = {}) {
  const d = () => { const o = store.get(); if (!o.next) o.next = {}; if (!o.byApp) o.byApp = {}; if (!o.byPart) o.byPart = {}; if (!o.outcomes) o.outcomes = {}; return o; };
  let prev = null;

  // what: a short label for the kind of request ('open_app:chrome', 'hands', 'guide', 'answer'...).
  function note(what, app) {
    const w = String(what || '').slice(0, 40), a = String(app || '').toLowerCase().slice(0, 40);
    if (!w) return;
    const o = d();
    if (prev && now() - prev.at < 10 * 60 * 1000) { const k = prev.what + '>' + w; o.next[k] = (o.next[k] || 0) + 1; }
    if (a) { const m = o.byApp[a] || (o.byApp[a] = {}); m[w] = (m[w] || 0) + 1; }
    const part = hourBucket(new Date(now()).getHours()), m2 = o.byPart[part] || (o.byPart[part] = {});
    m2[w] = (m2[w] || 0) + 1;
    prev = { what: w, at: now() };
    // keep it small: the rare tail goes
    if (Object.keys(o.next).length > 400) for (const k of Object.keys(o.next)) if (o.next[k] < 2) delete o.next[k];
    store.touch();
  }
  const rank = (m) => Object.entries(m || {}).sort((a, b) => b[1] - a[1]);
  // -> [{ what, n }] best first
  function predict({ app, after, part } = {}) {
    const o = d(), score = new Map();
    const add = (m, w) => { const tot = Object.values(m || {}).reduce((x, y) => x + y, 0) || 1; for (const [k, n] of Object.entries(m || {})) score.set(k, (score.get(k) || 0) + w * n / tot); };
    if (after) { const m = {}; for (const [k, n] of Object.entries(o.next)) if (k.startsWith(after + '>')) m[k.slice(after.length + 1)] = n; add(m, 2); }
    if (app) add(o.byApp[String(app).toLowerCase()], 1);
    add(o.byPart[part || hourBucket(new Date(now()).getHours())], 0.5);
    return Array.from(score, ([what, s]) => ({ what, score: Math.round(s * 100) / 100 })).sort((a, b) => b.score - a.score);
  }
  const usual = (part) => rank(d().byPart[part || hourBucket(new Date(now()).getHours())]).filter(([, n]) => n >= 3).slice(0, 3).map(([w]) => w);

  // ---- outcomes ----
  function outcome(feature, model, ok) {
    const k = feature + '|' + model, o = d();
    const arr = o.outcomes[k] || (o.outcomes[k] = []);
    arr.push(ok ? 1 : 0);
    if (arr.length > OUTCOME_WINDOW) arr.shift();
    store.touch();
  }
  // "feature|model" keys that have been failing: Auto should not pick them for that feature.
  function struggling() {
    const bad = new Set();
    for (const [k, arr] of Object.entries(d().outcomes)) {
      if (arr.length >= MIN_SAMPLES && arr.filter((x) => !x).length / arr.length >= FAIL_SHARE) bad.add(k);
    }
    return bad;
  }
  const resetOutcomes = () => { d().outcomes = {}; store.touch(); };

  return { note, predict, usual, outcome, struggling, resetOutcomes, clear: () => { const o = d(); const n = Object.keys(o.next).length; o.next = {}; o.byApp = {}; o.byPart = {}; store.touch(); return n; }, summary: () => ({ next: rank(d().next).slice(0, 8), usualNow: usual() }) };
}

module.exports = { createHabits, hourBucket, OUTCOME_WINDOW, MIN_SAMPLES };
