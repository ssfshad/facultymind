'use strict';
/**
 * vault-files.js — files kept in the Local Vault (DASH-2, 2026-12-07).
 *
 * The bytes are encrypted with the vault subkey and written to <dir>/<random>.bin;
 * the vault_items row has type 'file', the file name as title, and content_enc holding
 * the encrypted JSON {file, name, mime, size}. No schema change.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sc = require('../security/student-crypto');

const MAX_BYTES = 50 * 1024 * 1024;

// Programs, scripts, macro documents and disk images are never opened directly: saved as a copy instead.
const RISKY = /\.(exe|msi|bat|cmd|com|scr|pif|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|hta|lnk|jar|reg|cpl|dll|appx|msix|iso|img|vhd|docm|xlsm|pptm|xlam|dotm|one|chm|url|website|xll|msc|appref-ms|svg|html?|mht|xht|settingcontent-ms|ws|application|gadget|scf|inf|vhdx)$/i;

function safeName(name) {
  const base = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

function guessMime(name) {
  const ext = path.extname(name).toLowerCase();
  return ({ '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip' })[ext] || 'application/octet-stream';
}

/** Store a file. Returns the new vault_items id. */
function saveFile(db, dir, { name, bytes, mime, title }) {
  const buf = Buffer.from(bytes || []);
  if (!buf.length) throw new Error('The file is empty.');
  if (buf.length > MAX_BYTES) throw new Error(`The file is larger than ${MAX_BYTES / 1048576} MB.`);
  const clean = safeName(name);
  fs.mkdirSync(dir, { recursive: true });
  const file = crypto.randomBytes(16).toString('hex') + '.bin';
  fs.writeFileSync(path.join(dir, file), sc.vaultEncryptBytes(buf));
  const meta = { file, name: clean, mime: mime || guessMime(clean), size: buf.length };
  let id;
  try {
    id = Number(db.prepare(`INSERT INTO vault_items (title, type, content_enc, password_enc, username_enc, url, is_favorite)
                              VALUES (?, 'file', ?, '', '', '', 0)`)
      .run(String(title || clean).slice(0, 200), sc.vaultEncrypt(JSON.stringify(meta))).lastInsertRowid);
  } catch (e) {
    try { fs.unlinkSync(path.join(dir, file)); } catch (_) {}
    throw e;
  }
  // VAULT-TEXT: the words inside are read after the save returns (OCR can take seconds)
  setImmediate(() => {
    if (!db.open) return;
    indexText(db, dir, id).catch(err => { if (db.open) console.warn(`[vault] could not index "${clean}": ${err.message}`); });
  });
  return id;
}

function fileMeta(db, id) {
  const row = db.prepare('SELECT id, title, type, content_enc FROM vault_items WHERE id=?').get(id);
  if (!row) throw new Error('That vault item no longer exists.');
  if (row.type !== 'file') throw new Error('That vault item is not a file.');
  const { text, ...meta } = JSON.parse(sc.vaultDecrypt(row.content_enc)); // text: search only (VAULT-TEXT)
  if (!/^[a-f0-9]{32}\.bin$/.test(meta.file)) throw new Error('Damaged vault file record.');
  return { ...meta, title: row.title };
}

/** Decrypted bytes plus {name, mime, size}. */
function readFile(db, dir, id) {
  const meta = fileMeta(db, id);
  const p = path.join(dir, meta.file);
  if (!fs.existsSync(p)) throw new Error(`The stored copy of "${meta.name}" is missing from the vault folder.`);
  return { ...meta, bytes: sc.vaultDecryptBytes(fs.readFileSync(p)) };
}

/** Remove the encrypted blob of a file item (call before deleting the row). */
function deleteBlob(db, dir, id) {
  try {
    const meta = fileMeta(db, id);
    fs.unlinkSync(path.join(dir, meta.file));
  } catch (_) { /* not a file item, or already gone */ }
}

/**
 * VAULT-TEXT: read the words inside a stored file and keep them (encrypted, in the same
 * content_enc JSON as `text`) so search can match them. Runs after the save, in the background;
 * '' is stored too, so a file with no readable text is not read again.
 */
async function indexText(db, dir, id, deps) {
  const f = readFile(db, dir, id);
  const text = await require('./vault-text').fileText(f.bytes, f.name, f.mime, deps);
  const row = db.prepare("SELECT content_enc FROM vault_items WHERE id=? AND type='file'").get(id);
  if (!row) return 0;                                   // deleted while it was being read
  const meta = JSON.parse(sc.vaultDecrypt(row.content_enc));
  meta.text = text;
  db.prepare('UPDATE vault_items SET content_enc=? WHERE id=?').run(sc.vaultEncrypt(JSON.stringify(meta)), id);
  return text.length;
}

module.exports = { saveFile, readFile, fileMeta, deleteBlob, indexText, safeName, guessMime, RISKY, MAX_BYTES };
