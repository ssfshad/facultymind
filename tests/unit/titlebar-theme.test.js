'use strict';
// TITLEBAR-THEME (2026-12-25): the native caption buttons (minimise, maximise, close: the SHELL-P4 overlay) stayed dark
// in the light theme. preload exposes window.setTitleBarTheme(theme); main answers with setTitleBarOverlay in the
// theme's colours. The real preload.js in a vm with a fake electron; main.js booted on the fake Electron.
// The renderer call (where the theme is applied, src/renderer/js/app.js) is outside this change.

const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DARK = { color: '#09090b', symbolColor: '#a1a1aa', height: 48 };
const LIGHT = { color: '#f9fafb', symbolColor: '#52525b', height: 48 };

test('preload: window.setTitleBarTheme sends only "light" or "dark"', () => {
  const sent = [];
  let api = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (key, value) => { if (key === 'api') api = value; } },
    ipcRenderer: { send: (ch, ...a) => { sent.push([ch, ...a]); }, invoke: () => Promise.resolve(), on() {}, removeListener() {}, removeAllListeners() {} },
  };
  const ctx = { require: (m) => { if (m === 'electron') return electron; throw new Error(`the sandboxed preload cannot load ${m}`); }, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(h.ROOT, 'src/main/preload.js'), 'utf8'), ctx);
  assert.equal(typeof api.window.setTitleBarTheme, 'function');
  api.window.setTitleBarTheme('light');
  api.window.setTitleBarTheme('dark');
  api.window.setTitleBarTheme('<b>purple</b>');
  assert.deepEqual(sent, [['window:titlebar-theme', 'light'], ['window:titlebar-theme', 'dark'], ['window:titlebar-theme', 'dark']]);
});

test('main: the overlay takes the theme colours; dark is what the window opens with', async () => {
  await h.bootMain();
  const { BrowserWindow } = require('electron');
  const wins = BrowserWindow.getAllWindows();
  const calls = [];
  for (const w of wins) w.setTitleBarOverlay = (o) => { calls.push({ ...o }); };
  const on = h.ipcListeners.get('window:titlebar-theme');
  assert.equal(typeof on, 'function', 'a handler is registered');
  on({}, 'light');
  on({}, 'dark');
  on({}, 'purple');
  if (process.platform === 'darwin') { assert.equal(calls.length, 0, 'no overlay on macOS'); return; }
  assert.deepEqual(calls, [LIGHT, DARK, DARK]);
  const opened = wins.map(w => w.opts && w.opts.titleBarOverlay).find(Boolean);
  assert.deepEqual(opened, DARK, 'the dark colours are the ones the window opens with');
});
