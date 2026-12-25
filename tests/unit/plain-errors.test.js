'use strict';
// SWEEP-PLAIN-ERRORS: failed saves on the Schedule, ShadSync, Vault and DIU portal screens showed raw
// errors ("Error: SqliteError: …", "Vault Save Error: …", "Bug detected when clicking Manage Data: …").
// Runs the real plainErrorText (chat.js) and checks the screens use it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const m = read('chat.js').match(/\nfunction plainErrorText\(raw, fallback\) \{[\s\S]*?\n\}\n/);
assert.ok(m, 'plainErrorText not found in chat.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\nglobalThis.plain = plainErrorText;', ctx);

test('a short message from the app is kept; a raw technical error becomes the screen\'s sentence', () => {
  const FB = 'The record was not saved. Try again.';
  assert.equal(ctx.plain('Select a date first.', FB), 'Select a date first.');
  assert.equal(ctx.plain('Course code is required', FB), 'Course code is required');
  for (const raw of [
    'SqliteError: UNIQUE constraint failed: courses.code',
    'Error invoking remote method \'diu:saveMarks\': TypeError: Cannot read properties of undefined',
    'ENOENT: no such file or directory, open \'C:\\Users\\someone\\vault\\x\'',
    'EACCES: permission denied, mkdir \'/media/usb/vault/\'',
    '', undefined, null, 'x'.repeat(200),
  ]) assert.equal(ctx.plain(raw, FB), FB, String(raw).slice(0, 60));
  assert.match(ctx.plain('FacultyMind is locked', FB), /Enter your PIN/);
});

test('the screens show failures through it, not raw', () => {
  const RAW = [
    ['diu-portal.js', /'Error: ' \+ r\.error/],
    ['vault.js', /'Vault Save Error: ' \+ res\.error|'Error: ' \+ e\.message|`Could not open: \$\{r\.error\}`|'Could not change vault location: ' \+/],
    ['shadsync.js', /Bug detected when clicking Manage Data|'Could not save: ' \+ res\.error|'Error: ' \+ e\.message|'Could not read that file: ' \+ err\.message/],
  ];
  for (const [f, re] of RAW) {
    const src = read(f);
    assert.doesNotMatch(src, re, f + ' still shows a raw error');
    assert.match(src, /window\.plainErrorText\(/, f + ' uses plainErrorText');
  }
});
