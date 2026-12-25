'use strict';
// SWEEP-TEXT: words on screen that no longer matched the app.
// - Settings told teachers to register http://localhost:3000/oauth2callback for Gmail; sign-in now
//   uses a page on 127.0.0.1 on a free port, which a Desktop app OAuth client accepts without any
//   redirect address.
// - The BAETE export toast showed a raw error ("Error exporting PDF: ENOENT…"); the reply names the
//   place it saved to (Desktop, Documents or home folder), so the toast says it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const HTML = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
const SS = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'shadsync.js'), 'utf8');
const BACKEND = fs.readFileSync(path.join(ROOT, 'src', 'modules', 'email', 'email-backend.js'), 'utf8');

test('the Gmail hint matches how sign-in works now', () => {
  assert.ok(!HTML.includes('localhost:3000'), 'no localhost:3000 in the app');
  const hint = HTML.match(/<h3>Google OAuth \(Gmail\)<\/h3>\s*<p class="settings-hint">([\s\S]*?)<\/p>/);
  assert.ok(hint, 'the Gmail hint is there');
  assert.match(hint[1], /Desktop app/);
  assert.match(hint[1], /127\.0\.0\.1/);
  assert.match(hint[1], /No redirect address needs to be added/);
  assert.match(BACKEND, /server\.listen\(0, '127\.0\.0\.1'/, 'and that is how the sign-in listens');
});

test('the BAETE export toast names the place and never shows a raw error', () => {
  assert.match(SS, /'BAETE report saved to your ' \+ \(res\.place \|\| 'computer'\)/);
  assert.doesNotMatch(SS, /'Error exporting PDF: ' \+ res\.error/);
  assert.match(SS, /could not be saved as a PDF\. Press Export again/);
});
