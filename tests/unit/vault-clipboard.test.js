'use strict';
// VAULT-CLIP: "save this link in the vault" takes the link from the clipboard instead of asking again.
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
const ask = (q, db) => router.route({ intent: 'VAULT_SAVE', raw_query: q, entities: {} }, { db, vaultDir: null });

test('VAULT-CLIP: a copied web link is saved as a link', async () => {
  const { db } = h.freshDb();
  await withClipboard('https://www.youtube.com/watch?v=abc123', async () => {
    const r = await ask('Save this link in Vault.', db);
    assert.match(r.text, /Saved to your vault as a \*\*link\*\*/);
    const row = db.prepare('SELECT type, url FROM vault_items').get();
    assert.equal(row.type, 'link');
    assert.equal(row.url, 'https://www.youtube.com/watch?v=abc123');
  });
});

test('VAULT-CLIP: copied page text is not saved as a link', async () => {
  const { db } = h.freshDb();
  await withClipboard('Why Memory Prices Are Crazy High\nlots of page text', async () => {
    const r = await ask('The link you just copied, save that into a new file in Vault.', db);
    assert.match(r.text, /isn't a web link/);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM vault_items').get().c, 0);
  });
});

test('VAULT-CLIP: nothing named and nothing about the clipboard still asks what to save', async () => {
  const { db } = h.freshDb();
  const r = await ask('save to vault', db);
  assert.match(r.text, /What would you like to save/);
});

test('VAULT-CLIP: "into a new file" with a copied link makes a .txt with a default name', async () => {
  const { db } = h.freshDb();
  const os = require('os'), fs = require('fs'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vclip-'));
  await withClipboard('https://example.org/page?x=1', async () => {
    const r = await router.route({ intent: 'VAULT_SAVE', raw_query: 'The link you just copied, save that into a new file in Vault.', entities: {} }, { db, vaultDir: dir });
    assert.match(r.text, /Created the file \*\*link-example\.org-\d{4}-\d\d-\d\d\.txt\*\*/);
    assert.match(r.text, /picked the name/);
  });
});
