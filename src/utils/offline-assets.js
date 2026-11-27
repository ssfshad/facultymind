'use strict';
/**
 * B6: an installed copy must work offline on first run. The installer ships the embedding model
 * (all-MiniLM-L6-v2, ~23 MB) and Tesseract's English data under resources/offline/; on start they are
 * copied into the userData caches the code already reads (models/, tesseract-cache/) when missing.
 * Nothing is overwritten, so a cache the app downloaded itself stays as it is.
 */
const fs = require('fs');
const path = require('path');

function copyMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return 0;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
  return 1;
}

function seedOfflineAssets(resourcesDir, userDataDir) {
  const src = path.join(resourcesDir, 'offline');
  if (!fs.existsSync(src)) return { seeded: 0 };
  let seeded = 0;
  seeded += copyMissing(path.join(src, 'models', 'Xenova', 'all-MiniLM-L6-v2'),
                        path.join(userDataDir, 'models', 'Xenova', 'all-MiniLM-L6-v2'));
  seeded += copyMissing(path.join(src, 'tessdata', 'eng.traineddata'),
                        path.join(userDataDir, 'tesseract-cache', 'eng.traineddata'));
  return { seeded };
}

module.exports = { seedOfflineAssets };
