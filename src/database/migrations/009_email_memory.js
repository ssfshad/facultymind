'use strict';

/**
 * Migration 009 — email memory (EMAIL-MEMORY)
 *
 * Every incoming and sent Gmail message, kept on this laptop so DASH can find past mail and learn
 * who matters and how the teacher writes. Mail carries student names and marks, so:
 *   - subject, snippet and body are AES-256-GCM ciphertext (student-crypto emailEncrypt, its own
 *     HKDF subkey). Gmail's snippet is the first ~200 characters of the body, so it is encrypted too.
 *   - the only plaintext is who/when metadata: addresses, display names, date, labels, category,
 *     attachment file names.
 *   - email_memory_fts indexes the people fields only (from name/address, to). Words of the subject
 *     and body are searched through an in-memory index built from the decrypted text after the key is
 *     loaded (src/modules/email/email-memory.js), so no body word is ever written to disk.
 *
 * Purely additive: no existing table is touched. Real user data: run on a COPY first (Working Rule 2).
 */
function runMigration009(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_memory (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      gmail_id         TEXT    NOT NULL UNIQUE,
      thread_id        TEXT,
      direction        TEXT    NOT NULL CHECK (direction IN ('in', 'out')),
      from_name        TEXT    NOT NULL DEFAULT '',
      from_email       TEXT    NOT NULL DEFAULT '',   -- lower-case address
      to_addr          TEXT    NOT NULL DEFAULT '',   -- To + Cc header, as sent
      sent_at          TEXT,                          -- ISO time (Gmail internalDate)
      labels           TEXT    NOT NULL DEFAULT '[]', -- JSON array of Gmail label ids
      category         TEXT,                          -- FacultyMind category (Work, Students, OTP ...)
      subject_enc      TEXT,                          -- ciphertext
      snippet_enc      TEXT,                          -- ciphertext
      body_enc         TEXT,                          -- ciphertext (plain text of the body, capped)
      attachment_names TEXT    NOT NULL DEFAULT '[]', -- JSON array of file names (no content)
      indexed_at       TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_email_memory_from   ON email_memory(from_email);
    CREATE INDEX IF NOT EXISTS idx_email_memory_thread ON email_memory(thread_id);
    CREATE INDEX IF NOT EXISTS idx_email_memory_sent   ON email_memory(sent_at);
    CREATE INDEX IF NOT EXISTS idx_email_memory_dir    ON email_memory(direction, sent_at);

    -- People fields only (never subject/body): "from Rahim", "to the registrar".
    CREATE VIRTUAL TABLE IF NOT EXISTS email_memory_fts USING fts5(
      from_name, from_email, to_addr,
      content='email_memory', content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS email_memory_ai AFTER INSERT ON email_memory BEGIN
      INSERT INTO email_memory_fts(rowid, from_name, from_email, to_addr) VALUES (new.id, new.from_name, new.from_email, new.to_addr);
    END;
    CREATE TRIGGER IF NOT EXISTS email_memory_ad AFTER DELETE ON email_memory BEGIN
      INSERT INTO email_memory_fts(email_memory_fts, rowid, from_name, from_email, to_addr) VALUES ('delete', old.id, old.from_name, old.from_email, old.to_addr);
    END;
    CREATE TRIGGER IF NOT EXISTS email_memory_au AFTER UPDATE ON email_memory BEGIN
      INSERT INTO email_memory_fts(email_memory_fts, rowid, from_name, from_email, to_addr) VALUES ('delete', old.id, old.from_name, old.from_email, old.to_addr);
      INSERT INTO email_memory_fts(rowid, from_name, from_email, to_addr) VALUES (new.id, new.from_name, new.from_email, new.to_addr);
    END;
  `);
}

module.exports = { runMigration009 };
