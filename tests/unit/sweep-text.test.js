'use strict';
// SWEEP-TEXT: words on screen that no longer matched the app.
// - Settings told teachers to create a Desktop app client AND register http://localhost:3000/oauth2callback
//   for Gmail, which a Desktop app client has no place for. The hint says what is true now
//   (EMAIL-REDIRECT): a Desktop app client needs no redirect address; sign-in returns to localhost:3000,
//   or to 127.0.0.1 on a free port when 3000 is taken; a Web application client needs the classic
//   address registered.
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
  const hint = HTML.match(/<h3>Google OAuth \(Gmail\)<\/h3>\s*<p class="settings-hint">([\s\S]*?)<\/p>/);
  assert.ok(hint, 'the Gmail hint is there');
  assert.match(hint[1], /Desktop app/);
  assert.match(hint[1], /No redirect address needs to be added/);
  assert.match(hint[1], /127\.0\.0\.1/);
  // EMAIL-REDIRECT: the classic address is tried first, and a Web application client needs it registered
  assert.match(hint[1], /Web application/);
  assert.equal(hint[1].split('http://localhost:3000/oauth2callback').length, 3, 'the classic address, named for both kinds of client');
  assert.equal(HTML.split('localhost:3000').length, 3, 'and nowhere else in the app');
  assert.match(BACKEND, /const CLASSIC_PORT = 3000;/, 'the port the hint names is the port the sign-in tries first');
  assert.match(BACKEND, /`http:\/\/localhost:\$\{classic\}\/oauth2callback`/);
  assert.match(BACKEND, /listenOn\(s, 0, '127\.0\.0\.1'\)/, 'and that is how the sign-in listens when the classic port is taken');
});

// Seen in the real app (25 Dec): the floating DASH panel said "Always online" (the product's flow runs with
// no internet), and its one-line box stood four lines tall before a word was typed.
test('FLOAT-INPUT: the floating panel makes no claim about being online, and its box is one line', () => {
  assert.ok(!/Always online/i.test(HTML), 'no "Always online" in the app');
  assert.match(HTML, /<div class="fc-header-status">Built into FacultyMind<\/div>/);
  const css = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'styles', 'design.css'), 'utf8');
  assert.match(css, /#fc-input \{ min-height: 38px !important; resize: none !important; \}/);
  assert.match(HTML, /<textarea id="fc-input" placeholder="[^"]*" rows="1"><\/textarea>/);
});

test('the BAETE export toast names the place and never shows a raw error', () => {
  assert.match(SS, /'BAETE report saved to your ' \+ \(res\.place \|\| 'computer'\)/);
  assert.doesNotMatch(SS, /'Error exporting PDF: ' \+ res\.error/);
  assert.match(SS, /could not be saved as a PDF\. Press Export again/);
});
