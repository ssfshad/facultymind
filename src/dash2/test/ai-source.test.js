const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../companion/src/ai-source');

function make(t0 = Date.UTC(2026, 10, 24, 12, 0, 0)) {
  const clock = { t: t0 };
  const src = S.create({ now: () => clock.t });
  return { src, clock };
}

test('the saved choice answers while it is usable', () => {
  const { src } = make();
  src.setReady({ 'claude-code': true, gemini: true, local: true });
  src.setChoice('gemini');
  assert.equal(src.active().source, 'gemini');
  src.setChoice('local');
  assert.equal(src.active().source, 'local');
});

test('an unset source is never picked; falls to the next ready one', () => {
  const { src } = make();
  src.setReady({ 'claude-code': false, gemini: true, local: true });
  src.setChoice('claude-code');
  const a = src.active();
  assert.equal(a.source, 'gemini');
  assert.equal(a.fellBack, true);
});

test('gemini counts every call and runs out at the limit, then returns next Pacific day', () => {
  const { src, clock } = make();
  src.setReady({ gemini: true, local: true });
  src.setChoice('gemini');
  for (let i = 0; i < 19; i++) src.noteGemini();
  assert.equal(src.geminiLeft(), 1);
  assert.equal(src.active().source, 'gemini');
  src.noteGemini();
  assert.equal(src.geminiLeft(), 0);
  assert.equal(src.active().source, 'local');
  clock.t += 26 * 3600 * 1000;
  assert.equal(src.geminiUsed(), 0);
  assert.equal(src.active().source, 'gemini');
});

test('the limit is a setting', () => {
  const { src } = make();
  src.setReady({ gemini: true });
  src.setChoice('gemini');
  src.setGeminiLimit(3);
  src.noteGemini(); src.noteGemini(); src.noteGemini();
  assert.equal(src.active().none, true);
});

test('a quota failure from Gemini takes it out whatever the count says', () => {
  const { src } = make();
  src.setReady({ gemini: true, local: true });
  src.setChoice('gemini');
  src.noteGemini();
  src.markDown('gemini', 'quota');
  assert.equal(src.active().source, 'local');
});

test('a down source comes back after its rest, and the choice returns', () => {
  const { src, clock } = make();
  src.setReady({ 'claude-code': true, local: true });
  src.setChoice('claude-code');
  src.markDown('claude-code', 'signedout');
  assert.equal(src.active().source, 'local');
  clock.t += 11 * 60 * 1000;
  assert.equal(src.active().source, 'claude-code');
});

test('notice says a switch once, and the return once', () => {
  const { src, clock } = make();
  src.setReady({ 'claude-code': true, local: true });
  src.setChoice('claude-code');
  assert.equal(src.notice(), null);
  src.markDown('claude-code', 'quota');
  const n = src.notice();
  assert.match(n, /Claude \(my login\) is out for now, so Local AI is answering/);
  assert.equal(src.notice(), null);
  clock.t += 2 * 3600 * 1000;
  assert.match(src.notice(), /Claude \(my login\) is back/);
  assert.equal(src.notice(), null);
});

test('nothing ready: none, and the notice points at settings', () => {
  const { src } = make();
  src.setChoice('local');
  assert.equal(src.active().none, true);
});

test('classifyFailure reads provider errors', () => {
  assert.equal(S.classifyFailure('gemini', { status: 429, message: 'x' }), 'quota');
  assert.equal(S.classifyFailure('gemini', new Error('RESOURCE_EXHAUSTED')), 'quota');
  assert.equal(S.classifyFailure('claude-code', { error: 'cli_spend_limit' }), 'quota');
  assert.equal(S.classifyFailure('claude-code', 'cli_not_logged_in'), 'signedout');
  assert.equal(S.classifyFailure('local', new Error('fetch failed')), 'unreachable');
  assert.equal(S.classifyFailure('gemini', new Error('some other thing')), null);
});

test('state persists in a file', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-src-')), 's.json');
  const a = S.create({ file }); a.setChoice('gemini'); a.setReady({ gemini: true }); a.noteGemini(); a.noteGemini();
  const b = S.create({ file }); b.setReady({ gemini: true });
  assert.equal(b.choice, 'gemini');
  assert.equal(b.geminiUsed(), 2);
});
