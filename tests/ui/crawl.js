#!/usr/bin/env node
/**
 * APP-SWEEP crawler: starts the real FacultyMind window with a throwaway profile, goes through the
 * first-launch PIN the way a teacher does, visits every view and clicks every visible control that
 * stays inside the app. For each click it records uncaught exceptions, console errors, IPC calls
 * with no handler or a handler that threw, and controls that changed nothing at all.
 * Writes crawl-report.json and crawl-report.md and exits 1 when it found a fault, 2 when the app
 * did not start.
 *
 *   node tests/ui/crawl.js [--port 9340] [--profile-root <dir>] [--out <dir>] [--views schedule,vault]
 *
 * Never the real profile: the profile is a new folder under --profile-root (default: the system
 * temp folder). Controls that send, sign in to an outside service, open an outside program, open a
 * native file dialog, write outside the profile or write the shared Windows keychain are skipped
 * and listed: that skip list is the protection. The page-side guard on window.api (BLOCK) only works
 * where the object can be wrapped; contextBridge freezes it in the real app, and the report says how
 * many calls were guarded (0 there). window.confirm answers "Cancel", window.alert is recorded.
 * Only the Electron process this script started is stopped (by PID).
 * This is not part of `npm test` (it opens a window); run it by hand before a demo.
 */
'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
const PORT = Number(arg('--port', 9340));
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const profileRoot = path.resolve(arg('--profile-root', path.join(os.tmpdir(), 'facultymind-crawl')));
const profileDir = path.join(profileRoot, 'run-' + stamp);
const outDir = path.resolve(arg('--out', path.join(profileRoot, 'report-' + stamp)));
const onlyViews = arg('--views', '') ? arg('--views', '').split(',') : null;
const PIN = '2468';

const realProfile = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'facultymind').toLowerCase();
if (path.resolve(profileDir).toLowerCase().startsWith(realProfile)) {
  console.error('Refusing to run: the profile folder is inside the real FacultyMind profile.');
  process.exit(2);
}

// Views in the order a teacher meets them. Bloom's and Email had their own passes: the crawl checks
// that their screens open, but leaves their inner controls to those passes.
const VIEWS = ['chat', 'schedule', 'shadsync', 'blooms', 'email', 'vault', 'portal', 'diu-portal', 'settings'];
const NAV_ONLY = new Set(['blooms', 'email']);

// Controls never clicked (matched on id, text, title, class or href), with the reason shown in the report.
const SKIP = [
  [/^#?(btn-close|btn-minimize)$/, 'window control: would close or minimise the window'],
  [/^#?(btn-send|fc-send)$|^send\b/i, 'sends a message to the AI'],
  [/^#?btn-mic$|whisperflow|dictat|microphone/i, 'starts the microphone (audio goes to a cloud service)'],
  // ("Claude (my login)" is the AI chip, a link to Settings, not a sign-in)
  [/gmail|sign[ -]?in\b|sign[ -]?out\b|(?<!my )log ?in\b|authenticat/i, 'signs in to or out of an outside service'],
  [/^#?(btn-vault-open-location|btn-recovery-folder)$|open (the )?(data )?folder|show in folder|open in browser/i, 'opens an outside program (Explorer or the browser)'],
  [/^#?(btn-import-routine|btn-shadsync-import|btn-db-import|btn-db-export|btn-recovery-file|btn-vault-change-location|email-memory-export|btn-key-save-recovery|btn-key-restore|fc-attach|btn-attach)$/, 'opens a native file dialog'],
  [/^#?btn-shadsync-report$/, 'writes the BAETE PDF to the teacher\'s Desktop, outside the profile'],
  [/^#?(btn-update-keys|btn-save-keys-settings|btn-save-google-creds|btn-save-or-key)$/, 'writes the shared Windows keychain'],
  [/^#?(btn-recovery-backup|btn-recovery-unlock|btn-recovery-fresh)$/, 'replaces the database'],
];
// The page-side guard: these window.api calls are answered in the page and never reach the app.
const BLOCK = {
  'window.close': 'closes the app', 'window.minimize': 'minimises the window',
  'keys.save': 'writes the Windows keychain', 'keys.checkAll': 'calls outside AI services',
  'ai.send': 'sends to the AI', 'ai.smartRoute': 'sends a file to the AI', 'voice.transcribe': 'sends audio to a cloud service',
  'email.authenticate': 'Gmail sign-in', 'email.sendReply': 'sends an email', 'email.signout': 'Gmail sign-out',
  'email.summarize': 'sends an email to the AI', 'email.refresh': 'calls Gmail', 'email.attachmentSaveTo': 'writes outside the profile',
  'db.export': 'native file dialog', 'db.import': 'native file dialog', 'db.openFolder': 'opens Explorer', 'db.startFresh': 'replaces the database',
  'studentKey.saveRecovery': 'native file dialog', 'studentKey.restore': 'writes the Windows keychain',
  'vault.openFile': 'opens an outside program', 'vault.changePath': 'moves the database', 'vault.resetPath': 'moves the database',
  'shadsync.exportPdf': 'writes a PDF outside the profile', 'shadsync.importMarksSheet': 'native file dialog',
  'blooms.exportPdf': 'writes a PDF outside the profile', 'emailMemory.exportMd': 'native file dialog',
  'cloKb.importImages': 'native file dialog', 'cloKb.scanFolder': 'native file dialog',
};

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(profileDir, { recursive: true });
const logFile = path.join(outDir, 'crawl.log');
const log = (m) => { const line = new Date().toISOString().slice(11, 19) + ' ' + m; console.log(line); fs.appendFileSync(logFile, line + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Chrome DevTools Protocol ────────────────────────────────────────────────
async function targets() {
  try { const r = await fetch('http://127.0.0.1:' + PORT + '/json/list'); return await r.json(); } catch (_) { return []; }
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0; const waiting = new Map(); const handlers = [];
    ws.onopen = () => resolve({
      send(method, params, timeoutMs = 20000) {
        return new Promise((res, rej) => {
          const i = ++id;
          const t = setTimeout(() => { waiting.delete(i); rej(new Error('no answer to ' + method)); }, timeoutMs);
          waiting.set(i, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
          ws.send(JSON.stringify({ id: i, method, params: params || {} }));
        });
      },
      on(fn) { handlers.push(fn); },
      close() { try { ws.close(); } catch (_) { /* gone */ } },
    });
    ws.onerror = (e) => reject(new Error('websocket: ' + ((e && e.message) || 'failed')));
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); return; }
      if (m.method) for (const h of handlers) { try { h(m); } catch (_) { /* keep going */ } }
    };
  });
}
async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page threw: ' + String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).slice(0, 300));
  return r.result ? r.result.value : undefined;
}
const call = (cdp, fn, ...args) => evaluate(cdp, '(' + fn + ')(' + args.map((a) => JSON.stringify(a)).join(',') + ')');

// ─── Page side (serialised with toString, runs in the FacultyMind window) ───
function pageKit(BLOCKED) {
  if (window.__crawl) return { again: true, wrapped: window.__crawl.wrapped };
  const C = { muts: new Set(), ipc: [], blocked: [], dialogs: [], opens: [], prompts: [], wrapped: 0, wrapFail: [], reg: new Map(), block: BLOCKED };
  window.__crawl = C;
  const sig = (n) => {
    if (n && n.nodeType !== 1) n = n.parentElement;
    if (!n || !n.tagName) return '?';
    let s = n.tagName.toLowerCase();
    if (n.id) s += '#' + n.id;
    else if (typeof n.className === 'string' && n.className.trim()) s += '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.');
    return s;
  };
  C.sig = sig;
  new MutationObserver((list) => { for (const m of list) C.muts.add(sig(m.target) + ':' + m.type + (m.attributeName ? '@' + m.attributeName : '')); })
    .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  window.alert = (m) => { C.dialogs.push('alert: ' + String(m).slice(0, 160)); };
  window.confirm = (m) => { C.dialogs.push('confirm: ' + String(m).slice(0, 160)); return false; };
  window.prompt = (m) => { C.prompts.push(String(m).slice(0, 160)); return null; };
  window.open = (u) => { C.opens.push(String(u).slice(0, 160)); return null; };
  const wrap = (holder, key, name) => {
    const orig = holder[key];
    if (typeof orig !== 'function') return;
    const fn = function (...args) {
      if (C.block[name]) { C.blocked.push(name + ': ' + C.block[name]); return Promise.resolve({ ok: false, error: 'Not run during the crawl', crawlBlocked: true }); }
      if (!/^on[A-Z]/.test(key)) C.ipc.push(name);
      return orig.apply(this, args);
    };
    try { holder[key] = fn; if (holder[key] === fn) C.wrapped++; else C.wrapFail.push(name); } catch (_) { C.wrapFail.push(name); }
  };
  const api = window.api || {};
  for (const ns of Object.keys(api)) {
    const o = api[ns];
    if (typeof o === 'function') { wrap(api, ns, ns); continue; }
    if (o && typeof o === 'object') for (const k of Object.keys(o)) wrap(o, k, ns + '.' + k);
  }
  const isVis = (el) => {
    if (!el.isConnected) return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 2 && r.height >= 2;
  };
  C.isVis = isVis;
  C.view = () => { const v = [...document.querySelectorAll('#screen-main .view')].find((e) => !e.classList.contains('hidden')); return v ? v.id.replace(/^view-/, '') : null; };
  C.screen = () => { const s = [...document.querySelectorAll('[id^="screen-"]')].find((e) => !e.classList.contains('hidden') && isVis(e)); return s ? s.id : null; };
  // A dialog, or any overlay that covers most of the window (a teacher deals with it first).
  C.modal = () => {
    const vw = window.innerWidth * window.innerHeight;
    const ms = [...document.querySelectorAll('.modal, [role="dialog"], .modal-overlay, [id$="-overlay"], [class*="overlay"]')].filter((e) => {
      if (!isVis(e)) return false;
      if (e.matches('.modal, [role="dialog"], .modal-overlay')) return true;
      const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
      return (cs.position === 'fixed' || cs.position === 'absolute') && r.width * r.height > vw * 0.4 && cs.pointerEvents !== 'none';
    });
    return ms.length ? ms[ms.length - 1] : null;
  };
  const CONTROL = 'button, a[href], select, input[type="checkbox"], input[type="radio"], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [data-view], [data-tab], [data-vfilter], [data-sec], [data-action], summary';
  C.list = (viewId) => {
    const m = C.modal();
    let scope = m;
    if (!scope) scope = viewId === 'shell' ? document.getElementById('screen-main') : document.getElementById('view-' + viewId);
    if (!scope) return { scope: null, items: [] };
    const picked = []; const set = new Set();
    for (const el of scope.querySelectorAll('*')) {
      if (!m && viewId === 'shell' && el.closest('.view')) continue;
      if (el.closest('webview')) continue;
      const ctl = el.matches(CONTROL);
      let ptr = false;
      if (!ctl) {
        const cs = getComputedStyle(el);
        ptr = cs.cursor === 'pointer' && !(el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer');
      }
      if (!ctl && !ptr) continue;
      if (!isVis(el)) continue;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (!ctl) { let p = el.parentElement, inside = false; while (p && p !== scope) { if (set.has(p)) { inside = true; break; } p = p.parentElement; } if (inside) continue; }
      picked.push(el); set.add(el);
    }
    const counts = new Map();
    const items = picked.map((el) => {
      const text = String(el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      const data = ['view', 'tab', 'vfilter', 'sec', 'action', 'filter', 'mode', 'provider'].map((k) => (el.dataset && el.dataset[k] ? k + '=' + el.dataset[k] : '')).filter(Boolean).join(',');
      // A control with an id is the same control whatever its text says now ("Apply" -> "Saved").
      const base = (m ? 'modal:' + (m.id || sig(m)) : viewId) + '|' + el.tagName.toLowerCase() + (el.id ? '#' + el.id + '||' : '|' + data + '|' + text);
      const n = (counts.get(base) || 0) + 1; counts.set(base, n);
      const key = n > 1 ? base + '|' + n : base;
      C.reg.set(key, el);
      const form = !!el.closest('form, .modal, .form-row, .settings-row, .setting-row');
      // Typing fields, and labels of switches and radios, change state without changing the page.
      const quiet = el.matches('input:not([type="button"]):not([type="submit"]), textarea') || !!el.closest('label');
      return {
        key, tag: el.tagName.toLowerCase(), id: el.id || '', text, title: el.title || el.getAttribute('aria-label') || '',
        cls: typeof el.className === 'string' ? el.className.slice(0, 80) : '', href: el.getAttribute('href') || '',
        type: el.type || '', role: el.getAttribute('role') || '', data, modal: !!m, form, quiet, ctl: el.matches(CONTROL),
        nav: el.classList.contains('nav-item') && !!el.dataset.view,
        options: el.tagName === 'SELECT' ? [...el.options].map((o) => ({ value: o.value, text: o.text.trim().slice(0, 40), disabled: o.disabled })) : null,
      };
    });
    return { scope: sig(scope), modal: !!m, items };
  };
  C.prep = (key) => {
    const el = C.reg.get(key);
    if (!el || !isVis(el)) return { gone: true };
    // Start each click with nothing focused, so "puts the cursor in the chat box" shows as an effect
    // even when an earlier click left the cursor there.
    if (document.activeElement && document.activeElement !== document.body && !el.matches('input, textarea, select')) document.activeElement.blur();
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const ok = top && (top === el || el.contains(top) || (el.tagName === 'LABEL' && el.control === top) || top.closest('label') === el);
    // Covered by another control (overlapping hit areas, e.g. two circles of one brain node) is not a
    // dead control: that one is clicked on its own. Covered by something that is not clickable is.
    const clickable = (n) => !!n && (n.matches(CONTROL) || getComputedStyle(n).cursor === 'pointer');
    if (!ok && clickable(top)) return { x, y, covered: null, shadowedBy: sig(top) };
    return { x, y, covered: ok ? null : sig(top) };
  };
  C.scrollSig = () => { let s = window.scrollY; for (const e of document.querySelectorAll('*')) if (e.scrollTop || e.scrollLeft) s += e.scrollTop + e.scrollLeft * 7; return s; };
  // Switches, radios and dropdowns change a property, not the DOM: compare their state too.
  C.formSig = () => [...document.querySelectorAll('input[type="checkbox"], input[type="radio"], select')].map((e) => (e.checked ? '1' : '0') + e.value).join('|');
  C.reset = () => { C.muts.clear(); C.ipc.length = 0; C.blocked.length = 0; C.dialogs.length = 0; C.opens.length = 0; C.prompts.length = 0; C._scroll = C.scrollSig(); C._form = C.formSig(); C._focus = document.activeElement; };
  // Focus moving to a typing field (e.g. "Chat & Voice" puts the cursor in the chat box) is an effect.
  const focusMoved = () => { const a = document.activeElement; return !!a && a !== C._focus && a !== document.body && a.matches('input, textarea, [contenteditable="true"]'); };
  C.take = () => ({ muts: [...C.muts], ipc: [...C.ipc], blocked: [...C.blocked], dialogs: [...C.dialogs], opens: [...C.opens], prompts: [...C.prompts], scrolled: C.scrollSig() !== C._scroll, formChanged: C.formSig() !== C._form || focusMoved(), view: C.view(), screen: C.screen(), modal: C.modal() ? sig(C.modal()) : null });
  C.choose = (key, value) => { const el = C.reg.get(key); if (!el) return false; el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; };
  return { again: false, wrapped: C.wrapped, wrapFail: C.wrapFail.slice(0, 10) };
}

// ─── The crawl ───────────────────────────────────────────────────────────────
(async () => {
  const electronExe = (() => { try { return require(path.join(ROOT, 'node_modules', 'electron')); } catch (_) { return path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'); } })();
  const stdoutFile = path.join(outDir, 'app-stdout.log');
  const out = fs.openSync(stdoutFile, 'w');
  log('starting the app from ' + ROOT + ' with the profile ' + profileDir);
  const env = Object.assign({}, process.env, { ELECTRON_ENABLE_LOGGING: '1' });
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.FM_TEST;
  const child = spawn(electronExe, [ROOT, '--remote-debugging-port=' + PORT, '--user-data-dir=' + profileDir],
    { stdio: ['ignore', out, out], env, windowsHide: false });
  let exited = false;
  child.on('exit', (code) => { exited = true; log('the app exited with code ' + code); });

  const report = { startedAt: new Date().toISOString(), root: ROOT, profile: profileDir, views: [], clicks: [], skipped: [], notes: [] };
  let cdp = null;
  const finish = async (code) => {
    report.finishedAt = new Date().toISOString();
    const faults = report.clicks.filter((c) => c.faults.length);
    report.summary = {
      viewsVisited: report.views.filter((v) => v.shown).length, viewsTried: report.views.length,
      controlsClicked: report.clicks.length, faults: faults.reduce((n, c) => n + c.faults.length, 0),
      controlsWithFaults: faults.length, skipped: report.skipped.length,
      byType: faults.flatMap((c) => c.faults.map((f) => f.type)).reduce((a, t) => { a[t] = (a[t] || 0) + 1; return a; }, {}),
    };
    report.summary.faults += report.views.filter((v) => !v.shown).length;
    fs.writeFileSync(path.join(outDir, 'crawl-report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(outDir, 'crawl-report.md'), markdown(report));
    try { if (cdp) cdp.close(); } catch (_) { /* gone */ }
    if (!exited) await new Promise((r) => execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => r()));
    log('report: ' + path.join(outDir, 'crawl-report.md'));
    log('summary: ' + JSON.stringify(report.summary));
    process.exit(code != null ? code : (report.summary.faults ? 1 : 0));
  };

  let mainT = null;
  for (let i = 0; i < 90 && !mainT && !exited; i++) {
    await sleep(1000);
    mainT = (await targets()).find((t) => t.type === 'page' && /src\/renderer\/index\.html/i.test(String(t.url).replace(/\\/g, '/')));
  }
  if (!mainT) { log('the main window never appeared'); return finish(2); }
  cdp = await connect(mainT.webSocketDebuggerUrl);

  // Everything the page reports, with a sequence number so each click can take its own share.
  const events = [];
  cdp.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      events.push({ type: 'exception', text: String((d.exception && d.exception.description) || d.text || '').split('\n').slice(0, 3).join(' | ').slice(0, 400) });
    } else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      events.push({ type: 'console-error', text: (m.params.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ').slice(0, 400) });
    } else if (m.method === 'Log.entryAdded' && m.params.entry && m.params.entry.level === 'error') {
      events.push({ type: 'console-error', text: (m.params.entry.text + (m.params.entry.url ? ' (' + m.params.entry.url.split('/').slice(-2).join('/') + ')' : '')).slice(0, 400) });
    } else if (m.method === 'Page.javascriptDialogOpening') {
      events.push({ type: 'dialog', text: m.params.type + ': ' + String(m.params.message).slice(0, 160) });
      cdp.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    } else if (m.method === 'Page.fileChooserOpened') {
      events.push({ type: 'file-chooser', text: 'a file chooser opened (intercepted, nothing picked)' });
    }
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => report.notes.push('file chooser interception not available'));

  let stdoutPos = 0;
  const stdoutDelta = () => {
    let text = '';
    try { const buf = fs.readFileSync(stdoutFile); text = buf.slice(stdoutPos).toString('utf8'); stdoutPos = buf.length; } catch (_) { /* not yet */ }
    const found = [];
    for (const line of text.split(/\r?\n/)) {
      let mm = line.match(/No handler registered for '([^']+)'/);
      if (mm) { found.push({ type: 'ipc-no-handler', text: 'no main-process handler for ' + mm[1] }); continue; }
      mm = line.match(/Error occurred in handler for '([^']+)':\s*(.*)/);
      if (mm) found.push({ type: 'ipc-handler-error', text: mm[1] + ': ' + mm[2].slice(0, 300) });
    }
    return found;
  };

  const kit = async () => {
    const r = await call(cdp, pageKit, BLOCK);
    if (!r.again) {
      log('page kit installed: ' + r.wrapped + ' window.api calls guarded' + (r.wrapFail && r.wrapFail.length ? ', could not guard ' + r.wrapFail.join(', ') : ''));
      if (!r.wrapped && !report.notes.some((n) => /guard/.test(n))) report.notes.push('window.api is frozen (contextBridge): no call could be guarded in the page, so the skip list alone kept the crawl inside the app; IPC calls are not counted as effects.');
    }
    return r;
  };
  const pageState = () => evaluate(cdp, '({ kit: !!window.__crawl, screen: window.__crawl && window.__crawl.screen(), view: window.__crawl && window.__crawl.view() })');
  const typeDigits = async (containerId, pin) => {
    await evaluate(cdp, `(() => { const d = document.querySelector('#${containerId} .pin-digit'); if (d) d.focus(); return !!d; })()`);
    for (const ch of pin) { await cdp.send('Input.insertText', { text: ch }); await sleep(120); }
  };
  const clickAt = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  let lastClickInfo = null;
  const clickSelector = async (selector) => {
    const p = await evaluate(cdp, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return { missing: true }; const vis = window.__crawl.isVis(el); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); return { vis, x, y, w: r.width, h: r.height, win: [window.innerWidth, window.innerHeight], top: top ? window.__crawl.sig(top) : null, onTop: !!top && (top === el || el.contains(top)) }; })()`);
    lastClickInfo = p;
    if (!p || p.missing || !p.vis) return false;
    await clickAt(p.x, p.y);
    return true;
  };
  const unlockIfLocked = async () => {
    let st = await pageState();
    if (!st.kit) { await kit(); st = await pageState(); }
    if (st.screen === 'screen-pin-lock') {
      log('  the PIN lock is showing: typing the PIN');
      await typeDigits('pin-lock-inputs', PIN);
      await sleep(1500);
      st = await pageState();
      if (st.screen !== 'screen-main') report.notes.push('the PIN lock did not open with the right PIN');
    }
    return st;
  };

  // ── Onboarding through the screens ──
  await sleep(2500);
  await kit();
  delete BLOCK['auth.setupPin'];
  let st = await pageState();
  for (let i = 0; i < 20 && !st.screen; i++) { await sleep(500); st = await pageState(); }
  const onboarding = { view: 'onboarding', shown: st.screen === 'screen-onboarding', clicks: 0 };
  if (st.screen === 'screen-onboarding') {
    log('onboarding: creating the PIN through the screen');
    const step = async (label, fn, expect) => {
      events.length = 0; stdoutDelta();
      await evaluate(cdp, 'window.__crawl.reset()');
      await fn();
      await sleep(900);
      const t = await evaluate(cdp, 'window.__crawl.take()');
      const faults = events.splice(0).filter((e) => e.type === 'exception' || e.type === 'console-error').concat(stdoutDelta());
      if (expect && !expect(t)) faults.push({ type: 'no-effect', text: label + ' did not do what it should' });
      report.clicks.push({ view: 'onboarding', key: 'onboarding|' + label, label, kind: 'button', effect: true, faults, ipc: t.ipc, blocked: t.blocked, dialogs: t.dialogs });
      onboarding.clicks++;
      return t;
    };
    await step('Set PIN with empty fields', () => clickSelector('#btn-setup-pin'), (t) => t.muts.some((s) => /onboard-pin-error/.test(s)));
    await typeDigits('pin-create-inputs', PIN);
    await typeDigits('pin-confirm-inputs', PIN);
    await step('Set PIN & Continue', () => clickSelector('#btn-setup-pin'), (t) => t.muts.some((s) => /onboard-step-keys/.test(s)));
    // Keys are optional (the default AI is the Claude login): Save & Launch with none opens the app.
    // "Skip" is the same path; one profile can only take one of them, and no key is ever typed here.
    await step('Save & Launch with no key', () => clickSelector('#btn-save-keys'), (t) => t.screen === 'screen-main');
    report.skipped.push({ view: 'onboarding', key: 'onboarding|button#btn-skip-keys||', label: 'Skip: use my Claude login', reason: 'same path as Save & Launch with no key; a profile goes through onboarding once' });
    st = await pageState();
  } else if (st.screen === 'screen-pin-lock') {
    st = await unlockIfLocked();
  }
  report.views.push(onboarding);
  if (st.screen !== 'screen-main') { log('could not reach the main screen (screen: ' + st.screen + ')'); report.notes.push('main screen not reached'); return finish(1); }
  BLOCK['auth.setupPin'] = 'would change the crawl\'s PIN';
  await evaluate(cdp, 'window.__crawl.block[' + JSON.stringify('auth.setupPin') + '] = ' + JSON.stringify(BLOCK['auth.setupPin']));
  await sleep(2000);
  events.length = 0; stdoutDelta();

  const skipReason = (it) => {
    const fields = [it.id ? '#' + it.id : '', it.text, it.title, it.href];
    if (/^https?:|^mailto:/i.test(it.href)) return 'external link: would open the browser';
    for (const [re, why] of SKIP) if (fields.some((f) => f && re.test(f))) return why;
    return null;
  };

  const gotoView = async (view) => {
    const ok = await clickSelector('.nav-item[data-view="' + view + '"]');
    await sleep(1100);
    const s = await unlockIfLocked();
    return ok && s.view === view;
  };

  const crawlScope = async (view) => {
    const visited = new Set();
    const vrec = report.views.find((v) => v.view === view);
    let stuck = 0;
    for (let iter = 0; iter < 160; iter++) {
      let s = await unlockIfLocked();
      if (view !== 'shell' && s.view !== view && !(await evaluate(cdp, '!!window.__crawl.modal()'))) {
        if (!(await gotoView(view))) { report.notes.push('lost the ' + view + ' view and could not go back'); break; }
      }
      const listed = await evaluate(cdp, 'window.__crawl.list(' + JSON.stringify(view) + ')');
      let next = null;
      for (const it of listed.items) {
        if (visited.has(it.key)) continue;
        if (view === 'shell' && it.nav) { visited.add(it.key); continue; }
        const why = skipReason(it);
        if (why) { visited.add(it.key); if (!report.skipped.some((k) => k.key === it.key)) report.skipped.push({ view, key: it.key, label: it.text || it.title || it.id, reason: why }); continue; }
        next = it; break;
      }
      if (!next) {
        if (listed.modal) {
          // Every control in this dialog was tried: close it the way a teacher would.
          const closed = await evaluate(cdp, `(() => { const m = window.__crawl.modal(); if (!m) return true; const b = [...m.querySelectorAll('button')].find((x) => window.__crawl.isVis(x) && /cancel|close|done|back|^\\W$|^×$|^✕$/i.test((x.innerText || x.title || x.getAttribute('aria-label') || '').trim())); if (b) { b.click(); return 'button'; } return false; })()`);
          await sleep(500);
          if (await evaluate(cdp, '!!window.__crawl.modal()')) {
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await sleep(500);
          }
          if (await evaluate(cdp, '!!window.__crawl.modal()')) {
            const sc = listed.scope;
            report.clicks.push({ view, key: view + '|stuck-dialog|' + sc, label: 'dialog ' + sc, kind: 'dialog', effect: false, faults: [{ type: 'dialog-stuck', text: 'the dialog ' + sc + ' has no working way to close it (' + closed + ')' }] });
            await evaluate(cdp, '(() => { const m = window.__crawl.modal(); if (m) m.classList.add("hidden"); })()');
            if (++stuck > 3) break;
          }
          continue;
        }
        break;
      }
      visited.add(next.key);
      const label = (next.text || next.title || next.id || next.tag).slice(0, 60);
      const kind = next.tag === 'select' ? 'select' : (next.type === 'checkbox' || next.type === 'radio') ? next.type : next.ctl ? next.tag : 'clickable';
      const runs = next.tag === 'select'
        ? (next.options || []).filter((o) => !o.disabled).map((o) => ({ option: o }))
        : [{}];
      for (const run of runs) {
        const prep = await evaluate(cdp, 'window.__crawl.prep(' + JSON.stringify(next.key) + ')');
        if (prep.gone) break;
        await sleep(150);
        await evaluate(cdp, 'window.__crawl.reset()');
        await sleep(200);
        const idle = await evaluate(cdp, 'window.__crawl.take()');
        await evaluate(cdp, 'window.__crawl.reset()');
        events.length = 0; stdoutDelta();
        const beforeView = (await pageState()).view;
        const faults = [];
        if (run.option) {
          await evaluate(cdp, 'window.__crawl.choose(' + JSON.stringify(next.key) + ',' + JSON.stringify(run.option.value) + ')');
        } else if (prep.covered) {
          faults.push({ type: 'covered', text: 'something else sits on top of it: ' + prep.covered });
        } else {
          await clickAt(prep.x, prep.y);
        }
        await sleep(next.nav ? 1200 : 750);
        const t = await evaluate(cdp, 'window.__crawl.take()').catch(() => ({ muts: [], ipc: [], blocked: [], dialogs: [], opens: [], prompts: [], scrolled: false }));
        const idleSet = new Set(idle.muts);
        const newMuts = (t.muts || []).filter((m) => !idleSet.has(m));
        for (const e of events.splice(0)) if (e.type === 'exception' || e.type === 'console-error') faults.push(e);
        else if (e.type === 'file-chooser') t.dialogs.push(e.text);
        faults.push(...stdoutDelta());
        for (const p of t.prompts || []) faults.push({ type: 'window-prompt', text: 'uses window.prompt, which Electron does not show: ' + p });
        const effect = !!(newMuts.length || t.ipc.length || t.blocked.length || t.dialogs.length || t.opens.length || t.scrolled || t.formChanged || t.view !== beforeView || (t.prompts || []).length);
        const quietOk = kind === 'select' || kind === 'checkbox' || kind === 'radio' || next.quiet;
        if (!effect && !prep.covered && !quietOk) faults.push({ type: 'no-effect', text: 'nothing changed on screen and no call was made' });
        const rec = { view, key: next.key + (run.option ? '|option=' + run.option.value : ''), label: label + (run.option ? ' -> ' + run.option.text : ''), kind, effect, faults, ipc: t.ipc, blocked: t.blocked, dialogs: t.dialogs, opens: t.opens, changed: newMuts.slice(0, 6) };
        report.clicks.push(rec);
        if (vrec) vrec.clicks = (vrec.clicks || 0) + 1;
        log('  ' + (faults.length ? 'FAULT ' : 'ok    ') + view + ' | ' + rec.label + (faults.length ? '  -> ' + faults.map((f) => f.type + ': ' + f.text).join(' || ').slice(0, 300) : '') + (t.blocked.length ? '  [guarded: ' + t.blocked.join(', ') + ']' : ''));
      }
    }
  };

  // ── Every view, then the shell around them ──
  for (const view of VIEWS) {
    if (onlyViews && !onlyViews.includes(view)) continue;
    events.length = 0; stdoutDelta();
    const shown = await gotoView(view);
    const navFaults = events.splice(0).filter((e) => e.type === 'exception' || e.type === 'console-error').concat(stdoutDelta());
    const empty = shown ? await evaluate(cdp, `(() => { const v = document.getElementById('view-${view}'); return v ? v.innerText.replace(/\\s+/g, ' ').trim().length : 0; })()`) : 0;
    report.views.push({ view, shown, textLength: empty, clicks: 0, navFaults });
    report.clicks.push({ view, key: view + '|nav', label: 'open ' + view, kind: 'nav', effect: shown, faults: navFaults.concat(shown ? [] : [{ type: 'view-not-shown', text: 'the sidebar entry did not show the ' + view + ' view (' + JSON.stringify(lastClickInfo) + ', view now ' + (await pageState()).view + ')' }]) });
    log('VIEW ' + view + (shown ? ' shown' : ' NOT SHOWN') + (navFaults.length ? ' with ' + navFaults.length + ' error(s)' : ''));
    if (!shown || NAV_ONLY.has(view)) {
      if (NAV_ONLY.has(view)) report.skipped.push({ view, key: view + '|*', label: 'controls inside ' + view, reason: 'owned by its own pass today; only the screen opening is checked' });
      continue;
    }
    await crawlScope(view);
  }
  if (!onlyViews || onlyViews.includes('shell')) {
    report.views.push({ view: 'shell', shown: true, clicks: 0 });
    if ((await pageState()).view === 'chat') await gotoView('schedule');   // the floating chat shows on every view but DASH's
    log('SHELL (sidebar, title bar, floating chat)');
    await crawlScope('shell');
  }
  await sleep(1500);
  const late = events.splice(0).filter((e) => e.type === 'exception' || e.type === 'console-error').concat(stdoutDelta());
  if (late.length) report.clicks.push({ view: 'end', key: 'end|late', label: 'errors after the last click', kind: 'settle', effect: true, faults: late });
  await finish();
})().catch((e) => { console.error('crawl failed:', e && e.stack || e); process.exit(2); });

function markdown(r) {
  const s = r.summary;
  const esc = (t) => String(t == null ? '' : t).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    '# FacultyMind UI crawl', '',
    'Started ' + r.startedAt + ', finished ' + r.finishedAt + '. Throwaway profile: `' + r.profile + '`.', '',
    '| Views visited | Controls clicked | Faults | Controls with faults | Skipped |', '|---|---|---|---|---|',
    '| ' + s.viewsVisited + ' of ' + s.viewsTried + ' | ' + s.controlsClicked + ' | ' + s.faults + ' | ' + s.controlsWithFaults + ' | ' + s.skipped + ' |', '',
    'Faults by type: ' + (Object.keys(s.byType).length ? Object.entries(s.byType).map(([k, v]) => k + ' ' + v).join(', ') : 'none'), '',
    '## Views', '', '| View | Shown | Clicks |', '|---|---|---|',
    ...r.views.map((v) => '| ' + v.view + ' | ' + (v.shown ? 'yes' : '**no**') + ' | ' + (v.clicks || 0) + ' |'), '',
    '## Faults', '', '| View | Control | Type | Detail |', '|---|---|---|---|',
    ...r.clicks.filter((c) => c.faults.length).flatMap((c) => c.faults.map((f) => '| ' + esc(c.view) + ' | ' + esc(c.label) + ' | ' + f.type + ' | ' + esc(f.text).slice(0, 220) + ' |')), '',
    '## Skipped (not clicked)', '', '| View | Control | Why |', '|---|---|---|',
    ...r.skipped.map((k) => '| ' + esc(k.view) + ' | ' + esc(k.label) + ' | ' + esc(k.reason) + ' |'), '',
    '## Guarded calls (clicked; the outside call was answered in the page)', '',
    ...[...new Set(r.clicks.flatMap((c) => (c.blocked || []).map((b) => c.view + ': ' + c.label + ' -> ' + b)))].map((b) => '- ' + esc(b)), '',
  ];
  if (r.notes.length) lines.push('## Notes', '', ...r.notes.map((n) => '- ' + n), '');
  return lines.join('\n');
}
