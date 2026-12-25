'use strict';
// RENDERER-3 (25 Dec): the dark redesign draws icons as line SVGs (src/renderer/js/icons.js); the text the
// renderer writes must not use emoji as icons any more. Typographic arrows in prose ("Settings → API keys")
// are allowed; pictographs, dingbat ticks and crosses, hourglasses and the emoji variation selector are not.
// Text that comes FROM the main process or DASH is not checked here (only these renderer files).

const fs = require('fs');
const path = require('path');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B06}\u{2B07}\u{FE0F}]/u;

const FILES = [
  'src/renderer/js/blooms.js',
  'src/renderer/js/actions.js',
  'src/renderer/js/icons.js',
];

function emojiLines(rel) {
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n').split('\n');
  return lines.map((l, i) => ({ n: i + 1, l })).filter(x => EMOJI.test(x.l)).map(x => `${rel}:${x.n}: ${x.l.trim().slice(0, 120)}`);
}

describe('RENDERER-3: no emoji used as icons in text the renderer writes', () => {
  for (const rel of FILES) {
    test(rel, () => {
      assert.deepEqual(emojiLines(rel), [], 'use fmIcon() from js/icons.js or a plain word');
    });
  }

  test('the CLO analysis progress line shows one sign per state (no hourglass beside a tick)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/js/blooms.js'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(src, /done:\s+'Analysis complete',/, 'the done label is plain words');
    assert.match(src, /data\.step === 'done' \|\| String\(data\.step\)\.endsWith\('_done'\)/, 'the done step counts as finished');
  });

  test('icons.js has every icon name the changed files ask for', () => {
    const icons = fs.readFileSync(path.join(ROOT, 'src/renderer/js/icons.js'), 'utf8');
    const names = new Set([...icons.matchAll(/^\s+'?([a-z-]+)'?: '</gm)].map(m => m[1]));
    for (const rel of FILES) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const m of src.matchAll(/\bI\('([a-z-]+)'/g)) assert.ok(names.has(m[1]), `${rel} asks for icon "${m[1]}"`);
    }
  });
});
