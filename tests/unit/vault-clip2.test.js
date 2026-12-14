'use strict';
// VAULT-CLIP2 (live 2026-12-11): voice "copy the video link" worked (DH-LINK), then "save it in the vault"
// asked what to save. "it / that / the link / the video link" with nothing named = the copied web link.
const h = require('../helpers/harness');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const router = h.src('modules/ai/module-router');

function withClipboard(text, fn) {
  const el = require('electron');
  const old = el.clipboard;
  el.clipboard = { readText: () => text };
  return Promise.resolve(fn()).finally(() => { el.clipboard = old; });
}
const ask = (q, db, entities = {}) => router.route({ intent: 'VAULT_SAVE', raw_query: q, entities }, { db, vaultDir: null });
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

for (const q of ['save it in the vault', 'Save that to my vault.', 'save the link in vault', 'save the video link to the vault', 'keep this youtube link in my vault', 'save this video in the vault']) {
  test(`VAULT-CLIP2: "${q}" with a copied web link saves the link`, async () => {
    const { db } = h.freshDb();
    await withClipboard(YT, async () => {
      const r = await ask(q, db);
      assert.match(r.text, /Saved to your vault as a \*\*link\*\*/, r.text);
      const row = db.prepare('SELECT type, url, title FROM vault_items').get();
      assert.equal(row.type, 'link');
      assert.equal(row.url, YT);
      assert.match(row.title, /youtube\.com/);
    });
  });
}

test('VAULT-CLIP2: the model echoing "the youtube link" as the url is not a link; the clipboard one is used', async () => {
  const { db } = h.freshDb();
  await withClipboard(YT, async () => {
    const r = await ask('save the youtube link in the vault', db, { url: 'the youtube link' });
    assert.match(r.text, /Saved to your vault as a \*\*link\*\*/);
    assert.equal(db.prepare('SELECT url FROM vault_items').get().url, YT);
  });
});

test('VAULT-CLIP2: "save it" with plain text on the clipboard still asks (only a web link is taken on a pronoun)', async () => {
  const { db } = h.freshDb();
  await withClipboard('some page text that is not a link', async () => {
    const r = await ask('save it in the vault', db);
    assert.match(r.text, /What would you like to save/);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM vault_items').get().c, 0);
  });
});

test('VAULT-CLIP2: a sentence about a note or a password never takes the clipboard link', async () => {
  const { db } = h.freshDb();
  await withClipboard(YT, async () => {
    for (const q of ['save a note in the vault', 'save this password in the vault']) {
      const r = await ask(q, db);
      assert.doesNotMatch(r.text, /\*\*link\*\*/, q);
    }
    assert.equal(db.prepare('SELECT COUNT(*) c FROM vault_items').get().c, 0);
  });
});

test('VAULT-CLIP2: a link named in the sentence wins over the clipboard', async () => {
  const { db } = h.freshDb();
  await withClipboard(YT, async () => {
    const r = await ask('save this link in the vault', db, { url: 'https://example.org/notes' });
    assert.match(r.text, /\*\*link\*\*/);
    assert.equal(db.prepare('SELECT url FROM vault_items').get().url, 'https://example.org/notes');
  });
});
