'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../companion/src/learn/store');
const { createNames } = require('../companion/src/learn/names');
const { similarity } = require('../companion/src/reflex/soundslike');

function tree() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
  const mk = (rel, body) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); if (body !== undefined) fs.writeFileSync(p, body); else fs.mkdirSync(p, { recursive: true }); };
  mk('Documents/Invoices'); mk('Documents/Invoices/invoice march.pdf', 'x'); mk('Documents/Invoices/invoice april.pdf', 'x');
  mk('Documents/Physics Notes'); mk('Documents/Physics Notes/lab report final.docx', 'x');
  mk('Downloads/setup.exe', 'x'); mk('Downloads/node_modules/junk.js', 'x'); mk('Desktop/budget 2026.xlsx', 'x'); mk('Desktop/.hidden', 'x');
  return home;
}
const make = (home, extra = {}) => createNames({ store: createStore({ file: path.join(home, 'n.json'), fallback: () => ({}) }), homedir: home, similarity, ...extra });

test('the scan indexes folders and files two levels deep, skipping junk and hidden items', async () => {
  const home = tree(); const n = make(home);
  assert.ok(await n.scan() >= 7);
  assert.equal(n.candidates('junk').length, 0);          // node_modules is skipped
  assert.equal(n.candidates('hidden').length, 0);
});

test('a spoken or misheard name finds the right folder or file; ambiguity returns nothing', async () => {
  const home = tree(); const n = make(home); await n.scan();
  assert.equal(n.find('physics notes', { kind: 'dir' }).name, 'Physics Notes');
  assert.equal(n.find('physic notes', { kind: 'dir' }).name, 'Physics Notes');          // sounds close
  assert.equal(n.find('lab report').name, 'lab report final.docx');
  assert.equal(n.find('budget').name, 'budget 2026.xlsx');
  assert.equal(n.find('invoice', { kind: 'file' }), null);                              // march or april: not clear
  assert.equal(n.find('zzzz qqqq'), null);
});

test('habit breaks a tie: the invoice you open most wins', async () => {
  const home = tree(); const n = make(home); await n.scan();
  assert.equal(n.find('invoice', { kind: 'file' }), null);
  for (let i = 0; i < 6; i++) n.record('file', 'invoice april.pdf');
  assert.equal(n.find('invoice', { kind: 'file' }).name, 'invoice april.pdf');
});

test('vocabulary: only names used at least twice, most-used first, capped', () => {
  const home = tree(); const n = make(home);
  n.record('app', 'Notepad'); n.record('app', 'Notepad'); n.record('app', 'Notepad');
  n.record('folder', 'Physics Notes'); n.record('folder', 'Physics Notes');
  n.record('file', 'once only.txt');
  const v = n.vocabulary(5);
  assert.deepEqual(v, ['Notepad', 'Physics Notes']);
  assert.equal(n.vocabulary(1).length, 1);
});

test('search engine: only after 3 uses and a clear majority', () => {
  const n = make(tree());
  n.noteSearchEngine('bing'); n.noteSearchEngine('bing');
  assert.equal(n.searchEngine(), null);
  n.noteSearchEngine('bing'); n.noteSearchEngine('google');
  assert.equal(n.searchEngine(), 'bing');
  n.noteSearchEngine('google'); n.noteSearchEngine('google'); n.noteSearchEngine('google');
  assert.equal(n.searchEngine(), null);                 // no 60% majority any more
});

test('forget and clear', () => {
  const n = make(tree());
  n.record('site', 'youtube.com'); assert.equal(n.forget('site', 'YouTube.com'), true);
  n.record('app', 'Word'); assert.equal(n.clear(), 1);
});

// FOLDER-REDIRECT (seen live 2026-12-25): on a PC whose Documents is on another drive or in OneDrive,
// <home>\Documents is not where the person's files are. The folders Windows names are read too.
test('folders Windows keeps elsewhere are indexed, and one inside another is not listed twice', async () => {
  const home = tree();
  const moved = fs.mkdtempSync(path.join(os.tmpdir(), 'names-moved-'));
  const mk = (rel) => { const p = path.join(moved, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); };
  mk('Documents/Syllabus CSE 221.docx'); mk('Documents/Desktop/attendance sheet.xlsx');          // the Desktop lives inside Documents
  const n = make(home, { extraRoots: [path.join(moved, 'Documents'), path.join(moved, 'Documents', 'Desktop')] });
  await n.scan();
  assert.equal(n.find('syllabus cse 221').path, path.join(moved, 'Documents', 'Syllabus CSE 221.docx'));
  assert.equal(n.find('attendance sheet').path, path.join(moved, 'Documents', 'Desktop', 'attendance sheet.xlsx'));
  assert.equal(n.candidates('attendance sheet').filter((c) => /attendance sheet\.xlsx$/.test(c.path || c.name || '')).length <= 1, true, 'listed once');
  assert.equal(n.find('budget').name, 'budget 2026.xlsx', 'the usual folders are still read');
});

test('file skills make and open things where Windows says the folder is', () => {
  const FileSkills = require('../companion/src/learn/fileskills');
  const names = { find: () => null, size: () => 0 };
  const home = path.join('C:', 'Users', 'sam');
  const folder = (k) => ({ documents: 'D:\Documents', desktop: 'D:\Documents\Desktop', downloads: 'E:\Downloads' }[k] || '');
  const mk = FileSkills.plan('create a folder called Exams', { names, home, folder });
  assert.deepEqual(mk.steps, [{ name: 'file_mkdir', args: { path: path.join('D:\Documents', 'Exams') } }]);
  assert.equal(mk.say, 'Making a folder called Exams in Documents.');
  assert.equal(FileSkills.plan('make a folder called Scans on my desktop', { names, home, folder }).steps[0].args.path, path.join('D:\Documents\Desktop', 'Scans'));
  assert.equal(FileSkills.plan('create notes.txt saying quiz on Monday', { names, home, folder }).steps[0].args.path, path.join('D:\Documents', 'notes.txt'));
  assert.equal(FileSkills.plan('open the downloads folder', { names, home, folder }).steps[0].args.path, 'E:\Downloads');
  // No answer from Windows for a folder (or none asked): the usual place under the home folder.
  assert.equal(FileSkills.plan('create a folder called Exams in pictures', { names, home, folder }).steps[0].args.path, path.join(home, 'Pictures', 'Exams'));
  assert.equal(FileSkills.plan('create a folder called Exams', { names, home }).steps[0].args.path, path.join(home, 'Documents', 'Exams'));
  assert.equal(FileSkills.plan('create a folder called Exams', { names, home, folder: () => { throw new Error('no such folder'); } }).steps[0].args.path, path.join(home, 'Documents', 'Exams'));
});
