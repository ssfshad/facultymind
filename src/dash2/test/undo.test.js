'use strict';
// "Undo that" / "you made a mistake": reverse the latest task's changes, newest first, and say honestly what could
// not be reversed. Real folders and files; a fake Recycle Bin that really moves things aside and can restore them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSystem } = require('../companion/src/hands/system');

function setup(extra = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-undo-'));
  const home = path.join(base, 'Users', 'tester'); const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  let n = 0;
  const sys = createSystem(Object.assign({
    home, userData: path.join(home, 'AppData', 'DASH'), getPath: (x) => path.join(home, x[0].toUpperCase() + x.slice(1)),
    trash: async (p) => { n++; fs.renameSync(p, path.join(bin, n + '-' + path.basename(p))); },
    // the newest bin entry with exactly that name goes back where it was, like the real Recycle Bin
    restore: async (orig) => {
      const hits = fs.readdirSync(bin).map((f) => ({ f, m: /^(\d+)-(.+)$/.exec(f) })).filter((x) => x.m && x.m[2] === path.basename(orig)).sort((a, b) => Number(b.m[1]) - Number(a.m[1]));
      if (!hits.length || fs.existsSync(orig)) return false;
      fs.renameSync(path.join(bin, hits[0].f), orig); return true;
    },
    driveKind: async () => 'Fixed',
  }, extra));
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const read = (rel) => fs.readFileSync(path.join(home, rel), 'utf8');
  const has = (rel) => fs.existsSync(path.join(home, rel));
  return { sys, home, bin, w, read, has };
}
const R = (n) => ({ runId: n });   // a task's id: undo reverses the latest task only

test('nothing yet', async () => {
  const u = await setup().sys.undo();
  assert.equal(u.ok, false); assert.match(u.report, /nothing I can undo/);
});

test('a move goes back; a second undo has nothing left of that task', async () => {
  const t = setup(); t.w('Downloads/a.txt', 'A');
  await t.sys.actions.file_move({ from: 'Downloads/a.txt', to: 'Documents' }, R(1));
  assert.ok(t.has('Documents/a.txt'));
  const u = await t.sys.undo();
  assert.equal(u.ok, true); assert.match(u.report, /^Moved a\.txt back to/);
  assert.equal(t.read('Downloads/a.txt'), 'A'); assert.equal(t.has('Documents/a.txt'), false);
  assert.equal((await t.sys.undo()).ok, false);
});

test('a move that REPLACED a file brings the replaced file back too', async () => {
  const t = setup(); t.w('Downloads/r.txt', 'NEW'); t.w('Documents/r.txt', 'OLD');
  await t.sys.actions.file_move({ from: 'Downloads/r.txt', to: 'Documents', overwrite: true }, R(1));
  assert.equal(t.read('Documents/r.txt'), 'NEW');
  const u = await t.sys.undo();
  assert.equal(u.ok, true); assert.match(u.report, /brought back the one it had replaced/);
  assert.equal(t.read('Downloads/r.txt'), 'NEW'); assert.equal(t.read('Documents/r.txt'), 'OLD');
});

test('a copy is removed; one that replaced a file brings back the OLD one (not the copy)', async () => {
  const t = setup(); t.w('Downloads/c.txt', 'COPY'); t.w('Documents/c.txt', 'ORIGINAL');
  await t.sys.actions.file_copy({ from: 'Downloads/c.txt', to: 'Documents', overwrite: true }, R(1));
  assert.equal(t.read('Documents/c.txt'), 'COPY');
  assert.equal((await t.sys.undo()).ok, true);
  assert.equal(t.read('Documents/c.txt'), 'ORIGINAL');
  assert.ok(t.has('Downloads/c.txt'));                       // the source was never touched
  const p = setup(); p.w('Downloads/p.txt', 'P');
  await p.sys.actions.file_copy({ from: 'Downloads/p.txt', to: 'Documents' }, R(1));
  assert.equal((await p.sys.undo()).ok, true); assert.equal(p.has('Documents/p.txt'), false);
});

test('rename, delete (restored from the Recycle Bin) and a new folder: one undo, newest first', async () => {
  const t = setup(); t.w('Documents/old.txt', 'x'); t.w('Documents/del.txt', 'D');
  await t.sys.actions.file_mkdir({ path: 'Documents/New' }, R(1));
  await t.sys.actions.file_rename({ path: 'Documents/old.txt', new_name: 'new.txt' }, R(1));
  await t.sys.actions.file_delete({ path: 'Documents/del.txt' }, R(1));
  assert.equal(t.has('Documents/del.txt'), false);
  const u = await t.sys.undo();
  assert.equal(u.ok, true); assert.equal(u.done.length, 3);
  assert.equal(t.read('Documents/del.txt'), 'D'); assert.ok(t.has('Documents/old.txt'));
  assert.equal(t.has('Documents/new.txt'), false); assert.equal(t.has('Documents/New'), false);
});

test('a new folder that now has things in it is left alone', async () => {
  const t = setup();
  await t.sys.actions.file_mkdir({ path: 'Documents/Keep' }, R(1));
  t.w('Documents/Keep/mine.txt', 'mine');
  const u = await t.sys.undo();
  assert.equal(u.ok, false); assert.match(u.report, /Left alone: Keep has things in it/);
  assert.ok(t.has('Documents/Keep/mine.txt'));
});

test('things that changed since are left alone and said so, never overwritten', async () => {
  const t = setup(); t.w('Downloads/a.txt', 'A');
  await t.sys.actions.file_move({ from: 'Downloads/a.txt', to: 'Documents' }, R(1));
  t.w('Downloads/a.txt', 'SOMETHING ELSE');
  const u = await t.sys.undo();
  assert.equal(u.ok, false); assert.match(u.report, /so I left it/);
  assert.equal(t.read('Downloads/a.txt'), 'SOMETHING ELSE'); assert.equal(t.read('Documents/a.txt'), 'A');
  const t2 = setup(); t2.w('Documents/d.txt', 'D');
  await t2.sys.actions.file_delete({ path: 'Documents/d.txt' }, R(1));
  t2.w('Documents/d.txt', 'NEWER');
  assert.match((await t2.sys.undo()).report, /did not restore the deleted one/);
  assert.equal(t2.read('Documents/d.txt'), 'NEWER');
});

test('a batch move is reversed file by file', async () => {
  const t = setup(); t.w('Downloads/1.pdf', '1'); t.w('Downloads/2.pdf', '2'); t.w('Downloads/n.txt', 'n'); fs.mkdirSync(path.join(t.home, 'Documents', 'Papers'));
  await t.sys.actions.file_move({ from: 'Downloads', to: 'Documents/Papers', kind: 'pdf' }, R(1));
  assert.equal(fs.readdirSync(path.join(t.home, 'Documents', 'Papers')).length, 2);
  const u = await t.sys.undo();
  assert.equal(u.ok, true); assert.match(u.report, /moved 2 files back to Downloads/i);
  assert.deepEqual(fs.readdirSync(path.join(t.home, 'Downloads')).sort(), ['1.pdf', '2.pdf', 'n.txt']);
});

test('the clipboard goes back to what it was, unless you copied something since', async () => {
  let held = 'my own text';
  const t = setup({ clipboard: { writeText: (x) => { held = x; }, readText: () => held } });
  await t.sys.actions.clipboard_write({ text: 'from dash' }, R(1));
  assert.equal(held, 'from dash');
  assert.match((await t.sys.undo()).report, /put your previous clipboard back/i); assert.equal(held, 'my own text');
  await t.sys.actions.clipboard_write({ text: 'again' }, R(2)); held = 'you copied this yourself';
  const u = await t.sys.undo(); assert.equal(u.ok, false); assert.equal(held, 'you copied this yourself');
});

test('windows: minimize comes back (restore); close cannot be undone and says so', async () => {
  const calls = [];
  const probe = { request: async () => ({ windows: [{ hwnd: 7, title: 'Notes - Notepad', process: 'notepad' }] }) };
  const hands = { request: async (op, p) => { calls.push([op, p.verb]); return { ok: true }; } };
  const t = setup({ probe, hands });
  await t.sys.actions.window({ op: 'minimize', title: 'notepad' }, R(1));
  assert.match((await t.sys.undo()).report, /restored "Notes - Notepad"/i);
  assert.deepEqual(calls.map((c) => c[1]), ['minimize', 'restore']);
  await t.sys.actions.window({ op: 'close', title: 'notepad' }, R(2));
  const u = await t.sys.undo(); assert.equal(u.ok, false); assert.match(u.report, /I cannot undo: closing a window/);
});

test('only the latest task is undone, and what has no way back is reported honestly', async () => {
  const t = setup(); t.w('Downloads/a.txt', 'A'); t.w('Downloads/b.txt', 'B');
  await t.sys.actions.file_move({ from: 'Downloads/a.txt', to: 'Documents' }, R(1));          // an earlier task
  await t.sys.actions.file_move({ from: 'Downloads/b.txt', to: 'Documents' }, R(2));          // the latest task...
  t.sys.noteDone(2, 'type'); t.sys.noteDone(2, 'type'); t.sys.noteDone(2, 'click'); t.sys.noteDone(2, 'scroll');   // ...also typed and clicked (scroll is harmless: not noted)
  await t.sys.actions.run_command({ command: 'Write-Output hi' }, R(2));
  const u = await t.sys.undo();
  assert.equal(u.ok, true);
  assert.match(u.report, /^Moved b\.txt back/);
  assert.match(u.report, /I cannot undo: .*a command/); assert.match(u.report, /2 x typing/); assert.match(u.report, /a click/);
  assert.ok(t.has('Downloads/b.txt')); assert.ok(t.has('Documents/a.txt'));                   // run 1 untouched
  assert.equal((await t.sys.undo()).ok, true);                                                // "undo" again goes one task further back
  assert.ok(t.has('Downloads/a.txt'));
});

test('a task that only typed and clicked says it cannot undo that', async () => {
  const t = setup(); t.sys.noteDone(5, 'type'); t.sys.noteDone(5, 'click');
  const u = await t.sys.undo();
  assert.equal(u.ok, false); assert.match(u.report, /could not undo anything/); assert.match(u.report, /I cannot undo: /); assert.match(u.report, /typing/); assert.match(u.report, /a click/);
});

test('a harmless read-only command leaves nothing to undo', async () => {
  const t = setup();
  await t.sys.actions.run_command({ command: 'hostname' }, R(1));
  assert.equal(t.sys.journalSize(), 0);
});
