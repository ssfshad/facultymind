'use strict';
/**
 * dash2-permissions.js — M1 (DASH-W8): which pages may use the mic, the clipboard and
 * notifications.
 *
 * DASH's initCompanion sets the permission handlers on the default session. Its own rule
 * covers the knot overlay page; every other webContents asks this fallback. The default
 * session is shared with the DIU/BLC portal webviews, so a remote page must never get the
 * mic, the camera, clipboard reads or the location.
 *
 * Allowed callers (read on every call: the home webview attaches late):
 *   - FacultyMind's main window (chat mic, copy buttons)
 *   - the DASH home webview adopted by dash2-view.js (mic picker)
 *   - DASH's own windows: a non-webview whose page is a file:// URL under src/dash2
 * Allowed permissions: media (audio only), clipboard-sanitized-write, notifications.
 * Everything else, and every other webview (https portals included), is denied.
 */

const path = require('path');
const { pathToFileURL } = require('url');

const ALLOWED = new Set(['media', 'clipboard-sanitized-write', 'notifications']);
const DASH_ROOT_URL = pathToFileURL(path.join(__dirname, '..', 'dash2')).href.replace(/\/?$/, '/');

function alive(wc) {
  try { return Boolean(wc) && !(typeof wc.isDestroyed === 'function' && wc.isDestroyed()); } catch (_) { return false; }
}

function pageUrl(wc) {
  try {
    const u = new URL(String((wc.getURL && wc.getURL()) || ''));
    u.search = ''; u.hash = '';
    return u.href;
  } catch (_) { return ''; }
}

function isDashWindow(wc, rootUrl) {
  const type = typeof wc.getType === 'function' ? wc.getType() : '';
  if (type === 'webview') return false;
  const url = pageUrl(wc);
  return url.startsWith(rootUrl) && url.toLowerCase().startsWith('file:');
}

function wantsVideo(details) {
  if (!details) return false;
  if (details.mediaType === 'video') return true;
  return Array.isArray(details.mediaTypes) && details.mediaTypes.includes('video');
}

/**
 * opts: { getMainContents() -> webContents|null, getHomeContents() -> webContents|null, dashRootUrl? }
 * Returns (webContents, permission, details) -> boolean, for initCompanion's permissionFallback.
 */
function createPermissionFallback({ getMainContents, getHomeContents, dashRootUrl = DASH_ROOT_URL } = {}) {
  const get = (fn) => { try { return typeof fn === 'function' ? fn() : null; } catch (_) { return null; } };
  return function permissionFallback(wc, permission, details) {
    if (!alive(wc) || !ALLOWED.has(permission)) return false;
    if (permission === 'media' && wantsVideo(details)) return false;
    const main = get(getMainContents), home = get(getHomeContents);
    if (main && wc === main) return true;
    if (home && wc === home) return true;
    return isDashWindow(wc, dashRootUrl);
  };
}

/**
 * M1 follow-up (DASH-W8): main.js installs this on the default session at app ready, BEFORE DASH
 * starts, so a failed DASH start never leaves Electron's allow-all default. When DASH's
 * initCompanion starts it replaces both handlers with its own, which allow its overlay page
 * (DASH's rule) and pass every other webContents to hooks.permissionFallback: dash2-host gives
 * it a fallback from createPermissionFallback, so the rule for FacultyMind's pages stays the same.
 */
function installPermissionHandlers(session, fallback) {
  if (!session || typeof fallback !== 'function') return false;
  const safe = (wc, permission, details) => { try { return fallback(wc, permission, details) === true; } catch (_) { return false; } };
  session.setPermissionRequestHandler((wc, permission, cb, details) => cb(safe(wc, permission, details)));
  session.setPermissionCheckHandler((wc, permission, _origin, details) => safe(wc, permission, details));
  return true;
}

module.exports = { createPermissionFallback, installPermissionHandlers, ALLOWED, DASH_ROOT_URL };
