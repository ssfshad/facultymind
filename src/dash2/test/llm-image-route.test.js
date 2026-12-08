const test = require('node:test');
const assert = require('node:assert/strict');
const llmMod = require('../companion/src/llm');
const S = require('../companion/src/ai-source');

// Local (a vision model) is the answer source; a screenshot should go to Gemini, text should stay local.
// Local and Gemini are faked at the network edge: fetch (Ollama) and the Google SDK are not called
// for real, so this checks only the routing and the count.
test('an ask with a screenshot is counted as a Gemini call; a text ask is not', async () => {
  const tracker = S.create({});
  tracker.setReady({ local: true, gemini: true });
  tracker.setChoice('local');
  llmMod.setSourceTracker(tracker);
  const realFetch = global.fetch;
  let ollamaCalls = 0;
  global.fetch = async () => { ollamaCalls++; const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'local text' } }) + '\n')); c.close(); } }); return { ok: true, body, text: async () => '' }; };
  try {
    const llm = llmMod.createLLM({ provider: 'gemini', apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK' }, models: { gemini: { fast: 'gemini-x', smart: 'gemini-x' } }, localModel: 'qwen3-vl:2b-instruct' });
    assert.equal(llm.provider, 'local');
    const text = await llm.complete({ system: 's', turns: [{ role: 'user', text: 'hi' }], maxTokens: 50 });
    assert.equal(text, 'local text');
    assert.equal(ollamaCalls, 1);
    assert.equal(tracker.geminiUsed(), 0);
    // With a screenshot: Gemini is tried (and counted). The fake key fails over the network or the
    // SDK, so the ask falls back to the local model instead of failing.
    const withImg = await llm.complete({ system: 's', turns: [{ role: 'user', text: 'what is this' }], imageDataUrl: 'data:image/png;base64,AAAA', maxTokens: 50 });
    assert.equal(withImg, 'local text');
    assert.ok(tracker.geminiUsed() >= 1, 'the screenshot ask went to Gemini first');
  } finally { global.fetch = realFetch; llmMod.setSourceTracker(null); }
});

test('with Gemini out of asks, a screenshot ask stays local and is not counted', async () => {
  const tracker = S.create({});
  tracker.setReady({ local: true, gemini: true });
  tracker.setChoice('local');
  tracker.setGeminiLimit(1); tracker.noteGemini();
  llmMod.setSourceTracker(tracker);
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'slow local' } }) + '\n')); c.close(); } }), text: async () => '' });
  try {
    const llm = llmMod.createLLM({ provider: 'gemini', apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK' }, models: { gemini: { fast: 'g', smart: 'g' } }, localModel: 'qwen3-vl:2b-instruct' });
    const out = await llm.complete({ system: 's', turns: [{ role: 'user', text: 'x' }], imageDataUrl: 'data:image/png;base64,AAAA', maxTokens: 50 });
    assert.equal(out, 'slow local');
    assert.equal(tracker.geminiUsed(), 1);
  } finally { global.fetch = realFetch; llmMod.setSourceTracker(null); }
});
