// DASH-SHIELD (2026-12-25): llm.js wraps every cloud provider object in FacultyMind's student shield once the
// host sets one; the local model is never wrapped; with no shield set (DASH on its own) nothing changes.
// The shield is the real one (src/main/dash2-shield.js) over a made-up student list, so no database is needed.
// Providers are fake objects here; what the real SDKs are sent is checked in tests/unit/dash2-shield.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const llmMod = require('../companion/src/llm');
const S = require('../companion/src/ai-source');
const piiGuard = require('../../modules/security/pii-guard');
const { createShield, IMAGE_LINE, UNCHECKED_LINE } = require('../../main/dash2-shield');

const IMG = 'data:image/png;base64,AAAA';
const IDS = [['Nusrat Jahan Mim', 'STUDENT'], ['Nusrat', 'STUDENT'], ['Karim Hossain', 'STUDENT'], ['Karim', 'STUDENT'], ['Hossain', 'STUDENT'], ['221-15-4821', 'SID']].map(([value, kind]) => ({ value, kind }));
// knownIdentifiers: the shield's screenshot rule asks for the list itself (a whole name or an ID holds a screen
// back, one first name does not), so the made-up list answers that too.
const fakeGuard = { ...piiGuard, knownIdentifiers: () => IDS, createRedactor: () => piiGuard.createRedactor({ identifiers: IDS }), hasStudentIdentifier: (t) => piiGuard.hasStudentIdentifier(t, { identifiers: IDS }) };
const unreadable = () => { throw new Error('student data key not loaded'); };
const brokenGuard = { ...fakeGuard, createRedactor: unreadable, knownIdentifiers: unreadable };
const NAMES = /Nusrat|Jahan|Karim|Hossain|221-15-4821/;
const settings = { provider: 'gemini', apiKeys: { gemini: 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK', anthropic: 'sk-ant-fake' }, models: { gemini: { fast: 'gemini-x', smart: 'gemini-x' }, anthropic: { fast: 'claude-x', smart: 'claude-x' } } };

function chop(t) { const out = []; for (let i = 0, k = 0; i < t.length; k++) { const n = [2, 5, 1, 3][k % 4]; out.push(t.slice(i, i + n)); i += n; } return out; }
// A cloud provider as createLLMInner builds one: it records what it gets and streams its reply in small pieces.
function fakeProvider(answer) {
  const got = [];
  const run = async (p) => { got.push(p); const cb = p.onToken || p.onDelta; if (cb) for (const x of chop(answer(p))) cb(x); return answer(p); };
  return { got, llm: { provider: 'gemini', model: 'm', apiKey: 'k', ready: true, stream: run, complete: run } };
}

test.afterEach(() => { llmMod.setShield(null); llmMod.setSourceTracker(null); llmMod.setLocalModels(null); });

test('the wrapper: system and every turn are redacted with one set of placeholders; the reply and streamed tokens come back restored', async () => {
  llmMod.setShield(createShield({ guard: fakeGuard }));
  const { got, llm } = fakeProvider((p) => 'Yes, ' + p.turns[1].text.match(/\[STUDENT_\d+\]/)[0] + ' passed.');
  const shielded = llmMod.withShield(llm);
  assert.equal(shielded.shielded, true);
  const tokens = [];
  const out = await shielded.stream({ system: 'Class rep: Karim Hossain.', turns: [{ role: 'user', text: 'Hi' }, { role: 'user', text: 'Did Nusrat Jahan Mim (221-15-4821) pass? Ask Karim Hossain.' }], onToken: (t) => tokens.push(t) });
  const p = got[0];
  assert.doesNotMatch(p.system + JSON.stringify(p.turns), NAMES);
  const karim = p.system.match(/\[STUDENT_\d+\]/)[0];
  assert.ok(p.turns[1].text.endsWith('Ask ' + karim + '.'), 'Karim has the same placeholder in the system prompt and in the turn');
  assert.match(p.turns[1].text, /\[SID_\d+\]/);
  assert.equal(out, 'Yes, Nusrat Jahan Mim passed.');
  assert.equal(tokens.join(''), out);
  assert.ok(tokens.length > 3);
  assert.doesNotMatch(tokens.join('|'), /STUDENT|DENT_/);
});

test('the wrapper: complete() restores the onDelta stream the same way', async () => {
  llmMod.setShield(createShield({ guard: fakeGuard }));
  const { llm } = fakeProvider((p) => 'Noted ' + p.turns[0].text.match(/\[SID_\d+\]/)[0] + '.');
  const deltas = [];
  const out = await llmMod.withShield(llm).complete({ system: 's', turns: [{ role: 'user', text: 'Note 221-15-4821.' }], onDelta: (d) => deltas.push(d) });
  assert.equal(out, 'Noted 221-15-4821.');
  assert.equal(deltas.join(''), out);
});

test('the wrapper: a screenshot whose turn names a student or carries a roster never reaches the provider; a clean one does, untouched', async () => {
  llmMod.setShield(createShield({ guard: fakeGuard }));
  const { got, llm } = fakeProvider(() => 'Click Save.');
  const shielded = llmMod.withShield(llm);
  await assert.rejects(shielded.complete({ system: 's', turns: [{ role: 'user', text: 'Front window: Karim Hossain - marks.xlsx' }], imageDataUrl: IMG }), (e) => e.code === 'student_shield' && e.message === IMAGE_LINE);
  await assert.rejects(shielded.stream({ system: 's', turns: [{ role: 'user', text: 'Student ID\tName\tCT1\nX1\tSadia\t12\nX2\tMehedi\t14' }], imageDataUrl: IMG, onToken: () => {} }), (e) => e.code === 'student_shield');
  assert.equal(got.length, 0);
  const params = { system: 's', turns: [{ role: 'user', text: 'Front window: Book1 - Excel\nWhere is Save?' }], imageDataUrl: IMG };
  assert.equal(await shielded.complete(params), 'Click Save.');
  assert.equal(got[0], params, 'nothing to redact: the very same request object');
});

test('the wrapper fails closed: student list unreadable, nothing is sent', async () => {
  llmMod.setShield(createShield({ guard: brokenGuard }));
  const { got, llm } = fakeProvider(() => 'x');
  await assert.rejects(llmMod.withShield(llm).complete({ system: 's', turns: [{ role: 'user', text: 'plan my week' }] }), (e) => e.code === 'student_shield' && e.message === UNCHECKED_LINE);
  assert.equal(got.length, 0);
});

test('createLLM: cloud providers come back shielded once a shield is set; the local model never does', () => {
  for (const provider of ['gemini', 'anthropic', 'openai', 'nvidia']) assert.equal(llmMod.createLLM({ ...settings, provider }).shielded, undefined, provider + ' without a shield');
  llmMod.setShield(createShield({ guard: fakeGuard }));
  for (const provider of ['gemini', 'anthropic', 'openai', 'nvidia']) assert.equal(llmMod.createLLM({ ...settings, provider }).shielded, true, provider);
  assert.equal(llmMod.createLocalLLM({ ...settings, localModel: 'qwen2.5:3b-instruct' }).shielded, undefined);
  const tracker = S.create({}); tracker.setReady({ local: true }); tracker.setChoice('local');
  llmMod.setSourceTracker(tracker);
  const local = llmMod.createLLM({ ...settings, localModel: 'qwen2.5:3b-instruct' });
  assert.equal(local.provider, 'local');
  assert.equal(local.shielded, undefined);
});

// Gemini is counted the moment a request is built for it (ai-source.js), so the count says whether it was asked.
test('Gemini-for-screenshots inside the local model: a screenshot naming a student stays local and Gemini is never asked', async () => {
  llmMod.setShield(createShield({ guard: fakeGuard }));
  const tracker = S.create({}); tracker.setReady({ local: true, gemini: true }); tracker.setChoice('local');
  llmMod.setSourceTracker(tracker);
  const realFetch = global.fetch;
  let ollama = 0;
  global.fetch = async () => { ollama++; return { ok: true, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: 'local text' } }) + '\n')); c.close(); } }), text: async () => '' }; };
  try {
    const llm = llmMod.createLLM({ ...settings, localModel: 'qwen3-vl:2b-instruct' });
    assert.equal(llm.provider, 'local');
    assert.equal(await llm.complete({ system: 's', turns: [{ role: 'user', text: 'Front window: Karim Hossain marks' }], imageDataUrl: IMG }), 'local text');
    assert.equal(tracker.geminiUsed(), 0, 'Gemini never saw it');
    assert.equal(ollama, 1);
  } finally { global.fetch = realFetch; }
});

test('no shield set: nothing is wrapped and DASH behaves as before', () => {
  const { llm } = fakeProvider(() => 'x');
  assert.equal(llmMod.withShield(llm), llm);
  for (const provider of ['gemini', 'anthropic']) assert.equal(llmMod.createLLM({ ...settings, provider }).shielded, undefined);
});
