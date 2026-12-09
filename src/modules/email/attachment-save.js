'use strict';
/**
 * attachment-save.js — "save the attachment to Documents/Lab" (FILE-OPS, 2026-12-09).
 *
 * Pure helpers (no electron): understand the command, resolve the named folder INSIDE the person's home
 * folders only, and write the attachment there. Programs and scripts are never written silently (the caller
 * falls back to the Save dialog, like deliverFile), the file never replaces another file, and on Windows it
 * gets the Mark-of-the-Web like a browser download.
 */

const fs = require('fs');
const path = require('path');

const NAMED = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads', pictures: 'Pictures', music: 'Music', videos: 'Videos' };
const BASES = 'desktop|documents|downloads|pictures|music|videos';
const VERB = /\b(save|put|store|move|copy|download|drop|keep|place)\b/;
const MAX_BYTES = 50 * 1024 * 1024;

const cleanSeg = (s) => String(s || '').trim().replace(/^["'“”]+|["'“”]+$/g, '').replace(/^(?:the|my|a|an)\s+/i, '').replace(/\s+folder$/i, '').replace(/\s+/g, ' ').trim();
const goodSeg = (s) => s && s.length <= 60 && !/[<>:"/\\|?*\u0000-\u001f]/.test(s) && s !== '.' && s !== '..' && !/[. ]$/.test(s);

/** "save that attachment to Documents/Lab" -> { base, sub:[], create, find } | null.  find = look for a folder of
 *  that name on Desktop, Documents and Downloads first (the person said only "the lab folder"). */
function parseCommand(text) {
  const raw = String(text || '').trim();
  const t = raw.replace(/[.!?]+$/g, '').replace(/\b(?:please|for me|thanks|now)\b/gi, '').replace(/\s+/g, ' ').trim();
  if (!/\b(attachments?|attached (?:file|document|pdf))\b/i.test(t) || !VERB.test(t.toLowerCase())) return null;
  if (/\bvault\b/i.test(t)) return null;                                   // "save the attachment to the vault" is the Vault button
  const m = /\battach\w*\b.*?\b(?:to|in|into|inside|under)\s+(.+)$/i.exec(t);
  if (!m) return null;
  let dest = m[1].replace(/\s+(?:slash|forward slash|backslash)\s+/gi, '/').trim();
  // "to the Desktop"/"in the lab folder" may be preceded by "attachment" words we already passed: cut at the last to/in clause
  let create = false;
  if (/\b(?:create|make|new)\b/i.test(dest) || /\b(?:and )?(?:create|make) (?:it|the folder|a folder)\b/i.test(t)) create = true;
  dest = dest.replace(/\b(?:and\s+)?(?:create|make)\s+(?:it|the folder|a folder|one)\b.*$/i, '').replace(/^(?:a\s+)?(?:new\s+)?(?:folder\s+)?(?:called\s+|named\s+)?/i, '').trim();
  let mm, base = null, sub = [], find = false;
  if ((mm = /^(.+?)(?:\s+folder)?\s+(?:on|in|inside|under)\s+(?:the\s+|my\s+)?(desktop|documents|downloads|pictures|music|videos)(?:\s+folder)?$/i.exec(dest))) {
    base = NAMED[mm[2].toLowerCase()]; sub = mm[1].split(/[\\/]+/).map(cleanSeg).filter(Boolean);
  } else {
    const parts = dest.split(/[\\/]+/).map(cleanSeg).filter(Boolean);
    if (!parts.length) return null;
    const first = parts[0].toLowerCase();
    if (NAMED[first]) { base = NAMED[first]; sub = parts.slice(1); }
    else { base = null; sub = parts; find = true; }
  }
  if (!sub.every(goodSeg) || sub.length > 4) return null;
  if (!base && !sub.length) return null;
  return { base, sub, create, find };
}

const norm = (p) => path.resolve(String(p)).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
const under = (b, p) => { const x = norm(b), y = norm(p); return y === x || y.startsWith(x + '\\'); };
function real(p) {
  let cur = path.resolve(p); const rest = [];
  for (let i = 0; i < 64; i++) {
    try { const r = fs.realpathSync.native ? fs.realpathSync.native(cur) : fs.realpathSync(cur); return rest.length ? path.join(r, ...rest.reverse()) : r; }
    catch (_) { const up = path.dirname(cur); if (up === cur) return path.resolve(p); rest.push(path.basename(cur)); cur = up; }
  }
  return path.resolve(p);
}

/** deps: { home, getPath(name) -> folder }. -> { ok, dir, exists, label } | { ok:false, error } */
function resolveFolder(spec, deps) {
  const home = deps.home;
  if (spec.base && !Object.values(NAMED).includes(spec.base)) return { ok: false, error: 'I only save into Desktop, Documents, Downloads and the like.' };
  if (!(spec.sub || []).every(goodSeg) || (spec.sub || []).length > 4) return { ok: false, error: 'That is not a usable folder name.' };
  const baseOf = (b) => { let r = null; try { r = deps.getPath ? deps.getPath(b.toLowerCase()) : null; } catch (_) { /* fall back */ } return r || path.join(home, b); };
  let base = spec.base;
  if (!base && spec.find) {                                               // "the lab folder": an existing one wins
    for (const b of ['Desktop', 'Documents', 'Downloads']) {
      const cand = path.join(baseOf(b), ...spec.sub);
      try { if (fs.statSync(cand).isDirectory()) { base = b; break; } } catch (_) { /* next */ }
    }
    if (!base) base = 'Documents';
  }
  const root = baseOf(base);
  const sub = []; let cur = root;                                          // use the real spelling of folders that exist
  for (const s of spec.sub) { let hit = s; try { hit = fs.readdirSync(cur).find((x) => x.toLowerCase() === s.toLowerCase()) || s; } catch (_) { /* not there yet */ } sub.push(hit); cur = path.join(cur, hit); }
  const dir = path.join(root, ...sub);
  const allowed = [home, root];
  const r = real(dir);
  if (!allowed.some((a) => under(real(a), r)) || ['AppData', '.ssh', '.gnupg', '.aws'].some((s) => under(path.join(home, s), r))) return { ok: false, error: 'I only save into your own folders (Desktop, Documents, Downloads and the like).' };
  let exists = false;
  try { exists = fs.statSync(dir).isDirectory(); } catch (_) { exists = false; }
  if (!exists) { try { if (fs.lstatSync(dir)) return { ok: false, error: 'There is a file with that name where the folder should be.' }; } catch (_) { /* nothing there: fine */ } }
  return { ok: true, dir, exists, label: [base, ...sub].join('\\') };
}

function uniqueName(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 200; i++) {
    const n = i === 0 ? name : `${stem} (${i})${ext}`;
    try { fs.lstatSync(path.join(dir, n)); } catch (_) { return n; }
  }
  return `${stem}-${Date.now()}${ext}`;
}

/** Writes the bytes into dir. -> { ok, path, name } | { ok:false, risky:true } | { ok:false, error } */
function saveToFolder(buf, filename, dir, opts = {}) {
  const vf = opts.vf || require('../vault/vault-files');
  const name = vf.safeName(filename || 'attachment');
  if (vf.RISKY.test(name)) return { ok: false, risky: true, name };
  if (!buf || buf.length > MAX_BYTES) return { ok: false, error: 'That attachment is too large to save from here.' };
  try {
    if (!fs.existsSync(dir)) { if (!opts.create) return { ok: false, error: 'That folder does not exist.' }; fs.mkdirSync(dir, { recursive: true }); }
    const final = uniqueName(dir, name);
    const file = path.join(dir, final);
    fs.writeFileSync(file, buf, { flag: 'wx' });
    if ((opts.platform || process.platform) === 'win32') { try { fs.writeFileSync(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch (_) { /* non-NTFS drive */ } }
    return { ok: true, path: file, name: final, renamed: final !== name };
  } catch (e) { return { ok: false, error: e.message }; }
}

/** Which attachment does "that attachment" mean? A file type or name the person said, else the first. */
function pickAttachment(text, atts) {
  const t = String(text || '').toLowerCase();
  const list = Array.isArray(atts) ? atts : [];
  const byName = list.findIndex((a) => a && a.filename && t.includes(String(a.filename).toLowerCase().replace(/\.[a-z0-9]+$/, '')) && String(a.filename).replace(/\.[a-z0-9]+$/, '').length >= 3);
  if (byName >= 0) return byName;
  const byExt = list.findIndex((a) => a && a.filename && new RegExp('\\b' + (/\.([a-z0-9]+)$/i.exec(a.filename) || [0, '#'])[1].toLowerCase() + '\\b').test(t));
  return byExt >= 0 ? byExt : 0;
}

const enc = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');
function dec(s) {
  try {
    const o = JSON.parse(Buffer.from(String(s || ''), 'base64url').toString('utf8'));
    if (!o || typeof o !== 'object') return null;
    return { base: o.base ? String(o.base) : null, sub: Array.isArray(o.sub) ? o.sub.map(String) : [], create: o.create === true, find: o.find === true };
  } catch (_) { return null; }
}

/** The chat command: shows WHERE it would go and asks for the button press (that press is the confirmation).
 *  deps: { home, getPath, notif (notifications module; default: the real one) } -> { text, data? } */
async function ask(text, deps = {}) {
  const spec = parseCommand(text);
  if (!spec) return { text: 'Tell me where to save it, for example: "save the attachment to Documents/Lab".' };
  const notif = deps.notif || require('./notifications');
  const id = notif.getLastEmail();
  if (!id) {   // EMAIL-FOCUS: no fresh email in view -> ask which (the 3 newest), never guess
    let w = null;
    try { w = require('./email-focus').askWhich((notif.getRecentEmails && notif.getRecentEmails()) || [], 'open', "Which email's attachment do you mean?"); } catch (_) { w = null; }
    return w && w.buttons.length ? { text: `${w.ask}\nThen say again where to save the attachment.`, data: { buttons: w.buttons } }
      : { text: 'Open an email or wait for a new one first, then I know which attachment you mean.' };
  }
  const atts = await notif.loadAttachments(id);
  if (!atts.length) return { text: 'The last email I showed you has no attachment.' };
  const i = pickAttachment(text, atts);
  const r = resolveFolder(spec, { home: deps.home || require('os').homedir(), getPath: deps.getPath });
  if (!r.ok) return { text: r.error };
  const what = atts[i].filename || 'the attachment';
  const more = atts.length > 1 ? `\n(The email has ${atts.length} attachments; this is number ${i + 1}. Say its file type, like "the pdf", to pick another.)` : '';
  if (!r.exists && !spec.create) {
    return { text: `**${r.label}** does not exist yet. Create it and save **${what}** there?\n${r.dir}${more}`,
      data: { buttons: [{ label: 'Create folder and save', action: `email:att:${id}:${i}:save:${enc({ ...spec, create: true })}` }, { label: 'Choose another folder…', action: `email:att:${id}:${i}:pick` }] } };
  }
  return { text: `Save **${what}** to **${r.label}**${r.exists ? '' : ' (the folder will be created)'}?\n${r.dir}${more}`,
    data: { buttons: [{ label: 'Save here', action: `email:att:${id}:${i}:save:${enc(spec)}` }, { label: 'Choose another folder…', action: `email:att:${id}:${i}:pick` }] } };
}

module.exports = { ask, parseCommand, resolveFolder, saveToFolder, pickAttachment, uniqueName, enc, dec, NAMED };
