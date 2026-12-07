'use strict';
// "No no": DASH heard it wrong and the person said so. Up to three full-sentence guesses at what they meant, built
// from what they said the second time, the command words DASH knows, the apps and folders on this PC, and what they
// have used before. Pure, so it is tested on its own. The person picks one (by voice or button) and DASH remembers.
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const firstWordOf = (s) => norm(s).split(' ')[0] || '';
const restOf = (s) => norm(s).split(' ').slice(1).join(' ');

// first: what was heard the first time. second: the retry, if it came. similarity: (a, b) -> 0..1.
// verbs: command words ('open', 'close'...). phrases: whole commands ('select all', 'show desktop'...).
// apps/names: things on this PC ('Brave', 'Physics Notes'). -> [{ text, score, from }], best first, at most max.
function suggest({ first, second = '', verbs = [], phrases = [], apps = [], names = [], similarity, max = 3 }) {
  const sim = similarity || (() => 0);
  const f = norm(first), s = norm(second);
  if (!f) return [];
  const out = new Map();                                          // norm -> candidate
  const add = (text, score, from) => {
    const k = norm(text);
    if (!k || k === f || k.split(' ').length > 8) return;
    const cur = out.get(k);
    if (!cur || score > cur.score) out.set(k, { text: String(text).trim(), score, from });
  };

  // 1. What they said the second time: the engine may have got it this time.
  if (s && s !== f) add(String(second).trim(), 1.0, 'repeat');

  // 2. The first word swapped for the command verb it sounds like ("cross the file explorer" -> "close the file explorer").
  for (const src of [first, second]) {
    const w = firstWordOf(src);
    if (w.length < 3) continue;
    const rest = restOf(src);
    for (const v of verbs) {
      const sc = sim(w, v);
      if (sc >= 0.4 && w !== v) add(rest ? v + ' ' + rest : v, 0.55 + sc * 0.4, 'verb');
    }
  }

  // 3. A whole known command that sounds like either attempt.
  for (const p of phrases) {
    const sc = Math.max(sim(f, p), s ? sim(s, p) : 0);
    if (sc >= 0.55) add(p, 0.3 + sc * 0.65, 'command');
  }

  // 4. The name at the end swapped for an app or folder that sounds like it ("open breve" -> "open Brave").
  for (const src of [first, second]) {
    const words = norm(src).split(' ');
    if (words.length < 2 || words.length > 5) continue;
    for (const cut of [1, 2]) {
      if (words.length <= cut) continue;
      const head = words.slice(0, words.length - cut).join(' '), tail = words.slice(words.length - cut).join(' ');
      for (const n of apps.concat(names)) {
        const sc = sim(tail, norm(n));
        if (sc >= 0.55 && norm(n) !== tail) add(head + ' ' + n, 0.5 + sc * 0.45, 'name');
      }
    }
  }

  return Array.from(out.values()).sort((a, b) => b.score - a.score || a.text.length - b.text.length).slice(0, max);
}

// "one", "two", "three", "first", "the second one", "number 3", "won"/"to"/"tree" as an engine writes them,
// "none of them". -> 1..3, 0 for none, null when it is not an answer.
function parseChoice(text, count = 3) {
  const t = norm(text);
  if (!t) return null;
  if (/^(?:none|none of them|none of these|neither|nothing|cancel|stop|never ?mind|not any|no)\b/.test(t) && t.split(' ').length <= 4) return 0;
  const m = /^(?:number |option |the |choice |pick |choose |select |i (?:mean|meant) )*(one|won|1|first|1st|two|to|too|2|second|2nd|three|tree|free|3|third|3rd)(?: one| option)?$/.exec(t);
  if (!m) return null;
  const w = m[1];
  const n = /^(?:one|won|1|first|1st)$/.test(w) ? 1 : /^(?:two|to|too|2|second|2nd)$/.test(w) ? 2 : 3;
  return n <= count ? n : null;
}

module.exports = { suggest, parseChoice, norm };
