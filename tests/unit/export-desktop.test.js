'use strict';
// EXPORT-DESKTOP: a report the teacher exports is written to the real Desktop, wherever Windows keeps
// it, and never to a fixed <home>\Desktop path that may not exist (a Desktop moved by OneDrive or
// redirected to another drive). The helper on its own with real temp folders, then both PDF exports
// through the real IPC handlers of main.js (fake Electron; nothing under the real profile is touched).

const h = require('../helpers/harness');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportDir, writeExport } = h.src('utils/export-dir');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'fm-export-')); }
// A stand-in for os: the home folder is a temp folder with no "Desktop" in it, as on a PC whose Desktop was moved.
const homeAt = (dir) => ({ homedir: () => dir });

describe('exportDir: where an exported report goes', () => {
  test('the Desktop the system reports, also when it is not <home>\\Desktop', () => {
    const base = tmp(); const home = path.join(base, 'home'); const moved = path.join(base, 'OneDrive', 'Desktop');
    fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(moved, { recursive: true });
    const r = exportDir({ getPath: (n) => (n === 'desktop' ? moved : path.join(home, 'Documents')), os: homeAt(home) });
    assert.deepEqual(r, { dir: moved, place: 'Desktop' });
    assert.equal(fs.existsSync(path.join(home, 'Desktop')), false, 'nothing is created under the home folder');
  });

  test('a Desktop that is not there: Documents takes the file, and the answer says so', () => {
    const base = tmp(); const home = path.join(base, 'home'); const docs = path.join(home, 'Documents');
    fs.mkdirSync(docs, { recursive: true });
    const r = exportDir({ getPath: (n) => (n === 'desktop' ? path.join(base, 'gone', 'Desktop') : docs), os: homeAt(home) });
    assert.deepEqual(r, { dir: docs, place: 'Documents' });
  });

  test('neither Desktop nor Documents: the home folder; none of the three: a plain error', () => {
    const base = tmp(); const home = path.join(base, 'home'); fs.mkdirSync(home, { recursive: true });
    const nowhere = (n) => path.join(base, 'missing', n);
    assert.deepEqual(exportDir({ getPath: nowhere, os: homeAt(home) }), { dir: home, place: 'home folder' });
    assert.throws(() => exportDir({ getPath: nowhere, os: homeAt(path.join(base, 'no-home')) }), /could not be saved/);
  });

  test('a system that cannot answer at all still finds a folder', () => {
    const base = tmp(); const home = path.join(base, 'home'); fs.mkdirSync(path.join(home, 'Desktop'), { recursive: true });
    const r = exportDir({ getPath: () => { throw new Error('not ready'); }, os: homeAt(home) });
    assert.deepEqual(r, { dir: path.join(home, 'Desktop'), place: 'Desktop' });
    assert.equal(exportDir({ os: homeAt(home) }).place, 'Desktop');
  });

  test('a file named Desktop is not a folder to write into', () => {
    const base = tmp(); const home = path.join(base, 'home'); const docs = path.join(home, 'Documents');
    fs.mkdirSync(docs, { recursive: true }); fs.writeFileSync(path.join(base, 'Desktop'), 'x');
    const r = exportDir({ getPath: (n) => (n === 'desktop' ? path.join(base, 'Desktop') : docs), os: homeAt(home) });
    assert.equal(r.place, 'Documents');
  });

  test('writeExport writes the bytes and reports the path and the place', () => {
    const base = tmp(); const desk = path.join(base, 'Desk'); fs.mkdirSync(desk);
    const r = writeExport('Report.pdf', Buffer.from('%PDF-x'), { getPath: () => desk, os: homeAt(base) });
    assert.deepEqual(r, { path: path.join(desk, 'Report.pdf'), place: 'Desktop' });
    assert.equal(fs.readFileSync(r.path, 'utf8'), '%PDF-x');
  });
});

describe('IPC: both PDF exports use it', () => {
  before(async () => { await h.bootMain(); });
  after(() => h.src('modules/security/auth').endSession());
  const desktop = () => path.join(h.tmpRoot, 'desktop');        // what the fake app.getPath('desktop') answers
  const openWindows = () => require('electron').BrowserWindow.getAllWindows().length;

  test('shadsync:export-pdf saves the BAETE report on the Desktop the system reports', async () => {
    const before = openWindows();
    const r = await h.invoke('shadsync:export-pdf', '<html><body><h1>BAETE</h1></body></html>');
    assert.equal(r.ok, true, r.error);
    assert.equal(path.dirname(r.path), desktop());
    assert.match(path.basename(r.path), /^BAETE_Report_\d+\.pdf$/);
    assert.equal(r.place, 'Desktop');
    assert.equal(fs.readFileSync(r.path, 'utf8'), '%PDF-fake');
    assert.equal(openWindows(), before, 'the hidden print window is closed');
  });

  test('blooms:export-pdf saves the CLO mapping and the Syllabus report there too', async () => {
    const clo = await h.invoke('blooms:export-pdf', '<h1>CLO Mapping Report for ICE-301</h1>');
    assert.equal(clo.ok, true, clo.error);
    assert.equal(path.dirname(clo.path), desktop());
    assert.match(path.basename(clo.path), /^CLO_Mapping_ICE-301_[\dT-]+\.pdf$/);
    const syl = await h.invoke('blooms:export-pdf', '<h1>Syllabus Alignment Report</h1>');
    assert.equal(syl.ok, true, syl.error);
    assert.match(path.basename(syl.path), /^Syllabus_Alignment_Report_[\dT-]+\.pdf$/);
    assert.equal(syl.place, 'Desktop');
  });

  test('an export that fails still closes its hidden window and says why', async () => {
    const electron = require('electron');
    const before = openWindows();
    const real = electron.app.getPath;
    // Every folder the export could use is unusable: each is a file.
    const block = path.join(h.tmpRoot, 'blocked'); fs.writeFileSync(block, 'x');
    const realHome = os.homedir;
    electron.app.getPath = () => block; os.homedir = () => path.join(block, 'nope');
    try {
      const r = await h.invoke('shadsync:export-pdf', '<html></html>');
      assert.equal(r.ok, false); assert.match(r.error, /could not be saved/);
      assert.equal(openWindows(), before);
    } finally { electron.app.getPath = real; os.homedir = realHome; }
  });
});
