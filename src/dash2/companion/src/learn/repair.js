'use strict';
// A last, cheap safety net for words the rules did not understand (idea 8). If a short sentence starts with
// something that sounds like a command word but is not one ("cross the file explorer"), the fast model is asked
// once what the person most likely meant. The local rules stay first and instant; this only runs for the few
// sentences that would otherwise fall through to a how-to guide or a plain answer.
//
// A clearly safe meaning (open, close, minimize, search, scroll...) is run at once; anything else is asked back
// ("Did you mean ...?"). What was meant is then learned (heard-fixes.js), so next time it needs no model at all.
const VERBS = ['open', 'close', 'click', 'type', 'search', 'find', 'copy', 'paste', 'move', 'rename', 'select', 'scroll', 'minimize', 'maximize', 'switch', 'play', 'pause', 'mute', 'unmute', 'save', 'delete', 'launch', 'start', 'show', 'go', 'press', 'write', 'send', 'undo', 'redo', 'refresh', 'reload', 'zoom', 'snap'];
const SAFE_VERBS = new Set(['open', 'close', 'minimize', 'maximize', 'switch', 'scroll', 'search', 'find', 'play', 'pause', 'mute', 'unmute', 'launch', 'start', 'show', 'go', 'refresh', 'reload', 'zoom', 'snap']);
const QUESTION_START = /^(?:how|what|why|who|when|where|which|is|are|do|does|did|can|could|would|should|will|tell|explain|describe|summari[sz]e|remind|remember|thanks|thank|hello|hi|hey|yes|no|okay|ok)\b/i;
const MAX_WORDS = 9;
const MIN_VERB_SIM = 0.55;
const MIN_CONFIDENCE = 0.8;

const firstWord = (t) => String(t || '').trim().toLowerCase().replace(/^[^a-z]+/, '').split(/\s+/)[0].replace(/[^a-z]/g, '');

// Cheap and local: is this worth a model call at all? -> { verb } | null. similarity: (a, b) -> 0..1
function gate(text, similarity) {
  const t = String(text || '').trim();
  const n = t.split(/\s+/).filter(Boolean).length;
  if (!t || n < 2 || n > MAX_WORDS || /\?\s*$/.test(t) || QUESTION_START.test(t)) return null;
  const w = firstWord(t);
  if (w.length < 3 || VERBS.includes(w)) return null;                     // a real command word: nothing to repair
  let best = null, bestS = 0;
  for (const v of VERBS) { const s = similarity(w, v); if (s > bestS) { bestS = s; best = v; } }
  return bestS >= MIN_VERB_SIM ? { verb: best, sim: bestS } : null;
}

// ask: async (system, user) -> text (the fast model). -> { meant, safe } | null
async function repair(text, { ask, similarity, names = [], log = () => {} }) {
  const g = gate(text, similarity);
  if (!g) return null;
  const system = 'You fix mis-heard voice commands for a Windows assistant. The speech engine sometimes writes the wrong word for a command verb (for example "cross" for "close", "clothes" for "close", "send" for "sent"). Reply with JSON only: {"meant": "<the corrected command>", "confidence": <0 to 1>}. If the sentence is already a sensible command, a question, or ordinary talk, or you are unsure, reply {"meant": "", "confidence": 0}. Never invent a new request; change as few words as possible.';
  const user = 'Heard: "' + String(text).slice(0, 160) + '"\nCommand verbs: ' + VERBS.join(', ') + '.' + (names.length ? '\nNames on this PC: ' + names.slice(0, 12).join(', ') + '.' : '');
  let out;
  try { out = await ask(system, user); } catch (e) { log('repair failed: ' + e.message); return null; }
  let j = null;
  try { const m = /\{[\s\S]*\}/.exec(String(out || '')); j = m ? JSON.parse(m[0]) : null; } catch (_) { j = null; }
  if (!j || typeof j.meant !== 'string') return null;
  const meant = j.meant.trim().replace(/\s+/g, ' ');
  if (!meant || meant.toLowerCase() === String(text).trim().toLowerCase() || meant.length > 160 || Number(j.confidence) < MIN_CONFIDENCE) return null;
  // It must still be about the same sentence: the rest of the words stay.
  const a = String(text).toLowerCase().split(/\s+/).slice(1).join(' '), b = meant.toLowerCase().split(/\s+/).slice(1).join(' ');
  if (a && b && similarity(a, b) < 0.6) return null;
  return { meant, safe: SAFE_VERBS.has(firstWord(meant)), verb: firstWord(meant) };
}

module.exports = { gate, repair, VERBS, SAFE_VERBS, MIN_CONFIDENCE };
