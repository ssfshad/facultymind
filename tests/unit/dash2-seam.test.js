'use strict';
// DASH2-5b: typed overlay asks reach FacultyMind's router before DASH's own routing, and the
// companion API exposes DASH's real voice line for FacultyMind's replies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'dash2', 'companion', 'index.js'), 'utf8');

test('typed overlay ask: FacultyMind first, right after forgetFromWords, before assignmentRoute', () => {
  const at = src.indexOf('if (forgetFromWords(p.text)) return;');
  const app = src.indexOf('await routeToFacultyMind(p.text', at);
  const assign = src.indexOf('await assignmentRoute(p.text', at);
  assert.ok(at > 0 && app > at && assign > app, 'order: forgetFromWords < routeToFacultyMind < assignmentRoute');
});

test('the seam skips while Hands runs and treats only true as handled', () => {
  const fn = src.slice(src.indexOf('async function routeToFacultyMind'), src.indexOf('async function routeUtterance('));
  assert.match(fn, /\(agent && agent\.active\(\)\)\) return false/);
  assert.match(fn, /=== true/);
  // routeUtterance uses the same helper (voice path).
  assert.match(src, /if \(await routeToFacultyMind\(text, source, heardAt\)\) \{ restoreKnotState\(\); return; \}/);
});

test('companion API exposes sayLine (DASH voice line)', () => {
  assert.match(src, /sayLine: \(t, s\) => sayShort\(String\(t\), s \|\| 'voice', Date\.now\(\), 'facultymind'\)/);
});
