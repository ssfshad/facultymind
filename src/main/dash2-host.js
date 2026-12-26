'use strict';
/**
 * dash2-host.js (DASH2-2) — starts DASH 2.0 (src/dash2) inside FacultyMind's main
 * process. Modelled on DASH's own src/main-companion.js, minus everything that
 * made it a separate product: no app.setName / setPath('userData') /
 * AppUserModelId, no crash handlers, no hosted sign-in gate, stats, feedback,
 * account, update channel, autostart, exam guard (Shad 2026-12-07: nothing
 * happens on a lockdown browser) or first-run Notepad hello.
 *
 *   - DASH's data lives in <FacultyMind userData>/dash2. A require hook gives
 *     every file under src/dash2 an `electron` whose app.getPath('userData')
 *     answers that folder, so FacultyMind's own userData (and its DB) is never
 *     touched and never moved.
 *   - The dashboard is FacultyMind's DASH tab (dash2-view.js webview); "open the
 *     dashboard" focuses FacultyMind's main window, never a second window.
 *   - main.js calls start() after ready-to-show (setImmediate + try/catch, so a
 *     DASH failure never breaks FacultyMind) and shutdown() from its run-once
 *     before-quit.
 */

const path = require('path');
const fs = require('fs');
const Module = require('module');

const DASH_DIR = path.join(__dirname, '..', 'dash2');
const DASH_PREFIX = DASH_DIR + path.sep;

let started = false, stopped = false;
let app = null, dash2View = null, log = (m) => console.log(m);
let companion = null, folders = null, api = null, store = null, ai = null, aiSource = null;
let dataRoot = '';
let localModelRef = null;   // DASH-W6: stops at quit the `ollama serve` this app started (by its PID only)
const timers = [];
// Step 5 seam: FacultyMind's command router for DASH's voice/typed asks (see setAppRouter).
let appRouter = null;

// ── userData for DASH: a require hook, only for files under src/dash2 ─────────
let shimmedElectron = null;
function electronFor(real) {
  if (shimmedElectron) return shimmedElectron;
  const realApp = real.app;
  const noop = () => {};
  const appProxy = new Proxy(realApp, {
    get(target, key) {
      if (key === 'getPath') return (name, ...rest) => (name === 'userData' ? dataRoot : target.getPath(name, ...rest));
      // DASH must never rename the app, move FacultyMind's profile or change its taskbar identity.
      if (key === 'setPath' || key === 'setName' || key === 'setAppUserModelId' || key === 'requestSingleInstanceLock') return noop;
      const v = Reflect.get(target, key, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const shim = {};
  for (const key of Object.getOwnPropertyNames(real)) {
    if (key === 'app') Object.defineProperty(shim, 'app', { enumerable: true, value: appProxy });
    else Object.defineProperty(shim, key, { enumerable: true, get: () => real[key] });
  }
  shimmedElectron = shim;
  return shim;
}
let hookInstalled = false;
function installElectronShim() {
  if (hookInstalled) return;
  hookInstalled = true;
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const out = origLoad.apply(this, arguments);
    if (request === 'electron' && parent && typeof parent.filename === 'string' && parent.filename.startsWith(DASH_PREFIX) && out && out.app) return electronFor(out);
    return out;
  };
}

function dash(rel) { return require(path.join(DASH_DIR, rel)); }

// ── pushes to the dashboard webview ──────────────────────────────────────────
function send(channel, value) {
  const wc = dash2View && dash2View.getHomeContents();
  if (wc) { try { wc.send(channel, value); } catch (_) { /* webview gone */ } }
}
function showView(view, extra) {
  dash2View.show(view);
  if (extra) setTimeout(() => send('home:view', Object.assign({ view }, extra)), 600);
  return dash2View.getWindow();
}
function parentWindow() { return dash2View.getWindow() || undefined; }

// ── which AI answers DASH (companion/src/ai-source.js), as in main-companion.js ──
// DASH-W6 (Shad, 2026-12-08): Claude first; when it is signed out, offline or failing, the local
// model answers. DASH's own Settings model when it has one, else FacultyMind's (Settings > Local
// Model, qwen2.5:3b by default). A screenshot only ever goes to a vision model (offline-fallback.js).
function appLocalModel() {
  try {
    const router = require('../modules/ai/model-router');
    return router.isLocalEnabled() ? String(router.getOllamaModel() || '') : '';
  } catch (_) { return ''; }
}
// The person's answer to "download a vision model?": a plain FacultyMind dialog, asked once.
async function askVisionInstall(localModel) {
  const { dialog } = require('electron');
  const lm = localModel;
  const model = lm.MODELS.find((m) => m.tag === dash('companion/src/offline-fallback').VISION_TAG);
  let st = { installed: true }; try { st = await lm.state(); } catch (_) { /* assume installed */ }
  const gb = ((model ? model.gb : 3.3) + (st.installed ? 0 : lm.OLLAMA_SETUP_GB)).toFixed(1);
  const w = dash2View && dash2View.getWindow();
  const opts = { type: 'question', title: 'DASH', buttons: ['Download', 'No, thanks'], defaultId: 0, cancelId: 1, noLink: true,
    message: 'Download a vision model for screen help?',
    detail: 'Claude is not available right now. DASH still answers commands and questions with FacultyMind\'s local model, but screen help (Guide and Answer) needs a model that can see your screen. Qwen3-VL 4B runs on this PC and needs about ' + gb + ' GB. DASH asks only once; you can add it later in DASH Settings.' };
  const r = (w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()) ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
  return r && r.response === 0;
}

// DASH-SHIELD (2026-12-25): FacultyMind's student guard on DASH's cloud calls (dash2-shield.js). DASH settings'
// studentShield (no UI; on unless set to false) can turn it off. guard: pii-guard unless a test hands its own.
function studentShield(guard) {
  // studentShield: true (the default) | 'strict' (a screenshot is held when ANY part of any student's name shows) | false.
  return require('./dash2-shield').createShield({ guard, enabled: () => store.getSettings().studentShield !== false, strict: () => store.getSettings().studentShield === 'strict', log: (m) => log('[dash2] ' + m) });
}
// DASH-OFFLINE-FAST (2026-12-25): the OS flag first, then a TCP connect to where Claude answers (online.js).
function onlineCheck() {
  const { createOnlineCheck, tcpProbe } = require('../modules/ai/online');
  const isOnline = () => { const { net } = require('electron'); return !(net && typeof net.isOnline === 'function') || net.isOnline(); };
  return createOnlineCheck({ isOnline, probe: tcpProbe({ host: dash('companion/src/llm').CLAUDE_HOST, port: 443 }) });
}

function createAiSources(opts = {}) {
  const { createLLM, createLocalLLM, setSourceTracker, setLocalModels, setShield } = dash('companion/src/llm');
  const aiSourceMod = dash('companion/src/ai-source');
  const localModel = opts.localModel || dash('companion/src/local-model');
  localModelRef = localModel;
  const offline = dash('companion/src/offline-fallback');
  const appModel = opts.appLocalModel || appLocalModel;
  aiSource = aiSourceMod.create({ file: path.join(dataRoot, 'companion', 'ai-source.json'), onChange: () => { try { send('home:ai', aiSource.status()); } catch (_) { /* ok */ } } });
  setSourceTracker(aiSource);
  // One shield for every DASH call that leaves the PC: Claude below (completeWithFallback), and the own-key
  // providers and Gemini in llm.js. Set once here, at start.
  const shield = opts.shield !== undefined ? opts.shield : studentShield();
  setShield(shield);
  const online = opts.online || onlineCheck();
  const { OFFLINE_LINE } = dash('companion/src/ask-error');
  const announce = () => { try { const line = aiSource.notice(); if (line && companion && companion.flash) companion.flash(line, 7000); } catch (_) { /* ok */ } };
  const flash = (line, ms) => { try { if (companion && companion.flash) companion.flash(line, ms || 7000); } catch (_) { /* overlay gone */ } };
  let localJob = null;
  let installed = [];   // what Ollama has, as of the last look
  const localModels = () => offline.pickLocalModels({ own: store.getSettings().localModel || '', app: appModel(), installed });

  async function refreshAiReady() {
    const s = store.getSettings();
    let claude = false;
    try { const st = await ai.status(); claude = (!!st.cli && !ai.signedOutResting()) || !!st.apiKey; } catch (_) { /* ok */ }
    let local = false;
    try {
      // B5 (QA 2026-12-08): never starts or warms Ollama. Stopped but installed with the model on
      // disk still counts as available; ensureLocal() starts it when an ask needs it.
      const want = s.localModel || appModel();
      const st = await localModel.state();
      if (st.running) { installed = st.models || []; local = offline.hasModel(installed, want); }
      else local = !!(st.installed && want && localModel.pulledOnDisk && localModel.pulledOnDisk(want));
    } catch (_) { /* ok */ }
    aiSource.setReady({ 'claude-code': claude, gemini: !!(s.apiKeys && s.apiKeys.gemini), local });
    announce();
  }

  // The DASH Settings download (home:ai:local:setup), also started by the vision offer. keepText:
  // the downloaded model sees screens only; text stays on the model it was on (8 GB laptops).
  async function setupLocal(tag, select, keepText) {
    const lm = localModel;
    const model = lm.MODELS.find((m) => m.tag === String(tag || ''));
    if (!model) throw new Error('Unknown model.');
    if (localJob) throw new Error('A download is already running.');
    const ctl = new AbortController();
    const job = { ctl, progress: { stage: 'starting', done: 0, total: 0 } };
    localJob = job;
    const report = (p) => { job.progress = p; send('home:ai-progress', p); };
    try {
      let st = await lm.state();
      if (!st.installed) await lm.install(path.join(dataRoot, 'companion', 'downloads'), report, ctl.signal);
      else if (!st.running) await lm.start();
      st = await lm.state();
      if (!st.models.includes(model.tag)) await lm.pull(model.tag, report, ctl.signal);
      report({ stage: 'warming', done: 0, total: 0 });
      if (!keepText) { await lm.warm(model.tag); store.setSettings({ localModel: model.tag }); }
      await refreshAiReady();
      if (select) aiSource.setChoice('local');
      report({ stage: 'done', done: 1, total: 1 });
      return { ok: true };
    } catch (e) {
      const msg = ctl.signal.aborted ? 'Download cancelled.' : String((e && e.message) || e);
      report({ stage: 'error', message: msg });
      return { ok: false, message: msg };
    } finally { localJob = null; }
  }

  const visionOffer = offline.createVisionOffer({
    file: path.join(dataRoot, 'companion', 'vision-offer.json'),
    ask: opts.askVision || (() => askVisionInstall(localModel)),
    install: opts.installVision || (async () => {
      flash('Downloading the vision model. DASH says when screen help is ready.', 6000);
      const r = await setupLocal(offline.VISION_TAG, false, true);
      flash(r.ok ? 'The vision model is ready. Screen help now works on this PC.' : 'The vision model did not download: ' + r.message, 8000);
      return r;
    }),
    log: (m) => log('[dash2] ' + m),
  });
  // On demand (B5): Ollama is started only when an ask is about to use the local model, and its
  // model list refreshed then (a vision model is found only once Ollama answers). No warm-up: the
  // ask loads the model it needs, so nothing sits in memory next to FacultyMind's model.
  let ensuring = null;
  function ensureLocal() {
    if (ensuring) return ensuring;
    ensuring = (async () => {
      let st = await localModel.state();
      if (!st.running && st.installed && !localJob) { await localModel.start(); st = await localModel.state(); }
      if (st.running) installed = st.models || installed;
      return st.running;
    })().catch(() => false).finally(() => { ensuring = null; });
    return ensuring;
  }
  setLocalModels(localModels, () => visionOffer.noVision(), ensureLocal);

  // A screen ask from solve names a screenshot file instead of carrying it.
  function fileDataUrl(file) {
    try { const b = fs.readFileSync(String(file)); return 'data:image/' + (/\.png$/i.test(String(file)) ? 'png' : 'jpeg') + ';base64,' + b.toString('base64'); } catch (_) { return ''; }
  }
  // onlyLocal: the answer must come from this PC (offline, or the student shield said so).
  async function viaOtherSource(p, o, onlyLocal) {
    const s = store.getSettings();
    const local = !!onlyLocal || aiSource.active().source === 'local';
    // Local is built directly: createLLM only resolves to it when it is the saved choice.
    const llm = local ? createLocalLLM(s) : createLLM(s);
    if (!llm.ready) return null;
    const image = (o && o.image) || (o && o.imagePath ? fileDataUrl(o.imagePath) : '');
    if (o && o.imagePath && !image) return null;
    if (local) await ensureLocal();
    try {
      const text = await llm.complete({ system: o && o.system, turns: [{ role: 'user', text: p }], imageDataUrl: image || undefined, maxTokens: (o && o.maxTokens) || 1024, onDelta: o && o.onDelta, signal: o && o.signal });
      return { text: String(text || ''), via: llm.provider, model: llm.model };
    } catch (e) {
      if (e && e.code === 'no_vision') return { error: 'no_vision', detail: e.line || offline.NO_VISION_LINE };
      return null;
    }
  }
  // DASH-SHIELD: an ask the shield keeps on this PC. A screenshot goes only to a local vision model, and
  // only when there is one: otherwise the person hears why (the shield's line), not the vision download offer.
  async function viaLocalOnly(p, o) {
    if (!aiSource.usable('local')) return null;
    if (o.image || o.imagePath) {
      await ensureLocal();
      const m = localModels();
      if (!(offline.isVisionModel(m.text) ? m.text : m.vision)) return null;
    }
    const r = await viaOtherSource(p, o, true);
    return r && !r.error ? r : null;
  }
  // DASH-OFFLINE-FAST: Claude was marked down because the network was gone. ai-source rests an 'unreachable'
  // source 2 min; this undoes the mark as soon as the network answers, so offline is remembered 8 s at most.
  let offlineMark = false;
  async function completeWithFallback(p, o) {
    o = o || {};
    if (offlineMark && await online()) { offlineMark = false; aiSource.markUp('claude-code'); announce(); }
    // Claude first: another source answers first only when it is the saved choice or Claude is
    // not usable now (signed out, no login, or marked down after a failure; it is retried later).
    const a = aiSource.active();
    if (a.source && a.source !== 'claude-code') { const r = await viaOtherSource(p, o); if (r) return r; }
    // DASH-OFFLINE-FAST: no network, so no 45 s wait for the Claude CLI to give up: only this PC can answer.
    if (!(await online())) {
      aiSource.markDown('claude-code', 'unreachable'); offlineMark = true; announce();
      const r = aiSource.usable('local') ? await viaOtherSource(p, o, true) : null;
      return r || { error: 'offline', detail: OFFLINE_LINE };
    }
    // DASH-SHIELD: what goes to Claude (login or key) carries placeholders, mapped back here, streamed
    // pieces included. A screenshot of student records goes to no cloud model. Can't check: nothing goes.
    let red = null;
    if (shield) {
      try { red = shield.text({ system: o.system, prompt: p }); }
      catch (_) { return (await viaLocalOnly(p, o)) || { error: shield.CODE, detail: shield.UNCHECKED_LINE }; }
      if ((o.image || o.imagePath) && !shield.imageAllowed(p)) return (await viaLocalOnly(p, o)) || { error: shield.CODE, detail: shield.IMAGE_LINE };
    }
    const piece = red && red.size ? red.restoreStream(o.onDelta) : null;
    let r = await ai.complete(piece ? red.prompt : p, piece ? { ...o, system: red.system, onDelta: piece.onDelta } : o);
    if (piece && r && !r.error) { piece.flush(); r = { ...r, text: red.restore(r.text) }; }
    if (r && r.error) {
      const reason = r.error === 'no_ai' ? 'signedout' : aiSourceMod.classifyFailure('claude-code', r);
      if (reason) aiSource.markDown('claude-code', reason);
      announce();
      const b = aiSource.active();
      if (b.source && b.source !== 'claude-code') { const alt = await viaOtherSource(p, o); if (alt) return alt; }
    } else if (r && !r.error) aiSource.markUp('claude-code');
    return r;
  }
  // DASH-SHIELD: a warm Claude spare is matched by its system prompt, so it is started with the system prompt
  // as the ask will send it (redacted first, so the same). Null when the student list can't be read: the ask
  // will not go to Claude, so nothing is warmed.
  function warmOptions(o) {
    if (!shield || !o || typeof o.system !== 'string') return o;
    try { return { ...o, system: shield.text({ system: o.system }).system }; } catch (_) { return null; }
  }
  // DASH-TOOLS (2026-12-25): what DASH's file and web actions ask of FacultyMind.
  // read_file: a file that holds student records (a roster, a marks sheet, a class list) is not read out at
  // all. When that cannot be checked this throws, and the action refuses the file: fail closed. With the
  // shield switched off nothing is held back.
  function holdsStudentRecords(text) { return shield ? shield.holdsRecords(text) : false; }
  // web_answer: one Claude Code run that has only the two web tools (src/dash2/src/ai.js research). A question
  // that names a student is not sent; with no network there is nothing to ask.
  async function research(question, o) {
    if (shield && !shield.webQuestionAllowed(question)) return { error: shield.CODE, detail: shield.WEB_LINE };
    if (!(await online())) return { error: 'offline', detail: OFFLINE_LINE };
    if (!ai || typeof ai.research !== 'function') return { error: 'no_web', detail: 'Web answers need Claude (my login).' };
    return ai.research(question, o);
  }
  if (!opts.noTimers) {
    timers.push(setTimeout(() => refreshAiReady().catch(() => {}), 3000));
    timers.push(setInterval(() => refreshAiReady().catch(() => {}), 60 * 1000));
    for (const t of timers) if (t.unref) t.unref();
  }
  return { refreshAiReady, completeWithFallback, warmOptions, holdsStudentRecords, research, localModel, createLLM, setupLocal, localModels, visionOffer, ensureLocal, getJob: () => localJob, setJob: (j) => { localJob = j; } };
}

// ── settings the dashboard may change (main-companion.js settingsPatch, minus stats/hosted/sync) ──
function publicSettings() {
  const s = store.getSettings();
  const { apiKeys, ...rest } = s;
  return { ...rest, keys: Object.fromEntries(Object.entries(apiKeys || {}).map(([k, v]) => [k, !!v])), openMic: s.openMic ?? (process.env.DASH_REFLEX_OPENMIC === '1') };
}
function settingsPatch(patch) {
  const { screen } = require('electron');
  const { normalizeFeeds } = dash('companion/src/reflex/focus-guard');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid settings.');
  const clean = {};
  for (const key of ['openMic', 'persistTranscripts', 'saveAudio', 'speakReplies', 'smart', 'proactive', 'hideFromCapture', 'sounds', 'focusGuard', 'tasks', 'hands', 'knotIsland', 'autoOpus', 'learning']) if (typeof patch[key] === 'boolean') clean[key] = patch[key];
  if (typeof patch.aiModel === 'string' && (patch.aiModel === 'auto' || dash('src/model-policy').known(patch.aiModel))) clean.aiModel = patch.aiModel;
  if (Array.isArray(patch.focusGuardFeeds) || typeof patch.focusGuardFeeds === 'string') clean.focusGuardFeeds = normalizeFeeds(patch.focusGuardFeeds);
  if (patch.voice === 'system' || patch.voice === 'fable') clean.voice = patch.voice;
  for (const key of ['micDeviceId', 'micDeviceLabel']) if (typeof patch[key] === 'string' && patch[key].length <= 512) clean[key] = patch[key];
  if (patch.speechModel === 'whisper' || patch.speechModel === 'parakeet') clean.speechModel = patch.speechModel;
  if (patch.apiKeys && typeof patch.apiKeys === 'object') {
    clean.apiKeys = {};
    for (const key of ['fastroute', 'gemini', 'anthropic', 'openai', 'nvidia']) if (typeof patch.apiKeys[key] === 'string' && patch.apiKeys[key].length <= 4096) clean.apiKeys[key] = patch.apiKeys[key].trim();
    const current = store.getSettings().apiKeys || {};
    if (clean.apiKeys.gemini) clean.provider = 'gemini';
    else if (clean.apiKeys.anthropic && !current.gemini) clean.provider = 'anthropic';
    else if (clean.apiKeys.gemini === '' && (clean.apiKeys.anthropic || current.anthropic) && store.getSettings().provider === 'gemini') clean.provider = 'anthropic';
  }
  if (Number.isFinite(patch.audioRetentionDays)) clean.audioRetentionDays = Math.max(1, Math.min(365, Math.round(patch.audioRetentionDays)));
  if (['tl', 'tr', 'bl', 'br'].includes(patch.knotCorner)) clean.knotCorner = patch.knotCorner;
  if (patch.knotDisplayId === null || screen.getAllDisplays().some(d => d.id === patch.knotDisplayId)) clean.knotDisplayId = patch.knotDisplayId;
  companion.setSettings(clean);
  if (clean.apiKeys && Object.prototype.hasOwnProperty.call(clean.apiKeys, 'anthropic')) {
    try { if (clean.apiKeys.anthropic) ai.setApiKey(clean.apiKeys.anthropic); else ai.clearApiKey(); } catch (e) { log('[dash2] anthropic key mirror failed: ' + e.message); }
  }
  return publicSettings();
}
async function testKeys(which) {
  const s = store.getSettings();
  const keys = Object.values(s.apiKeys || {});
  const fastroute = dash('companion/src/reflex/fastroute');
  const getStarted = dash('companion/src/get-started');
  const { createLLM } = dash('companion/src/llm');
  const timed = async (fn) => { const t0 = Date.now(); try { const r = await fn(); return { ok: r === true || (r && r.ok !== false && !r.error), ms: Date.now() - t0, error: r && r.error ? String(r.error) : '' }; } catch (e) { return { ok: false, ms: Date.now() - t0, error: String((e && e.message) || e) }; } };
  const scrub = (t) => { let out = String(t || '').slice(0, 400); for (const k of keys) if (k && k.length > 6) out = out.split(k).join('[key]'); return out; };
  const ping = provider => async () => {
    const llm = createLLM({ ...s, provider, smart: false, forceProvider: true });
    if (!llm.ready) return { error: 'no key' };
    await llm.complete({ system: 'Reply with exactly the word OK.', turns: [{ role: 'user', text: 'ping' }], maxTokens: 8 });
    return { ok: true };
  };
  const none = (error) => ({ ok: false, ms: 0, error });
  const tests = {
    fastroute: () => fastroute.ready() ? timed(() => fastroute.systemOne({ state: { ping: 'ping' }, questions: { ok: fastroute.noul('Is the state a ping?') }, timeoutMs: 4000, retries: 0 })) : none('no key'),
    gemini: () => s.apiKeys.gemini ? timed(ping('gemini')) : none('no key'),
    nvidia: () => s.apiKeys.nvidia ? timed(ping('nvidia')) : none('no key'),
    anthropic: () => s.apiKeys.anthropic ? timed(ping('anthropic')) : none('no key'),
    cli: async () => (await ai.status()).cli ? timed(() => ai.testConnection()) : none('not installed'),
  };
  const out = {};
  for (const k of (tests[which] ? [which] : Object.keys(tests))) { out[k] = await tests[k](); out[k].error = scrub(out[k].error); if (!out[k].ok && out[k].error) out[k].message = getStarted.plainKeyError(k, out[k].error); }
  return out;
}

// ── home:* IPC, trusted only from the DASH tab's webview ─────────────────────
function registerHomeIpc(sources) {
  const { ipcMain, dialog, shell, screen, clipboard, nativeImage } = require('electron');
  const { inside } = dash('companion/home/folders');
  const routines = dash('companion/src/reflex/routines');
  const { INTENTS } = dash('companion/src/reflex/router');
  const solveBudget = dash('companion/src/guide/solve-budget');
  const routinesFile = path.join(dataRoot, 'reflex-routines.json');
  const notesFile = path.join(dataRoot, 'companion', 'notes.md');
  const notes = () => { try { return fs.readFileSync(notesFile, 'utf8').split(/\r?\n/).filter(Boolean); } catch (_) { return []; } };
  const ALLOWED_EXTERNAL = new Set(['https://aistudio.google.com/apikey', 'https://console.anthropic.com', 'https://platform.openai.com/api-keys']);
  const pick = (opts) => dialog.showOpenDialog(parentWindow(), opts);
  function handle(channel, fn) {
    ipcMain.handle(channel, (event, ...args) => {
      const wc = dash2View.getHomeContents();
      if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || !dash2View.isHomeSrc(event.senderFrame.url)) throw new Error('Untrusted home caller.');
      return fn(...args);
    });
  }
  handle('home:status', async () => ({ ...companion.status(), ai: await ai.status(), llmReady: sources.createLLM(store.getSettings()).ready, hosted: { on: false }, version: app.getVersion(),
    hotkeys: { ptt: companion.status().ptt.accelerator, assist: store.getSettings().shortcuts.assist, select: 'Ctrl+Shift+T', toggle: 'Ctrl+Shift+Space', panic: 'Ctrl+Shift+X' },
    displays: screen.getAllDisplays().map(d => ({ id: d.id, label: d.label || d.size.width + ' × ' + d.size.height })),
    contentProtection: companion.status().captureHidden !== false, captureForcedOff: Boolean(process.env.DASH_NO_PROTECT),
    usage: companion.usage ? companion.usage(1) : null, spend: companion.spend ? companion.spend() : null, learned: companion.learned ? companion.learned() : null,
    voice: companion.voiceStatus ? companion.voiceStatus() : null, speech: companion.speechStatus ? companion.speechStatus() : null,
    assignmentSpend: solveBudget.summary(path.join(dataRoot, 'companion', 'assignment-budget.json')) }));
  handle('home:settings:get', publicSettings);
  handle('home:settings:set', settingsPatch);
  handle('home:ai:status', async () => { await sources.refreshAiReady(); const j = sources.getJob(); return { ...aiSource.status(), localModel: store.getSettings().localModel || '', job: j ? j.progress : null }; });
  handle('home:ai:choose', async (source) => { if (!aiSource.setChoice(String(source || ''))) throw new Error('Unknown source.'); await sources.refreshAiReady(); return aiSource.status(); });
  handle('home:ai:gemini-limit', (n) => { aiSource.setGeminiLimit(n); return aiSource.status(); });
  handle('home:ai:plan', async () => {
    const lm = sources.localModel;
    const hw = await lm.detectHardware(); const st = await lm.state(); const s = store.getSettings();
    return { hw, ollama: st, rec: lm.recommend(hw, { installed: st.installed, have: st.models }), models: lm.MODELS, runtimeGb: lm.OLLAMA_SETUP_GB, claude: !!(await ai.status()).cli, geminiKey: !!(s.apiKeys && s.apiKeys.gemini), localModel: s.localModel || '', aiStudioUrl: dash('companion/src/get-started').AI_STUDIO_URL };
  });
  handle('home:ai:local:setup', (tag, select) => sources.setupLocal(tag, select, false));
  handle('home:ai:local:cancel', () => { const j = sources.getJob(); if (j) j.ctl.abort(); return { ok: true }; });
  handle('home:learned:forget', (kind, id) => (companion.learnedForget ? companion.learnedForget(kind, id) : null));
  handle('home:learned:clear', (kind) => (companion.learnedClear ? companion.learnedClear(kind) : null));
  handle('home:learned:export', () => (companion.learnedExport ? companion.learnedExport() : null));
  handle('home:learned:set', (on) => (companion.learnedSet ? companion.learnedSet(on) : null));
  handle('home:calibrate', () => (companion.calibrate ? companion.calibrate() : false));
  handle('home:share-card', (dataUrl) => {
    const url = String(dataUrl || '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 12e6) return { ok: false };
    const img = nativeImage.createFromDataURL(url);
    if (img.isEmpty()) return { ok: false };
    clipboard.writeImage(img);
    let file = '';
    try { const dir = path.join(app.getPath('pictures'), 'DASH'); fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, 'my-week-' + new Date().toISOString().slice(0, 10) + '.png'); fs.writeFileSync(file, img.toPNG()); } catch (_) { file = ''; }
    return { ok: true, file };
  });
  handle('home:my-dash', () => companion.myDash());
  handle('home:keys:test', (which) => testKeys(String(which || '')));
  handle('home:tasks:list', () => companion.tasksHome());
  handle('home:task:action', (p) => companion.taskAction(p));
  handle('home:project:continue', (id) => companion.projectContinue(id));
  handle('home:knot:word', () => companion.knotWord());
  handle('home:tour:state', () => companion.tourState());
  handle('home:tour:start', () => { companion.startTour('home'); return companion.tourState(); });
  handle('home:tour:skip', () => { api.setPreference('tour_done', true); return companion.tourState(); });
  handle('home:sessions', () => api.listCompanionSessions());
  handle('home:messages', (id) => api.listCompanionMessages(Number(id)));
  handle('home:search', (q) => api.searchCompanionMessages(String(q || '').trim().slice(0, 500)));
  handle('home:session:export', async (id) => {
    const session = api.listCompanionSessions().find(s => s.id === Number(id));
    if (!session) throw new Error('Session not found.');
    const picked = await pick({ properties: ['openDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
    const root = fs.realpathSync(picked.filePaths[0]);
    const file = path.resolve(root, 'dash-session-' + session.id + '-' + Date.now() + '.md');
    if (!inside(root, file) || path.dirname(file) !== root) throw new Error('Export is outside the chosen folder.');
    const text = '# ' + (session.title || 'DASH session') + '\n\n' + session.started_at + '\n\n' + api.listCompanionMessages(session.id).map(m => '**' + m.channel + '** (' + m.ts + ')\n\n' + m.text).join('\n\n');
    fs.writeFileSync(file, text + '\n', { encoding: 'utf8', flag: 'wx' });
    return { ok: true, path: file };
  });
  handle('home:keeps:list', () => companion.keeps());
  handle('home:keeps:forget', (key) => { companion.forgetKeep(String(key)); return companion.keeps(); });
  handle('home:tasks:delete', () => companion.deleteTaskData());
  handle('home:memory:panel', () => companion.memoryPanel());
  handle('home:memory:add', (key, value) => { companion.memoryAdd(String(key || 'note').slice(0, 40), String(value || '').slice(0, 500)); return companion.memoryPanel(); });
  handle('home:memory:remove', (id) => { companion.memoryRemove(String(id || '')); return companion.memoryPanel(); });
  handle('home:memory:import', (source, text) => { if (!['chatgpt', 'claude', 'gemini', 'ai'].includes(source)) throw new Error('Unknown source.'); companion.memoryImport(source, String(text || '').slice(0, 40000)); return companion.memoryPanel(); });
  handle('home:memory:forget-source', (source) => { companion.memoryForgetSource(String(source || '')); return companion.memoryPanel(); });
  handle('home:memory:prompt', () => companion.memoryPrompt());
  handle('home:recall:panel', () => companion.recallPanel());
  handle('home:recall:vault', async () => { const p = await pick({ title: 'Choose your notes folder', properties: ['openDirectory'] }); return p.canceled || !p.filePaths[0] ? { canceled: true } : companion.recallSetVault(fs.realpathSync(p.filePaths[0])); });
  handle('home:recall:vault-clear', () => companion.recallSetVault(''));
  handle('home:recall:import-folder', () => companion.recallImportFolder());
  handle('home:recall:import-file', async () => { const p = await pick({ title: 'Import an export (ChatGPT, Claude, Google Takeout, Apple Notes)', properties: ['openFile'], filters: [{ name: 'Export', extensions: ['zip', 'json', 'md'] }] }); return p.canceled || !p.filePaths[0] ? { canceled: true } : companion.recallImportFile(p.filePaths[0]); });
  handle('home:recall:topics', () => companion.recallTopics());
  handle('home:recall:watch', (on) => companion.recallSetWatch({ watchImports: Boolean(on) }));
  handle('home:recall:watch-folder', async (clear) => { if (clear) return companion.recallSetWatch({ watchFolder: '' }); const p = await pick({ title: 'Also watch this folder for exports', properties: ['openDirectory'] }); return p.canceled || !p.filePaths[0] ? { canceled: true } : companion.recallSetWatch({ watchFolder: fs.realpathSync(p.filePaths[0]) }); });
  handle('home:recall:forget', () => companion.recallForgetChats());
  handle('home:voice:status', () => companion.voiceStatus());
  handle('home:voice:install', (name) => companion.voiceInstall(String(name || 'fable')));
  handle('home:speech:status', () => companion.speechStatus());
  handle('home:speech:install', () => companion.speechInstall());
  handle('home:activity', () => companion.activity());
  handle('home:reminders:list', () => companion.reminders());
  handle('home:reminders:remove', (id) => companion.reminderRemove(String(id || '')));
  handle('home:routines:list', () => routines.load(routinesFile));
  handle('home:routines:delete', (savedAt) => {
    const rows = routines.load(routinesFile).filter(r => r.savedAt !== savedAt);
    fs.writeFileSync(routinesFile + '.tmp', JSON.stringify({ routines: rows }, null, 2));
    fs.renameSync(routinesFile + '.tmp', routinesFile); return rows;
  });
  handle('home:notes:list', notes);
  handle('home:folders:list', () => folders.list().map(f => ({ ...f, topFiles: folders.files(f.id) })));
  handle('home:folders:add', async () => { const p = await pick({ properties: ['openDirectory'] }); return p.canceled || !p.filePaths[0] ? { canceled: true } : folders.add(p.filePaths[0]); });
  handle('home:folders:remove', (id) => folders.remove(String(id)));
  handle('home:folders:toggle', (id, enabled) => folders.toggle(String(id), enabled));
  handle('home:folders:reindex', (id) => folders.reindex(String(id)));
  handle('home:intents', () => INTENTS);
  handle('home:ptt:set', (value) => companion.setPttShortcut(value));
  handle('home:open-external', (url) => { if (!ALLOWED_EXTERNAL.has(url)) throw new Error('Link is not allowed.'); return shell.openExternal(url); });
  handle('home:map:get', () => { const p = api.getPreferences(); return { layout: p.companion_map_layout || {}, viewport: p.companion_map_viewport || null }; });
  handle('home:map:set', (key, value) => {
    if (!['companion_map_layout', 'companion_map_viewport'].includes(key) || !value || typeof value !== 'object' || JSON.stringify(value).length > 150000) throw new Error('Invalid map preference.');
    const finite = v => Number.isFinite(v) && Math.abs(v) <= 100000;
    if (key.endsWith('viewport') ? !(finite(value.offsetX) && finite(value.offsetY) && value.scale >= 0.2 && value.scale <= 2) : !Object.values(value).every(p => p && finite(p.x) && finite(p.y))) throw new Error('Invalid map coordinates.');
    api.setPreference(key, value); return { ok: true };
  });
  handle('home:control', (action) => {
    const actions = { show: () => companion.show(), hide: () => companion.hide(), tutorial: () => companion.startTour() };
    for (const corner of ['tl', 'tr', 'bl', 'br']) actions['move-' + corner] = () => { companion.moveKnot({ corner }); return companion.status(); };
    if (!actions[action]) throw new Error('Unknown control.');
    return actions[action]();
  });
}

/** What DASH knows about the desktop for its prompts (main-companion.js lifestyleSnapshot). */
function lifestyleSnapshot() {
  const routines = dash('companion/src/reflex/routines');
  const keeps = companion ? companion.keeps() : [];
  const grouped = new Map();
  for (const item of keeps) { const name = item.app.process; if (!grouped.has(name)) grouped.set(name, []); grouped.get(name).push(item.task); }
  return { schema_version: 1, generated_at: new Date().toISOString(), product: 'DASH',
    folders: (folders ? folders.list() : []).map(f => ({ label: f.label, files: f.files, enabled: f.enabled })),
    routines: routines.load(path.join(dataRoot, 'reflex-routines.json')).map(r => ({ name: r.name, steps: r.steps.length })),
    keeps: [...grouped].map(([a, tasks]) => ({ app: a, tasks })),
    sessions_today: api.listCompanionSessions().filter(s => new Date(s.started_at).toDateString() === new Date().toDateString()).length,
    notes: 0, next_moves: [] };
}

/**
 * Start DASH 2.0. opts: { app, dash2View, log }. Resolves when the overlay,
 * tray, talk key and dashboard IPC are up. Throws on failure (main.js logs it).
 */
async function start(opts) {
  if (started) return companion;
  started = true;
  const t0 = Date.now();
  app = opts.app; dash2View = opts.dash2View; if (opts.log) log = opts.log;
  dataRoot = path.join(app.getPath('userData'), 'dash2');
  fs.mkdirSync(path.join(dataRoot, 'companion'), { recursive: true });
  // Unpackaged, Electron's own resources folder has none of DASH's models or helpers.
  // Packaged, electron-builder puts them in process.resourcesPath (extraResources).
  if (!app.isPackaged) { try { Object.defineProperty(process, 'resourcesPath', { value: path.join(__dirname, '..', '..', 'resources'), configurable: true, writable: true }); } catch (_) { /* packaged lookup only */ } }
  installElectronShim();

  store = dash('companion/src/store');
  store.setStandalone(true);
  ai = dash('src/ai');
  const secrets = dash('src/secrets');
  const sttLocal = dash('src/stt-local');
  const db = dash('src/db');
  api = db.api;
  const database = await db.open(path.join(dataRoot, 'data'));
  secrets.init(dataRoot);
  sttLocal.init({ userData: dataRoot });
  const sources = createAiSources();

  // Fable (DASH's own voice) loads early when it is on disk, so DASH's first word is Fable.
  try {
    const { createVoice } = dash('companion/src/voice');
    global.__dashVoice = createVoice({ userData: dataRoot, settings: { get: () => store.getSettings() }, log: (m) => log('[voice] ' + m) });
    const st = global.__dashVoice.status();
    if (st.installed && st.voice !== 'system') global.__dashVoice.warm().catch(() => {});
  } catch (e) { log('[voice] at start: ' + e.message); }

  const { createFolders } = dash('companion/home/folders');
  folders = createFolders({ api, database, userData: dataRoot, onProgress: (value) => send('home:indexing', value) });

  companion = dash('companion').initCompanion({
    standalone: true,
    desktopComplete: (p, o) => sources.completeWithFallback(p, o),
    desktopWarm: (o) => { if (aiSource.choice && aiSource.active().source !== 'claude-code') return false; const w = sources.warmOptions(o); return w ? ai.warm(w) : false; },
    // DASH-TOOLS: an answer from the web; the text inside a file, read by FacultyMind's own readers (PDF,
    // Word, sheets, slides, pictures by OCR, all on this PC); and whether that text is student records.
    desktopResearch: (question, o) => sources.research(question, o),
    readFileText: (buf, name) => require('../modules/vault/vault-text').fileText(buf, name),
    studentCheck: (text) => sources.holdsStudentRecords(text),
    audioRoot: () => path.join(dataRoot, 'companion', 'audio'),
    // One app, one tray: FacultyMind's icon and name; a tray click opens FacultyMind.
    trayIcon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    showApp: () => { const w = dash2View.getWindow(); if (!w) return; if (w.isMinimized()) w.restore(); w.show(); w.focus(); },
    // Every voice or typed ask reaches FacultyMind's router first (step 5); see setAppRouter.
    routeToApp: (text, meta) => (appRouter ? appRouter(text, meta) : false),
    appClaims: (text, meta) => Boolean(appRouter && typeof appRouter.claims === 'function' && appRouter.claims(text, meta)),
    appSame: (a, b) => Boolean(appRouter && typeof appRouter.same === 'function' && appRouter.same(a, b)),
    showDesktop: () => showView('start'),
    showMyDash: () => showView('mydash'),
    showSettings: (section) => showView('settings', section ? { section: String(section) } : null),
    onCapturePolicy: () => { /* FacultyMind's window follows its own rules */ },
    onVoiceState: (s) => send('home:voice', s),
    onSpeechState: (s) => send('home:speech', s),
    onReminders: (rows) => send('home:reminders', rows),
    onRecall: (panel) => send('home:recall', panel),
    onStateChange: (s) => send('home:state', s),
    getDesktopState: lifestyleSnapshot,
    folderContext: (q) => folders.context(q),
    onSettingsChanged: () => send('home:settings', publicSettings()),
    onTaskEvent: (p) => send('home:tasks', p),
    onKnotWord: (w) => send('home:knot', w),
    tourPrefs: { get: () => api.getPreferences(), set: (k, v) => api.setPreference(k, v) },
    onTourState: (s) => send('home:tour', s),
    tourAi: async () => ({ cli: !!(await ai.status()).cli, key: sources.createLLM(store.getSettings()).ready, hosted: false }),
    tourTestKey: (which) => testKeys(String(which || '')),
    tourSaveKey: (kind, key) => settingsPatch({ apiKeys: { [kind]: String(key || '') } }),
    // M1 (DASH-W8): only FacultyMind's own pages (main window, DASH home, DASH's own windows) get the mic,
    // clipboard writes and notifications; portal webviews and every other permission are denied.
    permissionFallback: require('./dash2-permissions').createPermissionFallback({
      getMainContents: () => { const w = dash2View.getWindow(); return w ? w.webContents : null; },
      getHomeContents: () => dash2View.getHomeContents(),
    }),
    onSessionStart: (meta) => (store.getSettings().persistTranscripts === false ? null : api.addCompanionSession(meta)),
    onSessionEnd: (id, meta) => { const first = api.listCompanionMessages(id)[0]; api.updateCompanionSession(id, { ended_at: meta.ended_at, audio_path: meta.audio_path || '', title: first ? first.text.slice(0, 80) : 'Silent session' }); api.flushPersist(); send('home:state', companion.status()); },
    onMessage: (id, turn) => { if (store.getSettings().persistTranscripts !== false) api.addCompanionMessage(id, turn); send('home:state', companion.status()); },
  });
  registerHomeIpc(sources);
  db.setSaveStateListener((s) => send('home:save-state', s));
  // DASH's quiet moment (weekly report, morning line): every five minutes, from two minutes in.
  const first = setTimeout(() => {
    if (stopped) return;
    try { companion.channelTick(); } catch (_) { /* best effort */ }
    const every = setInterval(() => { try { companion.channelTick(); } catch (_) { /* best effort */ } }, 5 * 60000);
    if (every.unref) every.unref();
    timers.push(every);
  }, 120000);
  if (first.unref) first.unref();
  timers.push(first);
  dash2View.setReady(true);
  log('[dash2] host started in ' + (Date.now() - t0) + ' ms (data ' + dataRoot + ')');
  return companion;
}

/** DASH-W6 (Shad, 2026-12-08): an `ollama serve` FacultyMind/DASH spawned is stopped by that PID
 * (taskkill /PID /T, 5 s timeout, inside the 30 s quit cap); one already running is left alone. */
function stopLocalModel() {
  try { const pid = localModelRef && localModelRef.stopStarted ? localModelRef.stopStarted() : null; if (pid) log('[dash2] stopped the local model server it started (pid ' + pid + ')'); } catch (e) { log('[dash2] local model stop: ' + e.message); }
}

/** Run once from main.js's before-quit: DASH's windows, helpers and its database flush. */
function shutdown() {
  if (stopped || !started) return;
  stopped = true;
  for (const t of timers) { clearTimeout(t); clearInterval(t); }
  try { if (dash2View) dash2View.setReady(false); } catch (_) { /* window gone */ }
  stopLocalModel();
  try { if (companion && companion.shutdown) companion.shutdown(); } catch (e) { log('[dash2] shutdown: ' + e.message); }
  try { if (global.__dashVoice && global.__dashVoice.close) global.__dashVoice.close(); } catch (_) { /* already closed */ }
  try { if (api && api.flushPersist) api.flushPersist(); } catch (e) { log('[dash2] flush: ' + e.message); }
  log('[dash2] host stopped');
}

/**
 * Step 5 seam. fn(text, { source: 'voice'|'typed', heardAt }) -> Promise<boolean>: true when
 * FacultyMind handled the ask (it shows/speaks its own reply, e.g. via say()), false to let DASH
 * route it as before. Pass null to remove. Callable before or after start().
 */
function setAppRouter(fn) { appRouter = typeof fn === 'function' ? fn : null; }
/** CHAT-ROUTE: a typed chat line DASH should act on (browser, files): same entry as the overlay line. */
function handToDash(text) { try { return !!(companion && typeof companion.askTyped === 'function' && companion.askTyped(String(text || ''))); } catch (_) { return false; } }
/** A short line on DASH's overlay (for replies from FacultyMind's router). */
function say(text, ms) { try { if (companion && companion.flash) companion.flash(String(text || ''), ms || 6000); } catch (_) { /* overlay gone */ } }
/**
 * DASH2-5: a FacultyMind reply said aloud in DASH's voice (the overlay's own speech: local Kokoro
 * or the Windows voice, and only when the person has speech on). Uses companion.sayLine when the
 * companion offers it; otherwise sends the overlay the same 'guide:say' line DASH's short replies use.
 */
function speak(text) {
  const line = String(text || '').trim();
  if (!line || !companion) return false;
  try {
    if (typeof companion.sayLine === 'function') { companion.sayLine(line, 'voice'); return true; }
    const { BrowserWindow } = require('electron');
    const w = BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && x.webContents
      && /\/companion\/renderer\/index\.html$/i.test(String(x.webContents.getURL() || '').replace(/\\/g, '/')));
    if (!w) return false;
    w.webContents.send('guide:say', { text: line, first: true, sessionId: null, cached: false });
    return true;
  } catch (_) { return false; }
}

module.exports = { start, shutdown, setAppRouter, say, speak, handToDash, DASH_DIR, isStarted: () => started && !stopped,
  // tests only: the electron that src/dash2 files see; the router main.js installed
  _test: { electronFor, setDataRoot: (d) => { dataRoot = d; shimmedElectron = null; }, getAppRouter: () => appRouter,
    // DASH-W6: the AI sources with fakes for DASH's store, Claude and Ollama; FacultyMind's model getter
    appLocalModel, stopLocalModel,
    // DASH-SHIELD / DASH-OFFLINE-FAST: guard (pii-guard or a fake) builds the real shield, settings switch included;
    // without one there is no shield (the older host tests have no student database). online: the network check
    // (an online.js check with fake probes); without one the network is taken as up.
    aiSources: ({ dataRoot: d, store: st, ai: a, guard, online, ...opts }) => { dataRoot = d; store = st; ai = a; return createAiSources({ noTimers: true, shield: guard ? studentShield(guard) : null, online: online || (async () => true), ...opts }); } } };
