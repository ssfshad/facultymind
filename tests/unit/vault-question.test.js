'use strict';
// DEMO-CORPUS: after "copy the video link" + "save it in the vault", the question "what link have I saved in the
// vault?" must list the link (live 2026-12-11 the demo flow ends with this ask). Through the real decide() and
// module-router, with the clipboard holding the YouTube link.
const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/module-router');
const decide = h.src('main/dash2-app-router').decide;
const fixups = h.src('modules/ai/entity-fixups');
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

function withClipboard(text, fn) {
  const el = require('electron');
  const old = el.clipboard;
  el.clipboard = { readText: () => text };
  return Promise.resolve(fn()).finally(() => { el.clipboard = old; });
}
// What DASH does for a rule hit: the intent from decide(), instant entities when the rules can read them.
async function say(words, db) {
  const d = decide(words, { db });
  assert.equal(d.handled, true, `${words}: ${d.why}`);
  assert.equal(d.kind, 'intent', `${words}: ${d.kind}`);
  const entities = fixups.quickEntities(d.intent, words) || {};
  return { d, r: await router.route({ intent: d.intent, raw_query: words, entities }, { db, vaultDir: null }) };
}

test('the demo flow: save the copied link, then ask what was saved, several ways', async () => {
  const { db } = h.freshDb();
  await withClipboard(YT, async () => {
    const { d, r } = await say('save the video link in the vault', db);
    assert.equal(d.intent, 'VAULT_SAVE');
    assert.match(r.text, /Saved to your vault as a \*\*link\*\*/, r.text);
  });
  for (const q of ['what link have I saved in the vault?', 'what links do I have in the vault', 'what did I save in the vault',
    'which link did I save in the vault', 'what have I saved in my vault', 'show me the saved links in the vault', 'what is in my vault',
    'hey dash, what link did I just save in the vault?', 'tell me what I saved in the vault']) {
    const { d, r } = await say(q, db);
    assert.equal(d.intent, 'VAULT_SEARCH', q);
    assert.match(r.text, /youtube\.com/, `${q} -> ${r.text}`);
    assert.ok((r.data && r.data.buttons || []).some((b) => /^vault:link:/.test(b.action)), `${q}: an Open link button`);
  }
});

test('a vault with a note and a link: "what link did I save" lists only the link', async () => {
  const { db } = h.freshDb();
  await router.route({ intent: 'VAULT_SAVE', raw_query: 'save a note: exam duty room 405', entities: { content: 'exam duty room 405', title: 'Exam duty' } }, { db, vaultDir: null });
  await withClipboard(YT, () => router.route({ intent: 'VAULT_SAVE', raw_query: 'save it in the vault', entities: {} }, { db, vaultDir: null }));
  const { r } = await say('what link have I saved in the vault', db);
  assert.match(r.text, /youtube\.com/);
  assert.doesNotMatch(r.text, /Exam duty/);
  const all = await say('what did I save in the vault', db);
  assert.match(all.r.text, /youtube\.com/);
  assert.match(all.r.text, /Exam duty/);
});
