#!/usr/bin/env node
/**
 * B6: gather the files an installed copy needs offline on first run into vendor/offline/ (gitignored),
 * which electron-builder.yml ships as resources/offline/:
 *   models/Xenova/all-MiniLM-L6-v2/  from this PC's FacultyMind model cache (run the app once online)
 *   tessdata/eng.traineddata         from the repo root
 * Runs before every build (npm run build:win).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'vendor', 'offline');
const appData = process.env.APPDATA || path.join(require('os').homedir(), 'Library', 'Application Support');
const MODEL = ['Xenova', 'all-MiniLM-L6-v2'];
const NEED = ['config.json', 'tokenizer.json', 'tokenizer_config.json', path.join('onnx', 'model_quantized.onnx')];

const modelFrom = path.join(appData, 'facultymind', 'models', ...MODEL);
const missing = NEED.filter(f => !fs.existsSync(path.join(modelFrom, f)));
if (missing.length) {
  console.error(`[offline-assets] embedding model not found in ${modelFrom} (missing ${missing.join(', ')}).\n` +
    'Run FacultyMind once with internet so it downloads the model, then build again.');
  process.exit(1);
}
const tess = path.join(root, 'eng.traineddata');
if (!fs.existsSync(tess)) { console.error('[offline-assets] eng.traineddata missing at the repo root'); process.exit(1); }

fs.rmSync(out, { recursive: true, force: true });
for (const f of NEED) {
  const to = path.join(out, 'models', ...MODEL, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(modelFrom, f), to);
}
fs.mkdirSync(path.join(out, 'tessdata'), { recursive: true });
fs.copyFileSync(tess, path.join(out, 'tessdata', 'eng.traineddata'));
console.log('[offline-assets] ready in vendor/offline');
