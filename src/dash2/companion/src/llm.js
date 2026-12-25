const DEBUG = false; // Set to false to disable debug logging
// LLM factory: OpenAI / Anthropic / Gemini behind one streaming interface.
// stream({ system, turns:[{role,text}], imageDataUrl, maxTokens, onToken }) -> Promise<fullText>

// The answer-source tracker (companion/src/ai-source.js), set once by the main
// process. Counts every call that goes to Gemini and decides which source answers.
let tracker = null;
function setSourceTracker(t) { tracker = t || null; }
function countGemini() { try { if (tracker) tracker.noteGemini(); } catch (_) { /* a counter never breaks an answer */ } }
function noteFailure(source, err) {
  try {
    if (!tracker || (err && err.name === 'AbortError')) return;
    const reason = require('./ai-source').classifyFailure(source, err);
    if (reason) tracker.markDown(source, reason);
  } catch (_) { /* ok */ }
}
function noteSuccess(source) { try { if (tracker) tracker.markUp(source); } catch (_) { /* ok */ } }

// DASH-SHIELD (2026-12-25): FacultyMind's student shield (src/main/dash2-shield.js), set once by the host.
// Every cloud provider object is wrapped where it is made (createLLMInner), so Gemini-for-screenshots in
// createLocalLLM is covered too; the local model never is (nothing leaves the PC). Unset (DASH's own
// tests), nothing changes.
let shield = null;
function setShield(s) { shield = s || null; }
function withShield(llm) {
  const sh = shield;
  if (!sh || !llm || typeof llm.complete !== 'function') return llm;
  const guarded = (fn) => async (params) => {
    const p = params || {};
    const turns = Array.isArray(p.turns) ? p.turns : [];
    const red = sh.text({ system: p.system, turns });   // throws (code student_shield) when the student list cannot be read
    // The screenshot rides on the last user turn: that turn's own words (window title, controls, the ask) decide.
    const last = turns[turns.length - 1];
    if (p.imageDataUrl && !sh.imageAllowed(last && last.text)) { const e = new Error(sh.IMAGE_LINE); e.code = 'student_shield'; throw e; }
    if (!red.size) return fn(params);   // nothing to redact: the call as it was, streaming untouched
    const tok = red.restoreStream(p.onToken), del = red.restoreStream(p.onDelta);
    const out = await fn({ ...p, system: red.system, turns: red.turns, onToken: tok.onDelta, onDelta: del.onDelta });
    tok.flush(); del.flush();
    return red.restore(out);
  };
  return { ...llm, shielded: true, stream: guarded(llm.stream.bind(llm)), complete: guarded(llm.complete.bind(llm)) };
}

function stripDataUrl(dataUrl) {
  const m = /^data:(.+?);base64,(.*)$/s.exec(dataUrl || '');
  return m ? { mime: m[1], b64: m[2] } : null;
}

// idleAfterTextMs: hosted sometimes sends the whole reply and then neither its
// finish chunk nor [DONE], and holds the connection open until 300 s (raw SSE
// probe 2026-11-15: 2 of 8 calls; 67 of 216 guide calls in the pointing
// measurement, every one with its text already complete). With this set, once
// text has arrived, that long without a new token ends the call with the text.
async function streamOpenAI({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken, baseURL, signal, idleAfterTextMs }) {
  if (idleAfterTextMs > 0) return streamUntilIdle({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken, baseURL, signal }, idleAfterTextMs);
  if (DEBUG) console.log('[DEBUG LLM] streamOpenAI called', { model, baseURL, hasImage: !!imageDataUrl, maxTokens });
  const OpenAI = require('openai');
  const client = new OpenAI({ apiKey, baseURL });
  const messages = [{ role: 'system', content: system }];
  turns.forEach((t, i) => {
    const last = i === turns.length - 1;
    if (last && imageDataUrl && t.role === 'user') {
      messages.push({ role: 'user', content: [
        { type: 'text', text: t.text },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ] });
    } else {
      messages.push({ role: t.role, content: t.text });
    }
  });
  if (DEBUG) console.log('[DEBUG LLM] streamOpenAI sending request to OpenAI SDK with messages count:', messages.length);
  try {
    // signal: a stop (Esc, "stop") closes the stream instead of letting the
    // reply run to completion (2026-10-31; the Anthropic and Gemini paths already did).
    const stream = await client.chat.completions.create({ model, messages, stream: true, max_tokens: maxTokens }, signal ? { signal } : undefined);
    let full = '';
    for await (const part of stream) {
      if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
      const d = part.choices && part.choices[0] && part.choices[0].delta && part.choices[0].delta.content;
      if (d) { full += d; onToken(d); }
    }
    if (DEBUG) console.log('[DEBUG LLM] streamOpenAI finished successfully, total length:', full.length);
    return full;
  } catch (err) {
    if (DEBUG) console.error('[DEBUG LLM] streamOpenAI error:', err);
    throw err;
  }
}

// A reply that has reached the end of a sentence, a tag or a line. One that goes
// quiet mid-word or mid-sentence ("Click ") gets one more idle window before it
// is taken as it is, so a slow chunk is never cut short at the first pause.
const LOOKS_FINISHED = /[.!?\])"'`*:;’”…]\s*$|\n\s*$/;
function streamUntilIdle(args, idleMs) {
  const inner = new AbortController();
  const outer = args.signal;
  let full = '', timer = null, idled = false, waitedOnce = false;
  const onAbort = () => inner.abort();
  if (outer) { if (outer.aborted) inner.abort(); else outer.addEventListener('abort', onAbort, { once: true }); }
  const quiet = () => {
    if (!waitedOnce && !LOOKS_FINISHED.test(full)) { waitedOnce = true; timer = setTimeout(quiet, idleMs); if (timer.unref) timer.unref(); return; }
    idled = true; inner.abort();
  };
  const arm = () => { clearTimeout(timer); timer = setTimeout(quiet, idleMs); if (timer.unref) timer.unref(); };
  const onToken = (d) => { full += d; arm(); if (args.onToken) args.onToken(d); };
  const done = () => { clearTimeout(timer); if (outer) outer.removeEventListener('abort', onAbort); };
  return streamOpenAI({ ...args, signal: inner.signal, onToken }).then(
    (text) => { done(); if (outer && outer.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } return idled ? full : text; },
    (err) => { done(); if (idled && !(outer && outer.aborted) && full) return full; throw err; });
}

// effort: 'low' | 'medium' | 'high' | ... (output_config.effort). Current Claude
// models think by default and the thinking counts against max_tokens, so a
// small budget can come back with no text at all: the floor below is for that.
async function streamAnthropic({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken = () => {}, effort, signal, onUsage, assignment }) {
  if (DEBUG) console.log('[DEBUG LLM] streamAnthropic called', { model, hasImage: !!imageDataUrl, maxTokens });
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey, ...(assignment ? { maxRetries: 0, timeout: 60000 } : {}) });
  const messages = turns.map((t, i) => {
    const last = i === turns.length - 1;
    if (last && imageDataUrl && t.role === 'user') {
      const img = stripDataUrl(imageDataUrl);
      const content = [];
      if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.b64 } });
      content.push({ type: 'text', text: t.text });
      return { role: 'user', content };
    }
    return { role: t.role, content: t.text };
  });
  if (DEBUG) console.log('[DEBUG LLM] streamAnthropic sending request to Anthropic SDK with messages count:', messages.length);
  try {
    // The system prompt is marked for the prompt cache: it is the same on every
    // guide step and every walkthrough problem, so only the screenshot and the
    // question are read fresh. Keep anything that changes per turn out of it.
    const cachedSystem = system ? [{ type: 'text', text: String(system), cache_control: { type: 'ephemeral' } }] : undefined;
    const request = { model, max_tokens: assignment ? Number(maxTokens) || 4096 : Math.max(Number(maxTokens) || 0, 4096), system: cachedSystem, messages, stream: true };
    if (effort && !/haiku/i.test(model)) request.output_config = { effort: String(effort) };
    const stream = await client.messages.create(request, { signal });
    let full = '';
    let usage = {}, stopReason = '';
    for await (const ev of stream) {
      if (ev.type === 'message_start') usage = { ...usage, ...ev.message.usage };
      if (ev.type === 'message_delta') { usage = { ...usage, ...ev.usage }; stopReason = ev.delta?.stop_reason || stopReason; }
      if (ev.type === 'message_delta' && onUsage && usage.input_tokens != null && usage.output_tokens != null) onUsage(usage);
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { full += ev.delta.text; onToken(ev.delta.text); }
    }
    if (assignment && stopReason && stopReason !== 'end_turn') throw new Error('incomplete model reply: ' + stopReason);
    if (DEBUG) console.log('[DEBUG LLM] streamAnthropic finished successfully, total length:', full.length);
    return full;
  } catch (err) {
    if (DEBUG) console.error('[DEBUG LLM] streamAnthropic error:', err);
    throw err;
  }
}

// Same contract as streamAnthropic: signal aborts the losing lane, json asks
// for a JSON object, onUsage settles the spend ledger, assignment refuses a
// truncated reply. Until 2026-09-30 all four were dropped on the floor here,
// so a Gemini-key assignment run could neither cancel nor settle.
async function streamGemini({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken, signal, json, onUsage, assignment }) {
  if (DEBUG) console.log('[DEBUG LLM] streamGemini called', { model, hasImage: !!imageDataUrl, maxTokens });
  countGemini();
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const contents = turns.map((t, i) => {
    const last = i === turns.length - 1;
    const parts = [{ text: t.text }];
    if (last && imageDataUrl && t.role === 'user') {
      const img = stripDataUrl(imageDataUrl);
      if (img) parts.push({ inlineData: { mimeType: img.mime, data: img.b64 } });
    }
    return { role: t.role === 'assistant' ? 'model' : 'user', parts };
  });
  if (DEBUG) console.log('[DEBUG LLM] streamGemini sending request to Google SDK with contents count:', contents.length);
  try {
    const config = { systemInstruction: system };
    if (signal) config.abortSignal = signal;
    if (maxTokens) config.maxOutputTokens = Math.max(Number(maxTokens) || 0, 1024);
    if (json) config.responseMimeType = 'application/json';
    // Flash thinks by default and the thinking is paid in silence before the
    // first token (completeGemini already turns it off, 2026-09-15). The chat
    // panel and other stream callers get the same rule; an assignment lane
    // keeps thinking, that is what it is for.
    if (!assignment && /flash/i.test(String(model))) config.thinkingConfig = { thinkingBudget: 0 };
    const stream = await ai.models.generateContentStream({ model, contents, config });
    let full = '';
    let lastFinishReason = 'UNKNOWN';
    let usage = null;
    for await (const chunk of stream) {
      if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
      const t = chunk && chunk.text;
      if (t) { full += t; onToken(t); }
      if (chunk && chunk.candidates && chunk.candidates[0] && chunk.candidates[0].finishReason) {
        lastFinishReason = chunk.candidates[0].finishReason;
      }
      const u = chunk && chunk.usageMetadata;
      if (u && Number.isFinite(u.promptTokenCount) && Number.isFinite(u.candidatesTokenCount)) usage = { input_tokens: u.promptTokenCount, output_tokens: u.candidatesTokenCount };
    }
    if (usage && onUsage) onUsage(usage);
    if (assignment && lastFinishReason && !/^(STOP|UNKNOWN)$/.test(lastFinishReason)) throw new Error('incomplete model reply: ' + lastFinishReason);
    if (DEBUG) console.log('[DEBUG LLM] streamGemini finished successfully, total length:', full.length, 'finishReason:', lastFinishReason);
    return full;
  } catch (err) {
    if (DEBUG) console.error('[DEBUG LLM] streamGemini error:', err);
    throw err;
  }
}

// One non-streaming answer. json:true asks the provider for a JSON object
// where the SDK supports it (Gemini); elsewhere the prompt carries the
// contract and the caller parses tolerantly. Used for pointing, where a
// small, fast, structured reply matters more than tokens on screen.
async function completeGemini({ apiKey, model, system, turns, imageDataUrl, maxTokens, json, onDelta, signal }) {
  countGemini();
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const contents = turns.map((t, i) => {
    const last = i === turns.length - 1;
    const parts = [{ text: t.text }];
    if (last && imageDataUrl && t.role === 'user') {
      const img = stripDataUrl(imageDataUrl);
      if (img) parts.push({ inlineData: { mimeType: img.mime, data: img.b64 } });
    }
    return { role: t.role === 'assistant' ? 'model' : 'user', parts };
  });
  // Gemini 3.x Flash thinks by default and the thinking counts against
  // maxOutputTokens: a 400-token budget came back as an EMPTY reply on every
  // guide step (2026-09-15). Thinking off for Flash, and a floor on the budget.
  const config = { systemInstruction: system, maxOutputTokens: Math.max(Number(maxTokens) || 0, 1024), temperature: 0.2 };
  if (/flash/i.test(String(model))) config.thinkingConfig = { thinkingBudget: 0 };
  if (json) config.responseMimeType = 'application/json';
  if (signal) config.abortSignal = signal;
  // A caller that can use text as it arrives (the guide speaks sentences
  // while the tags are still being written) gets the stream; the same config.
  if (typeof onDelta === 'function' && !json) {
    const stream = await ai.models.generateContentStream({ model, contents, config });
    let full = '';
    for await (const chunk of stream) {
      if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
      const t = chunk && chunk.text;
      if (t) { full += t; onDelta(t); }
    }
    return full;
  }
  const res = await ai.models.generateContent({ model, contents, config });
  return (res && typeof res.text === 'string') ? res.text : (res && res.text) || '';
}

// Gemini answers 503 "This model is currently experiencing high demand" in bursts, and its SDK does
// not try again by itself (the OpenAI and Anthropic SDKs do). On 2026-11-21 seven first-day users
// sent that error from their first few asks. One quiet second try, and only when it is safe: nothing
// has been said or shown yet, nobody pressed stop, and it is not an assignment lane (those settle
// their own failures). A second failure is thrown as it is, so the person still gets the plain line.
const BUSY_RETRY_MS = 700;
function isBusy(err) {
  if (!err) return false;
  const status = Number(err.status || err.code);
  if (status === 502 || status === 503 || status === 504 || status === 529) return true;
  return /\b50[234]\b|\b529\b|UNAVAILABLE|overloaded|high demand/i.test(String(err.message || err));
}
function withBusyRetry(fn, waitMs = BUSY_RETRY_MS) {
  return async (args) => {
    let said = false;
    const heard = (cb) => (typeof cb === 'function' ? (t) => { said = true; return cb(t); } : cb);
    const a = { ...args, onToken: heard(args.onToken), onDelta: heard(args.onDelta) };
    const stopped = () => !!(args.signal && args.signal.aborted);
    try { return await fn(a); } catch (err) {
      if (said || stopped() || args.assignment || !isBusy(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (stopped()) throw err;
      return fn(a);
    }
  };
}
const geminiStream = withBusyRetry(streamGemini);
const geminiComplete = withBusyRetry(completeGemini);

// hosted API (companion/src/hosted): only in a build with the hosted switch on, and only when the
// person picked "Connect your plan". Same OpenAI-compatible path as above, tier names only.
// FacultyMind (DASH2-1): companion/src/hosted is not shipped, so there is never a hosted provider.
const hosted = null;
// Normal hosted streams send their tokens within milliseconds of each other
// (about 35 chunks in 0.5 s); 2.5 s of silence after text is a stall, not a pause.
const HOSTED_IDLE_AFTER_TEXT_MS = 2500;
function hostedLLM() {
  const p = hosted.provider();
  const tierOf = (s) => (s && s.smart ? 'smart' : 'fast');
  return (settings) => {
    const model = hosted.model(tierOf(settings));
    const run = (args) => streamOpenAI({ ...args, apiKey: p.apiKey, baseURL: p.baseURL, idleAfterTextMs: HOSTED_IDLE_AFTER_TEXT_MS, imageDataUrl: args.imageDataUrl ? hosted.prepareImage(args.imageDataUrl) : args.imageDataUrl });
    return {
      provider: 'hosted', model, apiKey: p.apiKey, ready: true,
      stream: (params) => run({ maxTokens: 4096, ...params, model }),
      complete: (params) => run({ maxTokens: params.maxTokens || 512, ...params, model: hosted.model(tierOf(settings), params.model), onToken: params.onToken || params.onDelta || (() => {}) }),
    };
  };
}

const LOCAL_MODEL_DEFAULT = 'qwen3-vl:4b-instruct';
// DASH-W6: inside FacultyMind the host says which local models to use when DASH has none of its own
// (FacultyMind's text model, plus any vision model Ollama has), and what to say when a screenshot
// has no vision model to go to. Unset (DASH's own tests), the old default stays.
const offline = require('./offline-fallback');
let localModels = null;   // () => { text, vision }
let onNoVision = null;    // () => the line to show (and the ask-once offer)
let ensureLocal = null;   // () => Promise: start Ollama now, only because an ask needs it (B5)
function setLocalModels(fn, noVision, ensure) { localModels = typeof fn === 'function' ? fn : null; onNoVision = typeof noVision === 'function' ? noVision : null; ensureLocal = typeof ensure === 'function' ? ensure : null; }
function currentLocalModels(settings) {
  let m = {}; try { m = (localModels && localModels()) || {}; } catch (_) { m = {}; }
  const text = settings.localModel || m.text || LOCAL_MODEL_DEFAULT;
  const vision = offline.isVisionModel(text) ? text : (m.vision || '');
  return { text, vision };
}
function noVisionError() {
  let line = offline.NO_VISION_LINE;
  try { if (onNoVision) line = onNoVision() || line; } catch (_) { /* the line still goes out */ }
  const e = new Error('no_vision: ' + line); e.code = 'no_vision'; e.line = line;
  return e;
}
// A local model through Ollama's own chat API, not its OpenAI-compatible one: only the native API
// takes think:false. Qwen3-VL thinks by default and the thinking is paid out of the token budget, so
// through the compatible endpoint a 200-token ask came back EMPTY (measured 2026-11-24); with
// think:false the same ask answered in 2.3 s. keep_alive holds the model in memory between asks.
async function streamOllama({ model, system, turns, imageDataUrl, maxTokens, onToken = () => {}, signal, json }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: String(system) });
  turns.forEach((t, i) => {
    const m = { role: t.role === 'assistant' ? 'assistant' : 'user', content: t.text };
    const img = i === turns.length - 1 && imageDataUrl && t.role === 'user' ? stripDataUrl(imageDataUrl) : null;
    if (img) m.images = [img.b64];
    messages.push(m);
  });
  const body = { model, messages, stream: true, think: false, keep_alive: '30m', options: { num_predict: Math.max(Number(maxTokens) || 0, 64) } };
  if (json) body.format = 'json';
  const res = await fetch(require('./local-model').HOST + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw new Error('local model error ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 200));
  let full = '', buf = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch (_) { continue; }
      if (j.error) throw new Error(String(j.error));
      const d = j.message && j.message.content;
      if (d) { full += d; onToken(d); }
    }
  }
  return full;
}
// The local model through Ollama. Also built directly by the host when Claude fails and local is
// the next source, whatever the saved choice (DASH-W6). Text goes to the text model; a screenshot
// goes to Gemini when usable, else to a local VISION model, and never to the text model: with no
// vision model the ask fails with the one plain line (noVisionError).
function createLocalLLM(settings) {
  const models = () => currentLocalModels(settings);
  const model = models().text;
  const run = async (args) => {
    if (ensureLocal) { try { await ensureLocal(); } catch (_) { /* the ask reports Ollama's own error */ } }
    const m = models();
    if (args.imageDataUrl) {
      if (!m.vision) throw noVisionError();
      return streamOllama({ ...args, model: m.vision });
    }
    return streamOllama({ ...args, model: args.model || m.text });
  };
  const wrap = (fn) => async (p) => { try { const r = await fn(p); noteSuccess('local'); return r; } catch (e) { if (e && e.code !== 'no_vision') noteFailure('local', e); throw e; } };
  // A screenshot on a CPU-only PC took ~33 s (measured 2026-11-24), so an ask that carries one goes
  // to Gemini when it is ready and has asks left; text stays on this PC. If Gemini is out or fails,
  // the local vision model still answers (slowly) rather than the ask failing.
  const geminiForImage = () => {
    if (!tracker || !tracker.usable('gemini')) return null;
    const g = createLLMInner({ ...settings, provider: 'gemini' });
    return g.ready ? g : null;
  };
  const viaGemini = (name, p) => {
    const g = p && p.imageDataUrl ? geminiForImage() : null;
    if (!g) return null;
    return g[name](p).catch((e) => { noteFailure('gemini', e); if (p && p.signal && p.signal.aborted) throw e; return null; });
  };
  const localStream = wrap((p) => run({ maxTokens: 2048, ...p, onToken: p.onToken || (() => {}) }));
  const localComplete = wrap((p) => run({ maxTokens: p.maxTokens || 512, ...p, onToken: p.onToken || p.onDelta || (() => {}) }));
  return { provider: 'local', model, apiKey: 'ollama', ready: true,
    stream: async (p) => { const r = viaGemini('stream', p); const v = r ? await r : null; return v != null ? v : localStream(p); },
    complete: async (p) => { const r = viaGemini('complete', p); const v = r ? await r : null; return v != null ? v : localComplete(p); } };
}
// settings.forceProvider: a caller that must test one provider (the key check) skips the resolver.
function resolveSource(settings) {
  if (!tracker || settings.forceProvider || !tracker.choice) return null;
  const a = tracker.active();
  return a;
}
// DASH-IDENTITY: every model prompt DASH sends starts with who DASH is (src/identity.js), added here
// once for all providers. A call that wants strict JSON (json: true) is a classifier, not DASH talking.
function withDashIdentity(llm) {
  if (!llm || typeof llm.complete !== 'function') return llm;
  const { withIdentity } = require('./identity');
  const wrap = (fn) => (p) => fn(p && p.json !== true && !p.noIdentity ? { ...p, system: withIdentity(p.system) } : p);
  return { ...llm, stream: wrap(llm.stream.bind(llm)), complete: wrap(llm.complete.bind(llm)) };
}
function createLLM(settings) { return withDashIdentity(createLLMBase(settings)); }
function createLocalLLMWithIdentity(settings) { return withDashIdentity(createLocalLLM(settings)); }
function createLLMBase(settings) {
  const resolved = (!(process.env.DASH_COMPANION_CLAUDE_API === '1') && !(hosted && hosted.active())) ? resolveSource(settings) : null;
  if (resolved) {
    if (resolved.source === 'local') return createLocalLLM(settings);
    if (resolved.source === 'claude-code' || resolved.none) {
      // Not ready on purpose: callers fall to the desktop's Claude Code, or say nothing is set up.
      return { provider: resolved.none ? 'none' : 'claude-code', model: '', apiKey: '', ready: false, stream: async () => { throw new Error('no AI is set up'); }, complete: async () => { throw new Error('no AI is set up'); } };
    }
    if (resolved.source === 'gemini') settings = { ...settings, provider: 'gemini' };
  }
  const inner = createLLMInner(settings);
  if (inner.provider !== 'gemini' || !tracker) return inner;
  const guard = (fn) => async (p) => { try { return await fn(p); } catch (e) { noteFailure('gemini', e); throw e; } };
  return { ...inner, stream: guard(inner.stream.bind(inner)), complete: guard(inner.complete.bind(inner)) };
}
function createLLMInner(settings) {
  // DASH_COMPANION_CLAUDE_API=1 (launch-day1.ps1 -ClaudeApi): Claude through the
  // ANTHROPIC_API_KEY already in the environment, whatever the settings say.
  // Opt-in because it spends API credits; the key is never written to settings.
  const envClaude = process.env.DASH_COMPANION_CLAUDE_API === '1' && !!process.env.ANTHROPIC_API_KEY;
  if (!envClaude && hosted && hosted.active()) return withShield(hostedLLM()(settings));
  const provider = envClaude ? 'anthropic' : settings.provider;
  const keys = settings.apiKeys || {};
  const apiKey = envClaude ? process.env.ANTHROPIC_API_KEY : keys[provider];
  const tier = settings.smart ? 'smart' : 'fast';
  const model = envClaude ? (process.env.DASH_COMPANION_CLAUDE_MODEL || 'claude-sonnet-5') : (settings.models[provider] || {})[tier];

  // Set to 4096 (effectively unlimited for a single response) 
  // since some SDKs like Anthropic require a maxTokens value.
  const maxTokens = 4096;

  if (DEBUG) console.log('[DEBUG LLM] createLLM initialized:', { provider, model, isKeyPresent: !!apiKey, ready: !!apiKey && !!model });

  return withShield({
    provider, model, apiKey,
    ready: !!apiKey && !!model,
    async stream(params) {
      if (DEBUG) console.log('[DEBUG LLM] stream() invoked for provider:', provider);
      const args = { apiKey, model, maxTokens, ...params };
      if (provider === 'openai') return streamOpenAI(args);
      if (provider === 'nvidia') return streamOpenAI({ ...args, baseURL: 'https://integrate.api.nvidia.com/v1' });
      if (provider === 'anthropic') return streamAnthropic(args);
      if (provider === 'gemini') return geminiStream(args);
      throw new Error('unknown provider: ' + provider);
    },
    async complete(params) {
      // params.model: one call on another model of the same provider (a problem
      // walkthrough wants the smart tier). Unset leaves the configured one.
      // params.onDelta: streamed text for callers that can use it as it arrives.
      const args = { apiKey, maxTokens: params.maxTokens || 512, ...params, model: params.model || model, onToken: params.onToken || params.onDelta || (() => {}) };
      if (provider === 'gemini') return geminiComplete(args);
      // The other SDKs stream fine; collect and return.
      if (provider === 'openai') return streamOpenAI(args);
      if (provider === 'nvidia') return streamOpenAI({ ...args, baseURL: 'https://integrate.api.nvidia.com/v1' });
      if (provider === 'anthropic') return streamAnthropic(args);
      throw new Error('unknown provider: ' + provider);
    }
  });
}

// DASH-OFFLINE-FAST (2026-12-25): where DASH's Claude answers from. The host's online check (src/modules/ai/online.js)
// TCP-connects here before trying Claude; kept in this file, the one already cleared to name the cloud providers.
const CLAUDE_HOST = 'api.anthropic.com';

module.exports = { withDashIdentity, setSourceTracker, setLocalModels, setShield, withShield, CLAUDE_HOST, createLLM, createLocalLLM: createLocalLLMWithIdentity, streamOpenAI, HOSTED_IDLE_AFTER_TEXT_MS, LOOKS_FINISHED, withBusyRetry, isBusy, BUSY_RETRY_MS };
