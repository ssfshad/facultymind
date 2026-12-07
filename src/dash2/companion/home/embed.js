/* embed.js — the DASH 2.0 dashboard inside FacultyMind's DASH tab (DASH2-4).
 *
 * FacultyMind loads this page in a <webview> as index.html?embed=fm&view=<v>&theme=<t>.
 * Loaded first, before home.js:
 *   - embed mode: no rail (FacultyMind's sub-tab bar replaces it), theme from the host
 *   - the gate: home.js makes no home:* call until the host answers. While DASH 2.0 is
 *     still starting (or is missing from this build) the page shows one calm card,
 *     "DASH is starting…" / "DASH is not available right now", never an IPC error.
 * The pure parts (parseEmbed, isHostMissing, waitForHost) are unit-tested under Node.
 */
(function (root) {
  'use strict';
  const VIEWS = ['start', 'mydash', 'saved', 'map', 'folders', 'settings'];

  function parseEmbed(search) {
    const q = new URLSearchParams(String(search || ''));
    const view = q.get('view');
    return {
      embedded: q.get('embed') === 'fm',
      view: VIEWS.includes(view) ? view : 'start',
      theme: q.get('theme') === 'light' ? 'light' : 'dark',
    };
  }

  /** The host has not registered home:* yet (or this build has no DASH 2.0). */
  function isHostMissing(err) {
    return /No handler registered for 'home:/.test(String((err && err.message) || err || ''));
  }

  /**
   * Probe until the host answers. Missing-host errors wait and retry; any other
   * answer (a value, or a real error from a registered handler) means the host is up.
   * Resolves { ok: true } or { ok: false } after `tries` misses.
   */
  async function waitForHost(probe, opts) {
    const o = Object.assign({ tries: 40, delayMs: 1000, onWait: () => {}, sleep: ms => new Promise(r => setTimeout(r, ms)) }, opts || {});
    for (let i = 0; i < o.tries; i++) {
      try { await probe(); return { ok: true, attempts: i + 1 }; }
      catch (err) { if (!isHostMissing(err)) return { ok: true, attempts: i + 1 }; }
      o.onWait(i + 1);
      if (i < o.tries - 1) await o.sleep(o.delayMs);
    }
    return { ok: false, attempts: o.tries };
  }

  // DASH-UI8: the AI picker ("What do you have?") inside FacultyMind. FacultyMind's own
  // names for the AI sources, and when the picker shows at all:
  //   'full'   the whole card (outside FacultyMind: nothing chosen yet, or nothing ready)
  //   'line'   one quiet line (inside FacultyMind: no AI answers DASH yet)
  //   'hidden' an AI already answers: the sub-tab shows its own content only
  const AI_NAMES = { 'claude-code': 'Claude (my login)', gemini: 'Gemini', local: 'Local AI' };
  function aiPicker(status, embedded) {
    if (!status) return 'hidden';
    if (!embedded) return (!status.choice || status.none) ? 'full' : 'hidden';
    return status.none ? 'line' : 'hidden';
  }

  const api = { VIEWS, parseEmbed, isHostMissing, waitForHost, AI_NAMES, aiPicker };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ── In the page ──
  const doc = root.document;
  const cfg = parseEmbed(root.location.search);
  if (cfg.embedded) doc.documentElement.classList.add('fm-embed');
  doc.documentElement.setAttribute('data-theme', cfg.theme);

  function waitCard(state) {
    const card = doc.getElementById('fm-wait');
    if (!card) return;
    card.hidden = state === 'ok';
    doc.body.classList.toggle('fm-waiting', state !== 'ok');
    const title = doc.getElementById('fm-wait-title');
    const line = doc.getElementById('fm-wait-line');
    const retry = doc.getElementById('fm-wait-retry');
    if (state === 'waiting') {
      title.textContent = 'DASH is starting…';
      line.textContent = 'Voice, memory and your saved things load in a few seconds.';
      retry.hidden = true;
    } else if (state === 'missing') {
      title.textContent = 'DASH is not available right now';
      line.textContent = 'The DASH chat still works. Try again in a moment, or restart FacultyMind.';
      retry.hidden = false;
    }
  }

  const gate = {
    embedded: cfg.embedded, view: cfg.view, theme: cfg.theme, ready: false, AI_NAMES, aiPicker,
    whenHost(probe, boot) {
      const go = () => waitForHost(probe, { onWait: () => waitCard('waiting') }).then(r => {
        if (!r.ok) { waitCard('missing'); return; }
        gate.ready = true;
        waitCard('ok');
        boot();
      });
      const retry = doc.getElementById('fm-wait-retry');
      if (retry) retry.addEventListener('click', () => { waitCard('waiting'); go(); });
      go();
    },
  };
  root.fmEmbed = gate;

  // Theme follows FacultyMind's toggle without a reload.
  if (root.home && root.home.on) {
    root.home.on('home:theme', t => doc.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark'));
  }
})(typeof window !== 'undefined' ? window : globalThis);
