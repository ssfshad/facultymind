'use strict';

/**
 * json-loose.js — parse the JSON object a language model was asked for, even when the
 * reply wraps it in prose or a code fence ("Sure! Here is the JSON: {...}"). Small local
 * models do this often (BUG-MR1). Strict JSON.parse is tried first; then the first balanced
 * {...} block in the text. Throws a plain Error if no object can be read.
 *
 * @param {string} text  the model's reply
 * @returns {object}
 */
function parseJsonLoose(text) {
  const s = String(text ?? '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(s); } catch (_) { /* fall through */ }

  const start = s.indexOf('{');
  if (start === -1) throw new Error('No JSON object in the reply');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const candidate = s.slice(start, i + 1);
        try { return JSON.parse(candidate); } catch (_) { break; }
      }
    }
  }
  // Last resort: greedy first-{ to last-} (handles a stray brace inside prose after the object)
  const end = s.lastIndexOf('}');
  if (end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch (_) { /* give up below */ }
  }
  throw new Error('Reply did not contain valid JSON');
}

module.exports = { parseJsonLoose };
