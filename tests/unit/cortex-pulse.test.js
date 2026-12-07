'use strict';
// DASH-UI8: the green pulse on each DASH proactive message (reminders) ran forever,
// one infinite animation per message: it ignored the brain's focus pause and
// prefers-reduced-motion and was all of FacultyMind's idle CPU when unfocused.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '../../src/renderer/styles/main.css'), 'utf8');

function rulesFor(selectorRe) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) if (selectorRe.test(m[1])) out.push({ sel: m[1].trim(), body: m[2] });
  return out;
}

describe('cortex pulse is finite and pausable (DASH-UI8)', () => {
  test('the base pulse runs a few times, never infinite', () => {
    const base = rulesFor(/(^|\n)\s*\.cortex-pulse\s*$/).filter(r => /cortexPulse/.test(r.body));
    assert.equal(base.length, 1);
    assert.match(base[0].body, /animation:\s*cortexPulse\s+2s\s+3\b/);
    assert.doesNotMatch(css.match(/\.cortex-pulse[^{]*\{[^}]*\}/g).join('\n'), /infinite/);
  });

  test('stops while the brain is paused (window hidden or unfocused)', () => {
    const paused = rulesFor(/#view-chat\.db-paused\s+\.cortex-pulse/);
    assert.ok(paused.length >= 1, 'a #view-chat.db-paused .cortex-pulse rule exists');
    assert.match(paused[0].body, /animation:\s*none/);
  });

  test('stops under prefers-reduced-motion', () => {
    const block = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^@]*?\.cortex-pulse[^}]*\}/);
    assert.ok(block, 'reduced-motion block for .cortex-pulse');
    assert.match(block[0], /\.cortex-pulse[^{]*\{[^}]*animation:\s*none/);
  });
});
