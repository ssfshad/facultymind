'use strict';

/**
 * email-memory.js — every incoming and sent email, kept on this laptop (EMAIL-MEMORY)
 *
 * Storage: table email_memory (migration 009). Subject, snippet and body are AES-256-GCM
 * ciphertext under their own subkey (student-crypto emailEncrypt). Nothing is saved while the
 * data key is not loaded: there is no plaintext fallback.
 *
 * Search, and the tradeoff behind it:
 *   - email_memory_fts (FTS5, on disk) indexes the PEOPLE fields only: from name, from address, to.
 *   - subject / snippet / body words live in an in-memory TF-IDF index, built from the decrypted
 *     text the first time it is needed after the key is loaded, and kept current on every save.
 *   + no word of any email body or subject is ever written to disk in readable form
 *   - the first search of a session decrypts every stored email (a few hundred ms per thousand
 *     emails) and the index costs memory (roughly the size of the text); fine for a teacher's
 *     90 days of mail, revisit if the memory grows past ~50k emails.
 *
 * Sync (syncMemory): first run back-fills the last N days (setting, default 90) a page at a time,
 * resuming across restarts; after that every poll picks up new mail. Each run fetches at most
 * `maxPerRun` messages, 5 at a time with a pause, so it never blocks the UI or nears Gmail quota.
 * Already-stored ids are never fetched again.
 *
 * Privacy: nothing here logs email content (counts only). The Settings switch
 * 'email_memory_enabled' (default OFF) turns saving on/off; wipe() removes every row and the index.
 * A DB export leaves the memory out unless the person asks for it (main.js db:export).
 */

const fs = require('fs');
const sc = require('../security/student-crypto');

const ENABLED_KEY  = 'email_memory_enabled';
const DAYS_KEY     = 'email_memory_backfill_days';
const STATE_KEY    = 'email_memory_state';
const DEFAULT_DAYS = 90;
const DAY_MS = 24 * 3600 * 1000;
const MAX_TRIES = 3;   // fetch attempts per message before the sync gives up on it

const QUERY = {
  in:  '-in:sent -in:drafts -in:spam -in:trash',
  out: 'in:sent',
};

// ── settings ────────────────────────────────────────────────────────────────

function getSetting(db, key, dflt = null) {
  try { return db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? dflt; } catch (_) { return dflt; }
}
function setSetting(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(value));
}

// Off until the teacher turns it on (Working Rule 2: nothing stores real mail before Shad's OK).
function isEnabled(db) { return getSetting(db, ENABLED_KEY, '0') === '1'; }
function setEnabled(db, on) { setSetting(db, ENABLED_KEY, on ? '1' : '0'); return isEnabled(db); }
function backfillDays(db) {
  const n = parseInt(getSetting(db, DAYS_KEY, String(DEFAULT_DAYS)), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3650) : DEFAULT_DAYS;
}
function readState(db) {
  try { return JSON.parse(getSetting(db, STATE_KEY, '{}')) || {}; } catch (_) { return {}; }
}
function writeState(db, s) { setSetting(db, STATE_KEY, JSON.stringify(s)); }

// ── text index (in memory only) ─────────────────────────────────────────────

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have how i if in into is it its '
  + 'me my of on or our so than that the their them then there these they this to too us was we were what when where which who '
  + 'why will with would you your re fwd fw dear regards thanks thank sir madam please hi hello').split(/\s+/));

/** Lower-case words worth matching (English + Bangla script), plural "s" folded. */
function tokenize(text) {
  const words = String(text || '').toLowerCase().match(/[a-z0-9\u0980-\u09ff][a-z0-9\u0980-\u09ff'-]*/g) || [];
  const out = [];
  for (let w of words) {
    w = w.replace(/^['-]+|['-]+$/g, '').replace(/'s$/, '');
    if (w.length < 2 || w.length > 40 || STOP.has(w)) continue;
    if (w.length > 4 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
    out.push(w);
  }
  return out;
}

function termFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return tf;
}

const _gens = new WeakMap();      // db -> wipe count (a background build never outlives a wipe)
const _indexes = new WeakMap();   // db -> { docs: Map(rowId -> {tf, len}), df: Map(term -> n) }

function addDoc(ix, rowId, text) {
  removeDoc(ix, rowId);
  const tf = termFreq(tokenize(text));
  ix.docs.set(rowId, { tf, len: [...tf.values()].reduce((a, b) => a + b, 0) || 1 });
  for (const t of tf.keys()) ix.df.set(t, (ix.df.get(t) || 0) + 1);
}
function removeDoc(ix, rowId) {
  const old = ix.docs.get(rowId);
  if (!old) return;
  for (const t of old.tf.keys()) { const n = (ix.df.get(t) || 1) - 1; if (n > 0) ix.df.set(t, n); else ix.df.delete(t); }
  ix.docs.delete(rowId);
}

function dec(v) {
  if (v == null || v === '') return '';
  try { return sc.emailDecrypt(v); } catch (_) { return ''; }
}

// Only the start of a long email is indexed (the stored body is complete): keeps the first search
// of a session fast and the index small. Quoted history at the end of replies adds little.
const INDEX_CHARS = 3000;
const docText = (subject, body) => `${subject} ${subject} ${String(body || '').slice(0, INDEX_CHARS)}`;

/** The in-memory index for this db (built once per session, after the key is loaded). */
function getIndex(db) {
  let ix = _indexes.get(db);
  if (ix) return ix;
  if (!sc.isReady()) return null;
  ix = { docs: new Map(), df: new Map() };
  for (const r of db.prepare('SELECT id, subject_enc, snippet_enc, body_enc FROM email_memory').iterate()) {
    addDoc(ix, r.id, docText(dec(r.subject_enc), dec(r.body_enc) || dec(r.snippet_enc)));
  }
  _indexes.set(db, ix);
  return ix;
}

/**
 * Build the index in the background, a chunk at a time, so the first DASH search of the session
 * does not wait for it (main.js calls this after a memory sync). No-op when already built.
 */
async function warmIndex(db, { chunk = 200 } = {}) {
  if (_indexes.has(db) || !sc.isReady()) return;
  const gen = _gens.get(db) || 0;
  const ix = { docs: new Map(), df: new Map() };
  const ids = db.prepare('SELECT id FROM email_memory').all().map(r => r.id);
  const get = db.prepare('SELECT id, subject_enc, snippet_enc, body_enc FROM email_memory WHERE id=?');
  for (let i = 0; i < ids.length; i += chunk) {
    for (const id of ids.slice(i, i + chunk)) {
      const r = get.get(id);
      if (r) addDoc(ix, r.id, docText(dec(r.subject_enc), dec(r.body_enc) || dec(r.snippet_enc)));
    }
    await new Promise(r => setImmediate(r));
    if (_indexes.has(db)) return;   // built meanwhile by a search (which also saw any new rows)
  }
  // rows saved while this ran (upsert only updates a built index)
  for (const r of db.prepare('SELECT id, subject_enc, snippet_enc, body_enc FROM email_memory WHERE id > ?').all(ids.reduce((a, b) => Math.max(a, b), 0))) {
    addDoc(ix, r.id, docText(dec(r.subject_enc), dec(r.body_enc) || dec(r.snippet_enc)));
  }
  if (!_indexes.has(db) && (_gens.get(db) || 0) === gen) _indexes.set(db, ix);   // not if wiped meanwhile
}
function dropIndex(db) { _indexes.delete(db); _gens.set(db, (_gens.get(db) || 0) + 1); }

function idf(ix, term) {
  const n = ix.docs.size, d = ix.df.get(term) || 0;
  return d ? Math.log(1 + (n - d + 0.5) / (d + 0.5)) : 0;
}

/** TF-IDF score of one indexed row for query terms. */
function scoreDoc(ix, rowId, terms) {
  const doc = ix.docs.get(rowId);
  if (!doc) return 0;
  let s = 0;
  for (const t of terms) {
    const f = doc.tf.get(t);
    if (f) s += idf(ix, t) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * doc.len / 120));
  }
  return s;
}

// ── save ────────────────────────────────────────────────────────────────────

/**
 * Insert one message, or refresh labels/category of one already stored (idempotent on gmail id).
 * rec: email-backend toMemoryRecord() shape. -> 'inserted' | 'updated' | 'skipped'
 */
function upsert(db, rec, { category = null } = {}) {
  if (!rec || !rec.id) return 'skipped';
  if (!sc.isReady()) throw new Error('Data key is not loaded — email memory cannot be saved');
  const existing = db.prepare('SELECT id FROM email_memory WHERE gmail_id=?').get(rec.id);
  const labels = JSON.stringify(Array.isArray(rec.labels) ? rec.labels : []);
  if (existing) {
    db.prepare('UPDATE email_memory SET labels=?, category=COALESCE(?, category) WHERE id=?').run(labels, category, existing.id);
    return 'updated';
  }
  const direction = rec.direction === 'out' || (rec.labels || []).includes('SENT') ? 'out' : 'in';
  const info = db.prepare(`
    INSERT INTO email_memory (gmail_id, thread_id, direction, from_name, from_email, to_addr, sent_at, labels, category,
                              subject_enc, snippet_enc, body_enc, attachment_names)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    rec.id, rec.threadId || null, direction,
    String(rec.from_name || ''), String(rec.from_email || '').toLowerCase(), String(rec.to || ''),
    rec.date || null, labels, category,
    sc.emailEncrypt(rec.subject || ''), sc.emailEncrypt(rec.snippet || ''), sc.emailEncrypt(rec.text || ''),
    JSON.stringify(Array.isArray(rec.attachmentNames) ? rec.attachmentNames : []));
  const ix = _indexes.get(db);
  if (ix) addDoc(ix, Number(info.lastInsertRowid), docText(rec.subject || '', rec.text || rec.snippet || ''));
  return 'inserted';
}

/** Save many in one transaction. -> { inserted, updated } */
function upsertMany(db, recs, { categoryOf } = {}) {
  const n = { inserted: 0, updated: 0 };
  db.transaction(() => {
    for (const r of recs) {
      let category = null;
      try { category = categoryOf ? categoryOf(r) || null : null; } catch (_) { category = null; }
      const k = upsert(db, r, { category });
      if (k in n) n[k]++;
    }
  })();
  return n;
}

/** Refresh stored categories from the classifier's results: [[gmail id, category]]. -> rows changed */
function setCategories(db, pairs) {
  const q = db.prepare('UPDATE email_memory SET category=? WHERE gmail_id=? AND direction=? AND (category IS NULL OR category<>?)');
  let n = 0;
  db.transaction(() => { for (const [id, c] of pairs || []) if (id && c) n += q.run(c, id, 'in', c).changes; })();
  return n;
}

function knownIds(db, ids) {
  if (!ids.length) return new Set();
  const out = new Set();
  const q = db.prepare('SELECT 1 FROM email_memory WHERE gmail_id=?');
  for (const id of ids) if (q.get(id)) out.add(id);
  return out;
}

// ── read ────────────────────────────────────────────────────────────────────

function parseJson(s, d) { try { return JSON.parse(s); } catch (_) { return d; } }

/** A stored row in readable form (decrypted in memory). Body only when asked for. */
function present(r, { withBody = false } = {}) {
  const o = {
    gmail_id:    r.gmail_id,
    thread_id:   r.thread_id,
    direction:   r.direction,
    from_name:   r.from_name,
    from_email:  r.from_email,
    to:          r.to_addr,
    date:        r.sent_at,
    labels:      parseJson(r.labels, []),
    category:    r.category,
    subject:     dec(r.subject_enc),
    snippet:     dec(r.snippet_enc),
    attachments: parseJson(r.attachment_names, []),
  };
  if (withBody) o.body = dec(r.body_enc);
  return o;
}

function ftsQuery(text) {
  const words = String(text || '').toLowerCase().match(/[a-z0-9\u0980-\u09ff]+/g) || [];
  return words.filter(w => w.length >= 2 && !STOP.has(w)).map(w => `"${w}"*`).join(' ');
}

/** Row ids whose sender / recipients match a name or address (FTS on people fields). */
function personRowIds(db, person, { field = 'any' } = {}) {
  const q = ftsQuery(person);
  if (!q) return null;
  const cols = field === 'from' ? '{from_name from_email}' : field === 'to' ? '{to_addr}' : null;
  try {
    return new Set(db.prepare(`SELECT rowid FROM email_memory_fts WHERE email_memory_fts MATCH ?`)
      .all(cols ? `${cols} : (${q})` : q).map(r => r.rowid));
  } catch (_) {
    const like = `%${String(person).toLowerCase()}%`;
    const where = field === 'from' ? 'lower(from_name) LIKE ? OR from_email LIKE ?'
      : field === 'to' ? 'lower(to_addr) LIKE ? OR lower(to_addr) LIKE ?' : 'lower(from_name) LIKE ? OR lower(to_addr) LIKE ?';
    return new Set(db.prepare(`SELECT id FROM email_memory WHERE ${where}`).all(like, like).map(r => r.id));
  }
}

/**
 * Search the memory. text: topic words (searched in subject + body, in memory).
 * opts: from (sender name/address), to (recipient), person (either side), since/until (ISO),
 * direction ('in'|'out'), limit. With no topic words the newest matches come first.
 */
function searchMemory(db, text, { from, to, person, since, until, direction, limit = 10 } = {}) {
  const where = [], args = [];
  if (direction === 'in' || direction === 'out') { where.push('direction=?'); args.push(direction); }
  if (since) { where.push('sent_at>=?'); args.push(since); }
  if (until) { where.push('sent_at<?'); args.push(until); }
  let rows = db.prepare(`SELECT * FROM email_memory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sent_at DESC`).all(...args);
  for (const [who, field] of [[from, 'from'], [to, 'to'], [person, 'any']]) {
    if (!who) continue;
    const ids = personRowIds(db, who, { field });
    if (ids) rows = rows.filter(r => ids.has(r.id));
  }
  const terms = [...new Set(tokenize(text))];
  if (terms.length) {
    const ix = getIndex(db);
    if (!ix) return [];
    rows = rows.map(r => ({ r, s: scoreDoc(ix, r.id, terms) })).filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s || String(b.r.sent_at).localeCompare(String(a.r.sent_at)))
      .map(x => Object.assign(x.r, { _score: x.s }));
  }
  return rows.slice(0, limit).map(r => ({ ...present(r), score: r._score || 0 }));
}

/** Newest emails from a sender (name or address). */
function recentFrom(db, sender, { limit = 10, since } = {}) {
  return searchMemory(db, '', { from: sender, direction: 'in', since, limit });
}

/** Every stored message of a thread, oldest first, with bodies. */
function thread(db, threadId) {
  return db.prepare('SELECT * FROM email_memory WHERE thread_id=? ORDER BY sent_at ASC').all(threadId)
    .map(r => present(r, { withBody: true }));
}

function getMessage(db, gmailId, { withBody = true } = {}) {
  const r = db.prepare('SELECT * FROM email_memory WHERE gmail_id=?').get(gmailId);
  return r ? present(r, { withBody }) : null;
}

/** Row counts for Settings. */
function stats(db) {
  const r = db.prepare(`SELECT COUNT(*) AS total,
      SUM(direction='in') AS incoming, SUM(direction='out') AS sent,
      MIN(sent_at) AS oldest, MAX(sent_at) AS newest FROM email_memory`).get();
  const st = readState(db);
  return {
    total: r.total || 0, incoming: r.incoming || 0, sent: r.sent || 0,
    oldest: r.oldest || null, newest: r.newest || null,
    enabled: isEnabled(db), backfillDays: backfillDays(db),
    backfillDone: !!(st.in && st.in.done && st.out && st.out.done),
    account: st.account || null,   // EMAIL-P2: the Gmail account this memory belongs to
  };
}

// ── delete ──────────────────────────────────────────────────────────────────

/**
 * Remove every stored email, the people index and the in-memory index; overwrite freed pages.
 * startFresh (the person's own delete): remember only mail that arrives after now; without it the
 * next poll would back-fill the last 90 days again. Without startFresh the sync state is dropped
 * too (used on DB export copies).
 */
function wipe(db, { startFresh = false, now = Date.now() } = {}) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM email_memory').get().n;
  const prev = db.pragma('secure_delete', { simple: true });
  db.pragma('secure_delete = ON');
  try {
    db.transaction(() => {
      db.prepare('DELETE FROM email_memory').run();
      db.prepare("INSERT INTO email_memory_fts(email_memory_fts) VALUES ('rebuild')").run();
      db.prepare('DELETE FROM settings WHERE key=?').run(STATE_KEY);
      if (startFresh) {
        const t = Math.floor(now / 1000);
        writeState(db, { cutoff: t, startedAt: t, in: { token: null, done: true, caughtUp: t }, out: { token: null, done: true, caughtUp: t } });
      }
    })();
  } finally {
    db.pragma(`secure_delete = ${prev ? 'ON' : 'OFF'}`);
  }
  dropIndex(db);
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  try { db.exec('VACUUM'); } catch (_) {}
  return { deleted: n };
}

// ── Markdown export (only when the person asks, to a path they pick) ───────

function exportMarkdown(db, filePath, { since, direction } = {}) {
  const who = ownerCheck(db);   // EMAIL-P2: never while another Gmail account is connected
  if (who.other) throw new Error(`This email memory belongs to ${who.owner}. Sign in with that account to export it.`);
  const where = [], args = [];
  if (since) { where.push('sent_at>=?'); args.push(since); }
  if (direction) { where.push('direction=?'); args.push(direction); }
  const rows = db.prepare(`SELECT * FROM email_memory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sent_at DESC`).all(...args);
  const { localDateTime } = require('./email-text');   // EMAIL-P6: dates as this PC shows them
  const lines = ['# Email memory', '', `Exported ${localDateTime(Date.now())} from FacultyMind. ${rows.length} emails.`,
    '', '> Contains private email (it may include student names and marks). Keep this file safe.', ''];
  for (const r of rows) {
    const m = present(r, { withBody: true });
    lines.push(`## ${m.direction === 'out' ? 'Sent' : 'Received'}: ${m.subject || '(no subject)'}`, '');
    lines.push(`- **Date:** ${localDateTime(m.date) || 'unknown'}`);
    lines.push(`- **From:** ${m.from_name && m.from_name !== m.from_email ? `${m.from_name} <${m.from_email}>` : m.from_email}`);
    if (m.to) lines.push(`- **To:** ${m.to}`);
    if (m.category) lines.push(`- **Category:** ${m.category}`);
    if (m.attachments.length) lines.push(`- **Attachments:** ${m.attachments.join(', ')}`);
    lines.push('', (m.body || m.snippet || '').trim().split('\n').map(l => l.replace(/^(#+)/, '\\$1')).join('\n'), '', '---', '');
  }
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  return { count: rows.length, path: filePath };
}

// ── sync from Gmail ─────────────────────────────────────────────────────────

let _syncing = null;

/**
 * One sync step. gmail: a Gmail client (email-backend getGmailClient, or a fake in tests).
 * New mail first, then the back-fill continues with what is left of the budget.
 * -> { saved, skipped?: reason, backfillDone }
 */
function syncMemory(db, gmail, opts = {}) {
  if (_syncing) return _syncing;
  _syncing = runSync(db, gmail, opts).finally(() => { _syncing = null; });
  return _syncing;
}

/** The connected Gmail address (lower case) or null: given, known to the backend, or asked of Gmail. */
async function accountOf(gmail, be, given) {
  if (given) return String(given).toLowerCase();
  try { const a = be && typeof be.getAccount === 'function' ? be.getAccount() : null; if (a) return String(a).toLowerCase(); } catch (_) { /* unknown */ }
  try {
    if (gmail && gmail.users && typeof gmail.users.getProfile === 'function') {
      const r = await gmail.users.getProfile({ userId: 'me' });
      const a = r && r.data && r.data.emailAddress;
      if (a) return String(a).toLowerCase();
    }
  } catch (_) { /* unknown: the sync goes on unkeyed */ }
  return null;
}

/** The account this memory belongs to, and whether a different account is connected now. */
function ownerCheck(db) {
  const owner = readState(db).account || null;
  let current = null;
  try { current = require('./email-backend').getAccount() || null; } catch (_) { current = null; }
  return { owner, current, other: !!(owner && current && owner !== current) };
}

async function runSync(db, gmail, { categoryOf, maxPerRun = 40, pageSize = 50, concurrency = 5, delayMs = 200, now = Date.now(), backend, account: givenAccount } = {}) {
  const opts = { account: givenAccount };
  if (!db || !gmail) return { saved: 0, skipped: 'not connected' };
  if (!isEnabled(db)) return { saved: 0, skipped: 'off' };
  if (!sc.isReady()) return { saved: 0, skipped: 'key' };
  const be = backend || require('./email-backend');
  const st = readState(db);
  // EMAIL-P2 (audit D15): the memory belongs to one Gmail account. Another account never adds to it (the
  // mailboxes would mix); a memory from before this check belongs to the first account that syncs.
  const account = await accountOf(gmail, be, opts.account);
  if (account && st.account && st.account !== account) return { saved: 0, skipped: 'other account' };
  if (account && !st.account) { st.account = account; writeState(db, st); }
  if (!st.cutoff) {
    st.cutoff = Math.floor((now - backfillDays(db) * DAY_MS) / 1000);
    st.startedAt = Math.floor(now / 1000);
    st.in = { token: null, done: false };
    st.out = { token: null, done: false };
    writeState(db, st);
  }
  let budget = maxPerRun, saved = 0;

  // Walk pages of one search, store the ids not seen before. A page's token is only kept once every
  // new id on it is stored, so a run that stops halfway (budget, a failed fetch: quota, Wi-Fi) re-reads
  // that page next time (cheap: list only). An id that failed MAX_TRIES times is given up on, so one
  // broken message cannot stall the back-fill.
  st.failed = st.failed || {};
  async function drain(q, cursor) {
    let token = cursor ? cursor.token : null;
    for (;;) {
      if (budget <= 0) return false;
      const page = await be.listMessageIds(gmail, { q, pageToken: token || undefined, max: pageSize });
      const known = knownIds(db, page.ids);
      const fresh = page.ids.filter(id => !known.has(id) && (st.failed[id] || 0) < MAX_TRIES);
      const take = fresh.slice(0, budget);
      let missed = 0;
      if (take.length) {
        const recs = await be.fetchFullMessages(gmail, take, { concurrency, delayMs });
        if (!isEnabled(db)) return false;               // switched off mid-run: keep nothing more
        saved += upsertMany(db, recs, { categoryOf }).inserted;
        budget -= take.length;
        const got = new Set(recs.map(r => r.id));
        for (const id of take) if (!got.has(id)) { st.failed[id] = (st.failed[id] || 0) + 1; missed++; }
        for (const id of got) delete st.failed[id];
        const ids = Object.keys(st.failed);
        if (ids.length > 500) for (const id of ids.slice(0, ids.length - 500)) delete st.failed[id];
        if (missed) { writeState(db, st); return false; }   // retry this page next run
      }
      if (take.length < fresh.length) return false;     // budget ran out on this page
      token = page.nextPageToken;
      if (cursor) { cursor.token = token; writeState(db, st); }
      if (!token) return true;
    }
  }

  // 1. new mail since the last catch-up (a day of overlap; stored ids are skipped)
  const runStart = Math.floor(now / 1000);
  for (const dir of ['in', 'out']) {
    const since = Math.max(st.cutoff, (st[dir].caughtUp || st.startedAt) - 86400);
    if (await drain(`${QUERY[dir]} after:${since}`, null)) { st[dir].caughtUp = runStart; writeState(db, st); }
  }
  // 2. back-fill, resuming from the stored page
  for (const dir of ['in', 'out']) {
    if (st[dir].done) continue;
    if (await drain(`${QUERY[dir]} after:${st.cutoff} before:${st.startedAt + 86400}`, st[dir])) { st[dir].done = true; writeState(db, st); }
  }
  return { saved, backfillDone: !!(st.in.done && st.out.done) };
}

// ── DASH command: EMAIL_MEMORY ──────────────────────────────────────────────

function sinceFromText(t, now = Date.now()) {
  const d = (n) => new Date(now - n * DAY_MS).toISOString();
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
  if (/\btoday\b/.test(t)) return { since: day0.toISOString() };
  if (/\byesterday\b/.test(t)) return { since: new Date(day0.getTime() - DAY_MS).toISOString(), until: day0.toISOString() };
  let m = /\blast (\d{1,3}) (day|week|month)s?\b/.exec(t);
  if (m) return { since: d(Number(m[1]) * (m[2] === 'day' ? 1 : m[2] === 'week' ? 7 : 30)) };
  if (/\b(last|past|this) week\b/.test(t)) return { since: d(7) };
  if (/\b(last|past|this) month\b/.test(t)) return { since: d(31) };
  if (/\b(last|past|this) year\b/.test(t)) return { since: d(365) };
  return {};
}

const PERSON_STOP = /^(the|my|a|an|our)\s+/;
function cleanPerson(p) {
  return String(p || '').toLowerCase().replace(/[?.!,]+$/, '').replace(PERSON_STOP, '').replace(/\b(sir|madam|mam|office)\b/g, '').trim();
}

// EMAIL-P6 (audit D17): the date in this PC's time zone (mail at 02:30 in Dhaka is not "yesterday")
function fmtDate(iso) { return require('./email-text').localDate(iso) || 'unknown date'; }
function lineFor(m) {
  const who = m.direction === 'out' ? `to ${m.to || 'unknown'}` : `from ${m.from_name || m.from_email}`;
  const snip = (m.snippet || '').replace(/\s+/g, ' ').trim();
  return `• ${fmtDate(m.date)} ${who}: **${m.subject || '(no subject)'}**${snip ? ` — ${snip.length > 120 ? snip.slice(0, 117) + '…' : snip}` : ''}`;
}

/** Ask the person where to save the Markdown export (main process). Null when cancelled. */
async function defaultPickPath() {
  const { dialog, BrowserWindow, app } = require('electron');
  const path = require('path');
  // the focused window (getAllWindows()[0] can be a DASH overlay); no parent when nothing has focus
  const win = typeof BrowserWindow.getFocusedWindow === 'function' ? BrowserWindow.getFocusedWindow() : null;
  const opts = {
    title: 'Export email memory',
    defaultPath: path.join(app.getPath('documents'), `email-memory-${new Date().toISOString().slice(0, 10)}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return r && !r.canceled && r.filePath ? r.filePath : null;
}

/**
 * Answer a chat / voice ask about past email. -> { text, data? }
 * opts.pickPath: async () => file path | null (tests pass their own).
 */
async function answerAsk(db, raw, { pickPath = defaultPickPath, now = Date.now() } = {}) {
  if (!db) return { text: 'The database is not ready yet.' };
  const t = String(raw || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const st = stats(db);
  // EMAIL-P2: another Gmail account is connected: its owner's remembered mail is not read (deleting is allowed)
  const who = ownerCheck(db);
  const otherAccount = who.other
    ? { text: `Your email memory belongs to another Gmail account (${who.owner}), so I won't search it while ${who.current} is connected. Sign in with that account again, or delete the email memory in Settings to start one for this account.` }
    : null;

  // export / delete only when the memory itself is named ("did I email the download link" is a search)
  const names = /\b(e-?mail|mail) (memory|history|archive)\b|\bremembered e-?mails\b/.test(t);
  if (names && /\b(export|download|save)\b/.test(t) || /\bexport\b.*\b(e-?mails?|mails?)\b.*\b(markdown|\.?md)\b/.test(t)) {
    if (otherAccount) return otherAccount;
    if (!st.total) return { text: 'Your email memory is empty, so there is nothing to export yet.' };
    if (!sc.isReady()) return { text: 'Your data key is not loaded, so the email memory cannot be read. Restore it in Settings first.' };
    const file = await pickPath();
    if (!file) return { text: 'Export cancelled.' };
    const r = exportMarkdown(db, file);
    return { text: `Exported ${r.count} emails to ${r.path}. It holds private mail, so keep it somewhere safe.`, data: { action: 'email_memory_exported', path: r.path } };
  }

  if (names && /\b(delete|wipe|erase|forget|clear)\b/.test(t)) {
    if (/^(yes|confirm)\b/.test(t)) {
      const r = wipe(db, { startFresh: true, now });
      return { text: `Done. I deleted ${r.deleted} remembered emails from this laptop.` + (isEnabled(db) ? ' New mail will be remembered again; turn off "Remember my emails" in Settings to stop that.' : '') };
    }
    return { text: `This deletes all ${st.total} remembered emails (${st.incoming} received, ${st.sent} sent) from this laptop. Your Gmail is not touched. Say "yes, delete my email memory" to go ahead.`, data: { action: 'email_memory_confirm_delete', count: st.total } };
  }
  if (otherAccount) return otherAccount;

  if ((names || /\bremember\b/.test(t)) && /\b(how many|stats|status|size)\b/.test(t) ||/^(what is|show) (my )?e-?mail memory$/.test(t)) {
    return { text: st.total
      ? `I remember ${st.total} emails on this laptop: ${st.incoming} received and ${st.sent} sent, from ${fmtDate(st.oldest)} to ${fmtDate(st.newest)}.${st.enabled ? '' : ' Remembering is switched off in Settings.'}`
      : (st.enabled ? 'I have not remembered any emails yet. Connect Gmail and they are saved as they arrive (the last 90 days are filled in slowly in the background).' : 'Remembering emails is switched off in Settings.') };
  }

  if (!st.total) return { text: st.enabled ? 'I have not remembered any emails yet, so I cannot look back. New mail is saved as it arrives once Gmail is connected.' : 'Remembering emails is switched off in Settings, so I have no past emails to look through.' };
  if (!sc.isReady()) return { text: 'Your data key is not loaded, so the email memory cannot be read. Restore it in Settings first.' };

  const when = sinceFromText(t, now);
  const topic = (/\b(?:about|regarding|on the subject of|re)\b (.+?)(?: (?:that |which )?i (?:sent|wrote|got|received)\b.*)?(?: (?:last|this|past) (?:week|month|year)| today| yesterday)?$/.exec(t) || [])[1] || '';

  // "did I reply to the registrar"
  let m = /\b(?:did|have) i (?:ever )?(?:reply|replied|respond|responded|answer|answered|write back|wrote back|get back)(?: back)? to (.+?)(?: about (.+?))?(?:\?|$| (?:last|this|past|yesterday|today))/.exec(t);
  if (m) {
    const who = cleanPerson(m[1]);
    const got = searchMemory(db, m[2] || '', { from: who, direction: 'in', ...when, limit: 50 });
    if (!got.length) return { text: `I have no remembered emails from ${who}${when.since ? ' in that time' : ''}.` };
    const latest = got[0];
    const replies = thread(db, latest.thread_id).filter(x => x.direction === 'out' && x.date > latest.date);
    if (replies.length) return { text: `Yes. You replied to ${latest.from_name || who} on ${fmtDate(replies[0].date)} ("${replies[0].subject}").`, data: { results: [latest, ...replies.map(r => ({ ...r, body: undefined }))] } };
    const answered = got.filter(g => thread(db, g.thread_id).some(x => x.direction === 'out' && x.date > g.date)).length;
    return { text: `Not to the latest one. ${latest.from_name || who} wrote on ${fmtDate(latest.date)}: "${latest.subject}", and I see no reply from you in that thread.` + (got.length > 1 ? ` (You answered ${answered} of their ${got.length} remembered emails.)` : ''), data: { results: [latest] } };
  }

  // "did I email the dean about ..." / "what did I send to X"
  m = /\b(?:did|have) i (?:ever )?(?:e-?mail(?:ed)?|mail(?:ed)?|write|wrote|send|sent)(?: (?:an? )?e-?mail)?(?: to)? (.+?)(?: about (.+?))?(?:\?|$| (?:last|this|past|yesterday|today))/.exec(t)
    || /\bwhat did i (?:send|write|e-?mail|mail)(?: to)? (.+?)(?: about (.+?))?(?:\?|$| (?:last|this|past|yesterday|today))/.exec(t);
  if (m) {
    const who = cleanPerson(m[1]);
    const res = searchMemory(db, m[2] || '', { to: who, direction: 'out', ...when, limit: 5 });
    if (!res.length) return { text: `I don't see any email you sent to ${who}${m[2] ? ` about ${m[2]}` : ''}${when.since ? ' in that time' : ''}.` };
    return { text: `Yes, ${res.length === 5 ? 'at least 5' : res.length} sent:\n${res.map(lineFor).join('\n')}`, data: { results: res } };
  }

  // "what did Rahim write me last week"
  m = /\b(?:what|when) did (.+?) (?:write|send|e-?mail|mail)(?:ed)?(?: (?:me|to me|us))?\b/.exec(t)
    || /\b(?:e-?mails?|mails?|messages?) (?:from|by) (.+?)(?: about .*| (?:last|this|past) .*| today.*| yesterday.*|\?|$)/.exec(t);
  if (m && !/^i$/.test(m[1])) {
    const who = cleanPerson(m[1]);
    const res = searchMemory(db, topic, { from: who, direction: 'in', ...when, limit: 5 });
    if (!res.length) return { text: `I have no remembered emails from ${who}${when.since ? ' in that time' : ''}${topic ? ` about ${topic}` : ''}.` };
    return { text: `${res.length === 1 ? 'One email' : `${res.length} emails`} from ${res[0].from_name || who}:\n${res.map(lineFor).join('\n')}`, data: { results: res } };
  }

  // "show emails about the exam schedule I sent"
  const sent = /\bi (sent|wrote|replied|have sent|'ve sent)\b|\bsent by me\b/.test(t);
  const got  = /\bi (got|received)\b|\b(sent|wrote|e-?mailed) me\b/.test(t);
  const words = topic || t.replace(/\b(show|find|search|list|get|pull up|look up|look for|me|my|all|the|any|e-?mails?|mails?|messages?|that|which|i|sent|wrote|replied|got|received|remembered|memory|from|about|last|this|past|week|month|year|today|yesterday|did|what|have)\b/g, ' ');
  const res = searchMemory(db, words, { direction: sent ? 'out' : got ? 'in' : undefined, ...when, limit: 5 });
  if (!res.length) return { text: 'I found nothing like that in your remembered emails.' };
  return { text: `Found ${res.length === 5 ? 'these (top 5)' : res.length}:\n${res.map(lineFor).join('\n')}`, data: { results: res } };
}

module.exports = {
  ENABLED_KEY, DAYS_KEY, STATE_KEY, DEFAULT_DAYS,
  isEnabled, setEnabled, backfillDays,
  tokenize, getIndex, warmIndex, dropIndex, scoreDoc, termFreq,
  upsert, upsertMany, knownIds, setCategories,
  searchMemory, recentFrom, thread, getMessage, stats,
  wipe, exportMarkdown, syncMemory, answerAsk, sinceFromText,
};
