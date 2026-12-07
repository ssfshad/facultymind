/* dash-tabs.js — DASH tab sub-tabs (DASH2-4).
 *
 *   Chat · Dashboard · My DASH · Saved · Map · Folders · DASH Settings
 *
 * Chat is today's DASH screen (brain, branches, chips, chat), never touched: the
 * other sub-tabs lay #d2-pane over it (#view-chat.d2-on hides the chat with
 * visibility only, so the conversation, input and scroll stay exactly as they were).
 * The pane holds DASH 2.0's dashboard (src/dash2/companion/home) in a <webview>,
 * created on the first non-Chat sub-tab and only once the host says DASH 2.0 is ready
 * (api.dash2.home() / onReady). Until then: "DASH is starting…" or "not available".
 * Sub-tab switches after that go to the page as webview.send('home:view'); the page
 * reports its own switches back (ipc-message 'home:view-changed').
 * main/dash2-view.js locks the guest down (preload, sandbox, no navigation, no popups).
 */
(function (root) {
  'use strict';
  const TABS = ['chat', 'start', 'mydash', 'saved', 'map', 'folders', 'settings'];

  /** The webview src: the home page plus what it needs to know at load. */
  function srcFor(url, view, theme) {
    const v = TABS.includes(view) && view !== 'chat' ? view : 'start';
    return String(url).split(/[?#]/)[0] + '?embed=fm&view=' + v + '&theme=' + (theme === 'light' ? 'light' : 'dark');
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { TABS, srcFor }; return; }

  const doc = root.document;
  const $ = (id) => doc.getElementById(id);
  const viewChat = $('view-chat');
  const bar = $('d2-bar');
  const pane = $('d2-pane');
  if (!viewChat || !bar || !pane) return;
  const api = root.api && root.api.dash2;

  let current = 'chat';
  let wv = null;           // the <webview>, once created
  let wvLoaded = false;    // dom-ready fired
  let queued = null;       // view to send once loaded
  let ready = null;        // host readiness (null = not asked yet)
  let homeUrl = null;
  let asking = false;
  let waits = 0;
  let waitTimer = null;

  const theme = () => (doc.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');

  function mark(tab) {
    for (const b of bar.querySelectorAll('[data-d2tab]')) {
      const on = b.dataset.d2tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  function state(kind) {
    const box = $('d2-state');
    if (!kind) { box.hidden = true; return; }
    box.hidden = false;
    box.dataset.state = kind;
    if (kind === 'starting') {
      $('d2-state-title').textContent = 'DASH is starting…';
      $('d2-state-line').textContent = 'Voice, memory and your saved things load in a few seconds. Chat works already.';
    } else {
      $('d2-state-title').textContent = 'DASH is not available right now';
      $('d2-state-line').textContent = 'The DASH chat still works. Try again in a moment, or restart FacultyMind.';
    }
    $('d2-state-retry').hidden = kind !== 'missing';
  }

  function sendView(view) {
    if (!wv) return;
    if (!wvLoaded) { queued = view; return; }
    try { wv.send('home:view', { view }); } catch (_) {}
  }

  function create(view) {
    wv = doc.createElement('webview');
    wv.className = 'd2-webview';
    wv.setAttribute('src', srcFor(homeUrl, view, theme()));
    wv.addEventListener('dom-ready', () => {
      wvLoaded = true;
      if (queued && queued !== view) sendView(queued);
      queued = null;
    });
    wv.addEventListener('ipc-message', (e) => {
      if (e.channel !== 'home:view-changed') return;
      const v = String((e.args && e.args[0]) || '');
      if (TABS.includes(v) && v !== 'chat' && current !== 'chat' && v !== current) { current = v; mark(v); }
    });
    wv.addEventListener('did-fail-load', (e) => {
      if (e.isMainFrame === false || e.errorCode === -3) return;   // -3: aborted, not a failure
      drop(); state('missing');
    });
    wv.addEventListener('render-process-gone', () => { drop(); if (current !== 'chat') state('missing'); });
    pane.appendChild(wv);
  }

  function drop() {
    if (wv) { try { wv.remove(); } catch (_) {} }
    wv = null; wvLoaded = false; queued = null;
  }

  async function ensure(view) {
    if (wv) { state(null); sendView(view); return; }
    if (ready !== true || !homeUrl) {
      if (!api || !api.home) { state('missing'); return; }
      if (asking) return;
      asking = true;
      try {
        const info = await api.home();
        homeUrl = info && info.url;
        ready = !!(info && info.ready && homeUrl);
      } catch (_) {
        ready = null; state('missing'); return;
      } finally { asking = false; }
    }
    if (current === 'chat') return;
    if (!ready) {
      // The host pushes dash2:ready; ask again too, in case that push was missed.
      if (++waits > 40) { waits = 0; state('missing'); return; }
      state('starting');
      clearTimeout(waitTimer);
      waitTimer = setTimeout(() => { if (current !== 'chat' && !wv) ensure(current); }, 3000);
      return;
    }
    waits = 0;
    state(null);
    create(current);
  }

  function select(tab) {
    if (!TABS.includes(tab)) tab = 'start';
    current = tab;
    mark(tab);
    if (tab === 'chat') {
      viewChat.classList.remove('d2-on');
      pane.hidden = true;
      return;
    }
    viewChat.classList.add('d2-on');
    pane.hidden = false;
    ensure(tab);
  }

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-d2tab]');
    if (b) select(b.dataset.d2tab);
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.indexOf(current) + (e.key === 'ArrowRight' ? 1 : -1);
    const next = TABS[(i + TABS.length) % TABS.length];
    select(next);
    const b = bar.querySelector('[data-d2tab="' + next + '"]');
    if (b) b.focus();
  });
  $('d2-state-retry').addEventListener('click', () => { ready = null; state('starting'); ensure(current); });

  // Theme follows FacultyMind's toggle without reloading the page.
  new MutationObserver(() => {
    if (wv && wvLoaded) { try { wv.send('home:theme', theme()); } catch (_) {} }
  }).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  if (api) {
    // "Open the dashboard" from DASH 2.0 (tray, voice): FacultyMind's DASH tab, that sub-tab.
    if (api.onShow) api.onShow((p) => {
      if (typeof root.showView === 'function') root.showView('chat');
      select((p && p.view) || 'start');
    });
    if (api.onReady) api.onReady((p) => {
      const was = ready;
      ready = !!(p && p.ready);
      if (ready && !was && current !== 'chat' && !wv) ensure(current);
    });
  }

  root.DashTabs = { select, current: () => current };
})(typeof window !== 'undefined' ? window : globalThis);
