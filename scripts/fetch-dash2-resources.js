#!/usr/bin/env node
/**
 * fetch-dash2-resources.js (DASH2-1)
 *
 * DASH 2.0's large binaries are not kept in git (about 96 MB):
 *   resources/whisper/         whisper.cpp CLI + server + DLLs (offline speech-to-text, MIT)
 *   resources/whisper-models/  ggml-base.en-q5_1.bin (whisper model)
 *   resources/embed-models/    all-MiniLM-L6-v2 quantised ONNX (DASH recall, Apache-2.0)
 * They are copied from the DASH 2.0 source tree (default D:\Projects\dash\resources,
 * override with DASH_RESOURCES=<folder>). resources/win/*.ps1 (PowerShell helpers) is small
 * and committed. The Parakeet speech model (~490 MB) is downloaded by DASH on first run.
 *
 * Runs before every build (package.json build scripts). Existing files are kept, so a
 * machine without the DASH tree can still build once the folders are present.
 *
 *   node scripts/fetch-dash2-resources.js          copy what is missing
 *   node scripts/fetch-dash2-resources.js --check  exit 1 if anything is missing
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEST = path.join(ROOT, 'resources');
const SRC = process.env.DASH_RESOURCES || 'D:\\Projects\\dash\\resources';
const FOLDERS = ['whisper', 'whisper-models', 'embed-models'];
const CHECK = process.argv.includes('--check');

function copyMissing(from, to) {
  let copied = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copied += copyMissing(a, b);
    else if (!fs.existsSync(b) || fs.statSync(b).size !== fs.statSync(a).size) { fs.copyFileSync(a, b); copied++; }
  }
  return copied;
}

function hasFiles(dir) {
  try { return fs.readdirSync(dir).length > 0; } catch (_) { return false; }
}

let missing = 0;
for (const name of FOLDERS) {
  const to = path.join(DEST, name);
  if (CHECK) { if (!hasFiles(to)) { console.log('[dash2-resources] missing: resources/' + name); missing++; } continue; }
  const from = path.join(SRC, name);
  if (!fs.existsSync(from)) {
    if (hasFiles(to)) { console.log('[dash2-resources] ' + name + ': kept (source ' + from + ' not found)'); continue; }
    console.warn('[dash2-resources] WARNING: ' + name + ' not found at ' + from + '; DASH voice/recall will be missing from the build');
    missing++;
    continue;
  }
  const n = copyMissing(from, to);
  console.log('[dash2-resources] ' + name + ': ' + (n ? n + ' file(s) copied' : 'up to date'));
}
if (CHECK && missing) process.exit(1);
