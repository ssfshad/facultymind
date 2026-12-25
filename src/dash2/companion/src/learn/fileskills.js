'use strict';
// Spoken file work, done with no model: "open the physics notes folder", "rename lab report to final report",
// "copy invoice march to Downloads", "move budget to Documents", "make a folder called taxes", "select the
// budget file". The words are turned into the same file actions Hands uses (companion/src/hands/system.js), so
// every move and rename still shows its approval card and can be undone. Names are found in the on-device index
// (names.js) by sound and by habit. If any name is not found clearly, nothing is guessed: it returns null and the
// words go on to the normal route.
const nodePath = require('path');

const LEAD = /^(?:(?:hey|ok|okay|so|um|uh|please|dash|can you|could you|would you|will you|just|now|go ahead and)[\s,]+)*/i;
const TAIL = /(?:[\s,]+(?:please|for me|thanks|now|real quick))*[\s.!?]*$/i;
const NAMED = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads', pictures: 'Pictures', videos: 'Videos', music: 'Music' };
const WRITE_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.html']);
const NOT_A_FILE = /^(?:all|everything|this|that|it|these|those|text|the text|here|word|line|paragraph|page|tab|window)$/i;

const clean = (s) => String(s || '').replace(/^(?:the|my|a|an)\s+/i, '').replace(/^(?:file|folder|document)\s+/i, '').replace(/\s+(?:file|folder|document)$/i, '').replace(/^["'“]+|["'”]+$/g, '').trim();

// -> { kind, ... } | null. Pure grammar; nothing is looked up here.
function parse(text) {
  const t = String(text || '').trim().replace(LEAD, '').replace(TAIL, '');
  let m;
  if ((m = /^(?:open|go to|show)\s+(?:the\s+)?(.+?)\s+folder$/i.exec(t)) || (m = /^open\s+(?:the\s+)?folder\s+(?:called\s+|named\s+)?(.+)$/i.exec(t))) return { kind: 'open_folder', name: clean(m[1]) };
  if ((m = /^(?:create|make|new|add)\s+(?:a\s+|an\s+)?(?:new\s+)?folder\s+(?:called\s+|named\s+)?(.+?)(?:\s+(?:in|inside|on)\s+(?:the\s+|my\s+)?(.+))?$/i.exec(t))) return { kind: 'mkdir', name: clean(m[1]), where: m[2] ? clean(m[2]) : null };
  if ((m = /^(?:create|make|new|add|write)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:(?:text|txt|empty|blank|plain)\s+)*(?:file|document)?\s*(?:called\s+|named\s+)?([^\s\\/:*?"<>|,]+\.[a-z0-9]{1,5})\b(.*)$/i.exec(t))) {
    let rest = m[2].trim(), text = null, mm;
    if ((mm = /^(.*?)\s*\b(?:with|containing|saying|that says)\s+(?:the\s+)?(?:(?:text|content|contents|words)\s+)?(.+)$/i.exec(rest))) { rest = mm[1].trim(); text = mm[2].trim().replace(/^["'“]+|["'”]+$/g, ''); }
    let where = null;
    if (rest && (mm = /^(?:in|inside|into|on|to|under)\s+(?:the\s+|my\s+)?(.+)$/i.exec(rest))) where = clean(mm[1]); else if (rest) return null;
    return { kind: 'mkfile', name: m[1], where, text };
  }
  if ((m = /^rename\s+(?:the\s+|my\s+)?(?:file\s+|folder\s+)?(.+?)\s+(?:to|as)\s+(.+)$/i.exec(t))) return { kind: 'rename', name: clean(m[1]), to: clean(m[2]) };
  if ((m = /^(copy|move)\s+(?:the\s+|my\s+)?(?:file\s+|folder\s+)?(.+?)\s+(?:to|into|in)\s+(?:the\s+|my\s+)?(.+?)(?:\s+folder)?$/i.exec(t))) return { kind: m[1].toLowerCase(), name: clean(m[2]), to: clean(m[3]) };
  if ((m = /^(?:select|highlight|reveal|locate)\s+(?:the\s+|my\s+)?(?:file\s+)?(.+?)(?:\s+(?:in|in the)\s+(?:file\s+)?(?:explorer|folder))?$/i.exec(t))) return NOT_A_FILE.test(clean(m[1])) ? null : { kind: 'reveal', name: clean(m[1]) };
  if ((m = /^open\s+(?:the\s+|my\s+)?(?:file\s+)?(.+)$/i.exec(t))) return NOT_A_FILE.test(clean(m[1])) ? null : { kind: 'open_file', name: clean(m[1]) };
  return null;
}

// deps: { names, home, folder(key) -> path, isApp(name) -> bool, exists(path) -> bool }
// folder(key): where Windows keeps 'documents', 'desktop', 'downloads'… on THIS PC. It is asked first, because
// <home>\Documents is not that folder once Documents is in OneDrive or on another drive (FOLDER-REDIRECT, seen
// live 2026-12-25: "create a folder called X" was made in C:\Users\<name>\Documents on a PC whose Documents is
// on D:, and DASH said "in Documents. Done.").
// -> { steps: [{ name, args }], say } | null
function plan(text, deps) {
  const p = parse(text);
  if (!p || !p.name) return null;
  const { names, home } = deps;
  const known = (k) => { let at = ''; try { at = typeof deps.folder === 'function' ? deps.folder(k) : ''; } catch (_) { at = ''; } return at ? String(at) : nodePath.join(home, NAMED[k]); };
  const dirNamed = (n) => { const k = String(n).toLowerCase().replace(/\s+folder$/, ''); if (NAMED[k]) return known(k); const f = names.find(n, { kind: 'dir' }); return f ? f.path : null; };
  const fileNamed = (n) => { const f = names.find(n); return f && f.base >= 0.8 ? f : null; };
  const aka = (n) => (deps.alias && deps.alias(n)) || n;
  const base = (s) => nodePath.basename(s);

  switch (p.kind) {
    case 'open_folder': {
      const dir = dirNamed(aka(p.name)); if (!dir) return null;
      return { steps: [{ name: 'open_path', args: { path: dir } }], say: 'Opening ' + base(dir) + '.', folder: dir };
    }
    case 'open_file': {
      if (deps.isApp && deps.isApp(p.name)) return null;            // "open chrome" is an app, not a file
      const f = fileNamed(aka(p.name)); if (!f) return null;
      return { steps: [{ name: 'open_path', args: { path: f.path } }], say: 'Opening ' + f.name + '.' };
    }
    case 'reveal': {
      const f = fileNamed(aka(p.name)); if (!f) return null;
      return { steps: [{ name: 'reveal_file', args: { path: f.path } }], say: 'Showing ' + f.name + '.' };
    }
    case 'mkdir': {
      const where = p.where ? dirNamed(aka(p.where)) : known('documents');
      if (!where || /[\\/:*?"<>|]/.test(p.name) || p.name.length > 80) return null;
      return { steps: [{ name: 'file_mkdir', args: { path: nodePath.join(where, p.name) } }], say: 'Making a folder called ' + p.name + ' in ' + base(where) + '.', folder: nodePath.join(where, p.name) };
    }
    case 'mkfile': {
      if (!WRITE_EXTS.has(nodePath.extname(p.name).toLowerCase()) || p.name.length > 120) return null;
      let where;
      if (!p.where) where = deps.lastFolder || known('documents');
      else if (/^(?:that|this|the same|it|there)(?:\s+one)?$/i.test(p.where)) where = deps.lastFolder;
      else {
        const parts = aka(p.where).split(/[\\/]+/).filter(Boolean);
        const first = parts.length ? dirNamed(parts[0]) : null;
        where = first && parts.slice(1).every((x) => x !== '..' && x !== '.') ? nodePath.join(first, ...parts.slice(1)) : null;
      }
      if (!where) return null;
      return { steps: [{ name: 'file_write', args: { path: nodePath.join(where, p.name), text: p.text || '' } }], say: 'Creating ' + p.name + ' in ' + base(where) + '.', folder: where };
    }
    case 'rename': {
      const f = fileNamed(aka(p.name)) || (names.find(aka(p.name), { kind: 'dir' })); if (!f) return null;
      const ext = nodePath.extname(f.name);
      const nn = nodePath.extname(p.to) ? p.to : p.to + (f.dir ? '' : ext);        // keep the extension when none was said
      return { steps: [{ name: 'file_rename', args: { path: f.path, new_name: nn } }], say: 'Renaming ' + f.name + ' to ' + nn + '.' };
    }
    case 'copy':
    case 'move': {
      const f = fileNamed(aka(p.name)) || names.find(aka(p.name), { kind: 'dir' }); if (!f) return null;
      const dest = dirNamed(aka(p.to)); if (!dest) return null;
      return { steps: [{ name: p.kind === 'copy' ? 'file_copy' : 'file_move', args: { from: f.path, to: dest } }], say: (p.kind === 'copy' ? 'Copying ' : 'Moving ') + f.name + ' to ' + base(dest) + '.' };
    }
    default: return null;
  }
}

module.exports = { parse, plan };
