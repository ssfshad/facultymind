'use strict';
// SWEEP-BRAIN (UI crawl 2026-12-25): on DASH's brain each branch hub (r 10) sits in a glow ring (r 24).
// CSS gives the ring a pointer cursor, but the ring has no data-branch, so a click on it did nothing:
// only the small centre opened the screen. Runs the real click handler (dash-brain.js) against a fake
// SVG, and checks against the real SVG that every ring sits on a hub.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const BRAIN = read('dash-brain.js');
const SVG = read('dash-brain-svg.js');
const m = BRAIN.match(/ {2}const hubFor = [\s\S]*?\n {2}wrap\.addEventListener\('click', [\s\S]*?\n {2}\}\);\n/);
assert.ok(m, 'the hub click handler was not found in dash-brain.js');

test('a click on a hub\'s glow ring opens that hub\'s screen', () => {
  const opened = [];
  const hub = (branch, cx, cy) => ({ dataset: { branch }, getAttribute: (a) => ({ cx, cy })[a] });
  const hubs = [hub('blooms', '811', '254'), hub('shadsync', '1013', '366')];
  let onClick = null;
  const ctx = {
    wrap: { querySelectorAll: () => hubs, addEventListener: (t, fn) => { onClick = fn; } },
    OPEN: { blooms: ['Bloom', () => opened.push('blooms')], shadsync: ['ShadSync', () => opened.push('shadsync')] },
  };
  vm.createContext(ctx);
  vm.runInContext(m[0], ctx);
  const ring = { getAttribute: (a) => ({ cx: '1013', cy: '366' })[a], closest: (sel) => (sel === '.db-hubglow' ? ring : null) };
  onClick({ target: ring });
  assert.deepEqual(opened, ['shadsync']);
  const centre = { closest: (sel) => (sel.includes('[data-branch]') ? hubs[0] : null) };
  onClick({ target: centre });
  assert.deepEqual(opened, ['shadsync', 'blooms']);
  onClick({ target: { closest: () => null } });   // a click elsewhere opens nothing
  assert.deepEqual(opened, ['shadsync', 'blooms']);
});

test('in the real SVG every glow ring has a hub at its centre', () => {
  const rings = [...SVG.matchAll(/db-hubglow\\" style=\\"[^"\\]*\\" cx=\\"(\d+)\\" cy=\\"(\d+)\\"/g)].map((x) => x[1] + ',' + x[2]);
  const hubs = [...SVG.matchAll(/db-hub\\" data-branch=\\"(\w+)\\" cx=\\"(\d+)\\" cy=\\"(\d+)\\"/g)].map((x) => x[2] + ',' + x[3]);
  assert.ok(rings.length >= 5, 'rings found: ' + rings.length);
  assert.equal(rings.length, hubs.length);
  for (const r of rings) assert.ok(hubs.includes(r), 'no hub under the ring at ' + r);
});
