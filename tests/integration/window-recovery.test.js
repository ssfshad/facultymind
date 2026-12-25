'use strict';
// SHELL-P4: a dead or frozen window can be got out of. Through the real main.js on the harness's fake
// Electron: page reloads and native message boxes are harness spies, time is node:test's mock timers.

const h = require('../helpers/harness');
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');

const electron = require('electron');   // the harness fake
let win;
before(async () => {
  await h.bootMain();
  win = electron.BrowserWindow.getAllWindows()[0];
});
after(() => h.src('modules/security/auth').endSession());

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
const reloads = () => win.reloads || 0;
const lastBox = () => h.messageBoxes[h.messageBoxes.length - 1].opts;
async function withClock(fn) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  try { await fn(); } finally { mock.timers.reset(); }
}

test("native caption buttons: Windows' own minimise / maximise / close over the title bar", () => {
  assert.equal(win.opts.titleBarStyle, 'hidden');
  assert.deepEqual(win.opts.titleBarOverlay, { color: '#09090b', symbolColor: '#a1a1aa', height: 48 });
});

test('unresponsive, then responsive again: no question and no reload, not even after the old 5 s', () => withClock(async () => {
  const boxes = h.messageBoxes.length, before = reloads();
  win._events.unresponsive();
  mock.timers.tick(1000);
  win._events.responsive();
  mock.timers.tick(60 * 1000);
  await settle();
  assert.equal(h.messageBoxes.length, boxes, 'no question');
  assert.equal(reloads(), before, 'no reload');
}));

test('still frozen after 5 s: FacultyMind asks Wait or Reload, and Reload reloads once', () => withClock(async () => {
  const boxes = h.messageBoxes.length, before = reloads();
  h.dialogQueue.message.push({ response: 1 });   // Reload
  win._events.unresponsive();
  win._events.unresponsive();                    // Electron can say it twice: still one question
  mock.timers.tick(4900);
  await settle();
  assert.equal(h.messageBoxes.length, boxes, 'not asked before 5 s');
  mock.timers.tick(100);
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 1);
  assert.deepEqual(lastBox().buttons, ['Wait', 'Reload']);
  assert.equal(lastBox().cancelId, 0, 'Esc means Wait');
  assert.equal(reloads(), before + 1);
  win._events.responsive();   // the reloaded page answers: nothing more happens
  mock.timers.tick(60 * 1000);
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 1);
  assert.equal(reloads(), before + 1);
}));

test('the page answers while the question is open: the question closes and a late Reload does nothing', () => withClock(async () => {
  const before = reloads();
  let click;
  h.dialogQueue.message.push(new Promise(r => { click = r; }));   // the teacher has not answered yet
  win._events.unresponsive();
  mock.timers.tick(5000);
  await settle();
  const box = lastBox();
  assert.ok(box.signal && !box.signal.aborted, 'the question is open');
  win._events.responsive();
  assert.equal(box.signal.aborted, true, 'the question was closed when the page answered');
  click({ response: 1 });   // a Reload that comes too late
  await settle();
  mock.timers.tick(60 * 1000);
  await settle();
  assert.equal(reloads(), before, 'the pending action was dropped');
}));

test('Wait: asked again later while it stays frozen, and no more once it answers', () => withClock(async () => {
  const boxes = h.messageBoxes.length, before = reloads();
  h.dialogQueue.message.push({ response: 0 }, { response: 0 });   // Wait, Wait
  win._events.unresponsive();
  mock.timers.tick(5000);
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 1);
  mock.timers.tick(20 * 1000);
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 2, 'asked again');
  win._events.responsive();
  mock.timers.tick(5 * 60 * 1000);
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 2);
  assert.equal(reloads(), before, 'Wait never reloads');
}));

test('render-process-gone: reloaded at once, and again; the third in a row asks Reload or Quit natively', async () => {
  const before = reloads(), boxes = h.messageBoxes.length;
  const gone = () => win.webContents._events['render-process-gone']({}, { reason: 'oom', exitCode: -536870904 });
  gone();
  assert.equal(reloads(), before + 1, 'reloaded once');
  assert.equal(h.messageBoxes.length, boxes);
  gone();
  assert.equal(reloads(), before + 2);
  assert.equal(h.messageBoxes.length, boxes);
  h.dialogQueue.message.push({ response: 0 });   // Reload
  gone();
  await settle();
  assert.equal(h.messageBoxes.length, boxes + 1, 'a native message on the third');
  assert.deepEqual(lastBox().buttons, ['Reload', 'Quit']);
  assert.equal(reloads(), before + 3, 'reloaded because the teacher chose it, not by itself');
  // Quit is the other answer
  const quit = electron.app.quit;
  let quits = 0;
  electron.app.quit = () => { quits++; };
  try {
    h.dialogQueue.message.push({ response: 1 });
    gone();
    await settle();
    assert.equal(quits, 1);
    assert.equal(reloads(), before + 3);
  } finally { electron.app.quit = quit; }
});

test('crashes more than two minutes apart are not "in a row": the page is simply reloaded', () => withClock(async () => {
  const before = reloads(), boxes = h.messageBoxes.length;
  mock.timers.tick(3 * 60 * 1000);
  win.webContents._events['render-process-gone']({}, { reason: 'crashed', exitCode: 1 });
  await settle();
  assert.equal(reloads(), before + 1);
  assert.equal(h.messageBoxes.length, boxes);
}));

test('a crash while "not responding" is being asked: the question closes, the crash handling takes over', () => withClock(async () => {
  mock.timers.tick(10 * 60 * 1000);   // earlier crashes are long past
  const before = reloads();
  let click;
  h.dialogQueue.message.push(new Promise(r => { click = r; }));
  win._events.unresponsive();
  mock.timers.tick(5000);
  await settle();
  const box = lastBox();
  win.webContents._events['render-process-gone']({}, { reason: 'crashed', exitCode: 1 });
  assert.equal(box.signal.aborted, true, 'the question was closed');
  assert.equal(reloads(), before + 1, 'the crash reload');
  click({ response: 1 });
  await settle();
  mock.timers.tick(60 * 1000);
  await settle();
  assert.equal(reloads(), before + 1, 'the late answer does nothing');
}));
