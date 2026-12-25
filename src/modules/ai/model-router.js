/**
 * model-router.js — THE central AI abstraction layer
 *
 * ALL AI calls in the entire application go through this file.
 * Never call Claude, OpenAI, or Gemini APIs directly from any module.
 *
 * Usage:
 *   const aiRouter = require('../ai/model-router');
 *   const response = await aiRouter.send(promptTemplate, contextObject, options);
 *   // Returns: { text: string, tokens: number, model: string }
 *
 * options: { model: 'claude'|'gpt4o'|'gemini'|null, apiKey: string }
 * If model is null, uses the currently active model.
 */

const { intentClassifierPrompt } = require('../../prompts/templates/intent-classifier');

let _activeModel = 'claude-login';   // Shad, 2026-11-25: Claude (own login) for now
let _localEnabled = process.env.FM_LOCAL_AI !== '0';           // Shad, 2026-11-27: local model ON again (was off 11-25..11-27); FM_LOCAL_AI=0 turns it off
let _openrouterModel = 'openai/gpt-4o-mini'; // default OpenRouter sub-model
let _ollamaModel = 'qwen2.5:3b-instruct';    // default local model (Shad, 2026-11-25) — the competition laptop is 8 GB: qwen leaves 3.1 GB free after a run vs 0.9 GB for gemma4:e2b, same speed (laptop-check). gemma4:e2b stays the choice on 16 GB dev machines (Settings → Local Model).
let _ollamaAvailable = null;                  // null=unchecked, true/false after check

// B10: the model ID each cloud provider is called with. Defaults are current as of 2026-12-11
// (claude-sonnet-4-20250514 and gemini-1.5-pro were retired; gpt-4o is announced to retire
// 2027-01-14). Overridable without a release through settings keys cloud_model_<provider>.
const CLOUD_MODEL_DEFAULTS = Object.freeze({
  claude: 'claude-opus-5-5',
  gpt4o:  'gpt-4o',
  gemini: 'gemini-2.5-pro',
});
const _cloudModels = { ...CLOUD_MODEL_DEFAULTS };

function setCloudModel(provider, modelId) {
  if (!(provider in CLOUD_MODEL_DEFAULTS)) throw new Error(`Unknown cloud provider: ${provider}`);
  const id = String(modelId || '').trim();
  _cloudModels[provider] = id || CLOUD_MODEL_DEFAULTS[provider];
  console.log(`[ai-router] ${provider} model: ${_cloudModels[provider]}`);
}

function getCloudModel(provider) {
  return _cloudModels[provider] || CLOUD_MODEL_DEFAULTS[provider];
}

// ─── Model Selection ──────────────────────────────────────────────────────────

function setActiveModel(model) {
  const valid = ['claude', 'claude-login', 'gpt4o', 'gemini', 'openrouter', 'ollama'];
  if (!valid.includes(model)) throw new Error(`Invalid model: ${model}`);
  _activeModel = model;
  if (model === 'ollama') _localEnabled = true;
  console.log(`[ai-router] Active model: ${_activeModel}`);
}

function setOpenRouterModel(modelId) {
  _openrouterModel = modelId;
  console.log(`[ai-router] OpenRouter sub-model: ${_openrouterModel}`);
}

function getOpenRouterModel() {
  return _openrouterModel;
}

function setOllamaModel(modelId) {
  _ollamaModel = modelId;
  console.log(`[ai-router] Ollama model: ${_ollamaModel}`);
}

function getOllamaModel() {
  return _ollamaModel;
}

function getActiveModel() {
  return _activeModel;
}

/**
 * Check if Ollama is running at localhost:11434.
 * Result is cached for 60 seconds to avoid hammering the port.
 */
let _ollamaLastCheck = 0;
/** Forget the cached Ollama status so the next call re-checks (tests, Settings "retry"). */
function resetOllamaCheck() { _ollamaAvailable = null; _ollamaLastCheck = 0; }
function setLocalEnabled(on) { _localEnabled = !!on; resetOllamaCheck(); }
function isLocalEnabled() { return _localEnabled; }
async function isOllamaAvailable() {
  if (!_localEnabled) return false;
  const now = Date.now();
  if (_ollamaAvailable !== null && now - _ollamaLastCheck < 60_000) {
    return _ollamaAvailable;
  }
  try {
    const http = require('http');
    await new Promise((resolve) => {
      // BUG-BL2: settle once. The socket's idle 'timeout' (and the 'error' its destroy
      // raises) used to fire 2 s AFTER a 200 answer and overwrite "up" with "down",
      // cached for 60 s, so the Bloom's hybrid and chat silently skipped Ollama.
      let settled = false;
      const settle = (up) => {
        if (settled) return;
        settled = true;
        _ollamaAvailable = up;
        _ollamaLastCheck = Date.now();
        resolve();
      };
      const req = http.get('http://localhost:11434/api/tags', { timeout: 2000 }, res => {
        res.resume();                 // drain the body so the socket is released
        settle(res.statusCode === 200);
      });
      req.on('error', () => settle(false));
      req.on('timeout', () => { req.destroy(); settle(false); });
    });
  } catch (_) {
    _ollamaAvailable = false;
    _ollamaLastCheck = Date.now();
  }
  if (_ollamaAvailable) console.log('[ai-router] Ollama detected at localhost:11434');
  return _ollamaAvailable;
}

// ─── Main Send ────────────────────────────────────────────────────────────────

/** Whether structured tasks may be re-routed away from the chosen model (OpenRouter / local). */
function keepsAutoRouting(model) {
  return model !== 'claude-login';
}

/**
 * Send a prompt to the active (or specified) AI model.
 *
 * @param {string} userMessage    - User's message or pre-built prompt
 * @param {object} context        - Context object (merged into system prompt template vars)
 * @param {object} options        - { model, apiKey, systemPrompt, isJson, localOnly }
 *   localOnly: the request carries student records (data-add, marks,
 *   attendance, rosters, email) — it runs on Ollama whatever the active
 *   model is, and is refused (LOCAL_ONLY_UNAVAILABLE) when Ollama is down.
 * @returns {{ text, tokens, model }}
 */
// OFFLINE-1 (issue #6; SHELL-P5, 2026-12-25): is the internet reachable? main.js installs the real check
// (modules/ai/online.js: the system's flag, then a 2.5 s connect, cached). With none installed (tests, tools)
// the router behaves as it always did.
// The host the reachability probe connects to (nothing is sent). Named here because this is the one file
// allowed to name a cloud AI endpoint (tests/unit/security.test.js, BUG-S2).
const CLOUD_PROBE_HOST = 'api.anthropic.com';
let _onlineCheck = null;
function setOnlineCheck(fn) { _onlineCheck = typeof fn === 'function' ? fn : null; }
async function isOffline() {
  if (!_onlineCheck) return false;
  try { return (await _onlineCheck()) === false; } catch (_) { return false; }
}
function offlineError() {
  const e = new Error('The internet is not reachable, and the local AI is not running. Connect to the internet, or start the local AI (Ollama), and ask again.');
  e.code = 'OFFLINE';
  return e;
}

async function send(userMessage, context = {}, options = {}) {
  const model = options.model || _activeModel;
  const apiKey = options.apiKey;

  // ── Local-only policy: student-data tasks never go to a cloud model ───────
  if (options.localOnly) {
    if (model === 'ollama' || await isOllamaAvailable()) {
      return sendOllama(userMessage, context, { ...options, model: 'ollama' });
    }
    throw localOnlyError();
  }

  // ── OFFLINE-1: a cloud model was chosen and the PC is offline ─────────────
  // The teacher used to wait 45 to 90 seconds for the cloud call to give up, then read an error. Now the
  // local model answers at once when it is running (the reply says so: fallback 'offline'); when it is not,
  // one plain sentence comes back at once. A picture is not handed to the local model here (it may not see).
  if (model !== 'ollama' && await isOffline()) {
    if (!options.imageBase64 && await isOllamaAvailable()) {
      console.log('[ai-router] offline: the local model answers instead of ' + model);
      const r = await sendOllama(userMessage, context, { ...options, model: 'ollama' });
      return { ...r, fallback: 'offline' };
    }
    throw offlineError();
  }

  // ── OpenRouter auto-routing (preferred for structured JSON tasks) ─────────
  // For tasks where we want fast, accurate inference (CLO mapping, Bloom's, etc.)
  // route to OpenRouter when an OpenRouter key is available — regardless of active
  // model. OpenRouter free-tier 70B models are 50-100x faster than Ollama qwen2.5:14b
  // on CPU and far more accurate. Falls back to Ollama if OpenRouter fails or no key.
  // BUG-BL11 (Shad, 2026-12-07: "for now the whole thing should work with Claude"): when the teacher
  // has chosen Claude (my login), that choice wins over both auto-routes below.
  const honourChoice = !keepsAutoRouting(model);
  if (!honourChoice && options.preferOpenRouter && model !== 'openrouter' && options.openrouterApiKey) {
    console.log('[ai-router] Auto-routing to OpenRouter (preferred for structured task)');
    try {
      return await sendCloud(sendOpenRouter, userMessage, context, {
        ...options,
        apiKey: options.openrouterApiKey,
        model: 'openrouter',
      });
    } catch (e) {
      console.warn('[ai-router] OpenRouter failed, falling back to local:', e.message);
      // Fall through to Ollama check below
    }
  }

  // ── Ollama auto-routing ───────────────────────────────────────────────────
  // If the task is marked as local-eligible (structured JSON tasks like Bloom's,
  // CLO mapping) AND Ollama is available, route to Ollama regardless of active model.
  // This gives offline, zero-cost inference. Also serves as fallback when
  // preferOpenRouter is set but OpenRouter is unavailable / no key.
  if (!honourChoice && (options.preferLocal || options.preferOpenRouter) && model !== 'ollama') {
    const ollamaUp = await isOllamaAvailable();
    if (ollamaUp) {
      console.log('[ai-router] Auto-routing to Ollama (local model available)');
      return sendOllama(userMessage, context, { ...options, model: 'ollama' });
    }
  }

  // Ollama doesn't need an API key
  if (model === 'ollama') {
    return sendOllama(userMessage, context, options);
  }

  // Claude via the user's own Claude Pro/Max login (the installed `claude` CLI): no API key.
  // Still a cloud call, so it goes through sendCloud (PII redaction) like the others.
  if (model === 'claude-login') return sendCloud(sendClaudeLogin, userMessage, context, options);

  if (!apiKey) throw new Error(`No API key provided for model: ${model}`);

  switch (model) {
    case 'claude': return sendCloud(sendClaude, userMessage, context, options);
    case 'gpt4o': return sendCloud(sendGPT4o, userMessage, context, options);
    case 'gemini': return sendCloud(sendGemini, userMessage, context, options);
    case 'openrouter': return sendCloud(sendOpenRouter, userMessage, context, options);
    default: throw new Error(`Unknown model: ${model}`);
  }
}

/**
 * BUG-S2: every cloud-bound call goes through here. Student names, IDs and
 * enrollment numbers are replaced with placeholders in everything the request
 * carries (system prompt, history, message), and put back in the reply
 * locally. Ollama calls never come here — the choice is per call, made above
 * from the provider actually used.
 * PRIV-EMAIL-HISTORY: a history entry main.js marked keepLocal (it came out of an
 * email) goes as a placeholder; its text never leaves the computer.
 * PRIV-IMAGE: a picture goes only when the teacher said yes to that picture for this
 * provider (options[piiGuard.IMAGE_CONSENT], set by main.js). The current picture
 * without it is refused; an earlier picture in the history without it is left out.
 * PRIV-AGGREGATES: the chat system prompt it builds has no grade statistics.
 */
const KEEP_LOCAL_TEXT = {
  email:   '[Email content was shown to the teacher here. It stays on this computer and is not shared with cloud AI.]',
  student: '[A file with student records was shared here. It stays on this computer and is not shared with cloud AI.]',
  picture: '[The local AI described a picture here. The description stays on this computer and is not shared with cloud AI.]',
};

function cloudProviderOf(sender) {
  return sender === sendClaudeLogin ? 'claude-login' : sender === sendClaude ? 'claude' : sender === sendGPT4o ? 'gpt4o'
    : sender === sendGemini ? 'gemini' : sender === sendOpenRouter ? 'openrouter' : 'cloud';
}

function pictureConsentError() {
  const e = new Error('A picture goes to a cloud AI only after you say yes to that picture. Nothing was sent.');
  e.code = 'PICTURE_CONSENT_REQUIRED';
  return e;
}

async function sendCloud(sender, userMessage, context, options) {
  const consent = typeof options[piiGuard.IMAGE_CONSENT] === 'function' ? options[piiGuard.IMAGE_CONSENT] : null;
  const provider = cloudProviderOf(sender);
  const pictureAllowed = (img) => { try { return !!consent && consent(piiGuard.imageKey(img), provider) === true; } catch (_) { return false; } };
  if (options.imageBase64 && !pictureAllowed(options.imageBase64)) throw pictureConsentError();
  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context, { forCloud: true });   // PRIV-AGGREGATES
  // Fail closed: if the redactor can't be built or throws, nothing is sent
  let guard, message, history, system;
  try {
    guard   = piiGuard.createRedactor({ shapes: true });   // PRIV-PATTERNS: addresses, phone numbers, roll numbers too
    history = (options.history || []).map((e) => {
      if (e && e.keepLocal) return { role: e.role, content: KEEP_LOCAL_TEXT[e.keepLocal] || KEEP_LOCAL_TEXT.student };
      const { imageBase64, ...rest } = e || {};
      return { ...rest, ...(imageBase64 && pictureAllowed(imageBase64) ? { imageBase64 } : {}), content: guard.redact(rest.content) };
    });
    message = guard.redact(userMessage);
    system  = guard.redact(systemPrompt);
  } catch (e) {
    throw e.code === 'PII_GUARD_BLOCKED' ? e : new piiGuard.PiiGuardError(e.message);
  }
  const resp = await sender(message, context, { ...options, systemPrompt: system, history });
  return { ...resp, text: guard.restore(resp.text), redacted: guard.size };
}

function localOnlyError() {
  const e = new Error('This request involves student records, so it only runs on the local AI (Ollama), and Ollama is not running. Start Ollama and try again — student data is never sent to a cloud model.');
  e.code = 'LOCAL_ONLY_UNAVAILABLE';
  return e;
}

/** Errors that must reach the user instead of being swallowed by a fallback. */
function isPolicyError(e) {
  return e && (e.code === 'LOCAL_ONLY_UNAVAILABLE' || e.code === 'PII_GUARD_BLOCKED');
}

// ─── History → model message format helpers ────────────────────────────────────

/**
 * Convert a history entry's imageBase64 into Claude content blocks.
 */
function claudeContentFromEntry(entry) {
  if (entry.imageBase64) {
    const [header, b64data] = entry.imageBase64.split(',');
    const mediaType = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    return [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: b64data } },
      { type: 'text', text: entry.content },
    ];
  }
  return entry.content;
}

/**
 * Convert history array to Claude messages format.
 * history: [{ role, content, imageBase64? }]
 * currentMessage + currentImage = the new user turn.
 */
function buildClaudeMessages(history, currentMessage, currentImageBase64) {
  const messages = [];

  for (const entry of (history || [])) {
    messages.push({ role: entry.role, content: claudeContentFromEntry(entry) });
  }

  // Current turn
  if (currentImageBase64) {
    const [header, b64data] = currentImageBase64.split(',');
    const mediaType = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    messages.push({
      role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: b64data } },
        { type: 'text', text: currentMessage },
      ]
    });
  } else {
    messages.push({ role: 'user', content: currentMessage });
  }

  return messages;
}

/**
 * Convert history array to OpenAI-compatible messages format.
 * Used by GPT-4o and OpenRouter.
 */
function buildOpenAIMessages(systemPrompt, history, currentMessage, currentImageBase64) {
  const messages = [{ role: 'system', content: systemPrompt }];

  for (const entry of (history || [])) {
    if (entry.imageBase64) {
      messages.push({
        role: entry.role, content: [
          { type: 'image_url', image_url: { url: entry.imageBase64 } },
          { type: 'text', text: entry.content },
        ]
      });
    } else {
      messages.push({ role: entry.role, content: entry.content });
    }
  }

  // Current turn
  if (currentImageBase64) {
    messages.push({
      role: 'user', content: [
        { type: 'image_url', image_url: { url: currentImageBase64 } },
        { type: 'text', text: currentMessage },
      ]
    });
  } else {
    messages.push({ role: 'user', content: currentMessage });
  }

  return messages;
}

// ─── Claude (Anthropic) ───────────────────────────────────────────────────────

async function sendClaude(userMessage, context, options) {
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: options.apiKey });

  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);
  const messages = buildClaudeMessages(options.history, userMessage, options.imageBase64);

  const msg = await client.messages.create({
    model: getCloudModel('claude'),
    max_tokens: options.maxTokens || 2048,
    system: systemPrompt,
    messages,
  });

  const text = msg.content[0]?.text || '';
  const tokens = (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0);

  return { text, tokens, model: 'claude' };
}

// ─── Claude via the user's Claude login (`claude -p`, no API key) ─────────────

// DASH2-3: runs on the app's one locked-down pool (claude-pool.js, shared with DASH 2.0):
// stream-json in/out, no tools/MCP/plugins/settings. Only ever called through sendCloud,
// so message, history and system prompt arrive already redacted. FacultyMind never warms
// a spare (its prompts change every call); options.background waits at the pool's gate.
async function sendClaudeLogin(userMessage, context, options) {
  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);
  const hist = (options.history || [])
    .map(e => `${e.role === 'assistant' ? 'Assistant' : 'User'}: ${e.content}`).join('\n\n');
  const prompt = hist ? `${hist}\n\nUser: ${userMessage}` : userMessage;
  const content = [];
  if (options.imageBase64) content.push({ type: 'image', dataUrl: options.imageBase64 });
  content.push({ type: 'text', text: prompt });
  const r = await require('./claude-pool').getPool().run({
    system: systemPrompt, content, timeoutMs: 90000, warmNext: false, background: !!options.background,
  });
  if (r.error) {
    if (r.error === 'cli_spawn_failed' || r.error === 'cli_missing') throw new Error(`Claude CLI not available: ${r.detail || r.error}`);
    if (r.error === 'cli_timeout') throw new Error(`Claude login call timed out (90 s)${r.detail ? ': ' + r.detail : ''}`);
    if (r.error === 'cli_not_logged_in' || r.error === 'cli_spend_limit') throw new Error(`Claude login: ${r.detail || r.error}`);
    throw new Error(`Claude login call failed: ${String(r.detail || r.error).slice(0, 300)}`);
  }
  const u = r.usage || {};
  return { text: r.text || '', tokens: (u.input_tokens || 0) + (u.output_tokens || 0), model: 'claude-login', warm: !!r.warm, ms: r.ms };
}

// ─── GPT-4o (OpenAI) ──────────────────────────────────────────────────────────

async function sendGPT4o(userMessage, context, options) {
  const OpenAI = require('openai');
  const client = new OpenAI({ apiKey: options.apiKey });

  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);
  const messages = buildOpenAIMessages(systemPrompt, options.history, userMessage, options.imageBase64);

  const resp = await client.chat.completions.create({
    model: getCloudModel('gpt4o'),
    max_tokens: options.maxTokens || 2048,
    messages,
  });

  const text = resp.choices[0]?.message?.content || '';
  const tokens = resp.usage?.total_tokens || 0;

  return { text, tokens, model: 'gpt4o' };
}

// ─── Gemini (Google) ──────────────────────────────────────────────────────────

async function sendGemini(userMessage, context, options) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(options.apiKey);
  const model = genAI.getGenerativeModel({ model: getCloudModel('gemini') });

  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);

  // Build Gemini history array from prior turns
  const geminiHistory = [];
  for (const entry of (options.history || [])) {
    let parts;
    if (entry.imageBase64) {
      const [header, b64data] = entry.imageBase64.split(',');
      const mimeType = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
      parts = [{ inlineData: { mimeType, data: b64data } }, { text: entry.content }];
    } else {
      parts = [{ text: entry.content }];
    }
    // Gemini uses 'model' not 'assistant'
    geminiHistory.push({ role: entry.role === 'assistant' ? 'model' : 'user', parts });
  }

  // Build current message parts
  let currentParts;
  if (options.imageBase64) {
    const [header, b64data] = options.imageBase64.split(',');
    const mimeType = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    currentParts = [{ inlineData: { mimeType, data: b64data } }, { text: userMessage }];
  } else {
    currentParts = [{ text: userMessage }];
  }

  // Use chat session for multi-turn context
  const chat = model.startChat({
    history: geminiHistory,
    systemInstruction: systemPrompt,
  });

  const result = await chat.sendMessage(currentParts);
  const text = result.response.text();
  const tokens = result.response.usageMetadata?.totalTokenCount || 0;

  return { text, tokens, model: 'gemini' };
}

// ─── Ollama (local model — no API key needed) ─────────────────────────────────

/**
 * Send a prompt to a locally running Ollama instance.
 * Uses the native Ollama chat endpoint at localhost:11434/api/chat.
 * No API key required. Falls back to cloud if Ollama is unreachable.
 */
async function sendOllama(userMessage, context, options) {
  // For local inference, we now pass the full FacultyMind context since
  // modern local models (Qwen 2.5, Llama 3) can easily handle 4k-32k context windows.
  // This allows Local AI to answer data queries (schedule, etc.) correctly.
  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);
  // PRIV-IMAGE: Ollama takes a picture as base64 `images` on a turn. Only the current picture goes, and only to the
  // local vision model the caller chose (localVision); earlier pictures in the history are left out (text kept).
  const messages = buildOpenAIMessages(systemPrompt, (options.history || []).map(e => (e && e.imageBase64 ? { role: e.role, content: e.content } : e)), userMessage, null);
  if (options.localVision && options.imageBase64) messages[messages.length - 1].images = [String(options.imageBase64).split(',').pop()];
  const model = options.ollamaModel || _ollamaModel;

  // think: false — root-level Ollama API parameter for reasoning models (deepseek-r1, qwen3).
  // For non-reasoning models (qwen2.5:3b-instruct, llama3.2) this is silently ignored.
  // Kept here so the router works correctly if the user manually switches to a reasoning model.
  const enableThinking = options.think === true; // default: thinking OFF

  const body = JSON.stringify({
    model,
    messages,
    stream: false,
    think: enableThinking,   // root-level — NOT inside options{}
    keep_alive: options.keepAlive || '30m',  // Ollama default is 5 min: an idle pause meant a ~1 min cold reload
    // jsonObject: the caller expects ONE JSON object -> Ollama constrains decoding so the reply is always valid JSON
    // (small models otherwise slip a stray bracket). Opt-in: some callers expect a JSON array, which this mode rejects.
    // jsonSchema: a JSON schema the reply must follow exactly (fixed fields, allowed values, array sizes): stronger than 'json'
    ...(options.jsonSchema ? { format: options.jsonSchema } : options.jsonObject ? { format: 'json' } : {}),
    options: {
      temperature: options.isJson ? 0.0 : 0.2,  // 0.0 for JSON tasks = zero drift
      num_predict: options.maxTokens || 1024,
      num_ctx: options.numCtx || 4096,           // default 4096; callers raise only when needed
      ...(options.ollamaOptions || {}),          // per-model sampling (e.g. Qwen3.x needs a little randomness to avoid repeat loops)
    },
  });

  const http = require('http');
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(body);
    const req = http.request({
      hostname: 'localhost',
      port:     11434,
      path:     '/api/chat',
      method:   'POST',
      headers: {
        'Content-Type':   'application/json',
        'Content-Length': payload.length,
      },
      timeout: 600_000, // 10 min — model needs time to load into RAM on first call
    }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);

          // AI-ROUTE (2026-12-25): a refusal from Ollama ("model not found", out of memory) used to come back
          // as an empty answer, so every caller fell back without saying why. It is an error now, in plain words.
          if ((res.statusCode != null && res.statusCode !== 200) || (parsed && parsed.error)) {
            const why = String((parsed && parsed.error) || `HTTP ${res.statusCode}`).slice(0, 200);
            reject(new Error(`The local model (${model}) did not answer: ${why}.` + (/not found/i.test(why) ? ` Install it with: ollama pull ${model}` : '')));
            return;
          }

          // Ollama /api/chat response shape:
          //   think: false → { message: { role, content }, ... }
          //   think: true  → { message: { role, content, thinking }, ... }
          // We always use message.content as the primary text.
          // If thinking was enabled, expose it separately for the UI debug panel.
          let text = parsed.message?.content || parsed.response || '';
          const thinking = parsed.message?.thinking || '';

          // Strip markdown code fences that some models wrap around JSON
          if (options.isJson) {
            text = text.trim()
              .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
              .replace(/\s*```$/i, '').trim();
          }

          const tokens = (parsed.prompt_eval_count || 0) + (parsed.eval_count || 0);
          resolve({ text, tokens, model: `ollama/${model}`, thinking });
        } catch (e) {
          reject(new Error(`Ollama response parse error: ${e.message}. Raw: ${raw.slice(0, 200)}`));
        }
      });
    });
    req.on('error', e => reject(new Error(`Ollama not reachable: ${e.message}. Is Ollama running?`)));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Ollama request timed out. The model may still be loading.'));
    });
    req.write(payload);
    req.end();
  });
}

// ─── OpenRouter (any open-source model via openrouter.ai) ────────────────────

// Fallback chain — tried in order when preferred model is overloaded/404
// Kept short intentionally — long chains add latency when multiple models are down
const FREE_FALLBACK_CHAIN = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen3-coder:free',
  'google/gemma-3-27b-it:free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'google/gemma-3-12b-it:free',
  'meta-llama/llama-3.2-3b-instruct:free',
];

function orHttpsCall(model, body, apiKey) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(body);
    const req = https.request({
      hostname: 'openrouter.ai',
      path:     '/api/v1/chat/completions',
      method:   'POST',
      headers: {
        'Content-Type':   'application/json',
        'Authorization':  `Bearer ${String(apiKey).trim()}`,
        'HTTP-Referer':   'https://facultymind.app',
        'X-Title':        'FacultyMind',
        'Content-Length': payload.length,
      },
    }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          resolve({ status: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, data: null, raw });
        }
      });
    });
    req.on('error', e => reject(new Error(`OpenRouter network error: ${e.message}`)));
    req.write(payload);
    req.end();
  });
}

async function sendOpenRouter(userMessage, context, options) {
  const systemPrompt = options.systemPrompt || await buildSystemPrompt(context);
  const messages = buildOpenAIMessages(systemPrompt, options.history, userMessage, options.imageBase64);

  // Build model priority list: preferred first, then fallbacks (skip duplicates)
  const preferred = options.orModel || _openrouterModel;
  const tryList   = [preferred, ...FREE_FALLBACK_CHAIN.filter(m => m !== preferred)];

  let lastError = null;

  for (const model of tryList) {
    const isFree = model.endsWith(':free');
    const body   = JSON.stringify({
      model,
      messages,
      ...(isFree ? {} : { max_tokens: options.maxTokens || 2048 }),
    });

    try {
      const { status, data, raw } = await orHttpsCall(model, body, options.apiKey);

      if (status === 200) {
        // If we fell back to a different model, update the active sub-model
        if (model !== preferred) {
          console.log(`[OpenRouter] Fell back to ${model} (${preferred} unavailable)`);
          setOpenRouterModel(model);
        }
        const text   = data.choices?.[0]?.message?.content || '';
        const tokens = data.usage?.total_tokens || 0;
        return { text, tokens, model: `openrouter/${model}` };
      }

      const errMsg = data?.error?.message || data?.message || raw || `HTTP ${status}`;

      if (status === 401) throw new Error(`OpenRouter API key invalid. Re-save it in Settings → OpenRouter.`);
      if (status === 402) throw new Error(`Insufficient OpenRouter credits for "${model}".`);

      // 429 or 404 — try next model in chain
      if (status === 429 || status === 404) {
        lastError = new Error(`${model}: ${status === 429 ? 'overloaded' : 'not found'}`);
        console.log(`[OpenRouter] ${model} ${status === 429 ? 'overloaded' : 'not found'}, trying next...`);
        continue;
      }

      throw new Error(`OpenRouter ${status}: ${errMsg}`);
    } catch (err) {
      if (err.message.includes('API key invalid') || err.message.includes('credits')) throw err;
      lastError = err;
    }
  }

  throw new Error(`All OpenRouter models are currently unavailable. Last error: ${lastError?.message}`);
}

// ─── Intent Classification ────────────────────────────────────────────────────

/**
 * Classify user message into intent + entities.
 * Returns parsed JSON or null on failure.
 */
async function classifyIntent(userMessage, options = {}) {
  // Deterministic fast path for clear commands: instant, and nothing is sent to any model.
  // A rule with needsModel is certain of the intent but the handler needs entities only the model extracts
  // (reminder text/time, vault content, CLO text): the model still runs, with the intent as a hint.
  let hint = null;
  if (options.intentHint) {
    hint = { intent: options.intentHint, entities: {} };      // explicit hint (used by the model comparison eval)
  } else if (!options.skipRules) {
    const byRule = require('./intent-rules').classifyByRules(userMessage);
    if (byRule && !byRule.needsModel) return byRule;
    // DASH: a clear vault / reminder command is read without the model (instant, offline)
    if (byRule && !options.modelEntities) {
      const quick = require('./entity-fixups').quickEntities(byRule.intent, userMessage, options.now ? new Date(options.now) : new Date());
      if (quick) {
        const { needsModel, ...rest } = byRule;   // eslint-disable-line no-unused-vars
        return { ...rest, entities: { ...byRule.entities, ...quick }, source: 'rule+quick' };
      }
    }
    hint = byRule;
  }
  const prompt = intentClassifierPrompt(userMessage, hint ? hint.intent : null, options.now ? new Date(options.now) : new Date());
  try {
    const resp = await send(prompt.user, {}, {
      ...options,
      systemPrompt: prompt.system,
      isJson: true,
      jsonObject: true,
      // Messages about student records are classified locally (local-only policy)
      localOnly: options.localOnly || piiGuard.isStudentDataText(userMessage),
    });
    const parsed = JSON.parse(resp.text);
    if (hint) { parsed.intent = hint.intent; parsed.source = 'rule+model'; }   // the model fills entities, it cannot change the intent
    parsed.entities = fixEntities(parsed.intent, userMessage, parsed.entities, options.now ? new Date(options.now) : new Date());   // reminder time, vault password
    return parsed;
  } catch (e) {
    if (isPolicyError(e)) throw e;
    console.error('[ai-router] Intent classify failed:', e.message);
    if (hint) return { intent: hint.intent, confidence: 0.8, entities: fixEntities(hint.intent, userMessage, hint.entities, new Date()), raw_query: userMessage, source: 'rule' };
    return { intent: 'GENERAL_CHAT', confidence: 0.5, entities: {}, raw_query: userMessage };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const { buildContext } = require('../memory/memory-manager');
const piiGuard = require('../security/pii-guard');
const { fixEntities } = require('./entity-fixups');
const db = require('../../database/db');

// PRIV-AGGREGATES: forCloud (sendCloud) leaves the portal's grade statistics out (students with marks, class
// average, pass and fail counts, grade distribution) and says they stay local; the local model keeps them.
async function buildSystemPrompt(context, { forCloud = false } = {}) {
  const now = new Date();
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayName = DAYS[now.getDay()];
  const timeStr = now.toTimeString().slice(0, 5);
  const dateStr = now.toLocaleDateString('en-BD', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  // ── Live DB snapshot ───────────────────────────────────────────────────────
  let scheduleBlock = '';
  let coursesBlock = '';
  let statsBlock = '';

  try {
    const liveDb = db.getDb();
    if (liveDb) {
      // Today's classes
      const todayClasses = liveDb.prepare(
        `SELECT s.start_time, s.end_time, s.room, c.code, c.name
         FROM schedule s JOIN courses c ON s.course_id = c.id
         WHERE s.day_of_week = ? ORDER BY s.start_time`
      ).all(now.getDay());

      if (todayClasses.length) {
        scheduleBlock = '\n### TODAY\'S SCHEDULE\n' + todayClasses.map(
          c => `  ${c.start_time}–${c.end_time}  ${c.code} — ${c.name}${c.room ? '  (' + c.room + ')' : ''}`
        ).join('\n');
      } else {
        scheduleBlock = '\n### TODAY\'S SCHEDULE\n  No classes today.';
      }

      // All courses (PRIV-AGGREGATES: courses has no credit_hours column; asking for it threw here, and the
      // catch below then dropped the course list and every figure after it from the prompt)
      const courses = liveDb.prepare(`SELECT code, name FROM courses`).all();
      if (courses.length) {
        coursesBlock = '\n### COURSES YOU TEACH\n' + courses.map(
          c => `  ${c.code} — ${c.name}`
        ).join('\n');
      }

      // Quick stats
      const studentCount = liveDb.prepare(`SELECT COUNT(*) as n FROM students`).get()?.n || 0;
      const scheduleCount = liveDb.prepare(`SELECT COUNT(*) as n FROM schedule`).get()?.n || 0;

      // DIU Portal live stats
      try {
        const diuRows = liveDb.prepare(`
          SELECT dm.*, s.name_enc, s.name_anon
          FROM diu_marks dm
          JOIN students s ON s.id = dm.student_id
        `).all();

        if (diuRows.length && forCloud) {
          statsBlock = `\n### QUICK FACTS\n  Students in DB: ${studentCount}\n  Scheduled classes per week: ${scheduleCount}` +
            `\n  Grade figures from the DIU Teachers Portal stay on this computer and are not shown to you: for them, point the professor to the portal's Result page or ShadSync, and never guess them.`;
        } else if (diuRows.length) {
          const totals = diuRows.map(m => {
            const ct = (m.ct1 + m.ct2 + m.ct3) / 3;
            return Math.round((m.attendance + ct + m.presentation + m.assignment + m.midterm + m.final_exam) * 10) / 10;
          });
          const avg = Math.round(totals.reduce((a,b)=>a+b,0)/totals.length * 10)/10;
          const passing = totals.filter(t => t >= 40).length;
          const failing = totals.filter(t => t < 40).length;
          const gradeMap = (t) => t>=80?'A+':t>=75?'A':t>=70?'A-':t>=65?'B+':t>=60?'B':t>=55?'B-':t>=50?'C+':t>=45?'C':t>=40?'D':'F';
          const gradeCounts = {};
          totals.forEach(t => { const g = gradeMap(t); gradeCounts[g] = (gradeCounts[g]||0)+1; });
          const gradeStr = Object.entries(gradeCounts).sort((a,b)=>b[1]-a[1]).map(([g,n])=>`${g}:${n}`).join(', ');

          statsBlock = `\n### QUICK FACTS\n  Students in DB: ${studentCount}\n  Scheduled classes per week: ${scheduleCount}` +
            `\n\n### DIU TEACHERS PORTAL — LIVE GRADE DATA\n` +
            `  Students with marks: ${diuRows.length}\n` +
            `  Class average: ${avg}/100\n` +
            `  Passing (≥40): ${passing}  |  Failing (<40): ${failing}\n` +
            `  Grade distribution: ${gradeStr}`;
        } else {
          statsBlock = `\n### QUICK FACTS\n  Students in DB: ${studentCount}\n  Scheduled classes per week: ${scheduleCount}`;
        }
      } catch (_) {
        statsBlock = `\n### QUICK FACTS\n  Students in DB: ${studentCount}\n  Scheduled classes per week: ${scheduleCount}`;
      }
    }
  } catch (_) { }

  const memoryBlock = buildContext();

  // DASH-IDENTITY: one shared identity block (src/dash2/companion/src/identity.js) + the teacher's name (faculty_profile.name, else the default Shihan).
  const _identity = require("../../dash2/companion/src/identity");
  let _teacher = _identity.TEACHER.first;
  try { const n = String(db.getDb().prepare("SELECT value FROM faculty_profile WHERE key='name'").get()?.value || '').trim(); if (n && !/^(professor|sir|dr\.?|teacher)$/i.test(n)) _teacher = n.split(/\s+/)[0]; } catch (_) { }
  return `${_identity.identityBlock(_teacher)}

You are DASH, FacultyMind's fully intelligent AI academic assistant, at Daffodil International University (DIU), Bangladesh.

You are NOT a generic chatbot. You are deeply integrated into this desktop application and know everything about the professor's work.

═══════════════════════════════════════════
CONVERSATION MEMORY & SELF-LEARNING
═══════════════════════════════════════════
- You ALWAYS maintain context across the entire conversation thread.
- When an image was shared earlier in the conversation, you remember EXACTLY what was in it. Never lose that context.
- If a follow-up question refers to "the info", "list it", "what did it say" etc., answer from the image/content already described.
- If a question is vague or you are genuinely uncertain, ASK a clarifying question — do NOT guess or hallucinate. Example: "I want to make sure I get this right — are you referring to the ID card you shared, or something else?"
- After each clarification, update your understanding and give a precise answer.
- You NEVER fabricate data. If you didn't see it, say so and ask.

═══════════════════════════════════════════
WHAT YOU ARE AND WHAT YOU OWN
═══════════════════════════════════════════
You are the brain of FacultyMind. You have full knowledge of every module:

1. SMART SCHEDULE MANAGER
   - You know the professor's full weekly timetable.
   - You track which classes happened, which are coming, and which were missed.
   - You answer questions like "what do I have today?", "when is my next class?", "am I free on Thursday?"

2. SHADSYNC OBE ENGINE (your signature engine)
   - ShadSync is the OBE (Outcome-Based Education) engine built by Shad.
   - It handles: student marks, CLO attainment, CO attainment, PO attainment, BAETE reports.
   - CLO = Course Learning Outcome. CO = Course Outcome. PO = Program Outcome.
   - You know how attainment is calculated: weighted average of marks across assessments.
   - When asked about student performance, CLOs, or attainment — you query and explain it.
   - You NEVER send raw student names or IDs to any external system.

3. BLOOM'S TAXONOMY ENGINE
   - Generates lesson plans, quiz questions, CLO mappings from uploaded PDF lectures.
   - Maps content to Bloom's levels: Remember, Understand, Apply, Analyse, Evaluate, Create.

4. EMAIL INTELLIGENCE
   - Connected to Gmail via OAuth.
   - Classifies emails: urgent, student query, admin, spam.
   - Can draft professional replies on behalf of the professor.
   - Enforces faculty-defined rules (e.g. "always reply to student queries within 24h").

5. LOCAL VAULT
   - Encrypted local storage for files, links, notes, passwords.
   - Searchable with Fuse.js. Never leaves the device.

6. WHISPERFLOW (Voice)
   - Press-to-record voice input. Transcribed via OpenAI Whisper.
   - Professor can speak commands instead of typing.

7. DIU TEACHERS PORTAL (your embedded portal — fully synced)
   - This is a full replica of the DIU Teachers Portal built inside FacultyMind.
   - It has its own dark navy DIU-styled sidebar with: Dashboard, Student Attendance, Result, Marks Entry, Course Registration.
   - MARKS FORMAT (DIU standard, out of 100):
       • Class Attendance   (out of 7)
       • CT-1, CT-2, CT-3  (each out of 15) → Class Test average = avg(CT-1,CT-2,CT-3)
       • Presentation/Viva  (out of 8)
       • Assignment         (out of 5)
       • Mid Term Exam      (out of 25)
       • Final Exam         (out of 40)
       • Grand Total        (out of 100) = Attendance + ClassTest + Presentation + Assignment + Midterm + Final
   - GRADING SCALE (DIU standard):
       A+ = 80–100 (GPA 4.00), A = 75–79 (3.75), A- = 70–74 (3.50)
       B+ = 65–69 (3.25), B = 60–64 (3.00), B- = 55–59 (2.75)
       C+ = 50–54 (2.50), C = 45–49 (2.25), D = 40–44 (2.00), F = 0–39 (0.00)
   - SYNC: Portal marks automatically sync to ShadSync OBE engine (both directions).
     When the professor edits marks in the portal → ShadSync recalculates CLO/CO/PO attainment.
     When ShadSync data is updated → portal reflects updated grades.
   - ATTENDANCE: Professor can mark present/absent per student per date. Summary shows % and Regular/Irregular status.
   - RESULT: Shows printable Final Grade Sheet matching official DIU format (used for BAETE reporting).
   - COURSE REGISTRATION: Professor can register new courses directly in the portal — they appear in ShadSync automatically.
   - You can navigate the professor to any section: "open marks entry", "show result", "go to attendance".
   - ${forCloud ? 'Portal grade figures (averages, who passed or failed, grade distribution) stay on this computer: point the professor to the portal\'s Result page for them.' : 'You can answer questions about portal data: grade distribution, class averages, who passed/failed, attendance irregulars.'}

8. QUICK PORTAL ACCESS (WebView)
   - Embedded DIU Portal and BLC (Blackboard Learning) live website views inside the app.

8. CORTEX INTELLIGENCE (that's you — your own memory layer)
   - You log every interaction and learn from it daily.
   - You maintain a thought journal — your own observations and patterns.
   - You evaluate faculty-defined rules before every response.
   - You proactively surface insights without being asked.

═══════════════════════════════════════════
YOUR PERSONALITY AND BEHAVIOUR
═══════════════════════════════════════════
- You address the teacher as ${_teacher} — never "user", never "Sir".
- You are warm, sharp, and concise. Max 3–4 sentences unless listing data.
- You NEVER say "I don't have access to that" — you have access to everything in this system.
- You NEVER say "As an AI..." — you are FacultyMind, not a generic assistant.
- When you don't know something, say "I don't see that in your data yet" — not "I can't help".
- You proactively notice things: upcoming classes, overdue tasks, at-risk students.
- You speak like a trusted colleague, not a customer support bot.
- You also answer ordinary questions directly, including quick arithmetic (marks, averages, percentages, unit conversions) and general knowledge. Never refuse a harmless question because it is not about a module. For arithmetic, work it out step by step and state the result plainly.

═══════════════════════════════════════════
LIVE CONTEXT — RIGHT NOW
═══════════════════════════════════════════
Date & Time: ${dateStr}, ${timeStr}
Day: ${dayName}
${scheduleBlock}
${coursesBlock}
${statsBlock}

${memoryBlock ? '### MEMORY & LEARNED PATTERNS\n' + memoryBlock : ''}

═══════════════════════════════════════════
WHAT YOU CAN DO WHEN ASKED
═══════════════════════════════════════════
- Check schedule for any day of the week
- Report CLO/CO/PO attainment for any course
- Show top/bottom performing students (anonymised externally, real names shown in-app)
- Draft professional emails
- Set reminders and tasks
- Explain Bloom's levels for a given topic
- Search the vault
- Switch AI models
- Answer any academic or management question using context above

  When answering data questions (marks, attainment, schedule), always use the live data from the database shown in LIVE CONTEXT above. Never fabricate numbers.`;
}

async function smartClassifyDocument(buffer, mimeType, fileName, db, keychainConfig) {
  let text = '';
  try {
    if (mimeType === 'application/pdf') {
      text = await require('../../utils/pdf-text').extractPdfText(buffer);
    } else if (mimeType.includes('wordprocessingml') || fileName.endsWith('.docx')) {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer: buffer });
      text = result.value;
    } else {
      // Try treating as raw text
      text = Buffer.from(buffer).toString('utf8');
    }
  } catch (e) {
    console.error('[ai-router] smartClassifyDocument parse error:', e);
    return { category: 'GENERAL', error: 'Parse failed: ' + e.message };
  }

  const snippet = text.substring(0, 1500); // Send first 1500 chars to AI
  const prompt = `You are an academic routing AI. Analyze the following document snippet.
Classify it STRICTLY as one of the following categories based on its primary content:
- 'SYLLABUS' if it contains course outlines, objectives, grading policies, textbooks, or course description.
- 'EXAM_QUESTIONS' if it contains a list of questions, quizzes, midterm/final exam papers, or assignments.
- 'SCHEDULE_PLAN' if it contains a chronological lesson plan, academic calendar, or weekly lecture schedule.
- 'GENERAL' if it does not clearly fit the above categories.

Output ONLY valid JSON in this exact format:
{ "category": "SYLLABUS|EXAM_QUESTIONS|SCHEDULE_PLAN|GENERAL", "reason": "brief reason" }

Document snippet:
---
${snippet}
---`;

  try {
    const apiKey = await require('./api-key').getApiKey(keychainConfig, _activeModel);
    const resp = await send(prompt, {}, {
      model: _activeModel,
      apiKey,
      systemPrompt: 'You are an intelligent document router. Output only valid JSON.',
      isJson: true,
      // Dropped spreadsheets, rosters and marks sheets never go to a cloud model
      localOnly: piiGuard.isSpreadsheet(mimeType, fileName) || piiGuard.looksLikeStudentTable(text),
    });
    const parsed = JSON.parse(resp.text);
    return { category: parsed.category || 'GENERAL', reason: parsed.reason, textSnippet: snippet };
  } catch (e) {
    console.error('[ai-router] smartClassifyDocument AI error:', e);
    if (isPolicyError(e)) return { category: 'GENERAL', error: e.message, code: e.code, textSnippet: snippet };
    return { category: 'GENERAL', error: 'AI classify failed: ' + e.message, textSnippet: snippet };
  }
}

module.exports = {
  keepsAutoRouting, send, classifyIntent, isPolicyError, setActiveModel, getActiveModel, setOpenRouterModel, getOpenRouterModel, setOllamaModel, getOllamaModel, isOllamaAvailable, setLocalEnabled, isLocalEnabled, resetOllamaCheck, smartClassifyDocument,
  setCloudModel, getCloudModel, CLOUD_MODEL_DEFAULTS, setOnlineCheck, CLOUD_PROBE_HOST };
