// Carries out a decided action on Windows. Everything here is local and
// reversible: launch, open a URL, press a chord, type into the focused field.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { looksSensitive } = require('../memory');
const { createFront } = require('../win/front');

const VK = { CTRL: 0x11, SHIFT: 0x10, ALT: 0x12, WIN: 0x5B, TAB: 0x09, ESC: 0x1B, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, C: 0x43, L: 0x4C, N: 0x4E, T: 0x54, W: 0x57, PRTSC: 0x2C, VOL_MUTE: 0xAD, VOL_DOWN: 0xAE, VOL_UP: 0xAF, PLAY: 0xB3 };

const CHORDS = {
  new_item: [[VK.CTRL, VK.N]],
  new_tab: [[VK.CTRL, VK.T]],
  close_tab: [[VK.CTRL, VK.W]],
  next_tab: [[VK.CTRL, VK.TAB]],
  snap_left: [[VK.WIN, VK.LEFT]],
  snap_right: [[VK.WIN, VK.RIGHT]],
  maximize: [[VK.WIN, VK.UP]],
  minimize: [[VK.WIN, VK.DOWN]],
  volume_up: [[VK.VOL_UP], [VK.VOL_UP], [VK.VOL_UP]],
  volume_down: [[VK.VOL_DOWN], [VK.VOL_DOWN], [VK.VOL_DOWN]],
  mute: [[VK.VOL_MUTE]],
  play_pause: [[VK.PLAY]],
  screenshot: [[VK.WIN, VK.PRTSC]],
  // the page's link: select the address bar, copy it, leave the bar (Ctrl+A would copy the page text)
  copy_link: [[VK.CTRL, VK.L], [VK.CTRL, VK.C], [VK.ESC]]
};

// "maximize" alone is the window in front; "minimize Brave" names an app. "this", "it", "the window", "the browser"
// and the like mean the window in front. -> the name said, or null.
const common = require('./common');
const GENERIC_WINDOW = /^(?:this|that|it|the|current|my|window|app|application|program|browser|page|screen|please|now|one|thing)(?:\s+(?:window|app|application|program|browser|one|thing|please|now))*$/i;
function windowTarget(clause, verb) {
  const m = new RegExp('\\b' + (verb === 'maximize' ? 'maximi[sz]e' : 'minimi[sz]e') + '\\b\\s*(.*)$', 'i').exec(String(clause || ''));
  let t = m ? m[1] : '';
  t = t.replace(/[.!?,]+$/g, '').replace(/^(?:the|my|this|that)\s+/i, '').replace(/\s+(?:window|app|application|program|please|now|for me)$/i, '').replace(/\s+browser$/i, '').trim();
  return !t || GENERIC_WINDOW.test(t) ? null : t;
}

// How far to turn it: "a bit", "a little", "a notch", "a touch" is one key
// press (2% on Windows), "a lot" or "way down" is five, anything else three.
const VOLUME_KEYS = new Set(['volume_up', 'volume_down']);
function volumePresses(clause) {
  const t = String(clause || '').toLowerCase();
  if (/\b(?:a (?:little|bit|notch|touch|tad|smidge)(?: bit)?|just a (?:little|bit|touch|notch|tad)|slightly|one notch|a hair)\b/.test(t)) return 1;
  if (/\b(?:a lot|lots|way (?:up|down)|way (?:louder|quieter|softer)|all the way|much (?:louder|quieter|softer))\b/.test(t)) return 5;
  return 3;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 'open chrome and search X' must search in Chrome, not in whatever the Windows
// default browser is (live 2026-09-21: Chrome opened, the search went to Firefox).
// The exe is looked up once in the registry's App Paths and started directly
// with the URL as its only argument: no shell, nothing to inject into.
const BROWSERS = [[/chrome/i, 'chrome.exe'], [/edge/i, 'msedge.exe'], [/firefox/i, 'firefox.exe'], [/brave/i, 'brave.exe'], [/^arc$/i, 'Arc.exe'], [/opera/i, 'opera.exe']];
const exeCache = new Map();
function browserExe(appName) {
  const hit = BROWSERS.find(([re]) => re.test(String(appName || '')));
  if (!hit) return null;
  const exe = hit[1];
  if (exeCache.has(exe)) return exeCache.get(exe);
  let found = null;
  for (const hive of ['HKCU', 'HKLM']) {
    if (found) break;
    try {
      const out = execFileSync('reg', ['query', hive + '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + exe, '/ve'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = /REG_SZ\s+(.+?)\s*$/m.exec(out);
      if (m && fs.existsSync(m[1].replace(/^"|"$/g, ''))) found = m[1].replace(/^"|"$/g, '');
    } catch (_) { /* not registered in this hive */ }
  }
  if (!found && process.env.LOCALAPPDATA) {
    const alias = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', exe);
    if (fs.existsSync(alias)) found = alias;
  }
  exeCache.set(exe, found);
  return found;
}

function createExecutor({ probe, hands, shell, log, vaultDir, notesFile, spawnFn, refuseSite, searchUrl, resolveApp, findApp, focusSelf, defaultBrowser }) {
  // probe reads (foreground window); hands presses keys. Tests pass one fake for both.
  const keys = hands || probe;
  const say = log || (() => {});
  const start = spawnFn || spawn;
  const front = createFront({ probe, hands: keys, selfPid: process.pid, log: say, isFront: (f, t) => isApp(f, t && t.name) });

  async function fg() {
    try { return await probe.request('fg', { ignorePid: process.pid }, 1500); } catch (_) { return null; }
  }

  // Is the window in front the app that was asked for? "Google Chrome" runs as
  // chrome.exe, "Visual Studio Code" as Code.exe: compare squashed names both ways.
  function isApp(f, appName) {
    if (!f || !appName) return false;
    const sq = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const proc = sq(f.process); const title = sq(f.title); const name = sq(appName);
    if (!name) return false;
    if (proc && (name.includes(proc) || proc.includes(name))) return true;
    return title.includes(name);
  }

  // A launch has landed when the foreground window changes, OR when the window
  // in front already is the app (live 2026-09-21: Notepad was already focused,
  // nothing changed, the wait timed out after 3.5 s and "create a new note" was
  // skipped as unsafe). Returns the window, or null when time runs out.
  async function settle(beforeHwnd, maxMs, appName) {
    const t0 = Date.now();
    let pulledAt = 0;
    while (Date.now() - t0 < maxMs) {
      const f = await fg();
      if (f && f.hwnd && f.hwnd !== beforeHwnd && (!appName || isApp(f, appName) || Date.now() - t0 > 1500)) { await sleep(180); return f; }
      // Give a real launch a moment to steal focus before trusting "already there".
      if (f && f.hwnd && Date.now() - t0 >= 350 && isApp(f, appName)) return f;
      // Already running but behind another window: Windows will not bring it
      // forward on a second launch. Pull it to the front once.
      // DASH-FRONT: asked again every 1.2 s while time remains (the window may not exist yet on the first ask).
      if (appName && Date.now() - t0 >= 600 && Date.now() - pulledAt >= 1200) {
        pulledAt = Date.now();
        try {
          const r = await keys.request('win.activate', { name: appName }, 2500);
          if (r && r.ok) { say('[reflex] brought ' + appName + ' to the front'); await sleep(150); const g = await fg(); if (g && isApp(g, appName)) return g; }
        } catch (_) { /* older sidecar or no window yet: keep waiting */ }
      }
      await sleep(90);
    }
    return null;
  }

  // FRONT-AFTER (live 2026-12-25: "open YouTube" opened a tab in a browser that stayed behind other windows).
  // Windows does not let a program started from the background take the focus, so what was opened is pulled
  // forward once it is there. Not waited for: the person's next words are not held up by it. If they click
  // somewhere else in the meantime, they are left alone (front.js yieldIfMoved).
  function pullForward(name, before) {
    if (!name) return;
    front.bringToFront({ name, process: name, label: name }, { before, yieldIfMoved: true, timeoutMs: 3000 })
      .then((r) => { if (r && !r.ok) say('[reflex] ' + name + ' did not come to the front: ' + r.state); })
      .catch(() => {});
  }
  // The same for a folder window, by the folder it shows (any other Explorer window is not it).
  async function pullFolder(name) {
    for (let i = 0; i < 8; i++) {
      await sleep(350);
      try { const r = await keys.request('win.activate', { name, folderOnly: true }, 2500); if (r && r.ok) return; } catch (_) { return; }
    }
    say('[reflex] ' + name + ' did not come to the front');
  }
  const browserInUse = (d) => d.browserApp || (typeof defaultBrowser === 'function' && defaultBrowser()) || '';

  function launch(appId) {
    // PLACES: a drive, opened in File Explorer. The path is DASH's own ("C:\\"), never the person's words.
    if (/^dir:[A-Z]:\\$/.test(String(appId))) {
      const child = start('explorer.exe', [String(appId).slice(4)], { detached: true, stdio: 'ignore', windowsHide: false });
      if (child.on) child.on('error', (e) => say('[reflex] launch failed: ' + e.message));
      child.unref();
      return;
    }
    // DEMO-BROWSER: an "exe:" entry (a browser from App Paths, explorer.exe, notepad.exe) is started directly, no shell.
    if (/^exe:/i.test(String(appId))) {
      const child = start(String(appId).slice(4), [], { detached: true, stdio: 'ignore', windowsHide: false });
      if (child.on) child.on('error', (e) => say('[reflex] launch failed: ' + e.message));
      child.unref();
      return;
    }
    // explorer resolves both classic shortcuts and Store app ids.
    // A "shell:" id (DASH's This PC entry) is already a full target; an app id goes under AppsFolder.
    const target = /^shell:/i.test(String(appId)) ? String(appId) : 'shell:AppsFolder\\' + appId;
    const child = start('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: true });
    if (child.on) child.on('error', (e) => say('[reflex] launch failed: ' + e.message));
    child.unref();
  }

  // In the browser the person just named when there is one, else the default.
  async function openUrl(url, browserApp) {
    const exe = browserExe(browserApp);
    if (exe && url.startsWith('https://')) {
      const child = start(exe, [url], { detached: true, stdio: 'ignore', windowsHide: false });
      // Store-packaged browsers can refuse a direct start: fall back to the default.
      if (child.on) child.on('error', () => { shell.openExternal(url).catch(() => {}); });
      child.unref();
      return exe;
    }
    await shell.openExternal(url);
    return 'default';
  }

  async function chords(list) {
    for (const combo of list) { await keys.request('keys.chord', { keys: combo }, 1500); await sleep(30); }
  }

  async function run(d) {
    const before = await fg();
    const beforeHwnd = before ? before.hwnd : 0;
    // The focus guard is on and this is what it keeps the person off.
    if (refuseSite && (d.intent === 'open_app' || d.intent === 'open_site')) {
      const line = refuseSite(d.intent === 'open_app' ? d.app.name : d.url);
      if (line) return { ok: false, refused: 'focus guard', line };
    }
    switch (d.intent) {
      case 'missing_place': return { ok: false, refused: 'no such place', line: d.line };
      case 'open_app':
        // PLACES: a folder window already showing it is brought up, else a new one opens. Folder windows only.
        if (d.app.place) {
          try {
            const r = await keys.request('win.activate', { name: d.app.name, folderOnly: true }, 2500);
            if (r && r.ok) { say('[reflex] ' + d.app.name + ' was already open: brought to the front'); return { ok: true, settle: () => settle(beforeHwnd, 1500, 'File Explorer'), target: d.app.name }; }
          } catch (_) { /* not open yet, or an older helper: open it */ }
          launch(d.app.appId);
          pullFolder(d.app.name);
          return { ok: true, settle: () => settle(beforeHwnd, 3500, 'File Explorer'), target: d.app.name };
        }
        // A "shell:" target (This PC) that is already open is brought forward, not opened a second time.
        if (/^shell:/i.test(String(d.app.appId))) {
          try {
            const r = await keys.request('win.activate', { name: d.app.name }, 2500);
            if (r && r.ok) { say('[reflex] ' + d.app.name + ' was already open: brought to the front'); return { ok: true, settle: () => settle(beforeHwnd, 1500, d.app.name), target: d.app.name }; }
          } catch (_) { /* not open yet, or an older sidecar: launch it */ }
        }
        // Already running? Bring it to the front instead of opening a second window: "open Brave" with Brave open is
        // not "open a new Brave window". Only "new window" asks for another one.
        if (!/\bnew\s+(?:window|instance|one)\b/i.test(String(d.clause || ''))) {
          try {
            const r = await keys.request('win.activate', { name: d.app.name }, 2500);
            if (r && r.ok) { say('[reflex] ' + d.app.name + ' was already open: brought to the front'); return { ok: true, settle: () => settle(beforeHwnd, 1500, d.app.name), target: d.app.name }; }
          } catch (_) { /* not open yet, or an older helper: launch it */ }
        }
        launch(d.app.appId);
        return { ok: true, settle: () => settle(beforeHwnd, 3500, d.app.name), target: d.app.name };
      case 'open_site':
        await openUrl(d.url, d.browserApp);
        pullForward(browserInUse(d), beforeHwnd);
        return { ok: true, settle: () => settle(beforeHwnd, 2500, d.browserApp), target: d.url };
      case 'web_search':
        await openUrl(d.url || (searchUrl && searchUrl(d.text)) || ('https://www.google.com/search?q=' + encodeURIComponent(d.text)), d.browserApp);
        pullForward(browserInUse(d), beforeHwnd);
        return { ok: true, settle: () => settle(beforeHwnd, 2500, d.browserApp), target: 'search' };
      case 'type_text': {
        const r = await keys.request('keys.text', { text: d.text }, 4000);
        if (r && r.refused) return { ok: false, refused: r.refused };
        return { ok: Boolean(r && r.ok) };
      }
      case 'remember_note': {
        if (looksSensitive('note', d.text)) return { ok: false, refused: 'sensitive' };
        if (!vaultDir && !notesFile) return { ok: false, error: 'no notes destination' };
        const file = vaultDir ? path.join(vaultDir, 'notes', 'inbox', 'reflex-notes.md') : notesFile;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, '- ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' ' + d.text + '\n', 'utf8');
        return { ok: true, target: 'note' };
      }
      case 'keys': {
        // "use keyboard windows d", "select all", "reload": a key combination, sent to the window in front.
        const k = common.keysFor(d.clause);
        if (!k) return { ok: false, error: 'no keys heard' };
        const why = common.refusedChord(k.chord);
        if (why) return { ok: false, error: why };
        const r = await keys.request('keys.press', { keys: k.chord, selfPid: process.pid }, 2500);
        if (r && r.error) return { ok: false, error: r.error };
        return { ok: Boolean(r && r.ok), target: k.label };
      }
      case 'close_window': {
        // Close the window in front, or a named app, the way its own X would (it may ask to save).
        const ct = common.closeTarget(d.clause) || { target: null };
        let name = null;
        if (ct.target) { const a = findApp ? findApp(ct.target) : null; name = (a && a.name) || ct.target; }
        const r = await keys.request('win.state', { verb: 'close', name: name || undefined, selfPid: process.pid }, 3000);
        if (r && r.ok) return { ok: true, target: r.title || name || 'window' };
        if (r && r.found === false) return { ok: false, error: 'no open window for ' + (name || 'that') };
        return { ok: false, error: (r && (r.refused || r.error)) || 'could not close it' };
      }
      case 'side_by_side': {
        // "put Brave and Notepad side by side": the first on the left half, the second on the right, using Windows'
        // own snapping. With no second name the snap options are left open for the person to pick.
        const sb = common.sideBySide(d.clause);
        if (!sb) return { ok: false, error: 'no windows named' };
        const press = (chord) => keys.request('keys.press', { keys: chord, selfPid: process.pid }, 2000);
        const tryFront = async (nm) => { try { const r = await keys.request('win.activate', { name: nm }, 2500); return Boolean(r && r.ok); } catch (_) { return false; } };
        async function bring(name) {
          const app = findApp ? findApp(name) : null;
          const nm = (app && app.name) || name;
          if (await tryFront(nm)) return nm;
          if (!app) return null;
          launch(app.appId);
          for (let i = 0; i < 12; i++) { await sleep(500); if (await tryFront(nm)) return nm; }
          return null;
        }
        if (sb.a) { const got = await bring(sb.a); if (!got) return { ok: false, error: 'could not bring up ' + sb.a }; }
        await press([VK.WIN, VK.LEFT]);
        if (!sb.b) return { ok: true, target: 'left half' };
        await sleep(450);
        await press([common.VK.ESC]);                                      // close Windows' "pick the other window" strip
        const got2 = await bring(sb.b);
        if (!got2) return { ok: false, error: 'could not bring up ' + sb.b };
        await sleep(200);
        await press([VK.WIN, VK.RIGHT]);
        await sleep(300);
        return { ok: true, target: (sb.a || 'this window') + ' + ' + got2 };
      }
      case 'focus_window': {
        // DASH-FRONT: "bring Chrome to the front", "where is my Word window", "open FacultyMind": a window that is
        // ALREADY open comes to the front. Nothing is launched, so there is never a second copy.
        const ft = common.focusTarget(d.clause);
        if (!ft) return { ok: false, error: 'no window named' };
        if (ft.target === 'FacultyMind') {
          if (typeof focusSelf !== 'function') return { ok: false, error: 'could not reach FacultyMind' };
          try { await focusSelf(); } catch (e) { return { ok: false, error: 'could not bring up FacultyMind' }; }
          return { ok: true, target: 'FacultyMind' };
        }
        let name = ft.target;
        try { name = (resolveApp ? resolveApp(ft.target) : null) || ft.target; } catch (_) { name = ft.target; }
        const r = await front.bringToFront({ name, label: name }, { timeoutMs: 2500, waitForWindow: false });
        if (r.ok) return { ok: true, target: r.title || name, restored: Boolean(r.restored) };
        if (r.state === 'not_found') return { ok: false, error: 'no open window for ' + name };
        return { ok: false, error: r.say };
      }
      case 'maximize':
      case 'minimize': {
        // The window itself, by handle (Win+Down on a maximized window only restores it, it never minimizes).
        const target = windowTarget(d.clause, d.intent);
        let name = null;
        if (target) { try { name = resolveApp ? resolveApp(target) : null; } catch (_) { name = null; } name = name || target; }
        try {
          const r = await keys.request('win.state', { verb: d.intent, name: name || undefined, selfPid: process.pid }, 3000);
          if (r && r.ok) return { ok: true, target: r.title || name || 'window' };
          if (r && r.found === false && name) return { ok: false, error: 'no open window for ' + name };
          if (r && r.refused) return { ok: false, error: r.refused };
        } catch (_) { /* an older helper: the keys below */ }
        if (!name) { await chords(CHORDS[d.intent]); return { ok: true }; }
        return { ok: false, error: 'could not reach ' + name };
      }
      default:
        if (VOLUME_KEYS.has(d.intent)) {
          const n = volumePresses(d.clause);
          await chords(Array.from({ length: n }, () => CHORDS[d.intent][0]));
          return { ok: true, presses: n };
        }
        if (CHORDS[d.intent]) { await chords(CHORDS[d.intent]); return { ok: true }; }
        say('[reflex] no executor for ' + d.intent);
        return { ok: false, error: 'unhandled' };
    }
  }

  return { run, fg };
}

// BROWSERS is shared with the focus guard: a feed title counts only in one of these.
module.exports = { createExecutor, browserExe, volumePresses, windowTarget, CHORDS, VK, BROWSERS };
