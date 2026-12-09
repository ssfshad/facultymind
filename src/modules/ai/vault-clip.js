'use strict';
// "Save that link into a new file in the vault": a .txt holding the copied link.
// Uses the name the user gave, else a dated default (link-example.org-2026-12-09.txt).

function wantsFile(q) {
  return /\bfile\b|\.txt\b/i.test(q || '');
}

function chosenName(q, entities) {
  if (entities && entities.filename) return String(entities.filename).trim();
  const m = String(q || '').match(/\b(?:called|named|name it)\s+["']?([\w .-]{1,40}?)["']?(?:\s+(?:in|to|into)\b|[.!?]?$)/i);
  return m ? m[1].trim() : '';
}

function defaultName(url, now = new Date()) {
  const host = String(url).replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '') || 'link';
  return `link-${host}-${now.toISOString().slice(0, 10)}.txt`;
}

function saveLinkFile(dash, db, vaultDir, url, query, entities) {
  const named = chosenName(query, entities);
  const r = dash.vaultSave(db, { type: 'file', filename: named || defaultName(url), content: url + '\n' }, vaultDir);
  if (r && !named) r.text += '\nI picked the name myself. Rename it on the Vault screen if you like.';
  return r;
}

module.exports = { wantsFile, saveLinkFile, defaultName, chosenName };
