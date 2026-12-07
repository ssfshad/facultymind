'use strict';
// A tiny on-device JSON store for what DASH learns about the person. One file per kind, read once, kept in
// memory (so every lookup is a plain object access, no disk in the hot path), written a moment after a change
// and always whole (temp file then rename, so a crash never leaves half a file). Nothing here leaves the PC.
const nodeFs = require('fs');
const nodePath = require('path');

function createStore({ file, fallback, fs = nodeFs, delayMs = 400, log = () => {} } = {}) {
  let data = null, timer = null, dirty = false;
  function load() {
    if (data !== null) return data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { data = null; }
    if (data === null || typeof data !== 'object') data = typeof fallback === 'function' ? fallback() : JSON.parse(JSON.stringify(fallback || {}));
    return data;
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty || data === null) return true;
    try {
      fs.mkdirSync(nodePath.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      dirty = false;
      return true;
    } catch (e) { log('learn store ' + nodePath.basename(file) + ': ' + e.message); return false; }
  }
  function touch() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, delayMs);
    if (timer.unref) timer.unref();
  }
  return { get: load, touch, flush, file };
}

// Keep a list under a cap: drop the entries that have been used least, oldest first.
function trimTo(list, cap, score) {
  if (list.length <= cap) return list;
  list.sort((a, b) => score(b) - score(a));
  list.length = cap;
  return list;
}

module.exports = { createStore, trimTo };
