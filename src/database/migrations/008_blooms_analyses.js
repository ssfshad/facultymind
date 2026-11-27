'use strict';

/**
 * Migration 008 — saved Bloom's analyses
 *
 * Every CLO / question-paper analysis used to live only in the renderer: closing the screen lost it,
 * and the only way to keep it was Export PDF. This table keeps each analysis (with the professor's
 * edits) so it can be reopened from a list.
 *
 * Holds question/CLO text only, never student data. Purely additive: no existing table is touched.
 */
function runMigration008(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blooms_analyses (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      course_code TEXT    NOT NULL,
      title       TEXT    NOT NULL DEFAULT '',   -- uploaded file name, or first words of pasted text
      source      TEXT    NOT NULL DEFAULT 'paste', -- 'paste' | 'upload'
      item_count  INTEGER NOT NULL DEFAULT 0,    -- number of CLOs / questions mapped
      result_json TEXT    NOT NULL,              -- full engine result, edits applied
      created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_blooms_analyses_created ON blooms_analyses(created_at);
  `);
}

module.exports = { runMigration008 };
