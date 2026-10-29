/**
 * test-ocr-debug.mjs — Minimal OCR debug test
 * Run: node test-ocr-debug.mjs "path\to\file.pdf"
 *
 * Tests each step independently to find exactly where it fails.
 */

import { readFileSync } from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pdfPath = process.argv[2];

if (!pdfPath) {
  console.error('Usage: node test-ocr-debug.mjs <path-to-pdf>');
  process.exit(1);
}

const pdfBuffer = readFileSync(pdfPath);
console.log(`\nPDF loaded: ${pdfBuffer.length} bytes\n`);

// ── Step 1: pdf-to-img ────────────────────────────────────────────────────────
console.log('Step 1: pdf-to-img render...');
const { pdf } = await import('pdf-to-img');
const doc = await pdf(pdfBuffer, { scale: 2.0 });
console.log(`  Pages: ${doc.length}`);

let firstPage = null;
for await (const page of doc) {
  firstPage = page;
  break; // just get page 1
}
console.log(`  Page 1 buffer type: ${firstPage?.constructor?.name}`);
console.log(`  Page 1 buffer length: ${firstPage?.length}`);
console.log('  ✓ pdf-to-img OK\n');

// ── Step 2: @napi-rs/canvas loadImage ────────────────────────────────────────
console.log('Step 2: @napi-rs/canvas loadImage...');
try {
  const { loadImage, createCanvas } = await import('@napi-rs/canvas');
  console.log(`  loadImage type: ${typeof loadImage}`);
  const img = await loadImage(firstPage);
  console.log(`  Image size: ${img.width}x${img.height}`);
  const canvas = createCanvas(img.width, img.height);
  canvas.getContext('2d').drawImage(img, 0, 0);
  console.log(`  Canvas type: ${canvas.constructor?.name}`);
  console.log(`  Canvas.toBuffer type: ${typeof canvas.toBuffer}`);
  console.log('  ✓ @napi-rs/canvas OK\n');

  // ── Step 3: ppu-paddle-ocr recognize via ppu-ocv CanvasProcessor ──────────
  console.log('Step 3: ppu-paddle-ocr recognize (via ppu-ocv CanvasProcessor)...');
  const { CanvasProcessor } = await import('ppu-ocv/canvas');
  console.log('  Preparing canvas via ppu-ocv CanvasProcessor.prepareCanvas...');
  const canvas2 = await CanvasProcessor.prepareCanvas(firstPage);
  console.log(`  Canvas2 type: ${canvas2?.constructor?.name}`);
  console.log(`  Canvas2.toBuffer type: ${typeof canvas2?.toBuffer}`);

  const { PaddleOcrService } = await import('ppu-paddle-ocr');
  const service = new PaddleOcrService({
    processing: { engine: 'canvas-native' },
    debugging:  { debug: false, verbose: false },
  });
  console.log('  Initializing (using cached models)...');
  await service.initialize();
  console.log('  Calling recognize(canvas2)...');
  const result = await service.recognize(canvas2);
  console.log(`  Result text length: ${result?.text?.length}`);
  console.log(`  Result text preview: "${result?.text?.slice(0, 300)}"`);
  console.log('  ✓ OCR OK\n');
  await service.destroy();

} catch (err) {
  console.error(`\n❌ FAILED at step:`);
  console.error(`   Message: ${err.message}`);
  console.error(`   Stack:\n${err.stack}`);
  process.exit(1);
}

console.log('✅ All steps passed.');
