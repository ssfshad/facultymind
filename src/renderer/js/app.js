/**
 * app.js — Main renderer entry point
 * Orchestrates: screen routing, sidebar nav, init sequence
 */

'use strict';

// ─── Screen & View Routing ────────────────────────────────────────────────────

// ─── Theme Toggle (read before render to prevent flash) ───────────────────────
// TITLEBAR-THEME: the native minimise / maximise / close buttons (the window's title bar overlay) take the
// theme's colours too; they stayed dark in the light theme. An older preload without the call is ignored.
function applyTitleBarTheme(theme) {
  try {
    const w = window.api && window.api.window;
    if (w && typeof w.setTitleBarTheme === 'function') w.setTitleBarTheme(theme === 'light' ? 'light' : 'dark');
  } catch (_) { /* the buttons keep their colours; the page itself is themed */ }
}

(function initTheme() {
  const saved = localStorage.getItem('fm-theme');
  if (saved === 'light') document.documentElement.setAttribute('data-theme', 'light');
  applyTitleBarTheme(saved === 'light' ? 'light' : 'dark');
})();

const screens = {
  onboarding: document.getElementById('screen-onboarding'),
  recovery:   document.getElementById('screen-recovery'),   // SHELL-P3
  pinLock:    document.getElementById('screen-pin-lock'),
  main:       document.getElementById('screen-main'),
};

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.add('hidden'));
  if (screens[name]) screens[name].classList.remove('hidden');
}

let _viewTransitioning = false;
let _finishViewSwitch = null;
// SWEEP-VIEW-SWITCH: a switch used to finish only in the views' animationend. That event never comes
// when the window is covered or minimised (Chromium pauses CSS animations there), under reduced
// motion, or without an animation rule: the old view stayed on screen next to the new one and the
// following switches misbehaved. The animation is decoration now: a timer finishes the same work
// exactly once (the animations take 180 ms), and a new switch first finishes the one still running.
const VIEW_SWITCH_MS = 250;

function showView(name) {
  const nextView = document.getElementById(`view-${name}`);
  if (!nextView) return;
  if (_finishViewSwitch) _finishViewSwitch();
  const currentView = document.querySelector('.view:not(.hidden)');

  // Same view: nothing to do
  if (currentView === nextView) return;

  _viewTransitioning = true;
  let finished = false;
  let enterTimer = null;
  const onOut = (e) => {
    if (finished || (e && e.target !== currentView)) return;
    currentView.classList.add('hidden');
    currentView.classList.remove('page-exit');
  };
  const onIn = (e) => { if (!e || e.target === nextView) finish(); };
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(enterTimer);
    clearTimeout(doneTimer);
    if (currentView) currentView.removeEventListener('animationend', onOut);
    nextView.removeEventListener('animationend', onIn);
    document.querySelectorAll('.view').forEach(v => {
      if (v !== nextView) v.classList.add('hidden');
      v.classList.remove('page-enter', 'page-exit');
    });
    nextView.classList.remove('hidden');
    _viewTransitioning = false;
    if (_finishViewSwitch === finish) _finishViewSwitch = null;
    // Trigger fadeUp cleanup on cards
    nextView.querySelectorAll('.animate-fadeUp').forEach(el => {
      el.addEventListener('animationend', function onFade() {
        el.removeEventListener('animationend', onFade);
        el.classList.add('animated');
      }, { once: true });
    });
  };
  _finishViewSwitch = finish;
  const doneTimer = setTimeout(finish, VIEW_SWITCH_MS);

  // Animate out current view
  if (currentView) {
    currentView.classList.add('page-exit');
    currentView.addEventListener('animationend', onOut);
  } else {
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  }

  // Animate in next view (slight delay to let exit start)
  enterTimer = setTimeout(() => {
    if (finished) return;
    nextView.classList.remove('hidden');
    nextView.classList.add('page-enter');
    nextView.addEventListener('animationend', onIn);
  }, 20);

  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.view === name);
  });

  // Toggle floating chat bubble: hidden on DASH AI view, visible on all others
  const fcRoot = document.getElementById('fc-root');
  if (fcRoot) {
    if (name === 'chat') {
      // Close floating panel if open, then hide bubble
      const fcPanel = document.getElementById('fc-panel');
      const fcBubble = document.getElementById('fc-bubble');
      if (fcPanel) fcPanel.classList.add('hidden');
      if (fcBubble) fcBubble.classList.remove('fc-open');
      fcRoot.classList.add('hidden');
    } else {
      fcRoot.classList.remove('hidden');
    }
  }

  // Log module navigation for Cortex activity tracking
  if (window.api && window.api.cortex) {
    window.api.cortex.log('module_visit', name, { view: name });
  }
}

// ─── Window Controls ──────────────────────────────────────────────────────────

document.getElementById('btn-minimize').addEventListener('click', () => window.api.window.minimize());
document.getElementById('btn-maximize').addEventListener('click', () => window.api.window.maximize());
document.getElementById('btn-close').addEventListener('click',    () => window.api.window.close());

// ─── Sidebar Navigation ───────────────────────────────────────────────────────

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (!item.dataset.view) return; // skip non-nav items like theme toggle
    showView(item.dataset.view);
    if (item.dataset.view === 'diu-portal') initDiuPortal();
  });
});

// ─── Theme Toggle ─────────────────────────────────────────────────────────────

const MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/></svg>';
const SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';

const themeBtn = document.getElementById('btn-theme-toggle');
if (themeBtn) {
  themeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const html = document.documentElement;
    html.classList.add('theme-transitioning');
    const isLight = html.getAttribute('data-theme') === 'light';
    if (isLight) {
      html.removeAttribute('data-theme');
      localStorage.setItem('fm-theme', 'dark');
      themeBtn.querySelector('.nav-icon').innerHTML = MOON_SVG;
      applyTitleBarTheme('dark');
    } else {
      html.setAttribute('data-theme', 'light');
      localStorage.setItem('fm-theme', 'light');
      themeBtn.querySelector('.nav-icon').innerHTML = SUN_SVG;
      applyTitleBarTheme('light');
    }
    setTimeout(() => html.classList.remove('theme-transitioning'), 300);
  });
  // Set correct icon on load
  if (localStorage.getItem('fm-theme') === 'light') {
    themeBtn.querySelector('.nav-icon').innerHTML = SUN_SVG;
  }
}

// TIME-FMT (Shad, 2026-12-11): class times as 12-hour (default, as on the DIU routine) or 24-hour.
// Settings → Time format. Stored on this PC only; the database keeps HH:MM.
window.fmTimeFormat = () => (localStorage.getItem('fm-time-format') === '24' ? '24' : '12');
window.fmTime = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  if (!m) return hhmm || '';
  if (window.fmTimeFormat() === '24') return `${m[1].padStart(2, '0')}:${m[2]}`;
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};
(function initTimeFormat() {
  const radios = document.querySelectorAll('input[name="time-format"]');
  if (!radios.length) return;
  radios.forEach(r => {
    r.checked = r.value === window.fmTimeFormat();
    r.addEventListener('change', () => {
      if (!r.checked) return;
      localStorage.setItem('fm-time-format', r.value);
      if (typeof ScheduleModule !== 'undefined' && ScheduleModule.reload) ScheduleModule.reload();
    });
  });
})();

// SET-UI (2026-12-11): the Settings screen is five sections with a sticky nav on the left.
(function initSettingsNav() {
  const nav = document.getElementById('settings-nav');
  const screen = document.getElementById('view-settings');
  if (!nav || !screen) return;
  const links = [...nav.querySelectorAll('a[data-target]')];
  const mark = (cur) => links.forEach(l => l.classList.toggle('active', l === cur));
  links.forEach(a => a.addEventListener('click', (e) => {
    e.preventDefault();
    const t = document.getElementById(a.dataset.target);
    if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    mark(a);
  }));
  screen.addEventListener('scroll', () => {
    const top = screen.getBoundingClientRect().top;
    let cur = links[0];
    for (const a of links) {
      const t = document.getElementById(a.dataset.target);
      if (t && t.getBoundingClientRect().top - top <= 140) cur = a;
    }
    if (screen.scrollTop + screen.clientHeight >= screen.scrollHeight - 4) cur = links[links.length - 1];
    mark(cur);
  }, { passive: true });
})();

// ─── Activity — reset session timer on any interaction ───────────────────────

document.addEventListener('mousemove', () => window.api.auth.resetSessionTimer());
document.addEventListener('keydown',   () => window.api.auth.resetSessionTimer());

// Poll session state every 30s — if timed out, show PIN lock
setInterval(async () => {
  try {
    if (window.__dbRecovery) return;   // SHELL-P3: the recovery screen stays until the database is back
    const { active } = await window.api.auth.session();
    if (!active) {
      const first = await window.api.auth.isFirstLaunch();
      if (!first) {
        if (!window.__pinLockInited) {
          window.__pinLockInited = true;
          initPinLock(() => {
            showScreen('main');
          });
        }
        showScreen('pinLock');
      }
    }
  } catch (e) {
    console.error('[session poll]', e);
  }
}, 30_000);

// ─── Renderer error logging ──────────────────────────────────────────────────
window.addEventListener('error', (e) => {
  try { window.api?.cortex?.log('renderer_error', 'app', { message: e.message, source: e.filename, line: e.lineno }); } catch (_) {}
});
window.addEventListener('unhandledrejection', (e) => {
  try { window.api?.cortex?.log('renderer_error', 'app', { message: String(e.reason) }); } catch (_) {}
});

// ─── Initialisation ───────────────────────────────────────────────────────────

async function init() {
  // SHELL-P3: a database that could not be opened or failed its check gets the recovery screen, never onboarding
  let db = null;
  try { db = await window.api.db.status(); } catch (_) { /* carry on as before */ }
  if (db && db.status && db.status !== 'ok') {
    window.__dbRecovery = true;
    showScreen('recovery');
    initRecovery(db);
    return;
  }

  const isFirst = await window.api.auth.isFirstLaunch();

  if (isFirst) {
    showScreen('onboarding');
    initOnboarding();
    return;
  }

  showScreen('pinLock');
  window.__pinLockInited = true;
  initPinLock(() => {
    showScreen('main');
    initMainApp();
  });
}

// ─── Onboarding ───────────────────────────────────────────────────────────────

function initOnboarding() {
  const pinStep  = document.getElementById('onboard-step-pin');
  const keysStep = document.getElementById('onboard-step-keys');

  // PIN input auto-advance
  setupPinInputs('pin-create-inputs', () => {
    const nextGroup = document.getElementById('pin-confirm-inputs');
    if (nextGroup) nextGroup.querySelector('.pin-digit').focus();
  });
  setupPinInputs('pin-confirm-inputs', () => {
    document.getElementById('btn-setup-pin').focus();
  });

  document.getElementById('btn-setup-pin').addEventListener('click', async () => {
    const pin1 = getPinValue('pin-create-inputs');
    const pin2 = getPinValue('pin-confirm-inputs');
    const err  = document.getElementById('onboard-pin-error');

    if (pin1.length < 4) { showError(err, 'PIN must be at least 4 digits'); return; }
    if (pin1 !== pin2)   { showError(err, 'PINs do not match'); return; }

    const result = await window.api.auth.setupPin(pin1);
    if (!result.ok) { showError(err, result.error || 'Failed to set PIN'); return; }

    err.classList.add('hidden');
    pinStep.classList.add('hidden');
    keysStep.classList.remove('hidden');
  });

  document.getElementById('btn-save-keys').addEventListener('click', async () => {
    const claudeKey = document.getElementById('key-claude').value.trim();
    const openaiKey = document.getElementById('key-openai').value.trim();
    const geminiKey = document.getElementById('key-gemini').value.trim();
    const err       = document.getElementById('onboard-key-error');

    // SWEEP-ONBOARD (B-4): the default AI is the Claude login on this computer, which needs no key, yet
    // this step refused to go on without an sk-ant- key ("required to use AI features"). Keys are
    // optional now; a key that is typed is still checked for its shape before it is saved.

    // Format validation (QA-005)
    if (claudeKey && !claudeKey.startsWith('sk-ant-')) {
      showError(err, 'Claude key should start with “sk-ant-” — check console.anthropic.com'); return;
    }
    if (openaiKey && !openaiKey.startsWith('sk-')) {
      showError(err, 'OpenAI key should start with “sk-” — check platform.openai.com'); return;
    }
    if (geminiKey && !geminiKey.startsWith('AIza')) {
      showError(err, 'Gemini key should start with “AIza” — check aistudio.google.com'); return;
    }

    err.classList.add('hidden');
    if (claudeKey) await window.api.keys.save('claude', claudeKey);
    if (openaiKey) await window.api.keys.save('openai', openaiKey);
    if (geminiKey) await window.api.keys.save('gemini', geminiKey);

    showScreen('main');
    initMainApp();
  });

  document.getElementById('btn-skip-keys').addEventListener('click', () => {
    showScreen('main');
    initMainApp();
  });
}

// ─── Database recovery (SHELL-P3) ─────────────────────────────────────────────
// In place of onboarding when the database could not be opened or failed its check. Nothing here
// deletes data: a restore or "start fresh" moves the old file aside (facultymind.db.damaged-<date>).

const RECOVERY_TEXT = {
  corrupt:          ['Your database is damaged', 'FacultyMind found errors in its database file. This can happen after a power cut or a crash. Restore a backup, or start fresh: the damaged file stays in the data folder.'],
  empty:            ['Your database file is empty', 'The database file is there but holds nothing, which can happen after a power cut. Restore a backup, or start fresh.'],
  migration:        ['Your database could not be updated', 'This version of FacultyMind could not update your database. Restore a backup, or start fresh: the old file stays in the data folder.'],
  'file-missing':   ['Your database is missing', 'The database file is not in the data folder (an antivirus program may have moved it). Restore a backup, or start fresh.'],
  'folder-missing': ['Your data folder is not available', 'FacultyMind keeps your data in the folder below, which is not there right now. If it is on a USB drive or a network folder, connect it and restart FacultyMind. You can also restore a backup, or use the standard folder instead.'],
  locked:           ['Your database is in use', 'Another program is using the database file, such as a backup or an antivirus scan. Close it and restart FacultyMind.'],
  permission:       ['FacultyMind may not open its database', 'Windows did not let FacultyMind open the database file. Restart the computer and try again, or restore a backup.'],
  disk:             ['Your database could not be read', 'Windows reported a problem reading the disk. Restore a backup, or have the disk checked.'],
  engine:           ['FacultyMind could not start its database', 'Part of FacultyMind did not load. Reinstall FacultyMind; your data folder is not touched.'],
};

function initRecovery(st) {
  const $ = (id) => document.getElementById(id);
  const [title, text] = RECOVERY_TEXT[st.reason] || ['Your database could not be opened', 'Restore a backup, or start fresh. Nothing is deleted.'];
  $('recovery-title').textContent = title;
  $('recovery-text').textContent = text;
  $('recovery-folder').textContent = st.folder ? `Data folder: ${st.folder}` : '';
  const err = $('recovery-error');
  const fail = (msg) => showError(err, msg);
  const backups = Array.isArray(st.backups) ? st.backups : [];

  const list = $('recovery-backup-list');
  list.textContent = '';
  for (const b of backups) {
    const o = document.createElement('option');
    o.value = b.name;
    const day = new Date(`${b.date}T12:00:00`);
    const size = b.size >= 1048576 ? `${(b.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b.size / 1024))} KB`;
    o.textContent = `${isNaN(day) ? b.date : day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} (${size})`;
    list.appendChild(o);
  }
  $('recovery-backup-row').classList.toggle('hidden', !backups.length);
  $('recovery-no-backups').classList.toggle('hidden', !!backups.length);
  if (st.reason === 'folder-missing') $('btn-recovery-fresh').textContent = 'Use the standard folder instead';

  const restore = async (opts) => {
    err.classList.add('hidden');
    let r = null;
    try { r = await window.api.db.import(opts); } catch (_) { r = { ok: false, error: 'The restore did not finish.' }; }
    if (r && r.ok) { location.reload(); return; }
    if (r && r.needsPassphrase) {
      $('recovery-pass').classList.remove('hidden');
      $('recovery-passphrase').focus();
      if (r.error) fail(r.error);
      return;
    }
    if (r && r.error && r.error !== 'Cancelled') fail(r.error);
  };

  $('btn-recovery-backup').addEventListener('click', () => { if (list.value) restore({ backup: list.value }); });
  $('btn-recovery-file').addEventListener('click', () => restore({}));
  $('btn-recovery-unlock').addEventListener('click', () => {
    const pp = $('recovery-passphrase').value;
    if (pp.length < 8) { fail('The passphrase has at least 8 characters.'); return; }
    restore({ passphrase: pp });
  });
  $('btn-recovery-folder').addEventListener('click', async () => {
    let r = null;
    try { r = await window.api.db.openFolder(); } catch (_) { /* below */ }
    if (!r || !r.ok) fail((r && r.error) || 'The folder could not be opened.');
  });
  $('btn-recovery-fresh').addEventListener('click', async () => {
    const question = st.reason === 'folder-missing'
      ? 'Use FacultyMind\'s standard data folder from now on?\n\nThe missing folder is not touched: if it comes back, its database is still there.'
      : 'Start fresh with a new, empty FacultyMind?\n\nThe old database file stays in the data folder, renamed facultymind.db.damaged-<date>. Nothing is deleted.';
    if (!window.confirm(question)) return;
    let r = null;
    try { r = await window.api.db.startFresh(); } catch (_) { /* below */ }
    if (r && r.ok) { location.reload(); return; }
    fail((r && r.error) || 'FacultyMind could not start fresh. Nothing was deleted.');
  });
}

// ─── PIN Lock ─────────────────────────────────────────────────────────────────

function initPinLock(onSuccess) {
  setupPinInputs('pin-lock-inputs', async () => {
    const pin    = getPinValue('pin-lock-inputs');
    const err    = document.getElementById('pin-lock-error');
    const result = await window.api.auth.verifyPin(pin);
    if (result.ok) {
      err.classList.add('hidden');
      onSuccess();
    } else {
      // Shows specific lockout message or generic wrong-PIN message
      showError(err, result.error || 'Incorrect PIN');
      clearPinInputs('pin-lock-inputs');
    }
  });
}

// ─── Main App ─────────────────────────────────────────────────────────────────

// Shad, 2026-12-07: Email, Vault and both portals are core features again and always shown.
// The Settings switch now only controls the background assistant (Cortex check-ins).
async function applyLabs() {
  let enabled = false, forced = false;
  try { ({ enabled, forced } = await window.api.labs.get()); } catch (_) {}
  const t = document.getElementById('labs-toggle');
  if (t) { t.checked = enabled; t.disabled = forced; }
  return enabled;
}

function initLabsToggle() {
  const t = document.getElementById('labs-toggle');
  if (!t || t.dataset.wired) return;
  t.dataset.wired = '1';
  t.addEventListener('change', async () => {
    await window.api.labs.set(t.checked);
    await applyLabs();
    const s = document.getElementById('labs-status');
    if (s) s.textContent = t.checked
      ? 'On: the background assistant sends check-ins and daily summaries. Restart FacultyMind to start it.'
      : 'Off: no background assistant. Restart FacultyMind to stop one that is already running.';
  });
}

// EMAIL-MEMORY: 'Remember my emails on this laptop' (default on), counts, export, delete
async function refreshEmailMemory() {
  const s = document.getElementById('email-memory-status');
  const t = document.getElementById('email-memory-toggle');
  let st = null;
  try { st = await window.api.emailMemory.status(); } catch (_) {}
  if (!st || !st.ok) { if (s) s.textContent = 'Email memory is not available.'; return; }
  if (t) t.checked = !!st.enabled;
  if (s) s.textContent = st.total
    ? `${st.total} emails remembered (${st.incoming} received, ${st.sent} sent)${st.oldest ? `, since ${String(st.oldest).slice(0, 10)}` : ''}.`
    : (st.enabled ? 'No emails remembered yet. They are saved as Gmail syncs.' : 'Off: new emails are not remembered.');
}

function initEmailMemory() {
  const t = document.getElementById('email-memory-toggle');
  if (!t || t.dataset.wired) return;
  t.dataset.wired = '1';
  t.addEventListener('change', async () => { await window.api.emailMemory.setEnabled(t.checked); refreshEmailMemory(); });
  document.getElementById('email-memory-export')?.addEventListener('click', async () => {
    const r = await window.api.emailMemory.exportMd();
    const s = document.getElementById('email-memory-status');
    if (s && r) s.textContent = r.ok ? `Exported ${r.count} emails to ${r.path}` : (r.error === 'Cancelled' ? s.textContent : `Export failed: ${r.error}`);
  });
  document.getElementById('email-memory-delete')?.addEventListener('click', async () => {
    let st = null;
    try { st = await window.api.emailMemory.status(); } catch (_) {}
    const n = st && st.ok ? st.total : 0;
    if (!window.confirm(`Delete all ${n} remembered emails from this laptop? Your Gmail is not touched.`)) return;
    const r = await window.api.emailMemory.remove();
    await refreshEmailMemory();
    const s = document.getElementById('email-memory-status');
    if (s && r && r.ok) s.textContent = `Deleted ${r.deleted} remembered emails. ` + s.textContent;
  });
  refreshEmailMemory();
}

function initMainApp() {
  showView('chat');
  initChat();
  initSettings();
  loadModelBadge();
  applyLabs();
  initLabsToggle();
  initEmailMemory();

  if (window.api && window.api.ai.onNavigate) {
    window.api.ai.onNavigate((route) => {
      showView(route);
    });
  }
}

// ─── PIN Input Helpers ────────────────────────────────────────────────────────

function setupPinInputs(containerId, onComplete) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const inputs = Array.from(container.querySelectorAll('.pin-digit'));

  inputs.forEach((input, i) => {
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(-1);
      input.classList.toggle('filled', !!input.value);
      if (input.value && i < inputs.length - 1) inputs[i + 1].focus();
      if (i === inputs.length - 1 && input.value && onComplete) onComplete();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !input.value && i > 0) inputs[i - 1].focus();
    });
  });

  // Auto-focus first input
  inputs[0]?.focus();
}

function getPinValue(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return '';
  return Array.from(container.querySelectorAll('.pin-digit'))
    .map(i => i.value).join('');
}

function clearPinInputs(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const inputs = Array.from(container.querySelectorAll('.pin-digit'));
  inputs.forEach(i => { i.value = ''; i.classList.remove('filled'); });
  inputs[0]?.focus();
}

function showError(el, msg) {
  el.textContent = msg;
  el.classList.remove('hidden');
}

// ─── Model badge ──────────────────────────────────────────────────────────────

async function loadModelBadge() {
  const model = await window.api.ai.getActiveModel();
  const badge = document.getElementById('model-badge');
  if (badge) {
    const displayMap = { 
      'claude-login': 'Claude (my login)',
      claude: 'Claude API',
      gpt4o: 'GPT-4o', 
      gemini: 'Gemini', 
      openrouter: 'OpenRouter',
      ollama: 'Local AI'
    };
    const displayName = displayMap[model] || model;
    badge.innerHTML = `<span class="status-dot"></span>${displayName}`;
  }
}

// ─── Load external modules ────────────────────────────────────────────────────

function initChat() {
  if (typeof ChatModule !== 'undefined') ChatModule.init();
}

function initSettings() {
  if (typeof SettingsModule !== 'undefined') SettingsModule.init();
}

// ─── PIN Change (QA-011) ─────────────────────────────────────────────────────

function openChangePinModal() {
  const overlay = document.createElement('div');
  overlay.className = 'modal';
  overlay.id = 'modal-change-pin';
  overlay.innerHTML = `
    <div class="modal-card">
      <h3>Change PIN</h3>
      <p style="color:var(--text-dim);font-size:13px;margin-bottom:8px">
        Enter your current PIN to continue.
      </p>
      <div class="form-row">
        <label>Current PIN</label>
        <div class="pin-inputs" id="change-pin-current"></div>
      </div>
      <div class="form-row">
        <label>New PIN</label>
        <div class="pin-inputs" id="change-pin-new"></div>
      </div>
      <div class="form-row">
        <label>Confirm New PIN</label>
        <div class="pin-inputs" id="change-pin-confirm"></div>
      </div>
      <div id="change-pin-error" class="error-msg hidden"></div>
      <div class="modal-actions">
        <button class="btn-ghost"   id="change-pin-cancel">Cancel</button>
        <button class="btn-primary" id="change-pin-save">Change PIN</button>
      </div>
    </div>
  `;

  // Build 4-digit PIN inputs
  ['change-pin-current','change-pin-new','change-pin-confirm'].forEach(id => {
    const wrap = overlay.querySelector(`#${id}`);
    for (let i = 0; i < 4; i++) {
      const inp = document.createElement('input');
      inp.type = 'password';
      inp.maxLength = 1;
      inp.inputMode = 'numeric';
      inp.className = 'pin-digit';
      inp.style.userSelect = 'text';
      wrap.appendChild(inp);
    }
  });
  
  setupPinInputs('change-pin-current', () => {
    overlay.querySelector('#change-pin-new .pin-digit').focus();
  });
  setupPinInputs('change-pin-new', () => {
    overlay.querySelector('#change-pin-confirm .pin-digit').focus();
  });
  setupPinInputs('change-pin-confirm', () => {
    overlay.querySelector('#change-pin-save').focus();
  });

  document.body.appendChild(overlay);
  overlay.querySelector('#change-pin-cancel').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

  overlay.querySelector('#change-pin-save').addEventListener('click', async () => {
    const errEl   = overlay.querySelector('#change-pin-error');
    const current = Array.from(overlay.querySelectorAll('#change-pin-current .pin-digit')).map(i => i.value).join('');
    const newPin  = Array.from(overlay.querySelectorAll('#change-pin-new .pin-digit')).map(i => i.value).join('');
    const confirm = Array.from(overlay.querySelectorAll('#change-pin-confirm .pin-digit')).map(i => i.value).join('');

    if (current.length < 4) { showError(errEl, 'Enter your current 4-digit PIN'); return; }
    if (newPin.length  < 4) { showError(errEl, 'New PIN must be at least 4 digits'); return; }
    if (newPin !== confirm) { showError(errEl, 'New PINs do not match'); return; }

    // Verify current PIN first
    const check = await window.api.auth.verifyPin(current);
    if (!check.ok) { showError(errEl, check.error || 'Current PIN is incorrect'); return; }

    // Set new PIN (main checks the current PIN again — BUG-A3)
    const result = await window.api.auth.setupPin(newPin, current);
    if (!result.ok) { showError(errEl, result.error || 'Failed to change PIN'); return; }

    overlay.remove();
  });
}

// Expose for settings panel to call
window.openChangePinModal = openChangePinModal;

// ─── Global Smart Drop Zone ───────────────────────────────────────────────

function setupGlobalDropZone() {
  const overlay = document.getElementById('global-drop-overlay');
  if (!overlay) return;

  let dragCounter = 0;
  // VAULT-DROP: the Vault keeps dropped files itself (all of them, encrypted); the smart drop
  // overlay covered it and sent only the first file to smart route, so it stands aside there.
  const vaultOwnsDrop = () => {
    const v = document.getElementById('view-vault');
    return !!v && !v.classList.contains('hidden');
  };

  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (vaultOwnsDrop()) return;
    if (e.dataTransfer.types.includes('Files')) {
      dragCounter++;
      overlay.classList.remove('hidden');
    }
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault(); // necessary to allow dropping
  });

  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    if (vaultOwnsDrop()) return;
    dragCounter--;
    if (dragCounter === 0) {
      overlay.classList.add('hidden');
    }
  });

  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragCounter = 0;
    overlay.classList.add('hidden');
    if (vaultOwnsDrop()) return;

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      try {
        const buffer = await file.arrayBuffer();
        
        // Show loading indicator
        document.getElementById('dash-global-loading')?.classList.remove('hidden');
        
        const res = await window.api.ai.smartRoute(buffer, file.type, file.name);
        if (res.ok) {
          // Navigation is handled by the backend sending an IPC event back to the frontend
          // or we can handle it here based on response category
        } else {
          alert('Smart Route failed: ' + res.error);
        }
      } catch (err) {
        console.error(err);
      } finally {
        document.getElementById('dash-global-loading')?.classList.add('hidden');
      }
    }
  });
}

// ══════════════════════════════════════════════════════════════════════════
// Boot 
// ══════════════════════════════════════════════════════════════════════════

init().then(() => {
  setupGlobalDropZone();
}).catch(console.error);
