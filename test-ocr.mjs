/**
 * test-ocr.mjs — Standalone PaddleOCR test script
 *
 * Usage:
 *   node test-ocr.mjs <path-to-pdf>
 *
 * Example:
 *   node test-ocr.mjs "C:\Users\Shad\Desktop\sample.pdf"
 *
 * What it does:
 *   1. Tries pdf-parse first (text layer)
 *   2. If text layer is thin (< 100 chars), runs PaddleOCR
 *   3. Prints extracted text to console
 *   4. Shows timing for each step
 *
 * First run will download OCR models (~15 MB) to:
 *   C:\Users\<you>\.cache\ppu-paddle-ocr
 * Subsequent runs use the cache — much faster.
 */

import { readFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';
import os from 'os';
import fs from 'fs';

const require = createRequire(import.meta.url);

const pdfPath = process.argv[2];

if (!pdfPath) {
  console.error('\n❌  Usage: node test-ocr.mjs <path-to-pdf>\n');
  console.error('   Example: node test-ocr.mjs "C:\\Users\\Shad\\Desktop\\sample.pdf"\n');
  process.exit(1);
}

if (!fs.existsSync(pdfPath)) {
  console.error(`\n❌  File not found: ${pdfPath}\n`);
  process.exit(1);
}

console.log('\n═══════════════════════════════════════════════');
console.log('  FacultyMind — OCR Engine Test');
console.log('═══════════════════════════════════════════════');
console.log(`  File: ${path.basename(pdfPath)}`);
console.log(`  Size: ${(fs.statSync(pdfPath).size / 1024).toFixed(1)} KB`);
console.log('═══════════════════════════════════════════════\n');

const pdfBuffer = readFileSync(pdfPath);

// ── Step 1: pdf-parse (text layer) ──────────────────────────────────────────
console.log('📄 Step 1: Trying pdf-parse (text layer)...');
const t1 = Date.now();
let textLayerText = '';

try {
  const pdfParse = require('pdf-parse');
  const data = await pdfParse(pdfBuffer);
  textLayerText = data.text || '';
  const meaningful = textLayerText.replace(/\s+/g, '').length;
  console.log(`   ✓ pdf-parse completed in ${Date.now() - t1}ms`);
  console.log(`   Meaningful chars: ${meaningful}`);

  if (meaningful >= 100) {
    console.log('\n✅ Text layer is sufficient — OCR not needed.\n');
    console.log('─── EXTRACTED TEXT (first 2000 chars) ───────────────────────────');
    console.log(textLayerText.slice(0, 2000));
    console.log('─────────────────────────────────────────────────────────────────');
    console.log(`\nTotal chars: ${textLayerText.length}`);
    process.exit(0);
  } else {
    console.log(`   ⚠️  Text layer too thin (${meaningful} chars < 100 threshold)`);
    console.log('   → Falling back to PaddleOCR...\n');
  }
} catch (e) {
  console.log(`   ⚠️  pdf-parse failed: ${e.message}`);
  console.log('   → Falling back to PaddleOCR...\n');
}

// ── Step 2: PaddleOCR fallback ───────────────────────────────────────────────
console.log('🔍 Step 2: Running PaddleOCR (PP-OCRv5)...');
console.log('   (First run downloads ~15 MB models — please wait)\n');

const t2 = Date.now();

try {
  // Load ppu-paddle-ocr
  console.log('   Loading PaddleOCR service...');
  const { PaddleOcrService } = await import('ppu-paddle-ocr');
  const service = new PaddleOcrService({
    processing: { engine: 'canvas-native' },
    debugging:  { debug: false, verbose: false },
  });

  console.log('   Initializing (downloading models if needed)...');
  await service.initialize();
  console.log(`   ✓ Service ready in ${Date.now() - t2}ms`);

  // Load pdf-to-img
  const { pdf } = await import('pdf-to-img');
  const doc = await pdf(pdfBuffer, { scale: 2.0 });
  const total = doc.length;
  console.log(`\n   PDF has ${total} page(s). Processing...\n`);

  const tmpDir = path.join(os.tmpdir(), `fm-ocr-test-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const texts = [];
  let pageNum = 0;

  for await (const pageImageBuffer of doc) {
    pageNum++;
    const tPage = Date.now();
    process.stdout.write(`   Page ${pageNum}/${total}... `);

    const tmpFile = path.join(tmpDir, `page-${pageNum}.png`);
    try {
      fs.writeFileSync(tmpFile, pageImageBuffer);
      const result = await service.recognize(tmpFile);
      const pageText = (result && result.text) ? result.text.trim() : '';
      const elapsed = Date.now() - tPage;

      if (pageText) {
        texts.push(pageText);
        console.log(`✓ ${pageText.length} chars (${elapsed}ms)`);
      } else {
        console.log(`⚠️  no text detected (${elapsed}ms)`);
      }
    } finally {
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  try { fs.rmdirSync(tmpDir); } catch (_) {}
  try { if (doc.destroy) await doc.destroy(); } catch (_) {}
  await service.destroy();

  const fullText = texts.join('\n\n');
  const totalTime = Date.now() - t2;

  console.log('\n═══════════════════════════════════════════════');
  console.log('  OCR RESULT');
  console.log('═══════════════════════════════════════════════');
  console.log(`  Pages processed : ${pageNum}`);
  console.log(`  Total chars     : ${fullText.length}`);
  console.log(`  Total time      : ${totalTime}ms`);
  console.log('═══════════════════════════════════════════════\n');

  if (fullText.length === 0) {
    console.log('⚠️  No text was extracted. The PDF may be blank, corrupted, or contain only images without text.');
  } else {
    console.log('─── EXTRACTED TEXT (first 3000 chars) ───────────────────────────');
    console.log(fullText.slice(0, 3000));
    if (fullText.length > 3000) {
      console.log(`\n... [${fullText.length - 3000} more chars truncated]`);
    }
    console.log('─────────────────────────────────────────────────────────────────');
    console.log('\n✅ OCR completed successfully.');
  }

} catch (err) {
  console.error(`\n❌ OCR failed: ${err.message}`);
  console.error(err.stack);
  process.exit(1);
}
