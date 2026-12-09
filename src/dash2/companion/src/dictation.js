'use strict';
// Dictation: what the person said, turned into what should be typed. Pure text in, text out, so it is
// tested on its own (test/dictation.test.js). The wiring (the Ctrl+Win key, the paste) is in companion/index.js.
//
// Spoken punctuation: "comma", "period", "question mark", "new line", "new paragraph", "open quote"...
// The speech engine often adds its own punctuation too ("Hello, comma."), so a spoken mark swallows any
// punctuation stuck to it. State carries from one segment to the next, so a sentence spoken in pieces
// joins up with the right space and capital.

// [pattern, replacement, swallowBefore, swallowAfter]. 'p' swallows stray punctuation too, 's' only spaces.
const MARKS = [
  ['new\\s+paragraph', '\u0001P', 's', 'p'],
  ['(?:new|next)\\s+line', '\u0001N', 's', 'p'],
  ['question\\s+mark', '? ', 'p', 'p'],
  ['exclamation\\s+(?:mark|point)', '! ', 'p', 'p'],
  ['full\\s+stop', '. ', 'p', 'p'],
  ['period', '. ', 'p', 'p'],
  ['comma', ', ', 'p', 'p'],
  ['semi-?\\s?colon', '; ', 'p', 'p'],
  ['colon', ': ', 'p', 'p'],
  ['ellipsis|dot\\s+dot\\s+dot', '… ', 'p', 'p'],
  ['em\\s+dash', '—', 's', 's'],
  ['hyphen', '-', 's', 's'],
  ['(?:open|left)\\s+(?:paren|parenthesis|bracket)', ' (', 's', 's'],
  ['(?:close|right)\\s+(?:paren|parenthesis|bracket)', ') ', 's', 'p'],
  ['(?:open|begin)\\s+quote', ' \u0001O', 's', 's'],
  ['(?:close|end)\\s+quote|unquote', '\u0001C ', 's', 'p'],
  ['ampersand', '&', 's', 's'],
  ['at\\s+sign', '@', 's', 's'],
  ['forward\\s+slash', '/', 's', 's'],
].map(([src, out, b, a]) => [new RegExp((b === 'p' ? '[\\s,.;:!?]*' : '\\s*') + '\\b(?:' + src + ')\\b' + (a === 'p' ? '[\\s,.;:!?]*' : '\\s*'), 'gi'), out]);

const FILLERS = /\b(?:um+|uh+|uhm+|erm)\b[,.]?\s*/gi;
const STOP_RE = /^\W*(?:stop|end|finish)\s+(?:dictation|dictating|listening|typing)\W*$/i;
const isStop = (text) => STOP_RE.test(String(text || '').trim());

const endsSentence = (tail) => !tail || /[.!?…]["')]*\s*$|\n\s*$/.test(tail);

function freshState() { return { tail: '', inQuote: false }; }

// One segment -> { text, state }. text may be '' (a filler on its own).
function format(raw, state) {
  const st = Object.assign(freshState(), state || {});
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return { text: '', state: st };
  t = t.replace(FILLERS, ' ');
  for (const [re, out] of MARKS) t = t.replace(re, out);
  // quotes and parentheses: open ones hug the next word, close ones hug the last
  const closesFirst = t.startsWith('\u0001C');
  t = t.replace(/\u0001([OC])/g, (m, k) => { st.inQuote = k === 'O'; return k === 'O' ? '\u0002' : '\u0003'; });
  t = t.replace(/\u0001([PN])/g, (m, k) => (k === 'P' ? '\n\n' : '\n'));
  t = t.replace(/[ \t]+([,.;:!?…)\u0003])/g, '$1')
       .replace(/([(\u0002])[ \t]+/g, '$1')
       .replace(/[ \t]*\n[ \t]*/g, '\n')
       .replace(/([,;:!?])(?=[A-Za-z0-9])/g, '$1 ')
       .replace(/\.(?=[A-Z])/g, '. ')
       .replace(/([?!])\./g, '$1')
       .replace(/ {2,}/g, ' ');
  t = t.replace(/\u0002/g, '"').replace(/\u0003/g, '"');
  t = t.replace(/\bi(?=['’])/g, 'I').replace(/\bi\b/g, 'I');
  t = t.replace(/^[ 	]+|[ 	]+$/g, '');
  if (!t) return { text: '', state: st };
  // joined to what came before: a space unless it opens the text, follows a line break or an open
  // bracket or quote, or is itself a closing mark
  const startsWithMark = /^[,.;:!?…)\n—]/.test(t) || closesFirst;
  const tail = st.tail;
  const prevOpens = !tail || /[\s(—]$/.test(tail) || /^\s?"$|[\s(]"$/.test(tail) && st.wasOpenQuote;
  let lead = '';
  if (tail && !startsWithMark && !prevOpens) lead = ' ';
  if (endsSentence(tail)) t = t.replace(/^(["(]*)([a-z])/, (m, p, c) => p + c.toUpperCase());
  t = t.replace(/([.!?…]["')]*\s+|\n)(["(]*)([a-z])/g, (m, a, p, c) => a + p + c.toUpperCase());
  const out = lead + t;
  st.tail = (tail + out).slice(-3);
  st.wasOpenQuote = st.inQuote && /"$/.test(out);
  return { text: out, state: st };
}

// What the dictation asks the typing helper (reflex/hands.ps1, keys.text) for. noRetype: once Ctrl+V has gone in,
// the words are never typed a second time with SendKeys when the field cannot show them back (DICTATION-DUP,
// 2026-12-09: chat boxes and rich editors report a value that does not follow the paste, so every line went in twice).
function typeRequest(text) { return { text: String(text || ''), noRetype: true }; }

module.exports = { format, freshState, isStop, STOP_RE, typeRequest };
