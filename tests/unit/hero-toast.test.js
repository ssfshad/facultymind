'use strict';
// DASH-W7: the hero-flow screens (ShadSync, Bloom's) show messages in the app's toast,
// never a blocking alert(). The BAETE export says where the PDF went in a green toast.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', f), 'utf8');

describe('hero flow messages use the toast', () => {
  for (const f of ['shadsync.js', 'blooms.js']) {
    test(f + ' has no alert()', () => {
      assert.doesNotMatch(read(f), /\balert\(/);
      assert.match(read(f), /typeof diuToast === 'function'/);
    });
  }

  test('BAETE export success is a success toast with the place and the path', () => {
    // SWEEP-TEXT: the reply names the place (Desktop, Documents or home folder)
    assert.match(read('shadsync.js'), /if \(res\.ok\) toast\('BAETE report saved to your ' \+ \(res\.place \|\| 'computer'\) \+ ': ' \+ res\.path, 'success', \d+\)/);
    assert.doesNotMatch(read('shadsync.js'), /'Error exporting PDF: ' \+ res\.error/);
  });

  test('the toast takes a duration and is loaded before the hero screens use it', () => {
    assert.match(read('diu-portal.js'), /function diuToast\(msg, type = '', ms = 2800\)/);
    const html = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
    assert.ok(html.includes('js/diu-portal.js') && html.includes('styles/diu-portal.css'));
  });
});
