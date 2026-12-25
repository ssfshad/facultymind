'use strict';
// The names that matter to this person: the apps, folders, files and sites they actually use, how often, and
// how recently. It does four jobs (all in memory after one background scan, nothing on the hot path):
//   - vocabulary(): the few names most worth telling the speech engine, so it hears them right (idea 2).
//   - find(): a spoken or misheard name -> the real file or folder, by sound and by habit, no screen read (4, 9).
//   - record(): every open counts, so the names you use most win a tie (5).
//   - searchEngine(): the engine you actually use when you just say "search for ..." (12).
const nodeFs = require('fs');
const nodePath = require('path');
const { trimTo } = require('./store');

const MAX_USAGE = 300;
const MAX_FILES = 6000;
const MAX_DEPTH = 2;
const ROOTS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music'];
const SKIP_DIR = /^(?:node_modules|\.git|\.svn|\.hg|__pycache__|\.venv|venv|dist|build|\$recycle\.bin|appdata|\.cache)$/i;
const MIN_SCORE = 0.62;
const MARGIN = 0.08;

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const stem = (n) => String(n || '').replace(/\.[a-z0-9]{1,6}$/i, '');
const words = (s) => String(s || '').toLowerCase().replace(/\.[a-z0-9]{1,6}$/i, '').split(/[^a-z0-9]+/).filter(Boolean);

function createNames({ store, fs = nodeFs, homedir, now = () => Date.now(), similarity, log = () => {}, extraRoots = [] } = {}) {
  const d = () => { const o = store.get(); if (!o.usage) o.usage = {}; if (!o.engines) o.engines = {}; return o; };
  let files = [];            // [{ name, key, words, path, dir, mtime }]
  let scannedAt = 0, scanning = null;

  // ---- habit: what gets used ----
  function record(kind, name) {
    const n = String(name || '').trim();
    if (!n || n.length > 120) return;
    const u = d().usage[kind] || (d().usage[kind] = {});
    const k = squash(n);
    if (!k) return;
    const e = u[k] || (u[k] = { name: n, n: 0, at: 0 });
    e.n++; e.at = now(); e.name = n;
    const keys = Object.keys(u);
    if (keys.length > MAX_USAGE) { const arr = keys.map((x) => [x, u[x]]); trimTo(arr, MAX_USAGE, ([, v]) => v.n + (v.at / 1e13)); const keep = new Set(arr.map(([x]) => x)); for (const x of keys) if (!keep.has(x)) delete u[x]; }
    store.touch();
  }
  // How much a name's own history should lift it: 0 .. ~0.12.
  function prior(kind, name) {
    const e = (d().usage[kind] || {})[squash(name)];
    if (!e) return 0;
    const recent = Math.max(0, 1 - (now() - e.at) / (30 * 86400000));
    return Math.min(0.12, Math.log2(1 + e.n) * 0.03 + recent * 0.03);
  }

  // ---- the file and folder index (in memory; built in the background) ----
  async function scan() {
    if (scanning) return scanning;
    scanning = (async () => {
      const out = [];
      // extraRoots: where Windows really keeps Documents, Desktop… when that is not <home>\<name> (OneDrive,
      // another drive). One of them can lie inside another (a Desktop inside Documents): nothing is listed twice.
      const roots = ROOTS.map((r) => nodePath.join(homedir, r)).concat(extraRoots);
      const listed = new Set();
      let tick = 0, cap = MAX_FILES;                                  // each folder gets its own share, so a huge Documents cannot starve Downloads
      async function walk(dir, depth) {
        let ents;
        try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
        for (const e of ents) {
          if (out.length >= cap) return;
          if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;
          const p = nodePath.join(dir, e.name);
          const isDir = e.isDirectory();
          if (isDir && SKIP_DIR.test(e.name)) continue;
          const seenAs = p.toLowerCase();
          if (listed.has(seenAs)) continue;
          listed.add(seenAs);
          let mtime = 0;
          if (++tick % 40 === 0) await new Promise((r) => setImmediate(r));        // never hog the event loop
          try { mtime = (await fs.promises.stat(p)).mtimeMs; } catch (_) { /* unreadable: still listed */ }
          out.push({ name: e.name, key: squash(stem(e.name)), words: words(e.name), path: p, dir: isDir, mtime });
          if (isDir && depth < MAX_DEPTH) await walk(p, depth + 1);
        }
      }
      const share = Math.ceil(MAX_FILES / Math.max(1, roots.length));
      for (const r of roots) { cap = Math.min(MAX_FILES, out.length + share); await walk(r, 1); }
      files = out; scannedAt = now();
      log('names: indexed ' + out.length + ' files and folders');
      return out.length;
    })().finally(() => { scanning = null; });
    return scanning;
  }
  const stale = (ms = 10 * 60 * 1000) => now() - scannedAt > ms;

  // Score one entry against what was said: exact stem, then prefix, all words present, then sound.
  function scoreEntry(q, qWords, e) {
    if (!e.key) return 0;
    if (e.key === q) return 1;
    let s = 0;
    if (e.key.startsWith(q) && q.length >= 3) s = 0.9;
    else if (qWords.length && qWords.every((w) => e.words.some((x) => x === w || (w.length >= 4 && x.startsWith(w))))) s = 0.85;
    else if (q.length >= 4 && similarity) s = similarity(q, e.key);
    return s;
  }
  // -> [{ ...entry, score }] best first. kind: 'dir' | 'file' | undefined.
  function candidates(query, { kind, n = 5 } = {}) {
    const q = squash(stem(query));
    if (q.length < 3) return [];
    const qWords = words(query);
    const out = [];
    for (const e of files) {
      if (kind === 'dir' && !e.dir) continue;
      if (kind === 'file' && e.dir) continue;
      const s = scoreEntry(q, qWords, e);
      if (s < 0.5) continue;
      const habit = prior(e.dir ? 'folder' : 'file', e.name);
      const fresh = e.mtime ? Math.max(0, 1 - (now() - e.mtime) / (14 * 86400000)) * 0.04 : 0;
      out.push(Object.assign({ score: s + habit + fresh, base: s }, e));
    }
    out.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
    return out.slice(0, n);
  }
  // One clear winner, or null: close enough, and clearly ahead of the next different name.
  function find(query, opts) {
    const c = candidates(query, Object.assign({ n: 6 }, opts));
    const best = c[0];
    if (!best || best.base < MIN_SCORE) return null;
    const rival = c.find((x) => x !== best && x.path !== best.path && x.key !== best.key);
    if (rival && best.score - rival.score < MARGIN) return null;
    return best;
  }

  // ---- what to tell the speech engine ----
  function vocabulary(max = 8) {
    const rows = [];
    for (const [kind, u] of Object.entries(d().usage)) {
      for (const e of Object.values(u)) {
        const recent = Math.max(0.2, 1 - (now() - e.at) / (60 * 86400000));
        rows.push({ name: stem(e.name), score: e.n * recent, n: e.n, kind });
      }
    }
    rows.sort((a, b) => b.score - a.score);
    const seen = new Set(), out = [];
    for (const r of rows) {
      const k = squash(r.name);
      if (r.n < 2 || k.length < 4 || seen.has(k) || /^\d+$/.test(k)) continue;   // used at least twice (the count, not the freshness-weighted score: that is always a hair under n)
      seen.add(k); out.push(r.name);
      if (out.length >= max) break;
    }
    return out;
  }

  // ---- browsing habits ----
  function noteSearchEngine(name) { const k = String(name || '').toLowerCase().trim(); if (!k) return; const o = d(); o.engines[k] = (o.engines[k] || 0) + 1; store.touch(); }
  // The engine used most, once it has been chosen at least 3 times and in 60% of the cases.
  function searchEngine() {
    const e = d().engines, tot = Object.values(e).reduce((a, b) => a + b, 0);
    const top = Object.entries(e).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= 3 && top[1] / tot >= 0.6 ? top[0] : null;
  }

  function top(kind, n = 10) { return Object.values(d().usage[kind] || {}).sort((a, b) => b.n - a.n).slice(0, n).map((e) => ({ name: e.name, n: e.n, at: e.at })); }
  function forget(kind, name) { const u = d().usage[kind]; const k = squash(name); if (u && u[k]) { delete u[k]; store.touch(); return true; } return false; }
  function clear() { const o = d(); const n = Object.values(o.usage).reduce((a, u) => a + Object.keys(u).length, 0); o.usage = {}; o.engines = {}; store.touch(); return n; }

  return { record, prior, scan, stale, candidates, find, vocabulary, noteSearchEngine, searchEngine, top, forget, clear, size: () => files.length, _setFiles: (f) => { files = f; scannedAt = now(); } };
}

module.exports = { createNames, squash, stem };
