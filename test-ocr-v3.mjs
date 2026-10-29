/**
 * test-ocr-v3.mjs — Test pdfjs-dist + @napi-rs/canvas + Tesseract.js pipeline
 * Run: node test-ocr-v3.mjs "D:\path\to\file.pdf"
 */
import { readFileSync } from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const pdfPath = process.argv[2];
if (!pdfPath) { console.error('Usage: node test-ocr-v3.mjs <pdf>'); process.exit(1); }

const pdfBuffer = readFileSync(pdfPath);
console.log(`\nPDF: ${pdfBuffer.length} bytes\n`);

// Step 1: render with pdfjs-dist + @napi-rs/canvas
console.log('Step 1: pdfjs-dist render...');
const pdfjs = require('pdfjs-dist/legacy/build/pdf.mjs');
const { createCanvas } = require('@napi-rs/canvas');

class NodeCanvasFactory {
  create(w, h) { const c = createCanvas(w, h); return { canvas: c, context: c.getContext('2d') }; }
  reset(cc, w, h) { cc.canvas.width = w; cc.canvas.height = h; }
  destroy(cc) { cc.canvas.width = 0; cc.canvas.height = 0; }
}

const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBuffer), useSystemFonts: true, disableFontFace: true }).promise;
console.log(`  Pages: ${doc.numPages}`);

const page = await doc.getPage(1);
const vp = page.getViewport({ scale: 2.0 });
const f = new NodeCanvasFactory();
const { canvas, context } = f.create(vp.width, vp.height);
await page.render({ canvasContext: context, viewport: vp, canvasFactory: f }).promise;
const png = canvas.toBuffer('image/png');
console.log(`  Page 1 PNG: ${png.length} bytes ✓`);
page.cleanup();
await doc.destroy();

// Step 2: Tesseract OCR
console.log('\nStep 2: Tesseract.js OCR...');
const Tesseract = require('tesseract.js');
const worker = await Tesseract.createWorker('eng', 1, { logger: () => {} });
const { data: { text } } = await worker.recognize(png);
await worker.terminate();

console.log(`  Extracted ${text.length} chars`);
console.log(`\n--- TEXT PREVIEW ---\n${text.slice(0, 500)}\n--- END ---\n`);
console.log('✅ Pipeline works.');
