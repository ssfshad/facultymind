'use strict';
/**
 * dash2-view.js — DASH 2.0's dashboard (src/dash2/companion/home) shown inside
 * FacultyMind's DASH tab as a <webview> (DASH2-4).
 *
 * Why a <webview> and not a WebContentsView: it lives in the DOM, so modals,
 * the floating chat and toasts stay above it and CSS sizes it. The renderer
 * (js/dash-tabs.js) creates it lazily on the first non-Chat sub-tab, and only
 * once the host says DASH 2.0 is ready (until then it shows "DASH is starting…").
 *
 * main.js wiring (3 lines):
 *   const dash2View = require('./dash2-view');
 *   will-attach-webview, FIRST statement of the handler (before the deletes and
 *   the portal allow-list): if (dash2View.prepareWebview(webPreferences, params)) return;
 *   installNavigationGuards(win): dash2View.attach(win);
 *
 * dash2-host.js uses getHomeContents()/onHomeContents() for its home:* trust
 * check and pushes, setReady(true) once initCompanion is done (setReady(false)
 * at shutdown), and show(view) for "open the dashboard".
 */

const path = require('path');
const { pathToFileURL } = require('url');

const HOME_DIR = path.join(__dirname, '..', 'dash2', 'companion', 'home');
const HOME_FILE = path.join(HOME_DIR, 'index.html');
const HOME_PRELOAD = path.join(HOME_DIR, 'preload.js');
const VIEWS = ['start', 'mydash', 'saved', 'map', 'folders', 'settings'];

let mainWin = null;
let guest = null;
let pendingHome = false;
let ready = false;         // false until the host has registered home:* (setReady(true))
let ipcDone = false;
const hooked = new WeakSet();
const watchers = new Set();

function homeUrl() { return pathToFileURL(HOME_FILE).href; }
function isHomeSrc(src) { return String(src || '').split(/[?#]/)[0] === homeUrl(); }
function normView(view) {
  const v = view === 'dashboard' ? 'start' : String(view || 'start');
  return VIEWS.includes(v) ? v : 'start';
}

/** will-attach-webview: true when this is the home webview (prefs locked down here). */
function prepareWebview(webPreferences, params) {
  if (!webPreferences || !params || !isHomeSrc(params.src)) return false;
  delete webPreferences.preloadURL;
  webPreferences.preload = HOME_PRELOAD;
  webPreferences.nodeIntegration = false;
  webPreferences.nodeIntegrationInSubFrames = false;
  webPreferences.contextIsolation = true;
  webPreferences.sandbox = true;
  webPreferences.webSecurity = true;
  webPreferences.allowRunningInsecureContent = false;
  let packaged = false;
  try { packaged = !!require('electron').app.isPackaged; } catch (_) {}
  if (packaged) webPreferences.devTools = false;
  pendingHome = true;
  return true;
}

/** The guest that attached after prepareWebview: the one trusted home page. */
function adopt(wc) {
  guest = wc;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  wc.once('destroyed', () => { if (guest === wc) { guest = null; notify(null); } });
  notify(wc);
}

function notify(wc) { for (const fn of watchers) { try { fn(wc); } catch (_) {} } }

function sendMain(channel, value) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, value);
}

/** Hook the main window: adopt the home guest, register the renderer IPC once. */
function attach(win) {
  mainWin = win;
  if (!hooked.has(win.webContents)) {
    hooked.add(win.webContents);
    // DASH-W8: adopt by URL, not "whichever webview attaches next" (a portal webview could
    // attach in between). The guest's URL is still empty at did-attach-webview (checked on
    // Electron 32), so its first main-frame navigation decides; that comes before its preload.
    win.webContents.on('did-attach-webview', (_e, wc) => {
      if (!pendingHome || !wc) return;
      let now = '';
      try { now = wc.getURL ? wc.getURL() : ''; } catch (_) {}
      if (now) { if (isHomeSrc(now)) { pendingHome = false; adopt(wc); } return; }
      let decided = false;
      wc.on('did-start-navigation', (details, legacyUrl, _inPlace, legacyMain) => {
        const url = details && details.url !== undefined ? details.url : legacyUrl;
        const main = details && details.isMainFrame !== undefined ? details.isMainFrame : legacyMain;
        if (decided || main === false) return;
        decided = true;
        if (pendingHome && isHomeSrc(url)) { pendingHome = false; adopt(wc); }
      });
    });
  }
  if (ipcDone) return;
  ipcDone = true;
  const { ipcMain } = require('electron');
  ipcMain.handle('dash2:home', (event) => {
    if (!mainWin || mainWin.isDestroyed() || !event || event.sender !== mainWin.webContents) throw new Error('Untrusted caller.');
    return { url: homeUrl(), ready, views: VIEWS.slice() };
  });
}

/** Focus FacultyMind, open the DASH tab and the given sub-tab (default Dashboard). */
function show(view) {
  if (!mainWin || mainWin.isDestroyed()) return null;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  sendMain('dash2:show', { view: normView(view) });
  return mainWin;
}

function setReady(on) {
  ready = !!on;
  sendMain('dash2:ready', { ready });
}

module.exports = {
  HOME_FILE, HOME_PRELOAD, VIEWS, homeUrl, isHomeSrc, normView,
  prepareWebview, attach, show, setReady,
  isReady: () => ready,
  getHomeContents: () => (guest && !guest.isDestroyed() ? guest : null),
  getWindow: () => (mainWin && !mainWin.isDestroyed() ? mainWin : null),
  onHomeContents: (fn) => { watchers.add(fn); return () => watchers.delete(fn); },
};
