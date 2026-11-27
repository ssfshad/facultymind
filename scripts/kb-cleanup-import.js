#!/usr/bin/env node
/**
 * One-off clean-up of an image-imported Bloom's knowledge base (BUG-BL9 follow-up, 2026-11-28).
 *
 * The 24 May 2026 import saved every question 3 times (some 6) and "Verify all" marked them all
 * checked, although their levels were read off the images by a 3B model (5 of 8 contradicted the
 * level printed in the question). Checked records override the Bloom's engine on repeats.
 *
 *   - removes exact duplicates (same text after whitespace/case folding), keeping the oldest row
 *   - marks source='ocr_import' records unchecked (verified = 0); they stay searchable
 *
 * Usage (run under Electron's Node so better-sqlite3 loads):
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/kb-cleanup-import.js <path-to-db>           dry run
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/kb-cleanup-import.js <path-to-db> --apply   change it
 * Always run on a COPY first (CLAUDE.md Working Rule 2).
 */
'use strict';
const path = require('path');
const Database = require(path.join(__dirname, '..', 'node_modules', 'better-sqlite3'));

function plan(db) {
  const rows = db.prepare('SELECT id, question_text, source, verified FROM clo_knowledge_base ORDER BY id').all();
  const keep = new Map(); const dupes = [];
  for (const r of rows) {
    const k = String(r.question_text).replace(/\s+/g, ' ').trim().toLowerCase();
    if (keep.has(k)) dupes.push(r.id); else keep.set(k, r);
  }
  const unverify = [...keep.values()].filter(r => r.source === 'ocr_import' && r.verified === 1).map(r => r.id);
  return { total: rows.length, unique: keep.size, dupes, unverify };
}

function counts(db) {
  return db.prepare(`SELECT COUNT(*) total, SUM(verified) verified, COUNT(DISTINCT lower(trim(question_text))) distinct_texts
                     FROM clo_knowledge_base`).get();
}

function apply(db, p) {
  db.transaction(() => {
    const del = db.prepare('DELETE FROM clo_knowledge_base WHERE id = ?');
    for (const id of p.dupes) del.run(id);
    const unv = db.prepare('UPDATE clo_knowledge_base SET verified = 0 WHERE id = ?');
    for (const id of p.unverify) unv.run(id);
  })();
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: kb-cleanup-import.js <db> [--apply]'); process.exit(2); }
  const doApply = process.argv.includes('--apply');
  const db = new Database(file, { fileMustExist: true, readonly: !doApply });
  const before = counts(db);
  const p = plan(db);
  let after = null;
  if (doApply) { apply(db, p); after = counts(db); }
  const tables = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n;
  const integrity = db.pragma('integrity_check', { simple: true });
  db.close();
  console.log(JSON.stringify({ file, applied: doApply, before, plan: { total: p.total, unique: p.unique, delete: p.dupes.length, unverify: p.unverify.length }, after, tables, integrity }, null, 1));
}

module.exports = { plan, apply, counts };
