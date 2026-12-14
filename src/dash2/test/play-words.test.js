'use strict';
// PLAY-1 (live 2026-12-11): on YouTube, "play a random video" / "play any video" / "play the first video"
// matched the play_pause rule (any sentence starting with "play"), DASH showed "play pause", pressed the
// media key, and nothing happened. The media key is for a bare play / pause / resume only; "play <a thing>"
// is a task for Hands (find it on the screen and click it).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../companion/src/reflex/rules');
const { decide } = require('../companion/src/reflex/router');

const intentOf = (t) => { for (const [n, re] of R.RULES) if (re.test(t)) return n; return null; };
const SAID = { addressed: { noul: 0.9 } };

test('bare play / pause / resume are the media key', () => {
  for (const s of ['play', 'pause', 'resume', 'pause it', 'play it again', 'resume the music', 'pause the video', 'hey dash, pause', 'play please']) {
    assert.equal(intentOf(s), 'play_pause', s);
  }
});

test('"play <something>" is not the media key: it falls through to Hands', () => {
  for (const s of ['play the first video', 'play a random video', 'play any video', 'play some jazz on spotify', 'play the lecture recording', 'pause the download and open notepad']) {
    assert.notEqual(intentOf(s), 'play_pause', s);
    assert.equal(R.isTask(s), true, s + ' is a task for Hands');
    assert.equal(R.handsTakes(s, { hands: true, apps: [] }), true, s + ': Hands takes it whole, even at three words');
  }
  for (const s of ['play', 'pause it', 'play it again']) assert.equal(R.handsTakes(s, { hands: true, apps: [] }), false, s + ' stays a key press');
});

test('when the classifier still says play_pause for "play the first video", the router does not press the key', () => {
  const d = decide('play the first video', { intent: { choice: 'play_pause', confidence: 0.9 }, ...SAID }, { final: true, apps: [], keyed: true });
  assert.equal(d.fire, false);
  assert.equal(d.brain, true, 'the thinking model (Hands) gets it');
  const bare = decide('pause', { intent: { choice: 'play_pause', confidence: 0.9 }, ...SAID }, { final: true, apps: [], keyed: true });
  assert.equal(bare.fire, true);
  assert.equal(bare.intent, 'play_pause');
});
