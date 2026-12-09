'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSystem } = require('../companion/src/hands/system');
const FileSkills = require('../companion/src/learn/fileskills');
const Consent = require('../companion/src/hands/consent');

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-fw-'));
  const home = path.join(base, 'Users', 'tester');
  const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(base, 'Users', 'other'), { recursive: true });
  let n = 0;
  const sys = createSystem({
    home, userData: path.join(home, 'AppData', 'Roaming', 'DASH'),
    getPath: (x) => path.join(home, x[0].toUpperCase() + x.slice(1)),
    trash: async (p) => { n++; fs.renameSync(p, path.join(bin, n + '-' + path.basename(p))); },
    restore: async (orig) => { const f = fs.readdirSync(bin).find((x) => x.endsWith('-' + path.basename(orig))); if (!f) return false; fs.renameSync(path.join(bin, f), orig); return true; },
    driveKind: async () => 'Fixed',
  });
  return { base, home, sys, run: (a, ctx = { runId: 1 }) => sys.actions.file_write(a, ctx) };
}

test('file_write creates a new text file and undo removes it', async () => {
  const t = setup();
  const p = path.join(t.home, 'Desktop', 'bla.txt');
  const r = await t.run({ path: 'Desktop/bla.txt', text: 'hello' });
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(p, 'utf8'), 'hello');
  const u = await t.sys.undo();
  assert.equal(u.ok, true);
  assert.equal(fs.existsSync(p), false);
});

test('file_write never overwrites unless replace; replace restores the old one on undo', async () => {
  const t = setup();
  const p = path.join(t.home, 'Documents', 'a.md');
  fs.writeFileSync(p, 'old');
  const r = await t.run({ path: 'Documents/a.md', text: 'new' });
  assert.equal(r.ok, false); assert.match(r.report, /already exists/);
  assert.equal(fs.readFileSync(p, 'utf8'), 'old');
  const plan = await t.sys.plan({ name: 'file_write', args: { path: 'Documents/a.md', text: 'new', replace: true } }, {});
  assert.equal(plan.replace, true);
  assert.equal((await t.run({ path: 'Documents/a.md', text: 'new', replace: true }, { runId: 2 })).ok, true);
  assert.equal(fs.readFileSync(p, 'utf8'), 'new');
  assert.equal((await t.sys.undo()).ok, true);
  assert.equal(fs.readFileSync(p, 'utf8'), 'old');
});

test('file_write refuses programs, scripts, no extension, other users, app data, missing folders, big text', async () => {
  const t = setup();
  for (const f of ['x.exe', 'x.bat', 'x.ps1', 'x.js', 'x.vbs', 'x.cmd', 'x.lnk', 'x', 'x.txt.exe']) {
    const r = await t.run({ path: 'Desktop/' + f, text: 'a' });
    assert.equal(r.ok, false, f); assert.equal(fs.existsSync(path.join(t.home, 'Desktop', f)), false, f);
  }
  assert.equal((await t.run({ path: path.join(t.base, 'Users', 'other', 'a.txt'), text: 'a' })).ok, false);
  assert.equal((await t.run({ path: path.join(t.home, 'AppData', 'a.txt'), text: 'a' })).ok, false);
  assert.equal((await t.run({ path: 'Desktop/nope/a.txt', text: 'a' })).ok, false);
  assert.equal((await t.run({ path: 'Desktop/CON.txt', text: 'a' })).ok, false);
  assert.equal((await t.run({ path: 'Desktop/big.txt', text: 'x'.repeat(200001) })).ok, false);
  assert.equal((await t.run({ path: 'Desktop/ok.csv', text: 'a,b' })).ok, true);
});

test('file_write: the card names the file; a replace card is firm', async () => {
  const t = setup();
  const c = Consent.preview({ name: 'file_write', args: {} }, { plan: await t.sys.plan({ name: 'file_write', args: { path: 'Desktop/n.txt', text: 'hi' } }, {}) });
  assert.match(c.title, /Create "n.txt"/); assert.equal(c.firm, false);
  fs.writeFileSync(path.join(t.home, 'Desktop', 'n.txt'), 'x');
  const c2 = Consent.preview({ name: 'file_write', args: {} }, { plan: await t.sys.plan({ name: 'file_write', args: { path: 'Desktop/n.txt', text: 'hi', replace: true } }, {}) });
  assert.match(c2.title, /Replace/); assert.equal(c2.firm, true);
});

const names = { find: (n, o) => (o && o.kind === 'dir' && /lab/i.test(n) ? { path: 'C:\\Users\\t\\Documents\\Lab', name: 'Lab', dir: true, base: 1 } : null), size: () => 1 };
const deps = (extra) => Object.assign({ names, home: 'C:\\Users\\t', isApp: () => false }, extra);

test('fileskill: phrases for creating a text file', () => {
  const a = FileSkills.plan('create a file bla.txt in that folder', deps({ lastFolder: 'C:\\Users\\t\\Documents\\Lab' }));
  assert.deepEqual(a.steps, [{ name: 'file_write', args: { path: path.join('C:\\Users\\t\\Documents\\Lab', 'bla.txt'), text: '' } }]);
  const b = FileSkills.plan('Create bla.txt on desktop with text hello', deps());
  assert.equal(b.steps[0].args.path, path.join('C:\\Users\\t', 'Desktop', 'bla.txt')); assert.equal(b.steps[0].args.text, 'hello');
  const c = FileSkills.plan('make a new text file notes.txt in the lab folder', deps());
  assert.equal(c.steps[0].args.path, path.join('C:\\Users\\t\\Documents\\Lab', 'notes.txt'));
  const d = FileSkills.plan('create notes.md in Documents/Lab with the text "buy milk"', deps());
  assert.equal(d.steps[0].args.path, path.join('C:\\Users\\t', 'Documents', 'Lab', 'notes.md')); assert.equal(d.steps[0].args.text, 'buy milk');
  assert.equal(c.folder, 'C:\\Users\\t\\Documents\\Lab');
});

test('fileskill: "that folder" with nothing remembered, or a program name, goes to the normal route', () => {
  assert.equal(FileSkills.plan('create a file bla.txt in that folder', deps()), null);
  assert.equal(FileSkills.plan('create run.bat on desktop', deps()), null);
  assert.equal(FileSkills.plan('create a file x.exe in documents', deps()), null);
  // folders still work and remember themselves
  const m = FileSkills.plan('create a folder Lab on desktop', deps());
  assert.equal(m.steps[0].name, 'file_mkdir'); assert.equal(m.folder, path.join('C:\\Users\\t', 'Desktop', 'Lab'));
});
