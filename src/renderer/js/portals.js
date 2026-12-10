/**
 * portals.js — Quick Portal: DIU Teacher Portal and BLC in embedded webviews.
 * BUG-PT1 (2026-12-07): Back / Forward / Reload / Open-in-browser had no handlers and the
 * address bar never changed; tab clicks replaced the tab styling.
 */

'use strict';

const PortalsModule = (() => {
  let wired = false;
  let current = 'diu';

  const $ = (id) => document.getElementById(id);
  const view = () => $(current === 'diu' ? 'webview-diu' : 'webview-blc');
  const navBtn = (title) => document.querySelector(`#view-portal .portal-nav-btn[title="${title}"]`);

  function init() {
    if (wired) return;
    wired = true;
    const btnDiu = $('btn-portal-diu');
    const btnBlc = $('btn-portal-blc');
    if (!btnDiu || !btnBlc) return;

    btnDiu.addEventListener('click', () => show('diu'));
    btnBlc.addEventListener('click', () => show('blc'));

    navBtn('Back')?.addEventListener('click', () => { const w = view(); if (safe(() => w.canGoBack())) w.goBack(); });
    navBtn('Forward')?.addEventListener('click', () => { const w = view(); if (safe(() => w.canGoForward())) w.goForward(); });
    navBtn('Reload')?.addEventListener('click', () => { safe(() => view().reload()); });
    navBtn('Open in browser')?.addEventListener('click', () => {
      const url = safe(() => view().getURL()) || view().getAttribute('src');
      if (/^https:\/\//i.test(url)) window.open(url, '_blank');   // main process opens https links in the browser
    });

    ['webview-diu', 'webview-blc'].forEach(id => {
      const w = $(id);
      if (!w) return;
      const update = () => { if (w === view()) updateBar(); };
      w.addEventListener('did-navigate', update);
      w.addEventListener('did-navigate-in-page', update);
      w.addEventListener('did-start-loading', update);
      w.addEventListener('did-stop-loading', update);
      w.addEventListener('did-fail-load', (e) => {
        if (e.errorCode === -3 || !e.isMainFrame) return;   // -3 = aborted by a new navigation
        if (w === view()) {
          const bar = document.querySelector('#view-portal .portal-url');
          if (bar) bar.textContent = `Could not load (${e.errorDescription || 'no connection'}). Check the internet connection and press ↻.`;
        }
      });
    });
    updateBar();
  }

  function show(which) {
    current = which;
    $('btn-portal-diu').classList.toggle('active', which === 'diu');
    $('btn-portal-blc').classList.toggle('active', which === 'blc');
    $('webview-diu').classList.toggle('hidden', which !== 'diu');
    $('webview-blc').classList.toggle('hidden', which !== 'blc');
    updateBar();
  }

  function updateBar() {
    const w = view();
    const bar = document.querySelector('#view-portal .portal-url');
    if (!w || !bar) return;
    const url = safe(() => w.getURL()) || w.getAttribute('src') || '';
    const loading = safe(() => w.isLoading());
    bar.textContent = loading ? `Loading ${url} …` : url;
    const back = navBtn('Back'), fwd = navBtn('Forward');
    if (back) back.disabled = !safe(() => w.canGoBack());
    if (fwd) fwd.disabled = !safe(() => w.canGoForward());
  }

  // Webview methods throw until the guest page is attached
  function safe(fn) { try { return fn(); } catch (_) { return undefined; } }

  return { init, show };   // show('diu' | 'blc') is also used by chat "open BLC" (BUG-MR2)
})();

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'portal') PortalsModule.init();
  });
});
