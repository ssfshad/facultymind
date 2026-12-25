'use strict';
// What Hands can do beyond the screen: files, commands, the clipboard and windows.
//
// One rule runs through all of it: an action is PLANNED once (plan()), and that plan is both what the
// approval card shows and what then runs. The card can never describe one thing while the action does
// another, because the paths, the command line and the window are resolved a single time.
//
// Dependencies are injected so the whole module runs in tests with fakes. Nothing here imports Electron.
const nodePath = require('path');
const nodeFs = require('fs');
const nodeOs = require('os');
const { spawn: nodeSpawn } = require('child_process');

const MAX_LIST = 60;
const MAX_OUT = 6000;          // characters of command output handed back to the model
const MAX_CLIP = 2000;         // characters of clipboard handed back to the model
const MAX_CLIP_WRITE = 100000;
const CMD_DEFAULT_MS = 30000;
const CMD_MAX_MS = 120000;
const NAMED = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const WRITE_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.html']);   // plain text only: never a program or a script
const MAX_WRITE = 200000;      // characters a created file may hold
const BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// ---------------------------------------------------------------------------------------------
// Commands. Three outcomes: blocked (never, even if you say yes), readonly (runs without a card:
// system facts only, nothing that reads your files or sends anything anywhere), ask (a firm card
// with the exact command, answered with the button).
// ---------------------------------------------------------------------------------------------
const BLOCKED = [
  [/\b(format-volume|clear-disk|initialize-disk|remove-partition|diskpart|bcdedit|vssadmin|bitsadmin)\b/i, 'it changes disks or boot settings'],
  [/\bcipher\s+\/w\b|\bformat\s+[a-z]:/i, 'it wipes a disk'],
  [/\b(set-executionpolicy|invoke-expression)\b|(^|[\s;&|(])iex(\s|$)/i, 'it runs downloaded or generated code'],
  [/downloadstring|downloadfile|start-bitstransfer|frombase64string|-encodedcommand|(^|\s)-enc(\s|$)/i, 'it downloads or hides what it runs'],
  [/\b(mshta|regsvr32|rundll32|certutil|wmic)\b/i, 'it is a way to run hidden code'],
  [/\b(schtasks\s+\/create|net\s+user|net\s+localgroup|takeown|icacls)\b/i, 'it changes accounts, permissions or scheduled tasks'],
  [/\breg(\.exe)?\s+(delete|add|import)\b|\bsc(\.exe)?\s+(delete|create|config)\b/i, 'it changes the registry or services'],
];
// A recursive delete aimed at a drive, a system folder or the whole profile.
const DELETE_VERB = /(^|[\s;&|(])(remove-item|ri|rm|del|erase|rd|rmdir)(\s|$)/i;
const RECURSIVE = /(\s-recurse\b|\s-r\b|\s-rf\b|\s\/s\b)/i;
const ROOTISH = /([a-z]:[\\/]?\*?(\s|$|["']))|[\\/]windows\b|program files|programdata|%(systemroot|windir|userprofile|programfiles|appdata|homepath)%|\$env:(systemroot|windir|userprofile|programfiles|appdata|homepath)|(\s|^)~[\\/]?(\s|$)|[\\/]users[\\/]?(\s|$)|\s[\\/]\s*$/i;

// Characters that let one command become several, redirect output, or reach the shell's own features.
const META = /[;&|<>`$(){}\r\n"'^%@]/;
// Read-only system facts. Files are never read here and nothing is sent anywhere (no ping or nslookup:
// a hostname is a way to carry data out).
const READONLY_EXE = new Map([
  ['ipconfig', /^(\/all)?$/i],
  ['hostname', /^$/],
  ['whoami', /^$/],
  ['systeminfo', /^$/],
  ['tasklist', /^$/],
  ['git', /^(status( -s| --short)?|log --oneline( -n \d{1,3})?|branch|remote -v|--version)$/i],
  ['node', /^(-v|--version)$/i],
  ['npm', /^(-v|--version)$/i],
  ['python', /^--version$/i],
  ['py', /^--version$/i],
]);
const READONLY_PS = /^(Get-Date|Get-Volume|Get-PSDrive|Get-NetIPAddress|Get-ComputerInfo|Get-Process( [A-Za-z0-9._*-]{1,40})?)$/i;

function classifyCommand(command) {
  const c = String(command == null ? '' : command).trim();
  if (!c) return { mode: 'blocked', reason: 'there is no command' };
  if (c.length > 2000) return { mode: 'blocked', reason: 'the command is too long' };
  for (const [re, why] of BLOCKED) if (re.test(c)) return { mode: 'blocked', reason: why };
  if (DELETE_VERB.test(c) && RECURSIVE.test(c) && ROOTISH.test(c)) return { mode: 'blocked', reason: 'it deletes a drive, a system folder or your whole profile' };
  if (!META.test(c)) {
    const parts = c.split(/ +/);
    const exe = parts[0].toLowerCase().replace(/\.exe$/, '');
    if (READONLY_EXE.has(exe) && READONLY_EXE.get(exe).test(parts.slice(1).join(' '))) return { mode: 'readonly', exe: parts[0], argv: parts.slice(1) };
    if (READONLY_PS.test(c)) return { mode: 'readonly', powershell: c };
  }
  return { mode: 'ask' };
}

// Text that looks like a secret is never handed to the model from the clipboard.
function looksSensitive(text) {
  const t = String(text || '');
  if (/(?:\d[\s-]?){8,}/.test(t)) return true;                                   // card, account, id numbers
  if (/-----BEGIN [A-Z ]*(PRIVATE KEY|CERTIFICATE)/.test(t)) return true;
  if (/\b(sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{20,}|pat_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{20,}\.)/.test(t)) return true;
  if (/^\S{32,}$/.test(t.trim())) return true;                                    // one long unbroken token
  if (/\b(password|passwd|secret|api[_ -]?key|token)\s*[:=]/i.test(t)) return true;
  return false;
}

function createSystem(o = {}) {
  const fs = o.fs || nodeFs;
  const path = o.path || nodePath;
  const os = o.os || nodeOs;
  const home = o.home || os.homedir();
  const getPath = o.getPath || (() => '');
  const env = o.env || process.env;
  const spawn = o.spawn || nodeSpawn;
  const trash = o.trash || (async () => { throw new Error('the Recycle Bin is not available'); });
  const clipboard = o.clipboard || null;
  const probe = o.probe || null;
  const hands = o.hands || null;
  const say = o.log || (() => {});
  const selfPid = o.selfPid || -1;
  const VK = o.VK || { win: 0x5B, left: 0x25, right: 0x27 };
  const driveKindOverride = o.driveKind || null;

  const norm = (p) => { let r = path.resolve(String(p)); if (r.length > 3 && /[\\/]$/.test(r)) r = r.slice(0, -1); return r; };
  const key = (p) => norm(p).replace(/\//g, '\\').toLowerCase();
  const under = (base, p) => { const b = key(base), k = key(p); return k === b || k.startsWith(b + '\\'); };
  const stripPrefix = (p) => String(p).replace(/^\\\\\?\\(UNC\\)?/i, (m, unc) => (unc ? '\\\\' : ''));

  // The real location of a path that may not exist yet: its nearest existing parent, resolved, plus the rest.
  function real(p) {
    let cur = norm(p); const rest = [];
    for (let i = 0; i < 64; i++) {
      try {
        const r = stripPrefix(fs.realpathSync.native ? fs.realpathSync.native(cur) : fs.realpathSync(cur));
        return rest.length ? path.join(r, ...rest.reverse()) : r;
      } catch (_) {
        const parent = path.dirname(cur);
        if (parent === cur) return norm(p);
        rest.push(path.basename(cur)); cur = parent;
      }
    }
    return norm(p);
  }

  const drive = env.SystemDrive || 'C:';
  const systemRoots = [env.SystemRoot || env.windir || drive + '\\Windows', env.ProgramFiles || drive + '\\Program Files', env['ProgramFiles(x86)'] || drive + '\\Program Files (x86)',
    env.ProgramData || drive + '\\ProgramData', drive + '\\$Recycle.Bin', drive + '\\System Volume Information', drive + '\\Recovery', drive + '\\Boot'];
  const sensitiveRoots = () => [path.join(home, 'AppData'), path.join(home, '.ssh'), path.join(home, '.gnupg'), path.join(home, '.aws'), path.join(home, '.azure'), path.join(home, '.kube'), o.userData || getPath('userData')].filter(Boolean);
  const containers = () => [home, ...NAMED.map((n) => { try { return getPath(n); } catch (_) { return ''; } })].filter(Boolean);
  const isRoot = (p) => /^[a-z]:[\\/]?$/i.test(p) || /^\\\\[^\\]+\\[^\\]+\\?$/.test(p);

  // DASH-GUARD-CANON (2026-12-25): the path being checked is always resolved to where it really is (real()),
  // so every root it is compared with is tried in both spellings: as it was handed over, and as the disk has
  // it. Before, a home folder in another spelling (an 8.3 short name such as C:\Users\LONGNA~1, a junction,
  // a moved profile) matched none of the home rules, and the refusals for app data, other users and the
  // main folders silently stopped firing. A root's real spelling is kept for a few seconds: one plan asks
  // about the same roots several times.
  const ROOT_TTL_MS = 5000;
  const rootCache = new Map();
  function realRoot(base) {
    const hit = rootCache.get(base);
    if (hit && Date.now() - hit.at < ROOT_TTL_MS) return hit.value;
    let value = base;
    try { value = real(base); } catch (_) { value = base; }
    rootCache.set(base, { at: Date.now(), value });
    if (rootCache.size > 200) rootCache.delete(rootCache.keys().next().value);
    return value;
  }
  const underRoot = (base, r) => under(base, r) || under(realRoot(base), r);
  const sameRoot = (base, r) => key(base) === key(r) || key(realRoot(base)) === key(r);
  // The folder that holds every user's profile, in the spelling given and as the disk has it (a profile
  // behind a junction lives under another parent than the one its path names).
  const usersRoots = () => [...new Set([path.dirname(home), path.dirname(realRoot(home))])];
  const underHome = (r) => underRoot(home, r);

  // null = fine, else the reason. write = the path will be changed; container = it is the thing being moved or deleted.
  function denyReason(p, { write, container } = {}) {
    const r = real(p);
    if (isRoot(r)) return 'that is a whole drive';
    for (const s of systemRoots) if (underRoot(s, r)) return 'that is part of Windows or an installed program';
    for (const s of sensitiveRoots()) if (underRoot(s, r)) return 'that holds app data or credentials';
    if (!underHome(r)) for (const u of usersRoots()) if (underRoot(u, r)) return 'that belongs to another user';
    if (write && container) for (const c of containers()) if (sameRoot(c, r)) return 'that is one of your main folders, not something to move or delete';
    return null;
  }

  // "Downloads/report.pdf", "~/x", "C:\\Users\\me\\x", or "#2" from the last file list.
  function resolveArg(arg, ctx) {
    const s = String(arg == null ? '' : arg).trim().replace(/^["']+|["']+$/g, '');
    if (!s) return { error: 'no path was given' };
    let m = /^#(\d{1,3})$/.exec(s);
    if (m) { const hit = ctx && Array.isArray(ctx.files) ? ctx.files[Number(m[1]) - 1] : null; return hit && hit.path ? { path: norm(hit.path) } : { error: 'there is no item ' + s + ' in the last file list' }; }
    if (/\u0000/.test(s)) return { error: 'that is not a valid path' };
    m = /^(?:~|home)(?:[\\/](.*))?$/i.exec(s);
    if (m) return { path: norm(path.join(home, m[1] || '')) };
    m = new RegExp('^(' + NAMED.join('|') + ')(?:[\\\\/](.*))?$', 'i').exec(s);
    if (m) { const base = getPath(m[1].toLowerCase()); if (!base) return { error: 'could not find your ' + m[1] + ' folder' }; return { path: norm(path.join(base, m[2] || '')) }; }
    if (/^[a-z]:[\\/]/i.test(s) || /^\\\\[^\\?]/.test(s)) return { path: norm(s) };
    return { error: 'give the full path, or start with Desktop, Documents, Downloads, ~ or #number from the last file list' };
  }

  const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
  // After a file action: look at the disk and say so if it did not land, so a step never reports a success that
  // is not there (a synced or locked folder, antivirus, a path that changed). The report goes back to the model.
  const isDirOnDisk = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };
  const sizeOf = (p) => { try { return fs.statSync(p).size; } catch (_) { return -1; } };
  const notThere = (what, p) => ({ ok: false, report: 'I ' + what + ', but I cannot see ' + nameOf(p) + ' on the disk afterwards, so it did not work. Check the path.', noLook: true, verified: false });
  const statOf = (p) => { try { return fs.lstatSync(p); } catch (_) { return null; } };
  const isDirPath = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };

  // The Recycle Bin only exists on fixed drives; elsewhere a "trash" could be a permanent delete.
  const kinds = new Map();
  async function driveKind(p) {
    const r = real(p);
    if (/^\\\\/.test(r)) return 'Network';
    const letter = (/^([a-z]):/i.exec(r) || [])[1];
    if (!letter) return 'Unknown';
    const k = letter.toUpperCase();
    if (kinds.has(k)) return kinds.get(k);
    let kind;
    if (driveKindOverride) kind = await driveKindOverride(k);
    else { const out = await runProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[IO.DriveInfo]::new('" + k + "').DriveType"], { timeoutMs: 8000 }); kind = (out.out || '').trim() || 'Unknown'; }
    kinds.set(k, kind);
    return kind;
  }
  async function canTrash(p) { return (await driveKind(p)) === 'Fixed'; }

  // A process with no stdin, a timeout that kills the whole tree, and output capped so it cannot flood memory.
  function runProc(file, args, { cwd, timeoutMs = CMD_DEFAULT_MS } = {}) {
    return new Promise((resolve) => {
      let out = '', done = false, timedOut = false, child;
      const finish = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, timedOut }); };
      try { child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { resolve({ code: -1, out: 'could not start: ' + e.message, timedOut: false }); return; }
      const add = (d) => { if (out.length < 1 << 20) out += d.toString('utf8'); };
      if (child.stdout) child.stdout.on('data', add);
      if (child.stderr) child.stderr.on('data', add);
      const timer = setTimeout(() => {
        timedOut = true;
        try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (_) { /* best effort */ }
        try { child.kill(); } catch (_) { /* already gone */ }
        setTimeout(() => finish(-1), 800);
      }, Math.max(1000, timeoutMs));
      child.on('error', (e) => { out += 'could not run: ' + e.message; finish(-1); });
      child.on('close', (code) => finish(code));
    });
  }

  // ------------------------------------------------------------------------------------ planning
  async function planFile(name, a, ctx) {
    const bad = (error) => ({ kind: name, error });
    if (name === 'list_files') {
      const r = resolveArg(a.path || a.folder || '~', ctx); if (r.error) return bad(r.error);
      const why = denyReason(r.path, {}); if (why) return bad(why);
      if (!isDirPath(r.path)) return bad('that is not a folder');
      return { kind: name, dir: real(r.path) };
    }
    if (name === 'file_mkdir') {
      const r = resolveArg(a.path, ctx); if (r.error) return bad(r.error);
      const why = denyReason(r.path, { write: true }); if (why) return bad(why);
      return { kind: name, dir: norm(r.path), already: isDirPath(r.path) };
    }
    if (name === 'file_write') {
      const r = resolveArg(a.path, ctx); if (r.error) return bad(r.error);
      const why = denyReason(r.path, { write: true, container: true }); if (why) return bad(why);
      const nn = path.basename(r.path);
      if (!nn || nn === '.' || nn === '..' || nn.length > 200 || BAD_NAME_CHARS.test(nn) || RESERVED_NAMES.test(nn) || /[. ]$/.test(nn)) return bad('that is not a valid file name');
      const ext = path.extname(nn).toLowerCase();
      if (!WRITE_EXTS.has(ext)) return bad('I only create plain text files (' + [...WRITE_EXTS].join(' ') + '), not ' + (ext || 'a file with no type'));
      const text = String(a.text == null ? '' : a.text);
      if (text.length > MAX_WRITE) return bad('that is too much text for a new file (over ' + MAX_WRITE + ' characters)');
      const parent = path.dirname(norm(r.path));
      if (!isDirPath(parent)) return bad('the folder ' + path.basename(parent) + ' does not exist; make it first');
      const to = path.join(real(parent), nn);
      const st = statOf(to);
      if (st && !st.isFile()) return bad('"' + nn + '" is a folder or something other than a file');
      const replace = a.replace === true || a.overwrite === true;
      if (st && !replace) return bad('"' + nn + '" already exists there; say replace to overwrite it (the old one goes to the Recycle Bin)');
      if (st && !(await canTrash(to))) return bad('the existing one cannot go to the Recycle Bin on that drive, so I will not replace it');
      return { kind: name, to, text, chars: text.length, replace: Boolean(st && replace) };
    }
    if (name === 'file_delete') {
      const r = resolveArg(a.path, ctx); if (r.error) return bad(r.error);
      const why = denyReason(r.path, { write: true, container: true }); if (why) return bad(why);
      const st = statOf(r.path); if (!st) return bad('that does not exist');
      if (!(await canTrash(r.path))) return bad('the Recycle Bin is not available on that drive, so I will not delete it');
      return { kind: name, path: real(r.path), isDir: st.isDirectory() };
    }
    if (name === 'file_rename') {
      const r = resolveArg(a.path, ctx); if (r.error) return bad(r.error);
      const why = denyReason(r.path, { write: true, container: true }); if (why) return bad(why);
      const st = statOf(r.path); if (!st) return bad('that does not exist');
      const nn = String(a.new_name == null ? '' : a.new_name).trim();
      if (!nn || nn === '.' || nn === '..' || nn.length > 200 || BAD_NAME_CHARS.test(nn) || RESERVED_NAMES.test(nn) || /[. ]$/.test(nn)) return bad('that is not a valid new name');
      // Both ends in the disk's own spelling (DASH-GUARD-CANON): compared with the path as it was given, a
      // case-only rename under a home folder in another spelling read as "already there".
      const from = real(r.path);
      const to = path.join(path.dirname(from), nn);
      if (norm(to) === norm(from)) return bad('that is already its name');
      const caseOnly = key(to) === key(from);
      if (exists(to) && !caseOnly) return bad('something called "' + nn + '" is already there');
      return { kind: name, from, to, isDir: st.isDirectory() };
    }
    // Every file of one type in a folder, under ONE card: {from: folder, to: existing folder, kind: 'pdf'}.
    // Never replaces anything (a name already there is skipped), never touches sub-folders.
    if ((name === 'file_move' || name === 'file_copy') && a.kind) {
      const f = resolveArg(a.from, ctx); if (f.error) return bad(f.error);
      const t = resolveArg(a.to, ctx); if (t.error) return bad(t.error);
      let why = denyReason(f.path, {}); if (why) return bad(why);
      if (!isDirPath(f.path)) return bad('with a file type, the source must be a folder');
      if (!isDirPath(t.path)) return bad('the destination folder does not exist yet; make it first');
      why = denyReason(t.path, { write: true }); if (why) return bad(why);
      const exts = String(a.kind).toLowerCase().split(/[,\s]+/).map((x) => x.replace(/^(\*\.|\.)/, '')).filter((x) => /^[a-z0-9]{1,8}$/.test(x));
      if (!exts.length) return bad('that is not a file type');
      const src = real(f.path), dst = real(t.path);
      if (key(src) === key(dst)) return bad('the source and the destination are the same folder');
      const items = [], skipped = [];
      for (const n of fs.readdirSync(src)) {
        const full = path.join(src, n); const st = statOf(full);
        if (!st || !st.isFile() || !exts.includes(path.extname(n).slice(1).toLowerCase())) continue;
        const to = path.join(dst, n);
        if (exists(to)) { skipped.push(n); continue; }
        items.push({ from: full, to });
        if (items.length >= 200) break;
      }
      if (!items.length) return bad(skipped.length ? 'every ' + exts.join('/') + ' file there already exists in the destination' : 'there are no ' + exts.join('/') + ' files in ' + path.basename(src));
      return { kind: name, batch: true, fromDir: src, toDir: dst, exts, items, skipped, count: items.length };
    }
    if (name === 'file_move' || name === 'file_copy') {
      const mv = name === 'file_move';
      const f = resolveArg(a.from, ctx); if (f.error) return bad(f.error);
      const t = resolveArg(a.to, ctx); if (t.error) return bad(t.error);
      let why = denyReason(f.path, mv ? { write: true, container: true } : {}); if (why) return bad(why);
      const st = statOf(f.path); if (!st) return bad('the source does not exist');
      const to = isDirPath(t.path) ? path.join(real(t.path), path.basename(f.path)) : norm(t.path);
      why = denyReason(to, { write: true }); if (why) return bad(why);
      if (key(real(to)) === key(real(f.path))) return bad('it is already there');
      if (st.isDirectory() && under(real(f.path), real(to))) return bad('a folder cannot go inside itself');
      if (!isDirPath(path.dirname(to))) return bad('the destination folder does not exist');
      const overwrite = a.overwrite === true;
      const there = exists(to);
      if (there && !overwrite) return bad('"' + path.basename(to) + '" already exists there; say overwrite to replace it (the old one goes to the Recycle Bin)');
      if (there && !(await canTrash(to))) return bad('the existing one cannot go to the Recycle Bin on that drive, so I will not replace it');
      return { kind: name, from: real(f.path), to, isDir: st.isDirectory(), overwrite: Boolean(there && overwrite) };
    }
    return bad('unknown file action');
  }

  function planCommand(a) {
    const command = String(a.command == null ? '' : a.command).trim();
    const c = classifyCommand(command);
    if (c.mode === 'blocked') return { kind: 'run_command', command, error: 'I will not run that: ' + c.reason };
    let cwd = home;
    if (a.cwd) { const r = resolveArg(a.cwd, {}); if (r.error) return { kind: 'run_command', command, error: r.error }; const why = denyReason(r.path, {}); if (why) return { kind: 'run_command', command, error: why }; if (!isDirPath(r.path)) return { kind: 'run_command', command, error: 'that folder does not exist' }; cwd = real(r.path); }
    const timeoutMs = Math.max(1000, Math.min(CMD_MAX_MS, (Number(a.timeout_s) || CMD_DEFAULT_MS / 1000) * 1000));
    return Object.assign({ kind: 'run_command', command, cwd, timeoutMs }, c);
  }

  async function listWindows() {
    if (!probe) return [];
    const r = await probe.request('win.list', { ignorePid: selfPid > 0 ? selfPid : undefined, includeMinimized: true }, 3000);
    return (r && r.windows ? r.windows : []).filter((w) => w && w.title);
  }
  const WINDOW_OPS = new Set(['minimize', 'maximize', 'restore', 'close', 'snap_left', 'snap_right', 'focus']);
  async function planWindow(a, ctx) {
    const op = String(a.op || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (!WINDOW_OPS.has(op)) return { kind: 'window', error: 'unknown window action "' + clip(a.op, 20) + '"; use minimize, maximize, restore, close, snap_left, snap_right or focus' };
    let target = null;
    if (a.title) {
      const q = String(a.title).toLowerCase();
      const all = await listWindows();
      target = all.find((w) => String(w.title).toLowerCase().includes(q)) || all.find((w) => String(w.process || '').toLowerCase().includes(q)) || null;
      if (!target) return { kind: 'window', op, error: 'no open window matches "' + clip(a.title, 40) + '"' };
    } else if (ctx && ctx.fg && ctx.fg.hwnd) target = ctx.fg;
    if (!target || !target.hwnd) return { kind: 'window', op, error: 'there is no window to do that to' };
    if (/^(program manager|)$/i.test(String(target.title || '').trim())) return { kind: 'window', op, error: 'that is the desktop, not a window' };
    return { kind: 'window', op, hwnd: target.hwnd, title: String(target.title || ''), process: String(target.process || '') };
  }

  async function plan(action, ctx) {
    const name = String(action && action.name || '');
    const a = (action && action.args) || {};
    try {
      if (/^(list_files|file_mkdir|file_write|file_delete|file_rename|file_move|file_copy)$/.test(name)) return await planFile(name, a, ctx);
      if (name === 'run_command') return planCommand(a);
      if (name === 'clipboard_read') return { kind: name };
      if (name === 'clipboard_write') return { kind: name };
      if (name === 'window') return await planWindow(a, ctx);
      if (name === 'list_windows') return { kind: name };
    } catch (e) { return { kind: name, error: 'could not check that: ' + clip(e.message, 100) }; }
    return null;
  }

  // The plan the agent approved, or a fresh one when called without an agent.
  async function planned(name, args, ctx) { const p = ctx && ctx.plan && ctx.plan.kind === name ? ctx.plan : await plan({ name, args }, ctx); return p; }
  const refuse = (p) => ({ ok: false, report: p.error, noLook: true });
  const fail = (what, e) => ({ ok: false, report: what + ' failed: ' + clip(e && e.message || e, 120), noLook: true });
  const nameOf = (p) => path.basename(p);

  // ------------------------------------------------------------------------------------- undo
  // Every change that can be reversed exactly leaves a way back, grouped by the task (run) that made it. "Undo that"
  // reverses the latest task, newest change first. Things that cannot be reversed (typing, clicks, a command, a
  // closed window) are noted too, so DASH says honestly what it could not undo. Memory only: it is gone at restart.
  const journal = [];
  const MAX_JOURNAL = 200;
  const runOf = (ctx) => (ctx && ctx.runId != null ? ctx.runId : 0);
  const note = (ctx, label, undoFn) => { journal.push({ run: runOf(ctx), label, undo: undoFn || null }); if (journal.length > MAX_JOURNAL) journal.splice(0, journal.length - MAX_JOURNAL); };
  const okU = (report) => ({ ok: true, report });
  const skipU = (report) => ({ ok: false, report });
  // A file back from the Recycle Bin, found by where it was and what it was called.
  const restoreFromBin = o.restore || (async (orig) => {
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
    const script = [
      '$orig = ' + q(orig),
      '$dir = Split-Path $orig -Parent; $name = Split-Path $orig -Leaf',
      '$sh = New-Object -ComObject Shell.Application; $bin = $sh.Namespace(10)',
      '$hits = @($bin.Items() | Where-Object { $bin.GetDetailsOf($_, 1) -eq $dir -and ($_.Name -eq $name -or ($_.Name + [IO.Path]::GetExtension($_.Path)) -eq $name) })',
      "if ($hits.Count -eq 0) { 'NOTFOUND' } else { $it = $hits | Sort-Object { $_.ExtendedProperty('System.Recycle.DateDeleted') } -Descending | Select-Object -First 1; $it.InvokeVerb('undelete'); Start-Sleep -Milliseconds 600; if (Test-Path -LiteralPath $orig) { 'OK' } else { 'FAILED' } }",
    ].join('\n');
    const r = await runProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeoutMs: 20000 });
    return /\bOK\b/.test(r.out || '');
  });
  // Move the copy aside under a unique name before trashing it, so the Bin never holds two files of the same name and a
  // restore cannot bring back the wrong one.
  async function trashAside(p) { const tmp = p + '.dash-undo-' + Date.now(); fs.renameSync(p, tmp); await trash(tmp); }

  async function undo() {
    if (!journal.length) return { ok: false, done: [], skipped: [], cannot: [], report: 'There is nothing I can undo yet.' };
    const run = journal[journal.length - 1].run;
    const entries = [];
    while (journal.length && journal[journal.length - 1].run === run) entries.push(journal.pop());   // newest first
    const done = [], skipped = [], cannot = [];
    for (const e of entries) {
      if (!e.undo) { cannot.push(e.label); continue; }
      try { const r = await e.undo(); (r && r.ok ? done : skipped).push((r && r.report) || e.label); }
      catch (err) { skipped.push(e.label + ' (' + clip(err && err.message, 60) + ')'); }
    }
    const group = (labels) => { const c = new Map(); for (const l of labels) c.set(l, (c.get(l) || 0) + 1); return [...c].map(([l, n]) => (n > 1 ? n + ' x ' : '') + l).join(', '); };
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    let report = done.length ? (done.length === 1 ? cap(done[0]) : 'Undid ' + done.length + ' things: ' + done.slice(0, 3).join('; ') + (done.length > 3 ? '; and more' : '')) : 'I could not undo anything from that';
    if (skipped.length) report += '. Left alone: ' + skipped.slice(0, 2).join('; ');
    if (cannot.length) report += '. I cannot undo: ' + group(cannot);
    return { ok: done.length > 0, done, skipped, cannot, report: report + '.' };
  }
  // A step that has no way back (a click, typing, opening an app): noted so undo can say so.
  const NOTE_LABELS = { click: 'a click', type: 'typing', press: 'a key press', drag: 'a drag', open_app: 'opening an app', open_url: 'opening a page', web_search: 'a web search', open_file: 'opening a file' };
  function noteDone(runId, name) { if (NOTE_LABELS[name]) note({ runId }, NOTE_LABELS[name], null); }

  // ----------------------------------------------------------------------------------- executing
  async function runBatch(move, p, ctx) {
    let done = 0, failed = 0, left = 0;
    const made = [];                        // what was really moved or copied, so undo reverses exactly that
    for (const it of p.items) {
      try {
        if (exists(it.to)) { left++; continue; }
        let crossed = false;
        if (move) {
          try { fs.renameSync(it.from, it.to); }
          catch (e) { if (e.code !== 'EXDEV') throw e; fs.copyFileSync(it.from, it.to, fs.constants.COPYFILE_EXCL); if (await canTrash(it.from)) { await trash(it.from); crossed = true; } else left++; }
        } else fs.copyFileSync(it.from, it.to, fs.constants.COPYFILE_EXCL);
        made.push({ from: it.from, to: it.to, crossed });
        done++;
      } catch (_) { failed++; }
    }
    if (made.length) {
      note(ctx, (move ? 'moving' : 'copying') + ' ' + made.length + ' files', async () => {
        let back = 0, kept = 0;
        for (const m of made) {
          try {
            if (!exists(m.to)) { kept++; continue; }
            if (!move) { if (await canTrash(m.to)) { await trashAside(m.to); back++; } else kept++; continue; }
            if (m.crossed) { await trashAside(m.to); if (await restoreFromBin(m.from)) back++; else kept++; continue; }
            if (exists(m.from)) { kept++; continue; }
            fs.renameSync(m.to, m.from); back++;
          } catch (_) { kept++; }
        }
        const label = (move ? 'moved ' : 'removed the copies of ') + back + ' file' + (back === 1 ? '' : 's') + (move ? ' back to ' + path.basename(p.fromDir) : '');
        return back > 0 ? okU(label + (kept ? ' (' + kept + ' left as they were)' : '')) : skipU('could not put those ' + made.length + ' files back');
      });
    }
    const word = move ? 'moved' : 'copied';
    return { ok: done > 0, report: word + ' ' + done + ' ' + p.exts.join('/') + ' file' + (done === 1 ? '' : 's') + ' from ' + path.basename(p.fromDir) + ' to ' + p.toDir + (p.skipped.length ? '; left ' + p.skipped.length + ' that already existed there' : '') + (failed ? '; ' + failed + ' failed' : '') + (left ? '; ' + left + ' left in place' : ''), noLook: true };
  }

  const actions = {
    async list_files(args, ctx) {
      const p = await planned('list_files', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      let names; try { names = fs.readdirSync(p.dir); } catch (e) { return fail('listing', e); }
      const rows = [];
      for (const n of names.slice(0, 400)) { const full = path.join(p.dir, n); const st = statOf(full); if (st) rows.push({ name: n, path: full, folder: path.basename(p.dir), dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs, when: new Date(st.mtimeMs).toISOString().slice(0, 10) }); }
      rows.sort((x, y) => (y.dir - x.dir) || (y.mtime - x.mtime));
      const shown = rows.slice(0, MAX_LIST);
      ctx.files = shown;   // so "#3" and open_file work on this list, same as after find_files
      const line = shown.map((r, i) => (i + 1) + '. ' + (r.dir ? '[folder] ' : '') + r.name + (r.dir ? '' : ' (' + Math.max(1, Math.round(r.size / 1024)) + ' KB, ' + r.when + ')')).join('; ');
      return { ok: true, report: shown.length ? 'in ' + p.dir + ' (' + rows.length + ' items' + (rows.length > shown.length ? ', first ' + shown.length : '') + '): ' + line : p.dir + ' is empty', noLook: true };
    },

    async file_mkdir(args, ctx) {
      const p = await planned('file_mkdir', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (p.already) return { ok: true, report: nameOf(p.dir) + ' already exists', noLook: true };
      try { fs.mkdirSync(p.dir, { recursive: true }); } catch (e) { return fail('creating the folder', e); }
      if (!isDirOnDisk(p.dir)) return notThere('made the folder', p.dir);
      note(ctx, 'creating a folder', async () => {
        try { fs.rmdirSync(p.dir); return okU('removed the empty folder ' + nameOf(p.dir)); }                        // only if still empty
        catch (_) { return skipU(nameOf(p.dir) + ' has things in it now, so I left it'); }
      });
      return { ok: true, report: 'created the folder ' + p.dir, noLook: true };
    },

    async file_write(args, ctx) {
      const p = await planned('file_write', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      try {
        if (p.replace) await trash(p.to);
        else if (exists(p.to)) return { ok: false, report: nameOf(p.to) + ' appeared there since I checked; nothing written', noLook: true };
        fs.writeFileSync(p.to, p.text, { encoding: 'utf8', flag: 'wx' });
      } catch (e) { return fail('creating the file', e); }
      if (!exists(p.to)) return notThere('created the file', p.to);
      const mine = sizeOf(p.to);
      note(ctx, 'creating a file', async () => {
        if (!exists(p.to)) return skipU(nameOf(p.to) + ' is already gone');
        if (sizeOf(p.to) !== mine) return skipU(nameOf(p.to) + ' has been changed since I made it, so I left it');
        if (!(await canTrash(p.to))) return skipU(nameOf(p.to) + ' is on a drive without a Recycle Bin, so I left it');
        await trashAside(p.to);
        if (p.replace && !(await restoreFromBin(p.to))) return skipU('removed the new ' + nameOf(p.to) + ', but could not bring back the file it replaced (it is in the Recycle Bin)');
        return okU('removed ' + nameOf(p.to) + (p.replace ? ' and brought back the one it replaced' : ''));
      });
      return { ok: true, report: 'created ' + p.to + ' (' + p.chars + ' characters)' + (p.replace ? '; the old one is in the Recycle Bin' : ''), noLook: true };
    },

    async file_copy(args, ctx) {
      const p = await planned('file_copy', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (p.batch) return runBatch(false, p, ctx);
      try {
        if (p.overwrite) await trash(p.to);
        else if (exists(p.to)) return { ok: false, report: nameOf(p.to) + ' appeared there since I checked; nothing copied', noLook: true };
        if (p.isDir) fs.cpSync(p.from, p.to, { recursive: true, errorOnExist: true, force: false });
        else fs.copyFileSync(p.from, p.to, fs.constants.COPYFILE_EXCL);
      } catch (e) { return fail('copying', e); }
      if (!exists(p.to) || (!p.isDir && sizeOf(p.to) !== sizeOf(p.from))) return notThere('copied the file', p.to);
      note(ctx, 'copying a file', async () => {
        if (!exists(p.to)) return skipU(nameOf(p.to) + ' is already gone');
        if (!(await canTrash(p.to))) return skipU('the copy of ' + nameOf(p.to) + ' is on a drive without a Recycle Bin, so I left it');
        await trashAside(p.to);
        if (p.overwrite && !(await restoreFromBin(p.to))) return skipU('removed the copy of ' + nameOf(p.to) + ', but could not bring back the file it replaced (it is in the Recycle Bin)');
        return okU('removed the copy of ' + nameOf(p.to) + (p.overwrite ? ' and brought back the one it replaced' : ''));
      });
      return { ok: true, report: 'copied ' + nameOf(p.from) + ' to ' + path.dirname(p.to) + (p.overwrite ? ' (the old one is in the Recycle Bin)' : ''), noLook: true };
    },

    async file_move(args, ctx) {
      const p = await planned('file_move', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (p.batch) return runBatch(true, p, ctx);
      let crossed = false;
      try {
        if (p.overwrite) await trash(p.to);
        else if (exists(p.to)) return { ok: false, report: nameOf(p.to) + ' appeared there since I checked; nothing moved', noLook: true };
        try { fs.renameSync(p.from, p.to); }
        catch (e) {
          if (e.code !== 'EXDEV') throw e;
          // Another drive: copy, then the original goes to the Recycle Bin (never deleted outright).
          if (p.isDir) fs.cpSync(p.from, p.to, { recursive: true, errorOnExist: true, force: false }); else fs.copyFileSync(p.from, p.to, fs.constants.COPYFILE_EXCL);
          if (await canTrash(p.from)) { await trash(p.from); crossed = true; }
          else return { ok: true, report: 'copied ' + nameOf(p.from) + ' to ' + path.dirname(p.to) + ', but the original is on a drive without a Recycle Bin, so I left it in place', noLook: true };
        }
      } catch (e) { return fail('moving', e); }
      if (!exists(p.to) || (!crossed && exists(p.from) && key(p.from) !== key(p.to))) return notThere('moved the file', p.to);
      note(ctx, 'moving a file', async () => {
        if (!exists(p.to)) return skipU(nameOf(p.to) + ' is no longer where I put it');
        if (exists(p.from) && !crossed) return skipU('something else is at ' + nameOf(p.from) + "'s old place now, so I left it");
        if (crossed) { await trashAside(p.to); if (!(await restoreFromBin(p.from))) return skipU('could not bring back ' + nameOf(p.from) + ' (it is in the Recycle Bin)'); }
        else fs.renameSync(p.to, p.from);
        if (p.overwrite && !(await restoreFromBin(p.to))) return skipU('moved ' + nameOf(p.from) + ' back, but could not bring back the file it had replaced (it is in the Recycle Bin)');
        return okU('moved ' + nameOf(p.from) + ' back to ' + path.dirname(p.from) + (p.overwrite ? ' and brought back the one it had replaced' : ''));
      });
      return { ok: true, report: 'moved ' + nameOf(p.from) + ' to ' + path.dirname(p.to) + (p.overwrite ? ' (the one it replaced is in the Recycle Bin)' : ''), noLook: true };
    },

    async file_rename(args, ctx) {
      const p = await planned('file_rename', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      try { fs.renameSync(p.from, p.to); } catch (e) { return fail('renaming', e); }
      if (!exists(p.to) || (exists(p.from) && key(p.from) !== key(p.to))) return notThere('renamed the file', p.to);
      note(ctx, 'renaming a file', async () => {
        if (!exists(p.to)) return skipU(nameOf(p.to) + ' is no longer there');
        if (exists(p.from) && key(p.from) !== key(p.to)) return skipU('something called ' + nameOf(p.from) + ' is there now, so I left ' + nameOf(p.to));
        fs.renameSync(p.to, p.from);
        return okU('renamed ' + nameOf(p.to) + ' back to ' + nameOf(p.from));
      });
      return { ok: true, report: 'renamed ' + nameOf(p.from) + ' to ' + nameOf(p.to), noLook: true };
    },

    async file_delete(args, ctx) {
      const p = await planned('file_delete', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      try { await trash(p.path); } catch (e) { return fail('moving it to the Recycle Bin', e); }
      if (exists(p.path)) return { ok: false, report: nameOf(p.path) + ' is still there; the Recycle Bin did not take it', noLook: true };
      note(ctx, 'deleting a file', async () => {
        if (exists(p.path)) return skipU('something called ' + nameOf(p.path) + ' is there now, so I did not restore the deleted one');
        return (await restoreFromBin(p.path)) ? okU('restored ' + nameOf(p.path) + ' from the Recycle Bin') : skipU('could not find ' + nameOf(p.path) + ' in the Recycle Bin (it may have been emptied)');
      });
      return { ok: true, report: 'moved ' + nameOf(p.path) + ' to the Recycle Bin; it can be restored from there', noLook: true };
    },

    async run_command(args, ctx) {
      const p = await planned('run_command', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      let res;
      if (p.mode === 'readonly' && p.exe) res = await runProc(p.exe, p.argv, { cwd: p.cwd, timeoutMs: p.timeoutMs });
      else res = await runProc('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', p.command], { cwd: p.cwd, timeoutMs: p.timeoutMs });
      let text = String(res.out || '').replace(/\r/g, '').trim();
      const cut = text.length > MAX_OUT; if (cut) text = text.slice(0, MAX_OUT);
      say('[hands] command ' + (res.timedOut ? 'timed out' : 'exit ' + res.code) + ': ' + clip(p.command, 80));
      if (p.mode !== 'readonly') note(ctx, 'a command', null);        // a command may have changed anything: never claimed undoable
      if (res.timedOut) return { ok: false, report: 'the command took longer than ' + Math.round(p.timeoutMs / 1000) + ' s and was stopped' + (text ? '. Output so far: ' + text : ''), noLook: true };
      return { ok: res.code === 0, report: 'ran "' + clip(p.command, 80) + '", exit ' + res.code + (text ? '. Output: ' + text + (cut ? ' …(cut)' : '') : ', no output'), noLook: true };
    },

    async clipboard_write(args, ctx) {
      if (!clipboard) return { ok: false, report: 'the clipboard is not available', noLook: true };
      const text = String(args.text == null ? '' : args.text).slice(0, MAX_CLIP_WRITE);
      if (!text) return { ok: false, report: 'nothing to copy', noLook: true };
      const before = String(clipboard.readText() || '');        // kept in memory only, to put it back on undo
      clipboard.writeText(text);
      note(ctx, 'copying to the clipboard', async () => {
        if (String(clipboard.readText() || '') !== text) return skipU('the clipboard has changed since, so I left it');
        clipboard.writeText(before);
        return okU('put your previous clipboard back');
      });
      return { ok: true, report: 'copied ' + text.length + ' characters to the clipboard', noLook: true };
    },

    async clipboard_read() {
      if (!clipboard) return { ok: false, report: 'the clipboard is not available', noLook: true };
      const text = String(clipboard.readText() || '');
      if (!text.trim()) return { ok: true, report: 'the clipboard has no text (it may hold a picture or a file)', noLook: true };
      if (looksSensitive(text)) return { ok: true, report: 'the clipboard holds something that looks like a password, key or number, so I did not read it out', noLook: true };
      return { ok: true, report: 'the clipboard says: ' + text.slice(0, MAX_CLIP) + (text.length > MAX_CLIP ? ' …(cut)' : ''), noLook: true };
    },

    async list_windows() {
      let list; try { list = await listWindows(); } catch (e) { return fail('listing windows', e); }
      return { ok: true, report: list.length ? list.slice(0, 15).map((w, i) => (i + 1) + '. ' + clip(w.title, 50) + ' (' + (w.process || '?') + (w.minimized ? ', minimized' : '') + ')').join('; ') : 'no windows are open', noLook: true };
    },

    async window(args, ctx) {
      const p = await planned('window', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (!hands) return { ok: false, report: 'window control is not available', noLook: true };
      const words = String(p.title || '').split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 3).sort((x, y) => y.length - x.length);
      const must = words[0] || '';
      try {
        if (p.op === 'focus' || p.op === 'snap_left' || p.op === 'snap_right') {
          const r = await hands.request('win.activate', { hwnd: p.hwnd, mustContain: must }, 3000);
          if (!r || !r.ok) return { ok: false, report: '"' + clip(p.title, 40) + '" would not come to the front' + (r && r.refused ? ' (' + r.refused + ')' : ''), noLook: true };
          if (p.op !== 'focus') { await new Promise((res) => setTimeout(res, 120)); await hands.request('keys.press', { keys: [VK.win, p.op === 'snap_left' ? VK.left : VK.right], hwnd: p.hwnd, selfPid: selfPid > 0 ? selfPid : undefined }, 3000); }
        } else {
          const r = await hands.request('win.manage', { hwnd: p.hwnd, verb: p.op, mustContain: must }, 3000);
          if (!r || !r.ok) return { ok: false, report: 'could not ' + p.op + ' "' + clip(p.title, 40) + '"' + (r && r.refused ? ' (' + r.refused + ')' : ''), noLook: true };
        }
      } catch (e) { return fail('the window action', e); }
      // Minimize and maximize have an exact way back (restore). Closing, snapping and focus do not, and say so on undo.
      if (p.op === 'minimize' || p.op === 'maximize') {
        note(ctx, p.op === 'minimize' ? 'minimizing a window' : 'maximizing a window', async () => {
          const r = await hands.request('win.manage', { hwnd: p.hwnd, verb: 'restore', mustContain: must }, 3000);
          return r && r.ok ? okU('restored "' + clip(p.title, 40) + '"') : skipU('could not restore "' + clip(p.title, 40) + '"');
        });
      } else if (p.op !== 'restore') note(ctx, p.op === 'close' ? 'closing a window' : 'moving a window', null);
      const past = { minimize: 'minimized', maximize: 'maximized', restore: 'restored', close: 'asked to close', snap_left: 'snapped to the left', snap_right: 'snapped to the right', focus: 'brought to the front' }[p.op];
      return { ok: true, report: '"' + clip(p.title, 50) + '" ' + past, lookAfter: 200, settle: 800, giveUp: 400 };
    },
  };

  // tools: the same path rules, Recycle Bin and undo journal, for the action modules built beside this one
  // (hands/docs.js, hands/web.js, hands/controls.js), so nothing there resolves or guards a path its own way.
  const tools = { home, resolveArg, denyReason, real, norm, key, under, underHome, exists, statOf, isDirPath, canTrash, trash, trashAside, restoreFromBin, note, runProc, nameOf };
  return { actions, plan, undo, noteDone, journalSize: () => journal.length, classifyCommand, resolveArg, denyReason, tools, names: Object.keys(actions) };
}

module.exports = { createSystem, classifyCommand, looksSensitive, MAX_OUT, MAX_CLIP };
