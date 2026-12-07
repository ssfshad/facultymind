'use strict';
// Teaching DASH your own phrases, by voice or typed:
//
//   "when I say morning, open Brave and Gmail"      "teach: bravo means open Brave"
//   "forget morning"                                "what have you learned?"
//
// A taught phrase is a shortcut: when your whole sentence matches it, DASH carries on as if you had said
// the second half instead. That second half goes through the normal routing, so everything it can do
// (open apps, Hands tasks, file moves) still shows its approval cards: a taught phrase can never do
// something you could not have asked for directly. It also fixes mis-hearings ("bravo" -> "open Brave").
const nodeFs = require('fs');
const nodePath = require('path');

const MAX_PHRASES = 50, MIN_SAY = 2, MAX_SAY = 80, MIN_DO = 3, MAX_DO = 240;

// Words that already mean something to DASH (answer a card, stop, undo): never taken over.
const RESERVED = new Set(['stop', 'cancel', 'yes', 'no', 'yeah', 'nope', 'undo', 'next', 'done', 'thanks', 'thank you', 'hello', 'hi', 'hey', 'ok', 'okay', 'never mind', 'nevermind', 'go on', 'continue', 'keep going', 'wait', 'enough']);
const LEAD = new Set(['hey', 'ok', 'okay', 'so', 'um', 'uh', 'please', 'dash', 'just', 'and', 'then', 'well']);

function normalize(text) {
  let t = String(text == null ? '' : text).toLowerCase().replace(/[“”"]/g, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (;;) {
    const words = t.split(' ');
    if (words.length > 1 && LEAD.has(words[0])) { t = words.slice(1).join(' '); continue; }
    if (/^(can|could|would) you /.test(t)) { t = t.replace(/^(can|could|would) you /, ''); continue; }
    break;
  }
  return t.replace(/ (please|dash|now)$/, '').trim();
}

const strip = (s) => String(s || '').replace(/^["'“‘\s]+|["'”’\s.!?,;:]+$/g, '').trim();
// What follows the trigger: drop politeness and glue words so "you should open X" -> "open X".
function cleanDo(s) {
  let t = strip(s);
  for (let i = 0; i < 6; i++) {
    const n = t.replace(/^(?:then|you|dash|should|please|just|can|will|go and|go|do|run|to)\s+(?=\S)/i, '');
    if (n === t) break;
    t = n;
  }
  return strip(t);
}

// "when I say X, do Y" / "teach: X means Y". -> { say, do } or null. Strict on purpose.
function parseTeach(text) {
  let t = String(text || '').trim().replace(/^(?:(?:hey|ok|okay|so|please|dash)[,\s]+)+/i, '');
  let m = /^when(?:ever)? i say\s+(.+?)\s*[,:]\s*(.+)$/i.exec(t)
    || /^(?:if|when|whenever) i say\s+(.+?)\s+(?:then|means|mean|you should|you can|you will|please|do)\s+(.+)$/i.exec(t)
    || /^(?:teach|learn|remember)(?:\s+(?:you|dash))?(?:\s+this)?\s*[:,]?\s+(?:that\s+)?(?:(?:when|if|whenever) i say\s+)?(.+?)\s+(?:means|mean|is|equals|stands for|should mean|should be|should do|to do|then)\s+(.+)$/i.exec(t);
  if (!m) return null;
  const say = strip(m[1]), doText = cleanDo(m[2]);
  const norm = normalize(say);
  if (norm.length < MIN_SAY || norm.length > MAX_SAY || !/[a-z]/.test(norm)) return { error: 'that phrase is too short or too long' };
  if (RESERVED.has(norm)) return { error: 'I already use "' + norm + '" for something else' };
  if (doText.length < MIN_DO || doText.length > MAX_DO) return { error: 'what to do is too short or too long' };
  if (parseTeach(doText) || parseUndo(doText) || normalize(doText) === norm || /^(?:when(?:ever)?|if) i say\b|^(?:teach|learn|remember)\b/i.test(doText)) return { error: 'that would loop' };
  return { say, do: doText, norm };
}

// "forget morning". Whether it is one of ours is decided against the store, so memory commands ("forget my
// brother's number") are never taken over.
function parseForget(text) {
  const t = String(text || '').trim().replace(/^(?:(?:hey|ok|okay|so|please|dash)[,\s]+)+/i, '');
  if (/^(?:forget|unlearn|delete|remove)\s+(?:everything|all)(?:\s+(?:i|that i)\s+(?:taught|told) you|\s+(?:my|the)\s+(?:phrases|shortcuts|commands))\s*[.!?]*$/i.test(t)) return { all: true };
  const m = /^(?:forget|unlearn|delete|remove)\s+(?:(?:the\s+)?(?:phrase|shortcut|command)\s+|what i taught you about\s+)?(.+?)\s*[.!?]*$/i.exec(t);
  return m ? { phrase: strip(m[1]) } : null;
}

const LIST_RE = /^(?:what (?:have|did) (?:you|i) (?:learn(?:ed|t)?|taught you|teach you)|what (?:phrases|commands|shortcuts) (?:did|have) i (?:teach|taught)(?: you)?|(?:list|show) (?:my |the )?(?:taught |learned )?(?:phrases|shortcuts)|what do you know that i taught you)\s*[.!?]*$/i;
const parseList = (text) => LIST_RE.test(String(text || '').trim().replace(/^(?:(?:hey|ok|okay|so|please|dash)[,\s]+)+/i, ''));

// "undo that", "you made a mistake", "that was wrong", "put it back". Whole sentence only: a command like
// "go back" (a browser action) is never read as undo.
const UNDO_RE = new RegExp('^(?:(?:ok(?:ay)?|hey|please|dash|no|wait|oops|uh oh|hmm+|stop)[,.! ]+)*(?:'
  + 'undo(?: (?:that|it|this|the last (?:thing|task|step)|everything|all of that))?'
  + '|revert(?: (?:that|it|the last (?:thing|task)))?'
  + '|put (?:it|that|them|everything) back'
  + '|take (?:it|that) back'
  + '|that (?:was|is) (?:a mistake|wrong|not right|not what i (?:wanted|asked|meant))'
  + '|that (?:wasn\'t|isn\'t) (?:right|what i (?:wanted|asked|meant))'
  + '|that\'s (?:wrong|a mistake|not right|not what i (?:wanted|asked|meant))'
  + '|(?:you|dash) (?:made|did|got) (?:a|that|it) (?:mistake|wrong)'
  + '|i (?:didn\'t|did not) (?:want|ask for) that'
  + ')(?:[,.! ]+(?:please|dash|now))?[.!?]*$', 'i');
function parseUndo(text) {
  return UNDO_RE.test(String(text || '').trim().replace(/’/g, "'"));
}

function createLearned({ file, fs = nodeFs, now = () => Date.now() } = {}) {
  let cache = null;
  function load() {
    if (cache) return cache;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); cache = Array.isArray(j.phrases) ? j.phrases.filter((p) => p && p.norm && p.do) : []; } catch (_) { cache = []; }
    return cache;
  }
  function save() { try { fs.mkdirSync(nodePath.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ phrases: cache }, null, 2)); return true; } catch (_) { return false; } }
  return {
    list: () => load().slice(),
    count: () => load().length,
    add(say, doText) {
      const p = parseTeach('when I say ' + say + ', ' + doText);
      if (!p || p.error) return p || { error: 'that did not make sense' };
      const all = load();
      const i = all.findIndex((x) => x.norm === p.norm);
      const entry = { say: p.say, norm: p.norm, do: p.do, at: new Date(now()).toISOString() };
      if (i >= 0) all[i] = entry; else all.push(entry);
      if (all.length > MAX_PHRASES) all.splice(0, all.length - MAX_PHRASES);
      return save() ? Object.assign({ replaced: i >= 0 }, entry) : { error: 'I could not save that' };
    },
    forget(phrase) { const n = normalize(phrase); const all = load(); const i = all.findIndex((x) => x.norm === n); if (i < 0) return false; all.splice(i, 1); save(); return true; },
    forgetAll() { const n = load().length; cache = []; save(); return n; },
    has: (phrase) => load().some((x) => x.norm === normalize(phrase)),
    // The whole sentence, ignoring "hey dash" and "please", equals a taught phrase. One hop: no chains, no loops.
    match(text) { const n = normalize(text); if (!n) return null; return load().find((x) => x.norm === n) || null; },
  };
}

module.exports = { createLearned, parseTeach, parseForget, parseList, parseUndo, normalize, MAX_PHRASES, RESERVED };
