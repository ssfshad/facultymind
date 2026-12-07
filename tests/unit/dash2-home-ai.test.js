'use strict';
// DASH-UI8: DASH's sub-tabs inside FacultyMind (Saved, Map, Folders, ...) opened with
// DASH's "What do you have? DASH needs an AI..." picker on top, even when an AI already
// answered, and the picker named the sources unlike FacultyMind ("Claude Code").
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const HOME = path.join(__dirname, '..', '..', 'src', 'dash2', 'companion', 'home');
const embed = require(path.join(HOME, 'embed.js'));

const ready = { choice: null, active: 'claude-code', none: false };
const none = { choice: null, active: null, none: true };

describe('AI picker inside FacultyMind (DASH-UI8)', () => {
  test('embedded: hidden when an AI answers, even with nothing chosen', () => {
    assert.equal(embed.aiPicker(ready, true), 'hidden');
    assert.equal(embed.aiPicker({ ...ready, choice: 'local', active: 'local' }, true), 'hidden');
  });
  test('embedded: one quiet line when no AI answers', () => {
    assert.equal(embed.aiPicker(none, true), 'line');
  });
  test('standalone keeps the full first-run card', () => {
    assert.equal(embed.aiPicker(ready, false), 'full');
    assert.equal(embed.aiPicker(none, false), 'full');
    assert.equal(embed.aiPicker({ ...ready, choice: 'claude-code' }, false), 'hidden');
  });
  test('no status yet: nothing shown', () => {
    assert.equal(embed.aiPicker(null, true), 'hidden');
  });
  test("FacultyMind's names for the sources", () => {
    assert.equal(embed.AI_NAMES['claude-code'], 'Claude (my login)');
    assert.equal(embed.AI_NAMES.local, 'Local AI');
  });
  test('the picker page text never says "Claude Code" or "Not downloaded"', () => {
    const js = fs.readFileSync(path.join(HOME, 'ai-source.js'), 'utf8');
    const code = js.split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join('\n');
    assert.doesNotMatch(code, /'Claude Code'|Install Claude Code|Not downloaded|'A model on this PC'|'the local model'/);
    assert.match(code, /fm\.aiPicker|aiPicker\(/);
  });
  test('home page and its settings never call the login "Claude Code"', () => {
    for (const f of ['home.js', 'index.html']) {
      const src = fs.readFileSync(path.join(HOME, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
      const code = src.split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join('\n');
      assert.doesNotMatch(code, /Claude Code/, f);
    }
  });
});
