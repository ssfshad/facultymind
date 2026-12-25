'use strict';
// The Hands loop: read the screen, think, ask first when it matters, act,
// wait for the screen to settle, look again, until the goal is met or the
// person stops it.
//
//   idle -> running -> (asking -> running)* -> done | stopped
//
// Pure JS with injected dependencies so it runs in tests without Electron:
//   read()                     -> { fg, cap, elements (with physical rects and box fractions), originPhys }
//   llm()                      -> { ready, provider, complete({system, turns, imageDataUrl, onDelta}) }
//   actions                    -> createActions(): run(name, args, ctx)
//   consent                    -> { preview, pending: createPending() }
//   send(channel, payload)     -> the overlay renderer
//   speak(text, first)         -> early speech for voice asks (main decides)
//   watcher                    -> ScreenWatcher: waitForChange(ms, baseline, isStale)
//   fingerprint(cap)           -> the gray print of a capture, the watcher's baseline
//   retract()                  -> bring the thread home
//   memoryBlock()              -> what DASH knows about the person, for the prompt
//   ledger, log, now, sleep
//
// Optional (DASH-BLIND, DASH-CANT, 2026-12-25); without them the loop is what it always was:
//   glance()                   -> { fg } only: which window is in front, no screenshot, no controls
//   needsLook(text)            -> false when the ask can start without seeing the screen (files, the web,
//                                 the PC's settings); with glance(), such a task takes no screenshot until
//                                 it does something on the screen or asks to look
//   system                     -> the prompt for the actions this registry has (prompt.systemFor)
//   howto(goal)                -> steps the person taught DASH for this kind of request, or ''
//   clock()                    -> the date and time in words, for the prompt
const { SYSTEM, userTurn } = require('./prompt');
const { AgentStream, visibleText } = require('./reply');
const { settleSignature } = require('../guide/settle');
const { plainAskError } = require('../ask-error');

const MAX_STEPS = 15;
const EXTRA_STEPS = 10;            // granted a few at a time while clearly progressing
const MODEL_TIMEOUT_MS = 75000;
const REPEAT_LIMIT = 3;
const DONE_REJECTIONS = 2;
const RESUME_WINDOW_MS = 5 * 60 * 1000;
const FOLLOW_UP_WINDOW_MS = 2 * 60 * 1000;
const HISTORY_CARRY = 6;           // steps carried into a "keep going" run

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// Windows' own Alt+Tab switcher ("Task Switching", explorer.exe) was read as
// the front window twice live 2026-10-11. It is never the app the task is
// about: the reader skips it and looks again.
const SWITCHER_TITLES = /^(?:task switching|task view|snap assist|search|start|windows input experience)$/i;
function isSwitcher(fg) {
  if (!fg) return false;
  const title = String(fg.title || '').trim();
  const proc = String(fg.process || '').toLowerCase();
  if (SWITCHER_TITLES.test(title) && (!proc || /^(?:explorer|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost)$/.test(proc))) return true;
  return false;
}

// The apps a task may act in: the one in front when it started, and any that
// Hands itself opened. Live 2026-10-22: mid "select the first one" in Firefox,
// Word and then the Claude app came to the front, and Hands clicked "Table
// Grid" in Word and a row in Claude, then called it done. A window it did not
// open coming to the front now stops the task instead.
// 'app' (hands/app-bridge.js): FacultyMind answers in its own window, which then comes to the front.
// 'open_settings' and 'open_path' / 'reveal_file' bring a window up the same way.
const OPENERS = new Set(['open_app', 'open_url', 'web_search', 'open_file', 'window', 'app', 'open_settings', 'open_path', 'reveal_file']);
const OPEN_GRACE_READS = 3;        // looks after an opener in which a new app may come to the front
function appOf(fg) { return fg ? String(fg.process || '').toLowerCase() : ''; }

// DASH-BLIND: a task that has not needed the screen takes no screenshot (faster, and nothing on the
// screen is sent anywhere). It starts to look as soon as it does something there.
// ON_SCREEN: after one of these the next step is taken with eyes open.
const ON_SCREEN = new Set(['click', 'type', 'press', 'scroll', 'drag', 'open_app', 'open_url', 'web_search', 'open_file', 'open_path', 'reveal_file', 'window', 'look']);
// Never taken unseen: they aim at something on the screen.
const NEEDS_EYES = new Set(['click', 'scroll', 'drag']);
// Keys and typing go to whatever has focus. Unseen, that is only safe right after this same task
// opened the window they are meant for (ctx.target), and never into a control named by id or text.
function needsEyes(action, ctx) {
  const name = String(action && action.name || '');
  const a = (action && action.args) || {};
  if (NEEDS_EYES.has(name)) return true;
  if (name === 'type') return a.id != null || Boolean(a.text_target) || !(ctx && ctx.target);
  if (name === 'press') return !(ctx && ctx.target);
  return false;
}
// What a task has read that is the person's own (DASH-TAINT): after one of these, anything that sends
// words to the web shows its card first, with exactly what would be sent (hands/consent.js).
const PRIVATE_READS = new Set(['read_file', 'clipboard_read', 'run_command']);
// The host's student shield held a call back (src/main/dash2-shield.js): by its code, or by its words when the
// error crossed a boundary that keeps only the message.
const SHIELD_RETRIES = 2;
function shieldHeld(e) {
  const msg = String((e && e.message) || e || '');
  return Boolean(e && e.code === 'student_shield') || /^student_shield\b/.test(msg) || /shows student records/i.test(msg);
}
const LOCAL_MAX_TOKENS = 700;      // a local model writes slowly: a long reply would outlast the timeout
const MAX_TOKENS = 4000;           // room for a document written in one action (doc_write)

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, reject) => { t = setTimeout(() => reject(new Error(label + ' timed out')), ms); if (t.unref) t.unref(); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

class HandsAgent {
  constructor(deps) {
    this.d = Object.assign({ log: () => {}, now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), speak: () => {}, retract: () => {}, memoryBlock: () => '', onActive: () => {}, maxSteps: MAX_STEPS }, deps);
    this.state = 'idle';
    this.gen = 0;
    this.runId = 0;
    this.task = null;
  }

  active() { return this.state !== 'idle'; }
  // The id its bubbles carry, so a dismiss from an earlier run's bubble is told apart.
  bubbleId() { return 'hands:' + this.runId; }
  asking() { return this.state === 'asking'; }
  status() { return { state: this.state, goal: this.task ? this.task.goal : null, steps: this.task ? this.task.history.length : 0 }; }

  setState(state) {
    if (this.state === state) return;
    const was = this.state;
    this.state = state;
    if (was === 'idle') { try { this.d.onActive(true); } catch (_) { /* a hook never breaks the loop */ } }
    this.d.send('guide:state', { state: state === 'running' ? 'thinking' : state === 'asking' ? 'pointing' : state === 'idle' ? 'idle' : 'thinking', task: 'hands' });
  }

  // The person stopped it: Esc, "stop", a dismiss, a new ask.
  stop(reason) {
    if (!this.active()) return;
    this.d.log('stop: ' + reason);
    this.gen++;
    // The model request in flight is cut too (2026-10-31): before, Esc ended
    // the task but the reply kept streaming to completion, tokens and all.
    if (this.abort) { try { this.abort.abort(); } catch (_) { /* already done */ } this.abort = null; }
    if (this.d.consent && this.d.consent.pending) this.d.consent.pending.cancel(reason);
    this.finish('stopped', reason === 'esc' || reason === 'voice' ? '' : 'Okay, stopped.');
  }

  // The focus guard closed what this run is working in: it ends on the guard's
  // own line, and "keep going" does not take it back.
  refuse(line) {
    if (!this.active()) return;
    this.d.log('refused: ' + line);
    this.gen++;
    if (this.abort) { try { this.abort.abort(); } catch (_) { /* already done */ } this.abort = null; }
    if (this.d.consent && this.d.consent.pending) this.d.consent.pending.cancel('focus guard');
    this.finish('guarded', line);
  }

  // A card button, or a spoken answer while a card is up.
  answer(yes) { return this.d.consent && this.d.consent.pending ? this.d.consent.pending.answer(Boolean(yes), 'button') : false; }
  spoken(text, opts) { return this.d.consent && this.d.consent.pending ? this.d.consent.pending.spoken(text, opts) : null; }

  // "Keep going" after the step budget ran out: the same task, picking up
  // where it stopped, for a few minutes after.
  canResume() { return Boolean(this.last && (this.last.outcome === 'budget' || this.last.outcome === 'away') && this.d.now() - this.last.endedAt < RESUME_WINDOW_MS); }
  resume(source, opts = {}) {
    if (!this.canResume()) return false;
    const L = this.last;
    this.last = null;
    return this.run(L.request, source || L.source, Object.assign({}, opts, { goal: L.goal, history: L.history }));
  }

  // "Enter the recipient as ..." just after a run: more of the same task, with
  // what was done so far, not a new one. Not after a stop, a no or a failure.
  canFollowUp() { return Boolean(this.last && ['ok', 'budget', 'away', 'asked'].includes(this.last.outcome) && this.d.now() - this.last.endedAt < FOLLOW_UP_WINDOW_MS); }
  followUp(words, source, opts = {}) {
    if (!this.canFollowUp()) return false;
    const L = this.last;
    this.last = null;
    return this.run(words, source || L.source, Object.assign({}, opts, { goal: L.goal + '. Now also: ' + String(words || '').trim(), history: L.history }));
  }

  async run(request, source, opts = {}) {
    const text = String(request || '').trim();
    if (!text) return false;
    if (this.active()) { this.d.send('status', { message: 'Still on the last task. Esc stops it.' }); return false; }
    const gen = ++this.gen;
    this.runId++;
    const t0 = this.d.now();
    this.task = { request: text, goal: opts.goal || text, source: source || 'typed', askedAt: opts.askedAt || t0, history: Array.isArray(opts.history) ? opts.history.slice() : [], steps: 0, spoke: false, apps: new Set(), openGrace: 0, repeats: new Map(), budget: this.d.maxSteps, rejections: 0, lastSig: null, sameScreen: 0, files: null, outcome: 'ok', note: '', sighted: true, tainted: false, howto: '' };
    this.setState('running');
    this.d.log('run: ' + text);
    try {
      // A ready-made run (spoken file work) or a saved one for these same words: no model, same cards.
      const T = this.task;
      T.carried = Boolean(opts.goal || (opts.history && opts.history.length));
      // DASH-BLIND: an ask that can start without the screen takes no screenshot until it acts there.
      // A task picked back up ("keep going", a follow-up) was on the screen already and stays sighted.
      try { T.sighted = !(typeof this.d.glance === 'function' && typeof this.d.needsLook === 'function' && !T.carried && opts.look !== 'always' && this.d.needsLook(text) === false); } catch (_) { T.sighted = true; }
      try { T.howto = typeof this.d.howto === 'function' ? String(this.d.howto(text) || '') : ''; } catch (_) { T.howto = ''; }
      if (!T.sighted) this.d.log('starting without a look at the screen');
      if (T.howto) this.d.log('taught steps apply: ' + clip(T.howto, 120));
      const prebaked = Array.isArray(opts.prebaked) && opts.prebaked.length ? opts.prebaked : null;
      const saved = !prebaked && !T.carried && this.d.macros ? this.d.macros.find(text) : null;
      const steps = prebaked || (saved && saved.steps) || null;
      if (prebaked) T.prebaked = true;
      if (steps) { const r = await this.replay(gen, steps, { goal: text, saved: Boolean(saved), say: opts.say }); if (r === 'done' || r === 'stopped') return true; }
      await this.loop(gen);
    }
    catch (e) { if (gen === this.gen) { this.d.log('loop failed: ' + e.message); this.finish('error', 'I could not keep going (' + clip(e.message, 120) + ').'); } }
    return true;
  }

  async loop(gen) {
    const T = this.task;
    for (let step = 0; gen === this.gen && this.active(); step++) {
      if (T.steps >= T.budget) { this.finish('budget', 'That is as far as I got in one go. Say "keep going" to continue.'); return; }
      const screen = T.sighted ? await this.d.read() : await this.glanceAt();
      if (gen !== this.gen) return;
      // A window with no readable controls (the phantom "Settings" seen at the
      // start of voice tasks) or the bare desktop neither becomes the task's
      // app nor stops it.
      const app = appOf(screen.fg);
      const real = app && !isSwitcher(screen.fg) && !/^program manager$/i.test(String(screen.fg.title || '').trim()) && (screen.elements || []).length > 0;
      if (real) {
        if (!T.apps.size || T.openGrace > 0) T.apps.add(app);
        else if (!T.apps.has(app)) {
          this.d.log('away: "' + clip(screen.fg.title, 60) + '" (' + app + ') came to the front; this task works in ' + Array.from(T.apps).join(', '));
          this.finish('away', 'I stopped: ' + clip(screen.fg.title || app, 50) + ' came to the front, and I did not open it. Say "keep going" to carry on there.');
          return;
        }
      }
      if (T.openGrace > 0) T.openGrace--;
      let note = T.note; T.note = '';
      // "Nothing has changed" only means something after a step that acted on the screen. A step that
      // moved a file, read a page or ran a command leaves the screen as it was, and was being told to
      // "do something genuinely different" two such steps into any file task (2026-12-25).
      if (!screen.blind) {
        const sig = (screen.fg ? (screen.fg.title || '') + '|' : '') + settleSignature(screen.elements);
        T.sameScreen = T.actedOnScreen === false ? 0 : (sig === T.lastSig ? T.sameScreen + 1 : 0);
        T.lastSig = sig;
        if (T.sameScreen >= 2) note = (note ? note + ' ' : '') + 'Nothing on screen has changed for two steps: do something genuinely different, or stop and say what is in the way.';
      }
      const llm = this.d.llm();
      if (!llm || !llm.ready) { this.finish('error', 'No AI is set up, so I cannot do that. Add a key or sign in to Claude (my login) in Settings.'); return; }
      let nowText = ''; try { nowText = typeof this.d.clock === 'function' ? String(this.d.clock() || '') : ''; } catch (_) { nowText = ''; }
      const prompt = userTurn({ goal: T.goal, request: T.request, window: screen.fg ? { title: screen.fg.title, process: screen.fg.process } : null, elements: screen.elements, history: T.history, note, memory: this.d.memoryBlock(T.goal), blind: Boolean(screen.blind), howto: T.howto, now: nowText });
      const rs = new AgentStream();
      let said = 0;
      const onDelta = (piece) => { if (gen !== this.gen) return; for (const s of rs.feed(piece)) this.d.speak(s, said++ === 0); };
      const t0 = this.d.now();
      let raw;
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      this.abort = ac;
      try { raw = await withTimeout(llm.complete({ system: this.d.system || SYSTEM, turns: [{ role: 'user', text: prompt }], imageDataUrl: screen.cap ? screen.cap.dataUrl : undefined, json: false, maxTokens: /^local/i.test(String(llm.provider || '')) ? LOCAL_MAX_TOKENS : MAX_TOKENS, onDelta, signal: ac ? ac.signal : undefined }), MODEL_TIMEOUT_MS, 'model'); }
      catch (e) {
        if (gen !== this.gen) return;
        // DASH-SHIELD: the screenshot was held back because the window in front shows student records. That is
        // the screen's problem, not the task's: the step is taken again without a picture. Actions that need no
        // screen still work, and the task can open the window it is really about (seen live 2026-12-25: "open
        // Phone Link and …" died on a picture of whatever happened to be in front). Twice, then the plain line.
        if (screen.cap && shieldHeld(e) && (T.shielded || 0) < SHIELD_RETRIES) {
          T.shielded = (T.shielded || 0) + 1;
          T.sighted = false;
          T.note = 'The window in front shows student records, so you were not given a picture of it and will not be. Actions that need no screen work as they are. If the task is about another app or page, open that first (open_app, open_url) and then look; if it is about this window, say in one sentence that you cannot see it and why.';
          this.d.log('the screenshot was held back (student records in front); taking the step without it');
          continue;
        }
        this.d.log('model failed: ' + clip(e.message, 400)); this.finish('error', plainAskError(llm && llm.provider, e)); return;
      }
      finally { if (this.abort === ac) this.abort = null; }
      if (gen !== this.gen) return;
      for (const s of rs.end()) this.d.speak(s, said++ === 0);
      // A provider that did not stream hands the whole reply back at once:
      // read it through a fresh stream so it is spoken and parsed the same way.
      let reply = rs;
      if (!rs.raw && typeof raw === 'string' && raw) {
        reply = new AgentStream();
        for (const s of reply.feed(raw).concat(reply.end())) this.d.speak(s, said++ === 0);
      }
      const tags = reply.tags();
      // Never the raw reply: tool markup the model wrote as text is not for the person to read (REPLY-INVOKE).
      const prose = reply.prose() || clip(visibleText(raw), 200);
      const modelMs = this.d.now() - t0;
      this.d.log('step ' + (T.steps + 1) + ' model ' + modelMs + ' ms, window "' + clip(screen.fg && screen.fg.title, 60) + '", ' + screen.elements.length + ' controls: ' + clip(String(raw || reply.raw || ''), 300));
      if (tags.goal && T.history.length === 0) T.goal = tags.goal;
      if (tags.muted) {
        this.d.log('model wrote tool markup as text; ' + (tags.recovered ? 'its first call was taken as the step and the rest dropped' : 'the rest of that reply was dropped'));
        T.note = 'Write every action as a [DO:name {json}] tag on its own line, exactly as in the instructions. Nothing else is read as an action.';
      }
      if (tags.emptyType) { this.d.log('model sent an empty type; dropped'); T.note = 'You sent [DO:type] with no text. Never do that: if you do not know what the user wants typed, ask them in one sentence, with no action.'; }

      // DASH-CANT: nothing DASH has can do this. It is said once, plainly, and no action written in
      // the same reply is taken: a reply that says it cannot is not also allowed to try.
      if (tags.cant != null) {
        T.history.push({ prose, results: [], modelMs }); T.steps++;
        this.d.log('cannot: ' + clip(tags.cant || prose, 120));
        this.finish('cant', prose || 'That is not something I can do yet.', { quiet: said > 0, cant: tags.cant || '' });
        return;
      }

      // Carry out the actions in order; a card or a failure ends the chain.
      const ctx = { elements: screen.elements, cap: screen.cap, originPhys: screen.originPhys, fg: screen.fg, files: T.files, browser: T.browser || null, target: T.target || null, runId: this.runId, request: T.request, tainted: Boolean(T.tainted) };
      const results = [];
      let halted = false, changed = null, blindBase = null;
      for (const action of tags.actions) {
        if (gen !== this.gen) return;
        // DASH-BLIND: this step was taken without a look, and this action aims at the screen. It is not
        // a failure and not held against the action: the next step simply comes with the screen.
        if (screen.blind && needsEyes(action, ctx)) {
          T.sighted = true;
          T.note = 'You had not looked at the screen yet, so "' + action.name + '" was not taken. Here is the screen now: take that step from what you see.';
          results.push({ action: action.name, ok: false, report: 'not taken yet: the screen had not been looked at' });
          halted = true; break;
        }
        // An unseen step that changes the screen: a print of it from just before, so "did it move" can be answered.
        if (screen.blind && ON_SCREEN.has(action.name) && !blindBase && this.d.watcher && typeof this.d.watcher.grab === 'function') { try { blindBase = await this.d.watcher.grab(); } catch (_) { blindBase = null; } if (gen !== this.gen) return; }
        const key = action.name + ' ' + JSON.stringify(action.args || {});
        const n = (T.repeats.get(key) || 0) + 1; T.repeats.set(key, n);
        if (n >= REPEAT_LIMIT) { results.push({ action: action.name, ok: false, report: 'that is the same action for the third time; it is not working, try another way or stop' }); halted = true; break; }
        // An action that already failed once is not tried again as it was
        // (live 2026-10-22: the same text click failed four times, 8 s, before
        // the model used x,y). The second ask gets the hint and no click.
        if (T.failed && T.failed.has(key)) { results.push({ action: action.name, ok: false, report: 'that exact action already failed; do it another way (x and y from the screenshot, a different control, or keys) or stop' }); halted = true; break; }
        const card = await this.cardFor(action, ctx);
        if (gen !== this.gen) return;
        ctx.plan = action.plan || null;   // the very plan the card describes is the one that runs
        if (card) {
          const answered = await this.askFirst(card, action, gen);
          if (gen !== this.gen) return;
          if (!answered) { T.outcome = 'declined'; this.finish('declined', 'Okay, not doing that.'); return; }
        }
        const r = await this.d.actions.run(action.name, action.args, ctx);
        if (gen !== this.gen) return;
        if (ctx.files) T.files = ctx.files;
        if (ctx.browser) T.browser = ctx.browser;
        if (ctx.target) T.target = ctx.target;
        if (r.ok && OPENERS.has(action.name)) T.openGrace = OPEN_GRACE_READS;
        if (ON_SCREEN.has(action.name)) T.sighted = true;                 // from here on the task is on the screen
        if (r.ok && PRIVATE_READS.has(action.name)) { T.tainted = true; ctx.tainted = true; }
        // A step refused on purpose (a file of student records is not read out): nothing to be taught here.
        if (!r.ok && r.private) T.kept = true;
        if (r.ok && this.d.actions.noteDone) { try { this.d.actions.noteDone(this.runId, action.name); } catch (_) { /* a note never breaks a step */ } }
        results.push({ action: action.name, ok: Boolean(r.ok), report: r.report || (r.ok ? 'done' : 'failed'), unverified: Boolean(r.unverified) });
        // The log stays on this PC, but a file's or a page's words are not what it is for: one line of them.
        this.d.log('do ' + action.name + ' ' + JSON.stringify(action.args || {}).slice(0, 120) + ' -> ' + (r.ok ? 'ok' : 'FAILED') + ': ' + clip(r.report || '', 300));
        // Not a step to work around: the person asked to stay off this. The run ends on the line.
        if (r.guarded) { T.history.push({ prose, results, modelMs }); this.finish('guarded', r.report); return; }
        if (r.ok) (T.ran || (T.ran = [])).push({ name: action.name, args: JSON.parse(JSON.stringify(action.args || {})), app: appOf(screen.fg) });
        if (!r.ok) { (T.failed || (T.failed = new Set())).add(key); halted = true; break; }
        if (!r.noLook) changed = await this.settle(r, screen, gen, blindBase);
        if (gen !== this.gen) return;
      }
      T.history.push({ prose, results, modelMs });
      T.steps++;
      T.spoke = said > 0;
      T.actedOnScreen = results.some((x) => ON_SCREEN.has(x.action));
      if (this.d.ledger) { try { this.d.ledger.record({ feature: 'hands', provider: llm.provider || '', outcome: results.every((x) => x.ok) ? 'ok' : 'step-failed', ms: this.d.now() - t0, timings: { model_done: modelMs, first_speech: said ? 1 : null }, warm: typeof llm.warmHint === 'function' ? llm.warmHint() === true : undefined, note: clip(T.goal, 80) }); } catch (_) { /* never breaks a step */ } }

      // A clearly progressing task earns a few more steps, once.
      if (T.steps === T.budget - 2 && results.length && results.every((x) => x.ok) && T.budget < MAX_STEPS + EXTRA_STEPS) T.budget += 5;

      if (tags.done && !halted) {
        // Believe "done" only when the last action reported fine and, after a click, the screen moved.
        const lastRes = results.length ? results[results.length - 1] : null;
        const lastClick = lastRes && ['click', 'press', 'type'].includes(lastRes.action);
        if (lastClick && changed === false && T.rejections < DONE_REJECTIONS) { T.rejections++; T.note = 'You said done, but the screen did not change after that step. Check it actually worked.'; continue; }
        // A paste the field could not confirm (live 2026-10-13: an empty YouTube
        // search box was called done): look once more before believing it.
        if (lastRes && lastRes.action === 'type' && lastRes.unverified && T.rejections < DONE_REJECTIONS) { T.rejections++; T.note = 'You said done, but the text you typed could not be confirmed in the box. Look at the screen: if it is not there, type it again or use the site\'s search address.'; continue; }
        // Already said aloud as it streamed: the closing bubble shows it, quietly.
        this.noteSuccess(T);
        this.finish('ok', prose || 'Done.', { quiet: T.spoke });
        return;
      }
      if (!tags.actions.length) {
        // No action and no done: the model stopped to ask or to explain. That ends the task with its words.
        this.finish(halted ? 'stuck' : 'asked', prose || 'I need something from you before I can go on.', { quiet: T.spoke && !halted });
        return;
      }
    }
  }

  // A task that ended well, with every step fine and none aimed at a spot on the screen, is kept for next time.
  noteSuccess(T) {
    try {
      if (!this.d.macros || T.carried || T.prebaked || T.replaying) return;
      const clean = T.history.every((h) => (h.results || []).every((x) => x.ok));
      this.d.macros.record(T.request, T.ran || [], { clean });
    } catch (e) { this.d.log('macro not kept: ' + e.message); }
  }

  // A saved or ready-made run: the same steps with no model call. Each one goes through the approval card and the
  // action exactly as a live step does. Any trouble and the normal loop takes over from what was done so far.
  // -> 'done' | 'fallback' | 'stopped'
  async replay(gen, steps, { goal, saved, say }) {
    const T = this.task;
    T.replaying = true;
    this.d.log('replay: ' + steps.length + ' step' + (steps.length === 1 ? '' : 's') + (saved ? ' (saved)' : ''));
    for (let i = 0; i < steps.length; i++) {
      if (gen !== this.gen || !this.active()) return 'stopped';
      const s = steps[i];
      const action = { name: s.name, args: JSON.parse(JSON.stringify(s.args || {})) };
      let screen = await this.d.read();
      if (gen !== this.gen) return 'stopped';
      if (s.app && appOf(screen.fg) !== s.app) {
        for (let k = 0; k < 10 && appOf(screen.fg) !== s.app; k++) { await this.d.sleep(300); screen = await this.d.read(); if (gen !== this.gen) return 'stopped'; }
        if (appOf(screen.fg) !== s.app) return this.replayStopped(goal, saved, s.app + ' is not in front');
      }
      const ctx = { elements: screen.elements, cap: screen.cap, originPhys: screen.originPhys, fg: screen.fg, files: T.files, browser: T.browser || null, target: T.target || null, runId: this.runId };
      const card = await this.cardFor(action, ctx);
      if (gen !== this.gen) return 'stopped';
      ctx.plan = action.plan || null;
      if (card) {
        const answered = await this.askFirst(card, action, gen);
        if (gen !== this.gen) return 'stopped';
        if (!answered) { T.outcome = 'declined'; this.finish('declined', 'Okay, not doing that.'); return 'stopped'; }
      }
      const r = await this.d.actions.run(action.name, action.args, ctx);
      if (gen !== this.gen) return 'stopped';
      if (ctx.files) T.files = ctx.files;
      if (ctx.browser) T.browser = ctx.browser;
      if (ctx.target) T.target = ctx.target;
      if (r.ok && this.d.actions.noteDone) { try { this.d.actions.noteDone(this.runId, action.name); } catch (_) { /* a note never breaks a step */ } }
      this.d.log('replay ' + action.name + ' ' + JSON.stringify(action.args).slice(0, 100) + ' -> ' + (r.ok ? 'ok' : 'FAILED') + ': ' + (r.report || ''));
      T.history.push({ prose: '(saved step)', results: [{ action: action.name, ok: Boolean(r.ok), report: r.report || (r.ok ? 'done' : 'failed'), unverified: Boolean(r.unverified) }], modelMs: 0 });
      T.steps++;
      if (!r.ok) return this.replayStopped(goal, saved, r.report || 'a step failed');
      if (OPENERS.has(action.name)) T.openGrace = OPEN_GRACE_READS;
      if (!r.noLook) await this.settle(r, screen, gen);
    }
    let promoted = false;
    if (saved && this.d.macros) { try { promoted = this.d.macros.replayed(goal); } catch (_) { /* a count is a courtesy */ } }
    this.finish('ok', (say ? say + ' ' : '') + (promoted ? 'Done. That is now a quick command.' : 'Done.'), { quiet: false });
    return 'done';
  }
  replayStopped(goal, saved, why) {
    this.d.log('replay stopped: ' + why + '; the model carries on');
    if (saved && this.d.macros) { try { this.d.macros.replayFailed(goal); } catch (_) { /* ok */ } }
    this.task.note = 'A saved run of this task stopped at a step (' + clip(why, 120) + '). Carry on from the screen.';
    return 'fallback';
  }

  // DASH-BLIND: which window is in front, and nothing else. No screenshot is taken and no control is read.
  async glanceAt() {
    let fg = null;
    try { const g = await this.d.glance(); fg = g && g.fg ? g.fg : null; } catch (_) { fg = null; }
    return { fg, cap: null, elements: [], originPhys: { x: 0, y: 0 }, blind: true };
  }

  async cardFor(action, ctx) {
    let targetName = '', fieldName = '', toName = '', fileName = '';
    let plan = null;
    try { if (this.d.actions.plan) plan = await this.d.actions.plan(action, ctx); } catch (_) { plan = null; }
    action.plan = plan;
    try {
      // A type step names its box with text_target (its text is the words to
      // type); a click names it with text. Same lookup the action itself uses.
      if (action.name === 'click') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.id, text: action.args.text, near: action.args.near }, ctx.elements) : null; if (el) { targetName = el.name || ''; fieldName = el.name || ''; } }
      if (action.name === 'type') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.id, text: action.args.text_target, near: action.args.near }, ctx.elements) : null; if (el) { targetName = el.name || ''; fieldName = el.name || ''; } }
      if (action.name === 'drag') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.to_id, text: action.args.to_text }, ctx.elements) : null; if (el) toName = el.name || ''; }
      if (action.name === 'open_file') { const hit = ctx.files && ctx.files[Number(action.args.index) - 1]; if (hit) fileName = hit.name || ''; }
    } catch (_) { /* a name is a courtesy */ }
    // tainted: this task has read something of the person's (DASH-TAINT). extraPreview: the cards of the
    // action modules beside system.js (docs, web, controls), which each know their own plans.
    return this.d.consent.preview(action, { targetName, fieldName, toName, fileName, windowTitle: ctx.fg ? ctx.fg.title : '', process: ctx.fg ? ctx.fg.process : '', nearby: '', plan, tainted: Boolean(ctx.tainted), extraPreview: typeof this.d.actions.preview === 'function' ? this.d.actions.preview : null });
  }

  // The card by DASH: Yes or Not now, or a spoken answer. Resolves true on yes.
  async askFirst(card, action, gen) {
    const T = this.task;
    this.setState('asking');
    const spoken = card.title + (card.detail ? ' ' + card.detail : '') + (card.firm ? ' Press Yes to go ahead.' : ' Say yes to go ahead.');
    this.d.send('guide:bubble', { text: card.title, hint: card.detail || '', kicker: 'ask first', anchor: 'knot', task: 'hands', actions: [{ id: 'hands-yes', label: 'Yes', primary: true }, { id: 'hands-no', label: 'Not now' }], sessionId: this.bubbleId(), speak: T.source === 'voice' ? spoken : undefined });
    const ans = await this.d.consent.pending.ask(card, action, {});
    if (gen !== this.gen) return false;
    this.setState('running');
    if (!ans.answered) { this.d.log('card ' + (ans.reason || 'unanswered')); return false; }
    this.d.log('card answered ' + (ans.yes ? 'yes' : 'no') + ' (' + ans.how + ')');
    return ans.yes;
  }

  // After an action: wait for the screen to move and hold still (watcher), up to
  // the action's own cap. A screen that has not moved at all by `giveUp` is not
  // going to (live 2026-10-11: clicks and page opens sat out their whole 4 to
  // 5 s cap on a screen that never changed). -> true (moved), false (did not),
  // null (no watcher).
  async settle(r, screen, gen, unseenBase) {
    const ms = Math.max(300, Number(r.settle) || 1500);
    const giveUpMs = Math.min(ms, Math.max(300, Number(r.giveUp) || Math.min(ms, 1200)));
    if (r.lookAfter) await this.d.sleep(r.lookAfter);
    if (!this.d.watcher) { await this.d.sleep(Math.min(ms, 800)); return null; }
    const baseline = this.d.fingerprint && screen.cap ? this.d.fingerprint(screen.cap) : (unseenBase || null);
    try { const out = await this.d.watcher.waitForChange(ms, baseline, () => gen !== this.gen, { giveUpMs }); return Boolean(out.changed); }
    catch (_) { return null; }
  }

  finish(outcome, text, opts = {}) {
    const T = this.task;
    if (!T) return;
    T.outcome = outcome;
    this.d.retract();
    // DASH-CANT: a task DASH could not do (it said so, or it got stuck) ends on two ways forward
    // besides OK: the person can teach it the steps, or keep the ask on a list for later.
    // Not when the task ended on something DASH keeps from the AI on purpose (a file of student records): that
    // is a rule, not a gap, and "Teach me" would promise a way round it (seen live 2026-12-25).
    // (Live, the model closed such a task with [DONE] as often as with [CANT]: the label says "kept" either way.)
    const kept = Boolean(T.kept) && (outcome === 'cant' || outcome === 'stuck' || outcome === 'asked' || outcome === 'ok');
    const teachable = (outcome === 'cant' || outcome === 'stuck') && !kept;
    const buttons = teachable ? [{ id: 'teach-me', label: 'Teach me', primary: true }, { id: 'wish-keep', label: 'Add to my list' }, { id: 'dismiss', label: 'OK' }] : [{ id: 'dismiss', label: 'OK' }];
    if (text) this.d.send('guide:bubble', { text, anchor: 'knot', task: 'hands', kicker: kept ? 'kept on this PC' : outcome === 'ok' ? 'done' : outcome === 'declined' || outcome === 'away' || outcome === 'guarded' ? 'stopped' : outcome === 'cant' ? 'not yet' : '', kind: outcome === 'error' ? 'error' : '', actions: buttons, sessionId: this.bubbleId(), speak: T.source === 'voice' && !opts.quiet ? text : undefined });
    this.d.log('finish ' + outcome + ' after ' + T.history.length + ' steps: ' + clip(text, 80));
    this.gen++;
    this.state = 'idle';
    this.last = { goal: T.goal, request: T.request, source: T.source, outcome, steps: T.history.length, history: T.history.slice(-HISTORY_CARRY), endedAt: this.d.now(), cant: teachable ? String(opts.cant || text || '') : '' };
    this.task = null;
    this.d.send('guide:state', { state: 'idle', task: 'hands' });
    try { this.d.onActive(false); } catch (_) { /* a hook never breaks the loop */ }
  }
}

module.exports = { HandsAgent, isSwitcher, needsEyes, ON_SCREEN, PRIVATE_READS, MAX_STEPS, EXTRA_STEPS, REPEAT_LIMIT, DONE_REJECTIONS, RESUME_WINDOW_MS };
