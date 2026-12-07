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
