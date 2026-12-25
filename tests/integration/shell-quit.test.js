'use strict';
// SHELL-P9: quitting makes no AI call and is quick; stored reflections stay in the database but are no
// longer put into prompts; FacultyMind started again while it is closing opens again afterwards.
// Through the real main.js on the harness's fake Electron (temp userData). Own file: it ends with the
// quit, which closes the database.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require(path.join(h.ROOT, 'node_modules', 'better-sqlite3'));

const electron = require('electron');   // the harness fake
const appEvents = {};
let relaunches = 0, quitCalls = 0, focused = 0, quitDone;
const quitPromise = new Promise(r => { quitDone = r; });

before(async () => {
  const on = electron.app.on;
  electron.app.on = function (ev, fn) { (appEvents[ev] = appEvents[ev] || []).push(fn); return on.call(this, ev, fn); };
  electron.app.quit = () => { quitCalls++; quitDone(); };
  electron.app.relaunch = () => { relaunches++; };
  await h.bootMain();
  const win = electron.BrowserWindow.getAllWindows()[0];
  win.isMinimized = () => false;
  win.restore = () => {};
  win.focus = () => { focused++; };
});
after(() => h.src('modules/security/auth').endSession());

const fire = (ev, ...args) => { for (const fn of appEvents[ev] || []) fn(...args); };
const dbFile = () => path.join(h.tmpRoot, 'userData', 'facultymind.db');

test('stored reflections stay in the database and are no longer put into prompts', () => {
  const db = h.src('database/db').getDb();
  db.prepare("INSERT INTO ai_reflections (reflection_date, synthesis_text, action_items) VALUES ('2026-12-24', 'REFLECTION-MARKER: I could not reach the network', '')").run();
  const ctx = h.src('modules/memory/memory-manager').buildContext();
  assert.ok(ctx.includes('MY IDENTITY'), 'the rest of the memory is still there');
  assert.ok(!ctx.includes('REFLECTION-MARKER'), 'a reflection reached the prompt memory');
  assert.doesNotMatch(ctx, /DAILY REFLECTION/);
});

test('a second launch while FacultyMind runs brings its window forward, nothing else', () => {
  fire('second-instance', {}, [], process.cwd());
  assert.equal(focused, 1);
  assert.equal(relaunches, 0);
});

test('quit: no model call, done well inside the cap, and a launch during the cleanup reopens FacultyMind', async () => {
  // What the old quit needed to call the model: a provider that needs no key (Claude login)
  assert.equal((await h.invoke('ai:model-switch', 'claude-login')).ok, true);
  const router = h.src('modules/ai/model-router');
  const real = { send: router.send, classifyIntent: router.classifyIntent };
  let modelCalls = 0;
  router.send = async () => { modelCalls++; return { text: 'a reflection' }; };
  router.classifyIntent = async () => { modelCalls++; return { intent: 'GENERAL_CHAT' }; };
  const reflections = h.src('database/db').getDb().prepare('SELECT COUNT(*) n FROM ai_reflections').get().n;
  try {
    const t0 = Date.now();
    let prevented = false;
    fire('before-quit', { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true, 'the quit waits for the cleanup');
    fire('second-instance', {}, [], process.cwd());   // started again while closing
    fire('second-instance', {}, [], process.cwd());   // and again: one reopening is enough
    await quitPromise;
    const ms = Date.now() - t0;
    assert.equal(modelCalls, 0, 'quitting called the model');
    assert.ok(ms < 2000, `the cleanup took ${ms} ms`);
    assert.equal(quitCalls, 1);
    assert.equal(relaunches, 1, 'FacultyMind reopens once the cleanup is done');
  } finally { Object.assign(router, real); }
  // nothing was written or deleted at quit
  const db = new Database(dbFile(), { readonly: true });
  try { assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_reflections').get().n, reflections); }
  finally { db.close(); }
});

test('the quit code itself: no model call in quitCleanup, a cap of a few seconds', () => {
  const main = fs.readFileSync(path.join(h.ROOT, 'src/main/main.js'), 'utf8');
  const body = main.slice(main.indexOf('async function quitCleanup'), main.indexOf("app.on('before-quit'"));
  assert.doesNotMatch(body, /\.send\(|storeReflection|classifyIntent/);
  const cap = Number(/const QUIT_CAP_MS = (\d+);/.exec(main)[1]);
  assert.ok(cap <= 5000, `quit cap ${cap} ms`);
});
