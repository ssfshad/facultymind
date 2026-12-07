'use strict';
// A short note on how this person works, for the model's prompt (idea 13): their usual apps and folders, their own
// words, and the one or two saved tasks most like the one being asked (so the model copies what worked). Small on
// purpose (about 700 characters): it rides along on every Hands step, so every extra word is paid for each time.
const MAX_CHARS = 720;
const STOP = new Set(['the', 'a', 'an', 'to', 'in', 'on', 'my', 'me', 'and', 'for', 'of', 'it', 'please', 'open', 'is', 'at', 'up']);
const toks = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)));
function overlap(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); }

function describe(step) {
  const a = step.args || {};
  switch (step.name) {
    case 'open_app': return 'open ' + (a.name || a.app);
    case 'open_url': return 'open ' + a.url;
    case 'web_search': return 'search ' + (a.query || a.text);
    case 'type': return 'type "' + String(a.text).slice(0, 40) + '"';
    case 'press': return 'press ' + (Array.isArray(a.keys) ? a.keys.join('+') : a.keys);
    case 'file_move': case 'file_copy': return step.name.slice(5) + ' ' + String(a.from).split(/[\\/]/).pop() + ' to ' + String(a.to).split(/[\\/]/).pop();
    case 'file_rename': return 'rename ' + String(a.path).split(/[\\/]/).pop() + ' to ' + a.new_name;
    case 'file_mkdir': return 'make folder ' + String(a.path).split(/[\\/]/).pop();
    default: return step.name;
  }
}

// deps: { names, heard, macros, habits } (any may be missing). -> '' when there is nothing worth saying.
function build({ names, heard, macros, habits } = {}, goal) {
  const lines = [];
  try {
    const apps = names && names.top ? names.top('app', 4).filter((x) => x.n >= 2).map((x) => x.name) : [];
    if (apps.length) lines.push('Apps they use most: ' + apps.join(', ') + '.');
    const folders = names && names.top ? names.top('folder', 3).filter((x) => x.n >= 2).map((x) => x.name) : [];
    if (folders.length) lines.push('Folders they use: ' + folders.join(', ') + '.');
    const words = [];
    if (heard) {
      for (const a of heard.aliases().slice(0, 3)) words.push('"' + a.say + '" means ' + a.means);
      for (const p of heard.list().filter((x) => (x.hits || 0) >= 2).slice(0, 3)) words.push('says "' + p.heard + '" for "' + p.meant + '"');
    }
    if (words.length) lines.push('Their words: ' + words.join('; ') + '.');
    const usual = habits && habits.usual ? habits.usual() : [];
    if (usual.length) lines.push('Usually asks for, at this time of day: ' + usual.join(', ') + '.');
    if (macros && goal) {
      const g = toks(goal);
      const best = macros.list().map((m) => ({ m, s: overlap(g, toks(m.goal)) })).filter((x) => x.s >= 0.34).sort((a, b) => b.s - a.s).slice(0, 2);
      for (const { m } of best) lines.push('A similar task that worked: "' + m.goal + '" -> ' + m.steps.map(describe).join(', then ') + '.');
    }
  } catch (_) { /* a profile is a courtesy */ }
  if (!lines.length) return '';
  let out = 'How this person works (learned on this PC; use it, do not mention it):\n' + lines.map((l) => '- ' + l).join('\n');
  if (out.length > MAX_CHARS) out = out.slice(0, MAX_CHARS - 1).replace(/\s+\S*$/, '') + '…';
  return out;
}

module.exports = { build, describe, MAX_CHARS };
