'use strict';
// How this person's voice comes out of the speech engine. "cross the file explorer" is "close the file
// explorer"; "nord pad" is "notepad". Pairs are learned when the person says "I said close the file
// explorer" right after a miss, or by the calibration session (calibration.js), and applied before any
// routing as plain hash lookups: whole phrase first, then the first one to three words.
//
// Aliases are the same idea for names: "my stuff" is the Documents folder. They are taught in words
// ("when I say my stuff, open Documents" is a taught phrase; this holds the shorter, name-only kind).
const { trimTo } = require('./store');
const MAX_PAIRS = 200;
const MAX_ALIASES = 100;
const MIN_SIMILARITY = 0.45;
// Opposites sound alike ("minimize"/"maximize") but are never a mishearing of each other: learning one as the other
// would turn a correct command into its opposite for good.
const OPPOSITES = [['minimize', 'maximize'], ['minimise', 'maximise'], ['open', 'close'], ['up', 'down'], ['left', 'right'], ['next', 'previous'], ['undo', 'redo'], ['mute', 'unmute'], ['start', 'stop'], ['in', 'out'], ['on', 'off'], ['show', 'hide'], ['increase', 'decrease'], ['enable', 'disable'], ['lock', 'unlock'], ['pause', 'play'], ['save', 'delete'], ['back', 'forward'], ['top', 'bottom'], ['first', 'last'], ['yes', 'no']];
const OPP = new Map(); for (const [a, b] of OPPOSITES) { OPP.set(a + '|' + b, 1); OPP.set(b + '|' + a, 1); }
const wordsOf = (s) => String(s || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);
function isAntonymPair(heard, meant) {
  const a = wordsOf(heard), b = wordsOf(meant);
  const onlyA = a.filter((w) => !b.includes(w)), onlyB = b.filter((w) => !a.includes(w));
  return onlyA.some((x) => onlyB.some((y) => OPP.has(x + '|' + y)));
}   // what was heard must at least sound a little like what was meant

const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

// "I said close the file explorer", "no, I meant close it", "what I said was open brave".
const SAID_RE = /^(?:(?:no|nope|nah|wait|sorry|hey|dash|ok|okay)[,.!\s]+)*(?:that(?:'s| is| was) not what i said[,.\s]+)?(?:i (?:said|meant|mean|was saying)|what i (?:said|meant) was)[:,]?\s+(.+?)[.!?]*$/i;
function parseSaid(text) {
  const m = SAID_RE.exec(String(text || '').trim().replace(/’/g, "'"));
  if (!m) return null;
  const x = m[1].trim();
  return x.length >= 2 && x.length <= 120 ? x : null;
}

function createHeardFixes({ store, now = () => Date.now(), similarity = null, sensitive = () => false } = {}) {
  const d = () => { const o = store.get(); if (!Array.isArray(o.pairs)) o.pairs = []; if (!Array.isArray(o.aliases)) o.aliases = []; return o; };
  let index = null;       // norm(heard) -> pair, rebuilt on change
  const idx = () => { if (index) return index; index = new Map(); for (const p of d().pairs) index.set(p.k, p); return index; };
  const dirty = () => { index = null; store.touch(); };

  // text -> { text, changed, pair }. The whole phrase, then the first 3, 2, 1 words.
  function apply(text) {
    const raw = String(text || '');
    const map = idx();
    if (!map.size) return { text: raw, changed: false };
    const words = raw.trim().split(/\s+/);
    const whole = map.get(norm(raw));
    if (whole) { whole.used = now(); whole.hits = (whole.hits || 0) + 1; store.touch(); return { text: whole.meant, changed: true, pair: whole }; }
    for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
      const key = norm(words.slice(0, n).join(' '));
      const p = key && map.get(key);
      if (p) { p.used = now(); p.hits = (p.hits || 0) + 1; store.touch(); return { text: (p.meant + ' ' + words.slice(n).join(' ')).trim(), changed: true, pair: p }; }
    }
    return { text: raw, changed: false };
  }

  // -> { ok, pair } | { ok: false, why }. force: skip the sounds-alike check (for pairs the person confirmed).
  function learn(heard, meant, { force = false } = {}) {
    const k = norm(heard), m = String(meant || '').trim();
    if (!k || !m || k.length > 80 || m.length > 80) return { ok: false, why: 'too short or too long' };
    if (k === norm(m)) return { ok: false, why: 'the same words' };
    if (sensitive(heard) || sensitive(m)) return { ok: false, why: 'looks private' };
    if (isAntonymPair(heard, m)) return { ok: false, why: 'those are opposites' };
    if (!force && similarity && similarity(k, norm(m)) < MIN_SIMILARITY) return { ok: false, why: 'they sound too different' };
    const o = d();
    let p = o.pairs.find((x) => x.k === k);
    if (p) { p.meant = m; p.n = (p.n || 1) + 1; p.at = now(); }
    else { p = { k, heard: String(heard).trim(), meant: m, n: 1, hits: 0, at: now(), used: 0 }; o.pairs.push(p); }
    trimTo(o.pairs, MAX_PAIRS, (x) => (x.hits || 0) * 3 + (x.n || 0) + Math.max(0, 1 - (now() - (x.used || x.at)) / (90 * 86400000)));
    dirty();
    return { ok: true, pair: p };
  }

  // Starter pairs, added once per name (so a pair the person later forgets does not come back).
  function seedOnce(name, pairs) {
    const o = d(); if (!Array.isArray(o.seeded)) o.seeded = [];
    if (o.seeded.includes(name)) return 0;
    let n = 0; for (const [h, m] of pairs) { if (!o.pairs.some((p) => p.k === norm(h)) && learn(h, m, { force: true }).ok) n++; }
    o.seeded.push(name); store.touch();
    return n;
  }

  // Remove learned pairs by a test on the pair (used once to undo a wrong seed). -> how many went.
  function removeWhere(fn) { const o = d(), n = o.pairs.length; o.pairs = o.pairs.filter((p) => !fn(p)); if (o.pairs.length !== n) dirty(); return n - o.pairs.length; }
  // Run a one-time change once per name, flagged in the same store.
  function onceOnly(name, fn) { const o = d(); if (!Array.isArray(o.seeded)) o.seeded = []; if (o.seeded.includes(name)) return false; fn(); o.seeded.push(name); store.touch(); return true; }

  function addAlias(say, means) {
    const k = norm(say), m = String(means || '').trim();
    if (!k || !m || k.length > 40 || m.length > 80 || sensitive(say) || sensitive(m)) return { ok: false };
    const o = d(); const i = o.aliases.findIndex((a) => a.k === k);
    const a = { k, say: String(say).trim(), means: m, at: now() };
    if (i >= 0) o.aliases[i] = a; else o.aliases.push(a);
    trimTo(o.aliases, MAX_ALIASES, (x) => x.at);
    store.touch();
    return { ok: true, alias: a };
  }
  const aliasFor = (name) => { const k = norm(name); const a = d().aliases.find((x) => x.k === k); return a ? a.means : null; };

  function forget(heard) { const k = norm(heard), o = d(), n = o.pairs.length; o.pairs = o.pairs.filter((p) => p.k !== k); if (o.pairs.length !== n) { dirty(); return true; } return false; }
  function forgetAlias(say) { const k = norm(say), o = d(), n = o.aliases.length; o.aliases = o.aliases.filter((p) => p.k !== k); if (o.aliases.length !== n) { store.touch(); return true; } return false; }
  function clear() { const o = d(); const n = o.pairs.length + o.aliases.length; o.pairs = []; o.aliases = []; dirty(); return n; }
  // Pairs that were never used and are old fade out (called now and then, off the hot path).
  function decay(maxAgeDays = 120) {
    const o = d(), cut = now() - maxAgeDays * 86400000, n = o.pairs.length;
    o.pairs = o.pairs.filter((p) => (p.used || p.at) >= cut || (p.hits || 0) >= 3);
    if (o.pairs.length !== n) dirty();
    return n - o.pairs.length;
  }

  return { apply, learn, seedOnce, removeWhere, onceOnly, addAlias, aliasFor, forget, forgetAlias, clear, decay, list: () => d().pairs.slice(), aliases: () => d().aliases.slice(), count: () => d().pairs.length + d().aliases.length };
}

module.exports = { createHeardFixes, parseSaid, norm, isAntonymPair, MAX_PAIRS };
