'use strict';
// DEMO-CORPUS (2026-12-11): every way of saying Shad's FacultyMind demo commands (schedule, reminder, new email?,
// reply to the last email, save the link in the vault, what did I save) through the real decide() of
// src/main/dash2-app-router (rules only, no model). See tests/fixtures/demo-commands.js.
const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const corpus = require('../fixtures/demo-commands');

const R = h.src('main/dash2-app-router');

function ok(expected, r) {
  if (r && r.handled && r.kind === 'intent' && r.intent === expected) return true;
  for (const alt of (corpus.FM_ALSO_OK[expected] || [])) {
    if (r && r.handled && Object.entries(alt).every(([k, v]) => r[k] === v)) return true;
  }
  return false;
}
const brief = (r) => (!r || !r.handled ? `DASH (${(r && r.why) || '?'})` : `${r.kind}:${r.intent || r.view || ''} (${r.why})`);

test('every demo sentence reaches FacultyMind with the right intent', () => {
  const { db } = h.freshDb();
  const all = corpus.fmSentences();
  const bad = [];
  for (const s of all) {
    const r = R.decide(s.text, { db });
    if (!ok(s.intent, r)) bad.push(`${s.intent.padEnd(14)} "${s.text}" -> ${brief(r)}`);
  }
  const byIntent = {};
  for (const b of bad) { const k = b.slice(0, 14).trim(); byIntent[k] = (byIntent[k] || 0) + 1; }
  assert.equal(bad.length, 0, `${bad.length} of ${all.length} sentences route wrong ${JSON.stringify(byIntent)}\n` + bad.slice(0, 120).join('\n'));
  assert.ok(all.length >= 1000, `corpus has ${all.length} sentences`);
});
