'use strict';
// FILE-OPS: "save the attachment to Documents/Lab": command grammar, folder resolution (home folders only),
// the write (no overwrite, risky types refused, Mark-of-the-Web) and the chat card.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const as = require('../../src/modules/email/attachment-save');
const rules = require('../../src/modules/ai/intent-rules');

function home() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-attsave-'));
  const h = path.join(base, 'tester');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(h, d), { recursive: true });
  return { base, h, getPath: (n) => path.join(h, n[0].toUpperCase() + n.slice(1)) };
}

describe('attachment save command', () => {
  test('phrases that are understood', () => {
    assert.deepEqual(as.parseCommand('save the attachment to Documents/Lab'), { base: 'Documents', sub: ['Lab'], create: false, find: false });
    assert.deepEqual(as.parseCommand('put that attachment in the lab folder on desktop'), { base: 'Desktop', sub: ['lab'], create: false, find: false });
    assert.deepEqual(as.parseCommand('save attachment to Downloads'), { base: 'Downloads', sub: [], create: false, find: false });
    assert.deepEqual(as.parseCommand('save the attachment to documents slash lab'), { base: 'Documents', sub: ['lab'], create: false, find: false });
    assert.deepEqual(as.parseCommand('put the attachment in the lab folder'), { base: null, sub: ['lab'], create: false, find: true });
    assert.equal(as.parseCommand('save the attachment in a new folder called Lab on desktop').create, true);
  });
  test('things that are not this command', () => {
    for (const t of ['save the attachment to the vault', 'how do I save an attachment', 'open the attachment', 'save my notes to Documents', 'save the attachment', 'save the attachment to ../../Windows'])
      assert.equal(as.parseCommand(t), null, t);
  });
  test('the intent rule fires only for the command', () => {
    assert.equal(rules.classifyByRules('save the attachment to Documents/Lab').intent, 'EMAIL_ATTACHMENT_SAVE');
    assert.notEqual((rules.classifyByRules('how do I save an attachment to a folder?') || {}).intent, 'EMAIL_ATTACHMENT_SAVE');
  });
});

describe('folder resolution and writing', () => {
  test('resolves inside home folders; finds an existing named folder; refuses escapes', () => {
    const t = home();
    fs.mkdirSync(path.join(t.h, 'Desktop', 'Lab'));
    const r = as.resolveFolder(as.parseCommand('put that attachment in the lab folder'), { home: t.h, getPath: t.getPath });
    assert.equal(r.ok, true); assert.equal(r.dir, path.join(t.h, 'Desktop', 'Lab')); assert.equal(r.exists, true);
    const n = as.resolveFolder({ base: 'Documents', sub: ['Nope'] }, { home: t.h, getPath: t.getPath });
    assert.equal(n.ok, true); assert.equal(n.exists, false);
    assert.equal(as.resolveFolder({ base: 'Windows', sub: [] }, { home: t.h, getPath: t.getPath }).ok, false);
    assert.equal(as.resolveFolder({ base: 'Documents', sub: ['..', 'AppData'] }, { home: t.h, getPath: t.getPath }).ok, false);
  });
  test('saves without replacing, creates only when told, refuses programs, adds the web mark', () => {
    const t = home();
    const dir = path.join(t.h, 'Documents', 'Lab');
    assert.equal(as.saveToFolder(Buffer.from('a'), 'r.pdf', dir, {}).ok, false);          // no folder, not told to create
    const a = as.saveToFolder(Buffer.from('a'), 'r.pdf', dir, { create: true, platform: 'linux' });
    assert.equal(a.ok, true); assert.equal(fs.readFileSync(path.join(dir, 'r.pdf'), 'utf8'), 'a');
    const b = as.saveToFolder(Buffer.from('b'), 'r.pdf', dir, { platform: 'linux' });
    assert.equal(b.name, 'r (1).pdf'); assert.equal(fs.readFileSync(path.join(dir, 'r.pdf'), 'utf8'), 'a');
    for (const f of ['x.exe', 'run.bat', 'a.ps1', 'm.docm', 'x.js']) { const r = as.saveToFolder(Buffer.from('z'), f, dir, {}); assert.equal(r.risky, true, f); assert.equal(fs.existsSync(path.join(dir, f)), false); }
    assert.equal(as.saveToFolder(Buffer.from('z'), '..\\..\\evil.txt', dir, { platform: 'linux' }).name, 'evil.txt');
    if (process.platform === 'win32') {
      const c = as.saveToFolder(Buffer.from('c'), 'web.pdf', dir, {});
      assert.match(fs.readFileSync(path.join(dir, 'web.pdf:Zone.Identifier'), 'utf8'), /ZoneId=3/);
      assert.equal(c.ok, true);
    }
  });
  test('encoded spec round-trips and rejects junk', () => {
    const s = { base: 'Documents', sub: ['Lab'], create: true, find: false };
    assert.deepEqual(as.dec(as.enc(s)), s);
    assert.equal(as.dec('%%%'), null);
  });
  test('pickAttachment: by file type or name, else the first', () => {
    const atts = [{ filename: 'marks.xlsx' }, { filename: 'routine.pdf' }];
    assert.equal(as.pickAttachment('save the pdf attachment to Downloads', atts), 1);
    assert.equal(as.pickAttachment('save the marks attachment to Downloads', atts), 0);
    assert.equal(as.pickAttachment('save the attachment to Downloads', atts), 0);
  });
});

describe('the chat card', () => {
  const notif = (id, atts) => ({ getLastEmail: () => id, loadAttachments: async () => atts });
  test('shows the destination and asks; a missing folder offers to create it', async () => {
    const t = home();
    const n = notif('msg0001', [{ filename: 'routine.pdf' }]);
    const ok = await as.ask('save attachment to Downloads', { home: t.h, getPath: t.getPath, notif: n });
    assert.match(ok.text, /routine\.pdf/); assert.match(ok.text, /Downloads/);
    assert.equal(ok.data.buttons[0].label, 'Save here');
    assert.match(ok.data.buttons[0].action, /^email:att:msg0001:0:save:/);
    assert.equal(fs.readdirSync(path.join(t.h, 'Downloads')).length, 0, 'nothing is written before the press');
    const miss = await as.ask('save the attachment to Documents/Lab', { home: t.h, getPath: t.getPath, notif: n });
    assert.match(miss.text, /does not exist/); assert.equal(miss.data.buttons[0].label, 'Create folder and save');
    assert.equal(as.dec(miss.data.buttons[0].action.split(':')[5]).create, true);
    assert.equal(fs.existsSync(path.join(t.h, 'Documents', 'Lab')), false);
  });
  test('no email known, or no attachment, is said plainly', async () => {
    const t = home();
    assert.match((await as.ask('save attachment to Downloads', { home: t.h, getPath: t.getPath, notif: notif(null, []) })).text, /Open an email/);
    assert.match((await as.ask('save attachment to Downloads', { home: t.h, getPath: t.getPath, notif: notif('m1', []) })).text, /no attachment/);
  });
});
