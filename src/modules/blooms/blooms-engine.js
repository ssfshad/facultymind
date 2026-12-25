/**
 * blooms-engine.js - Extract text from PDF/DOCX and generate lesson plans or CLO mappings
 *
 * UPGRADE NOTES (v2):
 *  - Fix 1: MarkItDown is now the PRIMARY extractor (preserves structure → better question splitting)
 *  - Fix 2: processPdfCourseMaterial() now uses OpenRouter when key is available
 *  - Fix 3: Ollama 3B gets chunked processing (max 4 questions/call) to prevent silent truncation
 *  - Fix 4: num_ctx raised to 8192 for all Ollama Bloom's calls
 */

'use strict';

const { extractPdfText } = require('../../utils/pdf-text');
const mammoth   = require('mammoth');
const modelRouter = require('../ai/model-router');
const prompts   = require('../../prompts/templates/blooms-mapping');
const cloPrompts = require('../../prompts/templates/blooms-clo-mapping');
const criticPrompts = require('../../prompts/templates/blooms-clo-critic');
const reconcilerPrompts = require('../../prompts/templates/blooms-clo-reconciler');

/**
 * Extract plain text from a buffer based on MIME type.
 *
 * Priority order (Fix 1 — MarkItDown as primary):
 *   1. MarkItDown (converter.exe) — preserves headings, tables, numbered lists as Markdown
 *   2. pdf-parse / mammoth — fast text-layer extraction
 *   3. Tesseract OCR — scanned / image-based files (last resort)
 *
 * @param {Buffer} buffer       - File buffer
 * @param {string} mimeType     - MIME type string
 * @param {Function} [onProgress] - Optional OCR progress callback(pageNum, totalPages)
 * @returns {Promise<string>} Extracted plain text (Markdown if MarkItDown ran)
 */
async function extractText(buffer, mimeType, onProgress) {
  const fs   = require('fs');
  const os   = require('os');
  const path = require('path');

  const isPdf  = mimeType === 'application/pdf';
  const isDocx = mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || mimeType === 'docx';
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/bmp', 'image/tiff'];

  // ── FIX 1: Try MarkItDown first for PDF and DOCX ──────────────────────────
  // MarkItDown preserves document structure (headings, lists, tables) as Markdown.
  // This dramatically improves question splitting accuracy in clo-mapper-fast.js.
  if (isPdf || isDocx) {
    try {
      const { extractWithMarkItDown, isAvailable } = require('./markitdown-extractor');
      if (isAvailable()) {
        // Write buffer to a temp file (MarkItDown CLI needs a file path)
        const ext  = isPdf ? '.pdf' : '.docx';
        const tmpFile = path.join(os.tmpdir(), `fm_extract_${Date.now()}${ext}`);
        fs.writeFileSync(tmpFile, buffer);
        try {
          const mdText = await extractWithMarkItDown(tmpFile);
          if (mdText && mdText.replace(/\s+/g, '').length >= 100) {
            console.log(`[blooms-engine] MarkItDown extraction succeeded (${mdText.length} chars)`);
            return mdText;
          }
        } finally {
          // Always clean up the temp file
          try { fs.unlinkSync(tmpFile); } catch (_) {}
        }
      }
    } catch (mdErr) {
      console.warn('[blooms-engine] MarkItDown failed, falling back:', mdErr.message);
    }
  }

  // ── Fast path: pdf-parse text layer ────────────────────────────────────────
  if (isPdf) {
    let text = '';
    try {
      text = await extractPdfText(buffer);
    } catch (e) {
      // pdf-parse failed entirely — fall through to OCR
      console.warn('[blooms-engine] pdf-parse failed, falling back to OCR:', e.message);
    }

    if (text.replace(/\s+/g, '').length >= 100) {
      return text;
    }

    // Fallback: scanned or image-based PDF — run local Tesseract OCR
    console.log('[blooms-engine] Text layer thin/empty, falling back to OCR...');
    try {
      const { recognizePdfBuffer } = require('./ocr-engine');
      const ocrText = await recognizePdfBuffer(buffer, onProgress);
      if (ocrText && ocrText.trim().length > 0) return ocrText;
      throw new Error('OCR returned no text. The PDF may be blank or corrupted.');
    } catch (ocrErr) {
      throw new Error(`Could not extract text from PDF: ${ocrErr.message}`);
    }
  }

  // ── DOCX fallback (mammoth) ─────────────────────────────────────────────────
  if (isDocx) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }

  // ── Image files — Tesseract OCR directly ────────────────────────────────────
  if (IMAGE_TYPES.includes(mimeType)) {
    console.log('[blooms-engine] Image file detected, running OCR...');
    try {
      const { recognizeImageBuffer } = require('./ocr-engine');
      const ocrText = await recognizeImageBuffer(buffer, onProgress);
      if (ocrText && ocrText.trim().length > 0) return ocrText;
      throw new Error('OCR returned no text. The image may be blank or unreadable.');
    } catch (ocrErr) {
      throw new Error(`Could not extract text from image: ${ocrErr.message}`);
    }
  }

  // ── Plain text (.txt, .md, .csv) ───────────────────────────────────────────
  // Installed copies have no MarkItDown, so a pasted-and-saved syllabus or question list must be
  // readable here too: decode the buffer directly (BOM stripped).
  if (/^text\//i.test(mimeType || '') || mimeType === 'application/json') {
    const text = buffer.toString('utf8').replace(/^﻿/, '');
    if (text.trim().length > 0) return text;
    throw new Error('The text file is empty.');
  }

  throw new Error(`Unsupported file type: ${mimeType}. Please upload a PDF, DOCX, text or image file (PNG, JPG, WEBP).`);
}

/**
 * Process a course material document (PDF or DOCX) and generate a Bloom's lesson plan.
 *
 * FIX 2: Now accepts openrouterApiKey and prefers OpenRouter (Llama 3.3 70B free)
 * over the active model when available. Falls back to active model → Ollama.
 *
 * @param {Buffer} buffer          - File buffer (PDF or DOCX)
 * @param {string} courseCode      - Course code for context
 * @param {object} db              - Database handle (optional)
 * @param {string} apiKey          - AI API key (active model)
 * @param {string} activeModel     - Active AI model name
 * @param {string} [mimeType]      - MIME type (defaults to 'application/pdf')
 * @param {Function} [onProgress]  - Optional OCR progress callback(pageNum, totalPages)
 * @param {string} [openrouterApiKey] - OpenRouter API key (preferred for lesson plan quality)
 * @returns {Promise<object>} Structured lesson plan JSON
 */
async function processPdfCourseMaterial(buffer, courseCode, db, apiKey, activeModel, mimeType, onProgress, openrouterApiKey) {
  // 1. Extract Text — MarkItDown → pdf-parse → OCR (Fix 1)
  let extractedText;
  try {
    extractedText = await extractText(buffer, mimeType || 'application/pdf', onProgress);
  } catch (e) {
    throw new Error('Failed to parse document: ' + e.message);
  }

  // 2. Fetch existing CLOs to provide context to the AI
  let cloDefinitions = 'No existing CLOs found for mapping.';
  if (db && courseCode) {
    const course = db.prepare('SELECT id FROM courses WHERE code = ? COLLATE NOCASE').get(courseCode);
    if (course) {
      const clos = db.prepare('SELECT code, description FROM clos WHERE course_id = ?').all(course.id);
      if (clos.length > 0) {
        cloDefinitions = clos.map(c => `${c.code}: ${c.description}`).join(' | ');
      }
    }
  }

  // 3. Build routing options (Fix 2 — OpenRouter preferred for lesson plan quality)
  const routingOpts = openrouterApiKey
    ? { preferOpenRouter: true, openrouterApiKey, orModel: 'meta-llama/llama-3.3-70b-instruct:free' }
    : { preferLocal: true, numCtx: 8192 };  // Fix 4 — 8192 ctx for Ollama

  // 4. Prompt AI Model via model-router
  const prompt = prompts.bloomsMappingPrompt(extractedText, courseCode, cloDefinitions);

  const aiResp = await modelRouter.send(prompt.user, {}, {
    apiKey,
    model: activeModel,
    systemPrompt: prompt.system,
    isJson: true,
    ...routingOpts,
  });

  try {
    const raw = aiResp.text.trim()
      .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '').trim();
    return JSON.parse(raw);
  } catch (e) {
    throw new Error('AI returned invalid JSON for lesson plan.');
  }
}

/**
 * Map CLOs to Bloom's cognitive levels with a 3-pass verification chain.
 *
 * FIX 3: Ollama 3B now processes questions in chunks of ≤4 to prevent
 *         silent input truncation. Results are merged into one output.
 * FIX 4: num_ctx raised to 8192 for all Ollama calls.
 *
 *   Pass 1 — Initial mapping (junior mapper)
 *   Pass 2 — Critic review  (senior reviewer flags errors) [cloud only]
 *   Pass 3 — Reconciler     (applies corrections) [cloud only]
 *
 * @param {string} cloText     - Raw CLO text (from document extraction or user input)
 * @param {string} courseCode  - Course code for context
 * @param {object} db          - Database handle (optional, for enrichment)
 * @param {string} apiKey      - AI API key
 * @param {string} activeModel - Active AI model name
 * @param {Function} [onStep]  - Optional step callback(step, detail)
 * @param {string} [openrouterApiKey] - OpenRouter key (preferred for accuracy)
 * @returns {Promise<object>} Structured CLO mapping JSON with verified flag
 */
/**
 * BUG-BL1: read one chunk's AI answer into an array aligned with the chunk's
 * questions (index j ↔ question j). Small local models often return near-JSON
 * (gemma4:e2b leaves the clo_mappings array unclosed in ~40% of answers), so:
 *   1. strict JSON (fences / surrounding prose stripped); align by clo_code
 *      "1".."n" when every entry has one, else by position if the count matches;
 *   2. otherwise recover the "bloom_level" values in order, but only when there
 *      is exactly one per question — anything else is dropped (left low) rather
 *      than guessed onto the wrong question.
 */
function parseChunkAnswers(text, n) {
  const LEVEL_NAMES = { C1: 'Remember', C2: 'Understand', C3: 'Apply', C4: 'Analyze', C5: 'Evaluate', C6: 'Create' };
  const norm = (m) => {
    const lvl = String((m && m.bloom_level) || '').toUpperCase().match(/C[1-6]/);
    return lvl ? { ...m, bloom_level: lvl[0], bloom_name: m.bloom_name || LEVEL_NAMES[lvl[0]] } : null;
  };
  const out = Array(n).fill(null);
  let s = String(text || '').trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try {
    const maps = (JSON.parse(s).clo_mappings || []).filter(m => m && m.bloom_level);
    const codes = maps.map(m => parseInt(String(m.clo_code || '').replace(/\D/g, ''), 10));
    if (maps.length && codes.every(c => c >= 1 && c <= n) && new Set(codes).size === codes.length) {
      maps.forEach((m, i) => { out[codes[i] - 1] = norm(m); });
    } else if (maps.length === n) {
      maps.forEach((m, i) => { out[i] = norm(m); });
    }
    return out;
  } catch (_) {
    const found = [...String(text || '').matchAll(/"bloom_level"\s*:\s*"(C[1-6])/gi)].map(m => m[1].toUpperCase());
    if (found.length !== n) return out;
    return found.map(l => ({ bloom_level: l, bloom_name: LEVEL_NAMES[l], justification: 'Resolved by AI (recovered from malformed JSON)' }));
  }
}

// ── Local hybrid helpers ──────────────────────────────────────────────────────
// BUG-BL9 (2026-11-28): medium answers stay with the rules. On 257 real DIU questions (Claude's key)
// qwen2.5:3b turned 94 right medium answers into 76 (54 moves to C1), while it lifted low ones 0 → 5.
// The earlier 95.1% eval with medium routed was scored with gemma4:e2b's answers.
const LOCAL_ROUTED = new Set(['low', 'flag']);
const BLOOM_NAMES = { C1: 'Remember', C2: 'Understand', C3: 'Apply', C4: 'Analyze', C5: 'Evaluate', C6: 'Create' };

/** Which rule-engine confidences the local hybrid sends to the model (never high / kb-verified / rejected). */
function isRoutedLocal(confidence) { return LOCAL_ROUTED.has(confidence); }

/**
 * The exact local-model request for one question (shared with the eval so it measures this).
 * numCtx 4096 = the router's chat default: Ollama reloads the model (~15 s) whenever num_ctx
 * changes, and one lean question is far below 4k tokens. Re-scored live 2026-11-22: same
 * answers as 8192 (dev 45/48, test 19/20 routed, 0 unparsed, ~1.3 s/call).
 */
function leanRequest(text, courseCode) {
  const p = cloPrompts.bloomsCloMappingPromptLean(`1. ${text}`, courseCode);
  return { user: p.user, opts: { model: 'ollama', systemPrompt: p.system, isJson: true, maxTokens: 64 + 48, preferLocal: true, numCtx: 4096 } };
}

/** One question → { bloom_level, bloom_name, verb? } or null. Throws if the call fails. */
async function resolveQuestionLocal(text, courseCode, via) {
  const req = leanRequest(text, courseCode);
  // via = 'claude-login': same lean question sent to Claude (question text only; redacted by the router)
  const opts = via ? { model: via, systemPrompt: req.opts.systemPrompt, isJson: true, maxTokens: 256 } : req.opts;
  const r = await modelRouter.send(req.user, {}, opts);
  const ans = parseChunkAnswers(r && r.text, 1)[0];
  // AI-ROUTE: the answer carries the model that gave it, as the router names it ('ollama/<model>', 'claude-login', …)
  return ans ? { ...ans, model: (r && r.model) || (via || `ollama/${modelRouter.getOllamaModel()}`) } : ans;
}

function recountDistribution(result) {
  const dist = { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0, C6: 0 };
  for (const m of result.clo_mappings || []) {
    if (!m.bloom_level || m.confidence === 'low' || m.confidence === 'flag' || m.confidence === 'rejected') continue;
    for (const l of (m.bloom_levels && m.bloom_levels.length ? m.bloom_levels : [m.bloom_level])) dist[l] = (dist[l] || 0) + 1;
  }
  result.level_distribution = dist;
}

function finishDeterministic(result, note) {
  result.verified             = true;
  result.improvements_applied = [];
  result.review_quality       = 'high';
  result._engine              = 'deterministic';
  result._model_used          = 'deterministic-verb-dict';
  if (note) result._note = note;
  return result;
}

/** When the local model is off/down and the active model is the Claude login, use that instead of leaving rule answers. */
async function cloudViaForHybrid(activeModel) {
  if (await modelRouter.isOllamaAvailable()) return null;
  return (activeModel || modelRouter.getActiveModel()) === 'claude-login' ? 'claude-login' : null;
}

async function resolveHybridLocal(result, routed, courseCode, step, via) {
  const model = via ? 'Claude' : modelRouter.getOllamaModel();
  const who = via ? 'Claude' : 'Local AI';
  const summary = result.confidence_summary || (result.confidence_summary = { high: 0, medium: 0, low: 0, flagged: 0 });
  let resolved = 0, changed = 0;
  for (let k = 0; k < routed.length; k++) {
    const m = routed[k];
    step('pass1', `${who}: question ${k + 1}/${routed.length}…`);
    let ans = null;
    try { ans = await resolveQuestionLocal(m.clo_text, courseCode, via); }
    catch (e) { console.warn('[blooms-engine] Local AI failed for one question:', e.message); }
    if (!ans || !ans.bloom_level) continue; // rules' answer stands
    const i = result.clo_mappings.indexOf(m);
    const lvl = ans.bloom_level;
    const verb = ans.verb ? String(ans.verb).slice(0, 40) : null;
    const rulesLvl = m.bloom_level || null;
    if (m.confidence === 'medium' && rulesLvl && rulesLvl !== lvl) changed++;
    const multi = Array.isArray(m.bloom_levels) && m.bloom_levels.length > 1;
    const levels = multi ? [...new Set([...m.bloom_levels, lvl])].sort() : [lvl];
    const upd = {
      ...m,
      bloom_level:     lvl,
      bloom_name:      BLOOM_NAMES[lvl],
      bloom_levels:    levels,
      bloom_levels_display: levels.join(', '),
      detected_verbs:  verb ? [verb] : (m.detected_verbs || []),
      justification:   `Resolved by ${via ? 'Claude' : 'local AI'} (${model})${verb ? `: verb "${verb}"` : ''} → ${lvl} ${BLOOM_NAMES[lvl]}` +
                       (rulesLvl && rulesLvl !== lvl ? ` (rule engine said ${rulesLvl}).` : '.'),
      confidence:      'medium',
      level_source:    'model',                                        // AI-ROUTE: what answered (was left as the rules')
      level_model:     ans.model || (via || `ollama/${model}`),
      _engine:         'ai-hybrid',
      _rules_level:    rulesLvl,
      _rules_confidence: m.confidence,
    };
    if ('blooms_level' in m) upd.blooms_level = lvl;
    if (m.confidence === 'low') { summary.low--; summary.medium++; }
    if (m.confidence === 'flag') { summary.flagged--; summary.medium++; }
    result.clo_mappings[i] = upd;
    resolved++;
  }
  recountDistribution(result);
  summary.ai_resolved = resolved;
  step('pass1_done', `${who} checked ${resolved}/${routed.length} question${routed.length === 1 ? '' : 's'}` +
                     (changed ? `, changed ${changed} rule-engine answer${changed === 1 ? '' : 's'}` : ''));
  step('done', `Analysis complete (${result.clo_mappings.length} questions)`);
  result.verified             = true;
  result.improvements_applied = [];
  result.review_quality       = 'medium';
  result._engine              = 'deterministic+local-hybrid';
  result._model_used          = via ? 'claude-login' : `ollama/${model}`;
  return result;
}

/**
 * Local hybrid on an already rule-mapped result (used by the upload path, document-dropper).
 * Medium/low/flag questions go to the local model; if Ollama is down or nothing is routed,
 * the rules' answers stand. Never throws.
 */
async function applyLocalHybrid(result, courseCode, onStep) {
  const step = (s, d = '') => { try { if (onStep) onStep(s, d); } catch (_) {} };
  try {
    const routed = (result.clo_mappings || []).filter(m => isRoutedLocal(m.confidence));
    if (routed.length === 0) return finishDeterministic(result);
    const via = await cloudViaForHybrid();
    if (via) return await resolveHybridLocal(result, routed, courseCode, step, via);
    if (!(await modelRouter.isOllamaAvailable())) {
      return finishDeterministic(result, 'Local model not running; medium/low-confidence questions use the rule engine\'s answer.');
    }
    return await resolveHybridLocal(result, routed, courseCode, step);
  } catch (e) {
    console.warn('[blooms-engine] applyLocalHybrid failed, keeping rule answers:', e.message);
    return result;
  }
}

async function mapCLOsToBlooms(cloText, courseCode, db, apiKey, activeModel, onStep, openrouterApiKey) {
  if (!cloText || cloText.trim().length < 10) {
    throw new Error('Please provide CLO text to analyze. Paste your CLOs or upload a document.');
  }

  const step = (s, d = '') => { try { if (onStep) onStep(s, d); } catch (_) {} };

  // Truncate to 20000 chars (raised from 12000 — Fix 3)
  const truncatedText = cloText.substring(0, 20000);

  // ── Routing strategy ────────────────────────────────────────────────────────
  // OpenRouter (Llama 3.3 70B free) → primary when key exists
  // Ollama 3B (chunked, ctx 8192)   → fallback for offline / no key professors
  const routingOpts = openrouterApiKey
    ? { preferOpenRouter: true, openrouterApiKey, orModel: 'meta-llama/llama-3.3-70b-instruct:free' }
    : { preferLocal: true, numCtx: 8192 };   // Fix 4 — raise ctx for 3B

  // ── DETERMINISTIC FAST PATH ─────────────────────────────────────────────────
  step('fast', 'Running deterministic verb-dictionary mapper…');
  let fastResult = null;
  try {
    const cloMapperFast = require('./clo-mapper-fast');
    fastResult = cloMapperFast.mapDeterministic(truncatedText, courseCode, db);
    const conf = fastResult?.confidence_summary || {};
    step('fast_done', `Resolved ${conf.high || 0} high, ${conf.medium || 0} medium, ${conf.low || 0} low confidence`);

    // ── LOCAL HYBRID (Shad, 2026-11-22) ───────────────────────────────────────
    // No OpenRouter key: rules keep their high-confidence answers; medium, low and
    // flag questions go to the local model, one question per call, lean prompt.
    // Measured in eval/components/bloom-hybrid.js (test 39/41 = 95.1%). If Ollama
    // is down no call is made and the rules' answers stand. Cloud routes below are
    // unchanged (low confidence only).
    if (!openrouterApiKey && (fastResult.clo_mappings || []).length > 0) {
      const routed = fastResult.clo_mappings.filter(m => isRoutedLocal(m.confidence));
      if (routed.length === 0) {
        step('done', `Analysis complete via fast deterministic mapper (${fastResult.clo_mappings.length} questions)`);
        return finishDeterministic(fastResult);
      }
      const ollamaUp = await modelRouter.isOllamaAvailable();
      if (ollamaUp) return await resolveHybridLocal(fastResult, routed, courseCode, step);
      const via = await cloudViaForHybrid(activeModel);
      if (via) return await resolveHybridLocal(fastResult, routed, courseCode, step, via);
      if (activeModel === 'ollama') {
        step('done', `Local model not running: ${routed.length} question${routed.length === 1 ? '' : 's'} left at the rule engine's answer`);
        return finishDeterministic(fastResult, 'Local model not running; medium/low-confidence questions use the rule engine\'s answer.');
      }
    }

    // All questions resolved with high/medium confidence — skip LLM entirely
    if ((conf.low || 0) === 0 && (fastResult.clo_mappings || []).length > 0) {
      step('done', `Analysis complete via fast deterministic mapper (${fastResult.clo_mappings.length} questions)`);
      fastResult.verified             = true;
      fastResult.improvements_applied = [];
      fastResult.review_quality       = 'high';
      fastResult._engine              = 'deterministic';
      fastResult._model_used          = 'deterministic-verb-dict';
      return fastResult;
    }

    // There are low-confidence questions — resolve them with AI
    const lowItems = (fastResult.clo_mappings || []).filter(m => m.confidence === 'low');
    if (lowItems.length > 0) {
      const focusedText = lowItems.map((m, i) => `${i + 1}. ${m.clo_text}`).join('\n');
      step('pass1', `Pass 1: Resolving ${lowItems.length} ambiguous question${lowItems.length === 1 ? '' : 's'} via AI…`);

      // Retrieve KB examples for the focused set
      let kbExamples = [];
      if (db) {
        try {
          const cloKnowledge = require('./clo-knowledge');
          kbExamples = await cloKnowledge.searchSimilarHybrid(db, focusedText, 3);
        } catch (_) {}
      }

      // ── FIX 3: If routing to Ollama, chunk the low-confidence questions ────
      // Determine if we'll actually land on Ollama (no OpenRouter key, Ollama up)
      const willUseOllama = !openrouterApiKey && (activeModel === 'ollama' || await modelRouter.isOllamaAvailable());
      const CHUNK_SIZE = willUseOllama ? 4 : lowItems.length; // 4 questions/call for 3B

      // BUG-BL1: answers are kept per chunk (aiByItem, keyed by the item object),
      // so a failed chunk can never shift a later chunk's levels onto its questions.
      const aiByItem = new Map();
      let aiResolvedCount = 0;
      const chunks = chunkArray(lowItems, CHUNK_SIZE);

      for (let ci = 0; ci < chunks.length; ci++) {
        const chunk = chunks[ci];
        const chunkText = chunk.map((m, i) => `${i + 1}. ${m.clo_text}`).join('\n');
        if (chunks.length > 1) {
          step('pass1', `Pass 1: Batch ${ci + 1}/${chunks.length} (${chunk.length} question${chunk.length === 1 ? '' : 's'})…`);
        }

        try {
          const pass1Prompt = cloPrompts.bloomsCloMappingPromptForModel(chunkText, courseCode, kbExamples, willUseOllama);
          const pass1Resp = await modelRouter.send(pass1Prompt.user, {}, {
            apiKey,
            model: activeModel,
            systemPrompt: pass1Prompt.system,
            isJson: true,
            maxTokens: willUseOllama ? 512 : 256,  // 3B needs more tokens for JSON closing
            ...routingOpts,
          });

          const answers = parseChunkAnswers(pass1Resp.text, chunk.length);
          chunk.forEach((item, j) => {
            if (answers[j] && answers[j].bloom_level) { aiByItem.set(item, { ...answers[j], _answeredBy: pass1Resp.model || null }); aiResolvedCount++; }
          });
        } catch (chunkErr) {
          console.warn(`[blooms-engine] Chunk ${ci + 1} AI failed:`, chunkErr.message);
          // Leave those items as low-confidence — don't fail the whole batch
        }
      }

      // Merge AI results back into deterministic result
      for (let i = 0; i < fastResult.clo_mappings.length; i++) {
        if (fastResult.clo_mappings[i].confidence === 'low') {
          const aiMatch = aiByItem.get(fastResult.clo_mappings[i]);
          if (aiMatch && aiMatch.bloom_level) {
            fastResult.clo_mappings[i] = {
              ...fastResult.clo_mappings[i],
              bloom_level:     aiMatch.bloom_level,
              bloom_name:      aiMatch.bloom_name,
              detected_verbs:  aiMatch.detected_verbs || [],
              suggested_verbs: aiMatch.suggested_verbs || [],
              justification:   aiMatch.justification || 'Resolved by AI (low-confidence fallback)',
              confidence:      'medium',
              level_source:    'model',                                // AI-ROUTE: what answered (was left as the rules')
              level_model:     aiMatch._answeredBy || null,
              _engine:         'ai-fallback',
            };
          }
        }
      }
      step('pass1_done', `AI resolved ${aiResolvedCount} ambiguous question${aiResolvedCount === 1 ? '' : 's'}`);

      fastResult.verified             = true;
      fastResult.improvements_applied = [];
      fastResult.review_quality       = 'medium';
      fastResult._engine              = 'deterministic+ai-fallback';
      return fastResult;
    }
  } catch (e) {
    console.warn('[blooms-engine] Fast mapper failed, falling back to AI:', e.message);
    fastResult = null;
  }

  // ── Retrieve KB examples for few-shot injection ──────────────────────────────
  step('kb', 'Searching knowledge base for similar examples…');
  let kbExamples = [];
  if (db) {
    try {
      const cloKnowledge = require('./clo-knowledge');
      kbExamples = await cloKnowledge.searchSimilarHybrid(db, truncatedText, 3);
      if (kbExamples.length > 0) step('kb_done', `Found ${kbExamples.length} similar example${kbExamples.length === 1 ? '' : 's'} from knowledge base`);
    } catch (_) {}
  }

  // ── Determine if Ollama will be used for chunking decision ──────────────────
  const willUseOllama = !openrouterApiKey && (activeModel === 'ollama' || await modelRouter.isOllamaAvailable());

  // ── FIX 3: Full AI path — chunk for Ollama 3B ───────────────────────────────
  if (willUseOllama) {
    step('pass1', 'Pass 1: Mapping CLOs to Bloom\'s levels (chunked for local model)…');

    // Split the full text into questions, then chunk them
    let allQuestions = [];
    try {
      const { splitQuestions } = require('./clo-mapper-fast');
      allQuestions = splitQuestions(truncatedText);
    } catch (_) {}

    if (allQuestions.length === 0) {
      // Can't split — treat whole text as one chunk
      allQuestions = [{ id: 'Q1', text: truncatedText }];
    }

    const CHUNK_SIZE = 4;
    const chunks = chunkArray(allQuestions, CHUNK_SIZE);
    const allMappings = [];

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      const chunkText = chunk.map((q, i) => `${i + 1}. ${q.text}`).join('\n');
      step('pass1', `Batch ${ci + 1}/${chunks.length}: mapping ${chunk.length} question${chunk.length === 1 ? '' : 's'}…`);

      try {
        const pass1Prompt = cloPrompts.bloomsCloMappingPromptForModel(chunkText, courseCode, kbExamples, true);
        const pass1Resp = await modelRouter.send(pass1Prompt.user, {}, {
          apiKey,
          model: activeModel,
          systemPrompt: pass1Prompt.system,
          isJson: true,
          maxTokens: 512,
          numCtx: 8192,       // Fix 4
          preferLocal: true,
        });

        const raw = pass1Resp.text.trim()
          .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '').trim();
        const chunkResult = JSON.parse(raw);
        allMappings.push(...(chunkResult.clo_mappings || []));
      } catch (chunkErr) {
        console.warn(`[blooms-engine] Chunk ${ci + 1} failed:`, chunkErr.message);
      }
    }

    step('done', `Analysis complete (${allMappings.length} questions mapped via local model)`);

    // Build level distribution
    const dist = { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0, C6: 0 };
    for (const m of allMappings) {
      if (m.bloom_level && dist[m.bloom_level] !== undefined) dist[m.bloom_level]++;
    }

    return {
      course_code:            courseCode || 'Unknown',
      clo_mappings:           allMappings,
      level_distribution:     dist,
      recommendations:        [],
      verified:               true,
      improvements_applied:   [],
      review_quality:         'medium',
      _engine:                'ollama-chunked',
      _model_used:            `ollama/${modelRouter.getOllamaModel()}`,
    };
  }

  // ── FULL 3-PASS CHAIN (Cloud / OpenRouter path) ─────────────────────────────
  step('pass1', 'Pass 1: Mapping CLOs to Bloom\'s levels…');
  const pass1Prompt = cloPrompts.bloomsCloMappingPrompt(truncatedText, courseCode, kbExamples);
  const pass1Resp = await modelRouter.send(pass1Prompt.user, {}, {
    apiKey,
    model: activeModel,
    systemPrompt: pass1Prompt.system,
    isJson: true,
    maxTokens: 1500,
    ...routingOpts,
  });

  let pass1;
  try {
    const raw = pass1Resp.text.trim()
      .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '').trim();
    pass1 = JSON.parse(raw);
  } catch (e) {
    throw new Error('Pass 1: AI returned invalid JSON for CLO mapping.');
  }
  step('pass1_done', `Pass 1 complete — ${(pass1.clo_mappings || []).length} CLOs mapped`);

  // ── PASS 2: Critic review ────────────────────────────────────────────────────
  step('pass2', 'Pass 2: Expert review checking for errors…');
  let corrections = { corrections: [], overall_quality: 'high' };
  let criticOk = false;
  try {
    const criticPrompt = criticPrompts.bloomsCloCriticPrompt(pass1);
    const criticResp = await modelRouter.send(criticPrompt.user, {}, {
      apiKey,
      model: activeModel,
      systemPrompt: criticPrompt.system,
      isJson: true,
      maxTokens: 800,
      ...routingOpts,
    });
    const criticRaw = criticResp.text.trim()
      .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '').trim();
    corrections = JSON.parse(criticRaw);
    criticOk = true;
    const n = (corrections.corrections || []).length;
    step('pass2_done', n > 0 ? `Pass 2 found ${n} correction${n === 1 ? '' : 's'}` : 'Pass 2: No corrections needed');
  } catch (e) {
    console.error('[blooms-engine] Pass 2 critic failed, using Pass 1 as-is:', e.message);
    step('pass2_done', 'Pass 2 skipped (will use Pass 1 result)');
  }

  // ── PASS 3: Reconcile (conditional) ─────────────────────────────────────────
  let final = pass1;
  let reconcilerOk = true;
  if (criticOk && corrections.corrections && corrections.corrections.length > 0) {
    step('pass3', `Pass 3: Applying ${corrections.corrections.length} correction${corrections.corrections.length === 1 ? '' : 's'}…`);
    reconcilerOk = false;
    try {
      const reconPrompt = reconcilerPrompts.bloomsCloReconcilerPrompt(pass1, corrections);
      const reconResp = await modelRouter.send(reconPrompt.user, {}, {
        apiKey,
        model: activeModel,
        systemPrompt: reconPrompt.system,
        isJson: true,
        maxTokens: 1500,
        ...routingOpts,
      });
      const reconRaw = reconResp.text.trim()
        .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '').trim();
      final = JSON.parse(reconRaw);
      reconcilerOk = true;
      step('pass3_done', 'Pass 3: Corrections applied — final result ready');
    } catch (e) {
      console.error('[blooms-engine] Pass 3 reconciler failed, using Pass 1:', e.message);
      final = pass1;
      step('pass3_done', 'Pass 3 skipped — using Pass 1 result');
    }
  }

  const actualModelUsed = String(pass1Resp.model || '');
  final.verified             = criticOk && reconcilerOk;
  final.improvements_applied = corrections.corrections || [];
  final.review_quality       = corrections.overall_quality || 'unknown';
  final._model_used          = actualModelUsed;

  return final;
}

// ── Utility: split an array into chunks of size n ─────────────────────────────
function chunkArray(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

module.exports = {
  processPdfCourseMaterial,
  mapCLOsToBlooms,
  extractText,
  // local hybrid internals, exported so eval/components/bloom-hybrid.js measures the app's code
  isRoutedLocal,
  applyLocalHybrid,
  leanRequest,
  parseChunkAnswers,
};
