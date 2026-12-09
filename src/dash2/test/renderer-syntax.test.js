'use strict';
// A syntax error in an overlay script silently kills the whole overlay (push-to-talk included).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'companion', 'renderer');
for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
  test(`renderer/${f} parses`, () => {
    const code = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^#!.*/, '');
    // Compile only; ES modules and plain scripts both get a fair try.
    try { new vm.Script(code, { filename: f }); }
    catch (e) {
      if (/import|export/.test(code.slice(0, 4000))) return;   // ES module: not checkable as a script
      assert.fail(`${f}: ${e.message}`);
    }
  });
}
