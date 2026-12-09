'use strict';
/**
 * pc-ask.js (CHAT-ROUTE) — typed chat phrases that are about the PC, not FacultyMind:
 * "open google.com", "search the web for ai news", "open chrome", "find lab3.pdf on my pc",
 * "move report.pdf to Documents", "create a folder test on desktop".
 * Rules only, no model call. main.js hands these to DASH (Hands / file skills) instead of the chat.
 *   pcAsk(text, { vaultHas }) -> { kind: 'web' | 'pc' } | null
 * A vault word, or a saved vault title (vaultHas(text)), always keeps the ask FacultyMind's.
 */

const WEB_TLD = '(?:com|org|net|edu|io|ai|gov|info|co|app|dev|me|tv|bd|uk|us|xyz)';
const URL_RE = new RegExp('\\b(?:https?://\\S+|www\\.\\S+|[a-z0-9-]+\\.' + WEB_TLD + '(?:/\\S*)?(?=[\\s?!,;]|$))', 'i');
const WEB_APP = /\b(chrome|google chrome|edge|microsoft edge|firefox|browser|youtube|google|facebook|whatsapp|telegram|spotify|notepad|calculator|file explorer|vs ?code|zoom|discord)\b/;
const OPEN_VERB = /^(please\s+|can you\s+|could you\s+|would you\s+|let'?s\s+)*(open|launch|start|run|go to|visit|browse|take me to|navigate to)\b/;
const SEARCH_WEB = /^(please\s+|can you\s+|could you\s+)*(search|look up|find|google|check)\b.*\b(the web|on the web|web for|online|the internet|on google|google for|on youtube|youtube for)\b|^(please\s+|can you\s+|could you\s+)*google\s+\S/;
// Words that make an ask FacultyMind's, whatever else it says.
const FM_WORDS = /\b(vault|e-?mails?|mails?|inbox|portal|schedule|reminders?|clos?|bloom'?s?|shad ?sync|attainment|quiz|lesson|syllabus|marks? sheet|question paper)\b/;
const HOW = /^(how (do|can|to|should)|why|what|who|which|is it possible|should i|explain)\b/;

const FILE_NAME = /(?:^|[\s"'])[\w\-. ]*[\w\-]\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|png|jpe?g|zip|md|mp[34])\b/;
const FOLDER_WORD = /\b(folder|directory|on my (?:pc|computer|laptop)|my (?:pc|computer|laptop)|(?:to|on|in|into|from|my|the)\s+(?:my\s+|the\s+)?(?:desktop|documents|downloads)\b(?!\s+(?:about|on|of|for|related)))/;
const FILE_VERB = /^(please\s+|can you\s+|could you\s+|would you\s+|let'?s\s+)*(find|locate|search for|look for|where is|where's|open|move|copy|rename|create|make|new)\b/;

function norm(text) { return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, ''); }

/** A web ask: a URL or domain to open, a site or browser to open, or a web search. */
function isWebAsk(text) {
  const t = norm(text);
  if (!t || HOW.test(t) || /\b(vault|e-?mails?|inbox)\b/.test(t)) return false;
  if (OPEN_VERB.test(t) && (URL_RE.test(t) || WEB_APP.test(t))) return true;
  return SEARCH_WEB.test(t);
}

function pcAsk(text, { vaultHas } = {}) {
  const t = norm(text);
  if (!t || t.length > 300) return null;
  if (isWebAsk(t)) return { kind: 'web' };
  if (HOW.test(t) || FM_WORDS.test(t)) return null;
  if (!FILE_VERB.test(t)) return null;
  const file = FILE_NAME.test(t);
  const place = FOLDER_WORD.test(t);
  if (!file && !place) return null;
  // "create a note/file ..." is not a PC folder job; a create verb needs a folder or a file name
  if (/^(please\s+|can you\s+)*(create|make|new)\b/.test(t) && !/\bfolder\b/.test(t) && !file) return null;
  // a bare "find ..." needs a file name or "on my pc"
  if (/^(please\s+|can you\s+)*(find|locate|search for|look for|where is|where's)\b/.test(t) && !file && !/\b(on my (pc|computer|laptop)|my (pc|computer|laptop))\b/.test(t)) return null;
  try { if (typeof vaultHas === 'function' && vaultHas(text)) return null; } catch (_) { /* no vault */ }
  return { kind: 'pc' };
}

module.exports = { pcAsk, isWebAsk };
