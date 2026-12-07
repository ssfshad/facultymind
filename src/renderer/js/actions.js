/* ── Click actions ─────────────────────────────────────────────────────
 * The CSP has no 'unsafe-inline' in script-src, so markup cannot carry onclick="...".
 * An element names an action instead:  <button data-action="hide" data-arg="modal-id">
 * One delegated listener runs it. Loaded before the module scripts; the actions
 * look modules up at click time, so load order does not matter.
 */
(() => {
  const byId = (id) => document.getElementById(id);
  // top-level const in blooms.js: a shared global binding, not a window property
  const blooms = () => (typeof BloomsModule !== 'undefined' ? BloomsModule : null); // eslint-disable-line no-undef

  const ACTIONS = {
    // generic
    hide:        (el, arg) => { const t = byId(arg); if (t) t.classList.add('hidden'); },
    'pick-file': (el, arg) => { const t = byId(arg); if (t) t.click(); },
    print:       () => window.print(),
    'copy-text': (el, arg) => {
      const t = byId(arg);
      if (!t) return;
      navigator.clipboard.writeText(t.textContent.replace(/^"|"$/g, '').trim());
      el.textContent = '✓ Copied';
      el.classList.add('copied');
      setTimeout(() => { el.textContent = '📋 Copy'; el.classList.remove('copied'); }, 1500);
    },

    // screens
    'shadsync-manage': () => {
      const m = byId('modal-shadsync-data');
      if (m) m.classList.remove('hidden');
      if (window.ShadSyncModule && window.ShadSyncModule.renderDataForm) window.ShadSyncModule.renderDataForm();
    },
    'change-pin':      () => { if (window.openChangePinModal) window.openChangePinModal(); },
    'diu-refresh':     () => { if (typeof window.renderDiuResult === 'function') window.renderDiuResult(); },
    'vault-scroll':    (el, arg) => { if (window.VaultModule) window.VaultModule._scrollTo(Number(arg)); },
    'shadow-popover':  (el) => {
      if (blooms()) blooms()._shadowOpenPopover({ stopPropagation() {}, target: el }, el.dataset.id, el.dataset.verb);
    },
    'shadow-tier':     (el, arg) => { if (blooms()) blooms()._shadowSelectTier(arg); },
    'shadow-close':    () => { if (blooms()) blooms()._shadowClose(); },

    // DASH chat buttons (js/dash-actions.js)
    dash:              (el, arg) => { if (window.DashActions) window.DashActions.run(arg, el); },
  };

  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (fn) fn(el, el.dataset.arg, e);
    else console.warn('[actions] unknown action', el.dataset.action);
  });

  window.FMActions = ACTIONS;   // for tests and the console
})();
