'use strict';
// M1 (DASH-W8): the default session's permission fallback. Only FacultyMind's own pages
// (main window, DASH home webview, DASH's own file:// windows) get media (audio),
// clipboard-sanitized-write and notifications. Portal webviews get nothing.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const { createPermissionFallback, DASH_ROOT_URL } = require(path.join(h.ROOT, 'src/main/dash2-permissions'));

function wc(url, type = 'window') {
  return { destroyed: false, getURL: () => url, getType: () => type, isDestroyed() { return this.destroyed; } };
}
const fmIndex = pathToFileURL(path.join(h.ROOT, 'src/renderer/index.html')).href;
const homeUrl = pathToFileURL(path.join(h.ROOT, 'src/dash2/companion/home/index.html')).href;
const padUrl = pathToFileURL(path.join(h.ROOT, 'src/dash2/companion/renderer/touch-pad.html')).href;

function setup() {
  const main = wc(fmIndex);
  const home = wc(homeUrl + '?embed=fm', 'webview');
  const allow = createPermissionFallback({ getMainContents: () => main, getHomeContents: () => home });
  return { main, home, allow };
}

describe('dash2-permissions: own pages', () => {
  test('main window, DASH home and DASH windows get mic, clipboard write and notifications', () => {
    const { main, home, allow } = setup();
    const pad = wc(padUrl + '#x');
    for (const page of [main, home, pad]) {
      assert.equal(allow(page, 'media', { mediaTypes: ['audio'] }), true);
      assert.equal(allow(page, 'media', { mediaType: 'audio' }), true, 'permission check form');
      assert.equal(allow(page, 'clipboard-sanitized-write', {}), true);
      assert.equal(allow(page, 'notifications', {}), true);
    }
  });

  test('own pages are denied the camera, clipboard reads, location and the rest', () => {
    const { main, home, allow } = setup();
    for (const page of [main, home]) {
      assert.equal(allow(page, 'media', { mediaTypes: ['audio', 'video'] }), false, 'camera');
      assert.equal(allow(page, 'media', { mediaType: 'video' }), false, 'camera (check)');
      for (const p of ['clipboard-read', 'geolocation', 'display-capture', 'openExternal', 'midiSysex', 'hid', 'serial', 'usb', 'pointerLock', 'unknown']) {
        assert.equal(allow(page, p, {}), false, p);
      }
    }
  });

  test('the home getter is read on every call (the home webview attaches late)', () => {
    let home = null;
    const late = wc(homeUrl, 'webview');
    const allow = createPermissionFallback({ getMainContents: () => null, getHomeContents: () => home });
    assert.equal(allow(late, 'media', {}), false, 'not yet adopted');
    home = late;
    assert.equal(allow(late, 'media', {}), true);
  });
});

describe('dash2-permissions: everything else is denied', () => {
  test('remote https pages in webviews (DIU portal, BLC) get nothing', () => {
    const { allow } = setup();
    for (const url of ['https://teacherportal.diu.edu.bd/', 'https://elearn.daffodilvarsity.edu.bd/course/1']) {
      const portal = wc(url, 'webview');
      for (const p of ['media', 'clipboard-read', 'clipboard-sanitized-write', 'geolocation', 'notifications']) {
        assert.equal(allow(portal, p, { mediaTypes: ['audio'] }), false, url + ' ' + p);
      }
    }
  });

  test('a file:// webview that is not the adopted home is denied, even under src/dash2', () => {
    const { allow } = setup();
    assert.equal(allow(wc(homeUrl, 'webview'), 'media', {}), false);
    assert.equal(allow(wc(padUrl, 'webview'), 'media', {}), false);
  });

  test('other windows: remote, data:, file:// outside src/dash2, look-alike prefixes', () => {
    const { allow } = setup();
    const outside = pathToFileURL(path.join(h.ROOT, 'src/renderer/index.html')).href;
    const lookalike = DASH_ROOT_URL.replace(/\/$/, '') + '-evil/x.html';
    for (const url of ['https://evil.example/', 'data:text/html,hi', outside, lookalike, 'file:///C:/Windows/win.ini', '']) {
      assert.equal(allow(wc(url), 'media', {}), false, url);
    }
  });

  test('null, destroyed or broken webContents are denied', () => {
    const { main, allow } = setup();
    assert.equal(allow(null, 'media', {}), false);
    assert.equal(allow(undefined, 'notifications', {}), false);
    main.destroyed = true;
    assert.equal(allow(main, 'media', {}), false);
    const broken = { getURL() { throw new Error('gone'); }, getType: () => 'window', isDestroyed: () => false };
    assert.equal(allow(broken, 'media', {}), false);
    const throwing = createPermissionFallback({ getMainContents() { throw new Error('x'); }, getHomeContents: () => null });
    assert.equal(throwing(wc('https://x.example/'), 'media', {}), false);
  });
});

describe('dash2-permissions: wiring', () => {
  test('dash2-host passes this fallback to initCompanion (no allow-all)', () => {
    const src = fs.readFileSync(path.join(h.ROOT, 'src/main/dash2-host.js'), 'utf8');
    assert.ok(/permissionFallback:\s*require\('\.\/dash2-permissions'\)\.createPermissionFallback\(/.test(src));
    assert.ok(!/permissionFallback:\s*\(\)\s*=>\s*true/.test(src), 'no allow-all fallback');
  });

  test('DASH_ROOT_URL is the src/dash2 folder', () => {
    assert.equal(DASH_ROOT_URL, pathToFileURL(path.join(h.ROOT, 'src/dash2')).href + '/');
  });
});
