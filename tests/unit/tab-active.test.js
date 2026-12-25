'use strict';
// TAB-ACTIVE (25 Dec): Bloom's Engine drew its first tab (Lesson Plan) with the class "active-mode" while
// switchMode() marks the chosen tab with "active", and design.css carried a :has() workaround so the first tab
// still looked chosen. One class now: "active" everywhere, and the workaround is gone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const R = path.join(__dirname, '..', '..', 'src', 'renderer');
const read = (f) => fs.readFileSync(path.join(R, f), 'utf8').replace(/\r\n/g, '\n');

test('the first tab is drawn with the same class that switchMode() gives the chosen tab', () => {
  const src = read('js/blooms.js');
  assert.match(src, /<button id="btn-mode-lesson" class="fm-tab active">/);
  const sw = src.slice(src.indexOf('function switchMode('), src.indexOf('function switchMode(') + 1500);
  assert.match(sw, /classList\.remove\('active'\)/);
  assert.match(sw, /classList\.add\('active'\)/);
});

test('no file in the renderer uses "active-mode" any more, and design.css has no workaround for it', () => {
  for (const f of ['js/blooms.js', 'styles/design.css', 'styles/main.css', 'index.html']) {
    assert.doesNotMatch(read(f), /active-mode/, f + ' still mentions active-mode');
  }
  assert.doesNotMatch(read('styles/design.css'), /:not\(:has\(\.fm-tab\.active\)\)/);
});
