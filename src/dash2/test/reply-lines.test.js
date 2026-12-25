'use strict';
// A plain answer whose first line is the answer on its own ("360", then a line break, then the working) was
// shown and spoken as "360 Fifteen percent of 2400 is 360." (live run, 2026-12-25). A line the model ended
// with a line break and no full stop is a sentence.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ReplyStream } = require('../companion/src/guide/reply-stream');

const said = (pieces) => { const rs = new ReplyStream(); for (const p of pieces) rs.feed(p); rs.end(); return rs.spoken.join(' '); };

test('a short first line with no full stop becomes its own sentence', () => {
  assert.equal(said(['360\nFifteen percent of 2400 is 360. You get it by multiplying 2400 by 0.15.']), '360. Fifteen percent of 2400 is 360. You get it by multiplying 2400 by 0.15.');
  assert.equal(said(['Paris\n\n', 'It is the capital of France.']), 'Paris. It is the capital of France.');
});

test('lines that already end in punctuation, and text with no line breaks, are left as they are', () => {
  assert.equal(said(['Paris.\nIt is the capital of France.']), 'Paris. It is the capital of France.');
  assert.equal(said(['Three steps:\nOpen the file\nPress Save']), 'Three steps: Open the file. Press Save');
  assert.equal(said(['About 40 minutes. Leave by nine.']), 'About 40 minutes. Leave by nine.');
});

test('streamed in pieces, the result is the same', () => {
  assert.equal(said(['36', '0\nFif', 'teen percent of 2400 ', 'is 360.']), '360. Fifteen percent of 2400 is 360.');
});
