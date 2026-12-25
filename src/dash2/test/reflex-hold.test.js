'use strict';
// REFLEX-TYPED-HOLD: in speech a verb at the end of what was heard ("…and type", "search for", "…say") is
// held for a few seconds and glued in front of what is said next, because people pause after the verb.
// A TYPED line is whole when it is sent. Seen live on 2026-12-25: the typed ask "what does class marks.csv
// in the DASH smoke folder on my desktop say" lost its "say" to the hold, and the next ask, typed six
// seconds later, reached the agent as "say make a word document called Week Plan …".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { heldVerb } = require('../companion/src/reflex');

test('spoken: a verb left hanging at the end is held, with the words before it kept apart', () => {
  assert.deepEqual(heldVerb('open notepad and type'), { index: 12, text: 'and type' });
  assert.equal(heldVerb('search for').text, 'search for');
  assert.equal(heldVerb('what does the sign say').text, 'say');
  assert.equal(heldVerb('please open').text, 'please open');
  assert.equal(heldVerb('open notepad and type hello'), null, 'nothing is hanging');
  assert.equal(heldVerb(''), null);
});

test('typed: nothing is ever held, whatever the line ends in', () => {
  for (const line of ['what does class marks.csv in the DASH smoke folder on my desktop say', 'open notepad and type', 'search for', 'please open', 'what should I write', 'remind me to'])
    assert.equal(heldVerb(line, { keyed: true, typed: true }), null, line);
});

test('the host says which asks were typed, and the layer neither holds nor prepends for them', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', 'companion', rel), 'utf8').replace(/\r\n/g, '\n');
  assert.match(read('index.js'), /r\.handle\(text, \{ final: true, heardAt, uttId, keyed: !openMicSource\(source\), typed: source === 'typed' \}\)/);
  const reflex = read('src/reflex/index.js');
  assert.match(reflex, /text = typed \? String\(text \|\| ''\) : withCarry\(String\(text \|\| ''\)\);/);
  assert.match(reflex, /const m = heldVerb\(last, \{ keyed, typed \}\);/);
  assert.match(reflex, /\} else if \(!typed && typePayload\(last\) === ''\) \{/);
});
