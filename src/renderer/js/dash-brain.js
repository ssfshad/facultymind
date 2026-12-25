/**
 * dash-brain.js — DASH "AI brain" screen (DASH-UI1), after Shad's mockup "UI Suggestion/dash".
 *
 * Mounts window.DASH_BRAIN_SVG (js/dash-brain-svg.js) into #view-chat and exposes
 *   window.DashBrain.busy(branch, label)  DASH is working on <branch> (lights it, status under the core)
 *   window.DashBrain.done(branch?)        reply arrived: flash <branch> (or the busy one), then idle
 *   window.DashBrain.started()            conversation started: brain left, chat right
 * branch: chat | blooms | shadsync | syllabus | email | vault | schedule (anything else -> chat).
 * busy/done nest (count); the last busy branch wins. done() without busy is a no-op.
 * Animation is CSS only (styles/dash-brain.css); this file only switches classes.
 */

'use strict';

(() => {
  const BRANCHES = ['chat', 'blooms', 'shadsync', 'syllabus', 'email', 'vault', 'schedule'];
  const COLOR = {
    chat: '#facc15', blooms: '#60a5fa', shadsync: '#2dd4bf', syllabus: '#a3e635',
    email: '#fb7185', vault: '#a78bfa', schedule: '#fb923c',
  };
  const MIN_LIT_MS = 800;     // instant commands answer in <100 ms; keep the branch lit long enough to see
  const FLASH_MS = 600;
  const WATCHDOG_MS = 120000; // a caller that never calls done() cannot leave DASH busy forever

  const view = document.getElementById('view-chat');
  const wrap = document.getElementById('db-wrap');
  const msgs = document.getElementById('chat-messages');
  const noop = () => {};
  if (!view || !wrap || typeof window.DASH_BRAIN_SVG !== 'string') {
    window.DashBrain = { busy: noop, done: noop, started: noop };
    return;
  }

  wrap.innerHTML = window.DASH_BRAIN_SVG; // generated from the mockup in this repo, no user data
  const statusEl = wrap.querySelector('.db-status');
  const live = document.getElementById('db-status-live');

  let count = 0;          // nested busy calls
  let branch = null;      // branch currently lit
  let litAt = 0;
  let endTimer = null;
  let flashTimer = null;
  let watchdog = null;
  let replyBranch = null; // final branch a done(branch) reported while other busy calls were still open
  let started = false;

  const norm = (b) => (BRANCHES.includes(b) ? b : 'chat');
  const clearTimers = () => { clearTimeout(endTimer); clearTimeout(flashTimer); endTimer = flashTimer = null; };

  function mark(cls, b) {
    wrap.querySelectorAll('.' + cls).forEach(el => el.classList.remove(cls));
    if (b) wrap.querySelectorAll('[data-branch="' + b + '"]').forEach(el => el.classList.add(cls));
  }

  function setStatus(text, b) {
    if (statusEl) {
      statusEl.textContent = text || '';
      statusEl.setAttribute('fill', b ? COLOR[b] : '#fdba74');
      if (b) statusEl.dataset.branch = b; else delete statusEl.dataset.branch; // light theme colours it by CSS
    }
    if (live) live.textContent = text || '';
  }

  function toIdle() {
    clearTimers();
    clearTimeout(chatTimer);
    clearTimeout(watchdog);
    count = 0;
    replyBranch = null;
    branch = null;
    view.classList.remove('db-busy', 'db-flash');
    mark('db-on', null);
    mark('db-flash-on', null);
    setStatus('', null);
  }

  // DASH-UI7: a send starts as busy('chat') and the rule peek relights the real branch a few ms later;
  // Chat & Voice is lit only if no other branch arrives within CHAT_DEFER_MS (it flickered on every send).
  const CHAT_DEFER_MS = 250;
  let chatTimer = null;
  function light(nb) {
    clearTimeout(chatTimer);
    chatTimer = null;
    mark('db-on', nb);
    litAt = Date.now();
  }

  function busy(b, label) {
    const nb = norm(b);
    clearTimers();
    view.classList.remove('db-flash');
    mark('db-flash-on', null);
    count += 1;
    if (nb !== branch || !view.classList.contains('db-busy')) {
      const fresh = !view.classList.contains('db-busy');
      branch = nb;
      if (nb === 'chat' && fresh) {
        clearTimeout(chatTimer);
        mark('db-on', null);
        litAt = Date.now();
        chatTimer = setTimeout(() => { chatTimer = null; if (branch === 'chat' && view.classList.contains('db-busy')) light('chat'); }, CHAT_DEFER_MS);
      } else {
        light(nb);
      }
    }
    view.classList.add('db-busy');
    setStatus(label || 'Thinking…', nb);
    clearTimeout(watchdog);
    watchdog = setTimeout(toIdle, WATCHDOG_MS);
  }

  function done(b) {
    if (count <= 0) return;
    count -= 1;
    if (BRANCHES.includes(b)) replyBranch = b;
    if (count > 0) return;
    const flashBranch = replyBranch || branch;
    replyBranch = null;
    if (flashBranch !== 'chat') { clearTimeout(chatTimer); chatTimer = null; }   // a fast non-chat reply never lights Chat
    const wait = Math.max(0, MIN_LIT_MS - (Date.now() - litAt));
    clearTimers();
    endTimer = setTimeout(() => {
      endTimer = null;
      clearTimeout(watchdog);
      clearTimeout(chatTimer);
      view.classList.remove('db-busy');
      mark('db-on', null);
      setStatus('', null);
      branch = null;
      mark('db-flash-on', flashBranch);
      view.classList.remove('db-flash');
      void view.offsetWidth; // restart the one-shot flash animation
      view.classList.add('db-flash');
      flashTimer = setTimeout(() => {
        flashTimer = null;
        view.classList.remove('db-flash');
        mark('db-flash-on', null);
      }, FLASH_MS);
    }, wait);
  }

  function setLayout() {
    view.classList.toggle('db-split', started);
    view.classList.toggle('db-empty', !started);
  }

  function start() {
    if (started) return;
    started = true;
    setLayout();
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }

  // Conversation started = a user message, a proactive alert (email / reminder) or any DASH reply
  // with buttons; the plain welcome bubbles (chat.js + floating chat) do not count. Otherwise an
  // alert would land in the hidden message list of the empty state.
  const STARTED_SEL = '.msg.user, .msg.proactive, .msg [data-action="dash"]';
  function checkStarted() {
    if (started || !msgs) return;
    if (msgs.querySelector(STARTED_SEL)) start();
  }

  // ── "Try asking DASH" chips ──
  function ask(text) {
    const input = document.getElementById('chat-input');
    const send = document.getElementById('btn-send');
    if (input && send) { // goes through chat.js (double-send guard, history)
      input.value = text;
      send.click();
    } else if (window.DashActions && typeof window.DashActions.ask === 'function') {
      window.DashActions.ask(text);
    }
  }
  view.querySelectorAll('.db-chip[data-ask]').forEach(btn => {
    btn.addEventListener('click', () => ask(btn.dataset.ask));
  });

  // ── Branch hubs and names open their screen ──
  const OPEN = {
    chat:     ['Chat & Voice', () => document.getElementById('chat-input')?.focus()],
    blooms:   ["Bloom’s Engine", () => nav('blooms')],
    shadsync: ['ShadSync', () => nav('shadsync')],
    // Syllabus Doctor is the Syllabus mode of the Bloom's screen
    syllabus: ['Syllabus Doctor', () => { nav('blooms'); setTimeout(() => document.getElementById('btn-mode-syllabus')?.click(), 0); }],
    email:    ['Email', () => nav('email')],
    vault:    ['Vault', () => nav('vault')],
    schedule: ['Schedule', () => nav('schedule')],
  };
  function nav(v) { document.querySelector('.nav-item[data-view="' + v + '"]')?.click(); }
  wrap.querySelectorAll('.db-hub[data-branch], .db-hubglow[data-branch], .db-title[data-branch]').forEach(el => {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    t.textContent = 'Open ' + OPEN[el.dataset.branch][0];
    el.appendChild(t);
  });
  // SWEEP-BRAIN: the glow ring round each hub (r 24; the hub is r 10) shows the pointer too, but it has
  // no data-branch, so a click on the ring (most of what looks clickable) did nothing. A click on a
  // ring now opens the screen of the hub at its centre.
  const hubFor = (glow) => [...wrap.querySelectorAll('.db-hub[data-branch]')]
    .find(h => h.getAttribute('cx') === glow.getAttribute('cx') && h.getAttribute('cy') === glow.getAttribute('cy'));
  wrap.addEventListener('click', (e) => {
    let el = e.target.closest && e.target.closest('.db-hub[data-branch], .db-hubglow[data-branch], .db-title[data-branch]');
    if (!el && e.target.closest) { const glow = e.target.closest('.db-hubglow'); if (glow) el = hubFor(glow); }
    if (el && OPEN[el.dataset.branch]) OPEN[el.dataset.branch][1]();
  });

  // ── Pause animation when nobody can see it ──
  const screenMain = document.getElementById('screen-main');
  function updatePaused() {
    const hidden = document.hidden || !document.hasFocus() ||
      view.classList.contains('hidden') || (screenMain && screenMain.classList.contains('hidden'));
    view.classList.toggle('db-paused', !!hidden);
  }
  document.addEventListener('visibilitychange', updatePaused);
  window.addEventListener('blur', updatePaused);
  window.addEventListener('focus', updatePaused);
  const attrObs = new MutationObserver(updatePaused);
  attrObs.observe(view, { attributes: true, attributeFilter: ['class'] });
  if (screenMain) attrObs.observe(screenMain, { attributes: true, attributeFilter: ['class'] });

  if (msgs) new MutationObserver(checkStarted).observe(msgs, { childList: true });

  view.classList.add('db-ready');
  setLayout();
  checkStarted();
  updatePaused();

  window.DashBrain = { busy, done, started: start };
})();
