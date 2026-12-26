'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { islandAsk } = require('../companion/src/island-ask');

test('ISLAND-VOICE: the ways a person asks for island mode', () => {
  for (const t of ['Go to island mode.', 'Island mode.', 'Dash, go to island mode', 'Switch to island mode', 'Turn on island mode.', 'Turn on the island', 'Go into island mode please', 'Open island mode', 'Go to Ireland mode.', 'Go to I land mode.', 'Island mode on', 'Put yourself in island mode'])
    assert.equal(islandAsk(t), true, t);
  for (const t of ['Exit island mode.', 'Turn off island mode', 'Leave island mode', 'Island mode off', 'Go back to free mode', 'Get out of island mode', 'Turn off the island'])
    assert.equal(islandAsk(t), false, t);
});
test('ISLAND-VOICE: anything else is left alone', () => {
  for (const t of ['Go to the island hotel website', 'Search Ireland', 'Open Ireland map', 'Turn on dark mode', 'Exit', 'Go to my vault', 'What is island mode', 'Close this window', '', null])
    assert.equal(islandAsk(t), null, String(t));
});
test('ISLAND-VOICE: the spoken switch asks it first', () => {
  const src = fs.readFileSync(path.join(__dirname, '../companion/index.js'), 'utf8');
  const fn = src.slice(src.indexOf('function settingByVoice'), src.indexOf('function settingByVoice') + 420);
  assert.match(fn, /islandAsk\(t\)/);
  assert.match(fn, /knotIsland/);
});
