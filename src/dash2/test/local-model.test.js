const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../companion/src/local-model');

const hw = (o) => ({ ramGb: 16, gpu: null, freeDiskGb: 200, ...o });

test('a big NVIDIA card gets the 8B', () => {
  const r = L.recommend(hw({ ramGb: 32, gpu: { name: 'RTX 4070', vramGb: 12 } }));
  assert.equal(r.ok, true); assert.equal(r.model.tag, 'qwen3-vl:8b-instruct');
});
test('a 32 GB CPU-only PC is capped at 4B (8B on a CPU is too slow)', () => {
  const r = L.recommend(hw({ ramGb: 32 }));
  assert.equal(r.model.tag, 'qwen3-vl:4b-instruct');
});
test('16 GB CPU-only gets 4B, 8 GB gets 2B', () => {
  assert.equal(L.recommend(hw({ ramGb: 16 })).model.tag, 'qwen3-vl:4b-instruct');
  assert.equal(L.recommend(hw({ ramGb: 8 })).model.tag, 'qwen3-vl:2b-instruct');
});
test('under 8 GB and no GPU: not recommended, points at Gemini', () => {
  const r = L.recommend(hw({ ramGb: 6 }));
  assert.equal(r.ok, false); assert.match(r.why, /Gemini/);
});
test('not enough disk: says so', () => {
  const r = L.recommend(hw({ ramGb: 16, freeDiskGb: 3 }));
  assert.equal(r.ok, false); assert.match(r.why, /free disk/);
});
test('an installed Ollama drops its size from the ask; an already-held model costs nothing', () => {
  const a = L.recommend(hw({ ramGb: 16 }));
  const b = L.recommend(hw({ ramGb: 16 }), { installed: true });
  assert.ok(a.needsGb - b.needsGb > 1.8);
  assert.equal(L.recommend(hw({ ramGb: 16 }), { installed: true, have: ['qwen3-vl:4b-instruct'] }).needsGb, 0);
});
