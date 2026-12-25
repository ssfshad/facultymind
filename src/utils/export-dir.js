'use strict';
/**
 * export-dir.js — where a report the teacher exports is written (EXPORT-DESKTOP, 2026-12-25).
 *
 * Both PDF exports (the BAETE report, and the CLO mapping / Syllabus alignment report) wrote to
 * <home>\Desktop by a fixed path. Windows lets the Desktop live somewhere else (OneDrive's "back up
 * my Desktop", a redirected profile, another drive), and then that folder does not exist: the export
 * failed with ENOENT, at the last step of the hero flow.
 *
 * The folder is now asked of the system (Electron's app.getPath('desktop') answers the real Desktop,
 * wherever it is). If it cannot be written to, Documents takes the file, then the home folder, and the
 * reply says which it was, so the screen never claims "Saved to Desktop" for a file that is elsewhere.
 */
const nodeFs = require('fs');
const nodeOs = require('os');
const nodePath = require('path');

function usable(dir, fs) {
  try { if (!fs.statSync(dir).isDirectory()) return false; fs.accessSync(dir, fs.constants.W_OK); return true; } catch (_) { return false; }
}

/**
 * @param {{getPath?: (name: string) => string, fs?: object, os?: object, path?: object}} [deps]
 * @returns {{dir: string, place: 'Desktop' | 'Documents' | 'home folder'}}
 * @throws when none of the three can be written to (the message is plain enough to show)
 */
function exportDir({ getPath, fs = nodeFs, os = nodeOs, path = nodePath } = {}) {
  const ask = (name) => { try { const p = typeof getPath === 'function' ? getPath(name) : ''; return p ? String(p) : ''; } catch (_) { return ''; } };
  const tries = [];
  const add = (dir, place) => { if (dir && !tries.some((t) => t[0] === dir)) tries.push([dir, place]); };
  add(ask('desktop'), 'Desktop');
  add(path.join(os.homedir(), 'Desktop'), 'Desktop');      // only reached when the system gave no Desktop at all
  add(ask('documents'), 'Documents');
  add(os.homedir(), 'home folder');
  for (const [dir, place] of tries) if (usable(dir, fs)) return { dir, place };
  throw new Error('The report could not be saved: the Desktop, Documents and your home folder cannot be written to.');
}

/** Write an exported file and say where it went. -> { path, place } */
function writeExport(fileName, data, deps = {}) {
  const fs = deps.fs || nodeFs, path = deps.path || nodePath;
  const { dir, place } = exportDir(deps);
  const out = path.join(dir, String(fileName));
  fs.writeFileSync(out, data);
  return { path: out, place };
}

module.exports = { exportDir, writeExport };
