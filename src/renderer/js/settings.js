/**
 * settings.js — Settings panel: model switcher, API keys, DB export/import
 */

'use strict';

const SettingsModule = (() => {

  // SWEEP-SETTINGS: init() runs at start-up and again on every visit to Settings, and each run added
  // another listener to every button: after three visits Export opened three save dialogs and
  // "Update API Keys" stacked three dialogs. Each listener is now added once, under its own name.
  function wire(el, type, name, fn) {
    if (!el) return;
    const mark = 'wired' + name;
    if (el.dataset[mark]) return;
    el.dataset[mark] = '1';
    el.addEventListener(type, fn);
  }
  let ollamaTimer = null;
  let orModelsLoad = null;   // SETTINGS-NO-FETCH: the OpenRouter model list, asked for at most once per session

  async function init() {
    await loadKeyStatus();
    setupModelSwitcher();
    setupOllama();
    setupOpenRouter();
    setupGoogleCredentials();
    setupDbButtons();
    setupPortableMode();
    await loadRules();
    await loadThoughts();
    setupCortexControls();
  }

  // ── Ollama (Local AI) ───────────────────────────────────────────────────────

  function setupOllama() {
    const ollamaConfig  = document.getElementById('ollama-config');
    const ollamaStatus  = document.getElementById('ollama-status');
    const modelInput    = document.getElementById('ollama-model-input');
    const btnApply      = document.getElementById('btn-ollama-model-save');

    if (!ollamaConfig) return;

    // Render the status dot + message
    async function refreshOllamaStatus() {
      if (!ollamaStatus) return;
      const { available } = await window.api.ai.checkOllama();
      if (available) {
        ollamaStatus.innerHTML =
          `<span class="status-line ok"><span class="status-dot ok" aria-hidden="true"></span>Ollama is running</span>
           <span style="color:var(--text-dim);font-size:12px;margin-left:8px;">
             Local AI is available. Student-data tasks use it automatically.
           </span>`;
      } else {
        ollamaStatus.innerHTML =
          `<span class="status-line warn"><span class="status-dot warn" aria-hidden="true"></span>Ollama not detected</span>
           <span style="color:var(--text-dim);font-size:12px;margin-left:8px;">
             Install Ollama and run <code style="background:var(--bg-input);padding:1px 5px;border-radius:3px;">ollama pull qwen2.5:3b-instruct</code> to enable local AI.
           </span>`;
      }
    }

    // Load saved model name into input
    async function loadSavedModel() {
      if (!modelInput) return;
      const saved = await window.api.ai.getOllamaModel();
      modelInput.value = saved || 'qwen2.5:3b-instruct';
    }

    // Show/hide Ollama config panel based on active model
    function syncOllamaPanel() {
      window.api.ai.getActiveModel().then(model => {
        ollamaConfig?.classList.toggle('hidden', model !== 'ollama');
      });
    }

    // Wire Apply button
    wire(btnApply, 'click', 'OllamaApply', async () => {
      const modelId = modelInput?.value?.trim();
      if (!modelId) return;
      await window.api.ai.setOllamaModel(modelId);
      btnApply.textContent = 'Saved';
      setTimeout(() => { btnApply.textContent = 'Apply'; }, 2000);
    });

    wire(modelInput, 'keydown', 'OllamaEnter', e => {
      if (e.key === 'Enter') btnApply?.click();
    });

    // Re-sync panel whenever any model button is clicked
    document.querySelectorAll('.model-btn').forEach(btn => {
      wire(btn, 'click', 'OllamaSync', () => setTimeout(syncOllamaPanel, 100));
    });

    // Initial load
    syncOllamaPanel();
    refreshOllamaStatus();
    loadSavedModel();

    // Auto-refresh status every 30s while Settings is open (one timer, however often Settings opens)
    clearInterval(ollamaTimer);
    ollamaTimer = setInterval(refreshOllamaStatus, 30_000);
    // Clean up interval when navigating away from settings
    document.querySelectorAll('.nav-item').forEach(item => {
      wire(item, 'click', 'OllamaStop', () => {
        if (item.dataset.view !== 'settings') clearInterval(ollamaTimer);
      });
    });
  }

  // ── Model Switcher ──────────────────────────────────────────────────────────

  function setupModelSwitcher() {
    const buttons    = document.querySelectorAll('.model-btn');
    const statusEl   = document.getElementById('model-switch-status');
    const badgeEl    = document.getElementById('model-badge');

    // Load current model
    window.api.ai.getActiveModel().then(model => {
      buttons.forEach(b => b.classList.toggle('active', b.dataset.model === model));
    });

    buttons.forEach(btn => {
      wire(btn, 'click', 'ModelSwitch', async () => {
        const model  = btn.dataset.model;
        const result = await window.api.ai.switchModel(model);

        if (result.ok) {
          buttons.forEach(b => b.classList.toggle('active', b.dataset.model === model));
          const label = { 'claude-login': 'Claude (my login)', claude: 'Claude API', gpt4o: 'GPT-4o', gemini: 'Gemini', openrouter: 'OpenRouter', ollama: 'Local AI' }[model] || model;
          if (statusEl) statusEl.textContent = `Switched to ${label}`;
          if (badgeEl)  badgeEl.textContent  = label;
          setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
        } else {
          if (statusEl) statusEl.textContent = `Error: ${result.error}`;
        }
      });
    });
  }

  // ── Google OAuth Credentials ────────────────────────────────────────────────

  function setupGoogleCredentials() {
    const clientIdInput  = document.getElementById('google-client-id');
    const clientSecInput = document.getElementById('google-client-secret');
    const btnSave        = document.getElementById('btn-save-google-creds');
    const statusEl       = document.getElementById('google-creds-status');

    if (!btnSave) return;

    wire(btnSave, 'click', 'GoogleSave', async () => {
      const clientId     = clientIdInput?.value?.trim();
      const clientSecret = clientSecInput?.value?.trim();

      if (!clientId || !clientSecret) {
        if (statusEl) { statusEl.textContent = 'Both Client ID and Client Secret are required.'; statusEl.style.color = '#f87171'; }
        return;
      }

      btnSave.disabled = true;
      btnSave.textContent = 'Saving…';

      await window.api.keys.save('google_client_id',     clientId);
      await window.api.keys.save('google_client_secret', clientSecret);

      if (clientIdInput)  clientIdInput.value  = '';
      if (clientSecInput) clientSecInput.value = '';

      if (statusEl) {
        statusEl.textContent = 'Google credentials saved to the Windows credential store. You can now connect Gmail in Email Intel.';
        statusEl.style.color = '#34d399';
      }
      btnSave.disabled = false;
      btnSave.textContent = 'Save Google Credentials';
      setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 5000);
    });
  }

  // ── OpenRouter ──────────────────────────────────────────────────────────────

  function setupOpenRouter() {
    const orConfig    = document.getElementById('openrouter-config');
    const orSelect    = document.getElementById('or-model-select');
    const btnApply    = document.getElementById('btn-or-model-save');
    const orKeyInput  = document.getElementById('or-key-input');
    const btnSaveKey  = document.getElementById('btn-save-or-key');
    const orKeyStatus = document.getElementById('or-key-status');

    // SETTINGS-NO-FETCH: the live model list comes from openrouter.ai. The app is offline-first and Claude is the
    // default, so the list is fetched only when OpenRouter is the chosen provider or when the teacher opens this
    // picker; once per session. Offline (or a failed fetch) the picker says so quietly, and the next opening
    // tries again.
    function loadOpenRouterModels() {
      if (orModelsLoad) return orModelsLoad;
      orModelsLoad = fetchOpenRouterModels().then((ok) => { if (!ok) orModelsLoad = null; return ok; });
      return orModelsLoad;
    }

    async function fetchOpenRouterModels() {
      let ok = true;
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline');
        const res  = await fetch('https://openrouter.ai/api/v1/models');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const models = (data.data || []).sort((a, b) => a.id.localeCompare(b.id));

        const free = models.filter(m => m.id.endsWith(':free'));
        const paid = models.filter(m => !m.id.endsWith(':free') && (m.pricing?.prompt !== '0' || m.pricing?.completion !== '0'));
        // Pick top paid models by popularity (limit to 20 so the list isn't huge)
        const topPaid = paid.slice(0, 20);

        orSelect.innerHTML = '<option value="">— pick a model —</option>';

        if (free.length) {
          const grp = document.createElement('optgroup');
          grp.label = `Free models (${free.length})`;
          free.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m.id;
            const name = m.name || m.id.replace(':free', '');
            opt.textContent = `${name} (free)`;
            grp.appendChild(opt);
          });
          orSelect.appendChild(grp);
        }

        if (topPaid.length) {
          const grp = document.createElement('optgroup');
          grp.label = 'Popular paid models';
          topPaid.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = m.name || m.id;
            grp.appendChild(opt);
          });
          orSelect.appendChild(grp);
        }
      } catch (_) {
        ok = false;   // offline or openrouter.ai unreachable: say so in the picker, no error in the log
        orSelect.innerHTML = '<option value="">Model list not available offline. Type a model name below.</option>';
      }

      // After populating, pre-select saved model
      const saved = await window.api.ai.getOpenRouterModel();
      if (saved) {
        const orCustom = document.getElementById('or-model-custom');
        if (orCustom) orCustom.value = saved;
        if (orSelect && ok) orSelect.value = saved;
      }
      return ok;
    }
    wire(orSelect, 'focus', 'OrList', () => { loadOpenRouterModels(); });
    wire(orSelect, 'mousedown', 'OrListMouse', () => { loadOpenRouterModels(); });

    // Show/hide config panel when OpenRouter button is active; the list is needed only then
    function syncOrPanel() {
      window.api.ai.getActiveModel().then(model => {
        orConfig?.classList.toggle('hidden', model !== 'openrouter');
        if (model === 'openrouter') loadOpenRouterModels();
      });
    }
    syncOrPanel();

    // Re-sync panel whenever any model button is clicked
    document.querySelectorAll('.model-btn').forEach(btn => {
      wire(btn, 'click', 'OrSync', () => setTimeout(syncOrPanel, 100));
    });

    const orCustom = document.getElementById('or-model-custom');

    // Sync: picking from dropdown fills the custom input
    wire(orSelect, 'change', 'OrPick', () => {
      if (orSelect.value && orCustom) orCustom.value = orSelect.value;
    });

    // Apply — custom input takes priority, falls back to dropdown
    wire(btnApply, 'click', 'OrApply', async () => {
      const selected = orCustom?.value?.trim() || orSelect?.value;
      if (!selected) return;
      await window.api.ai.setOpenRouterModel(selected);
      btnApply.textContent = 'Saved';
      setTimeout(() => { btnApply.textContent = 'Apply'; }, 2000);
    });

    // Save OpenRouter API key
    wire(btnSaveKey, 'click', 'OrKey', async () => {
      const key = orKeyInput?.value?.trim();
      if (!key) { if (orKeyStatus) { orKeyStatus.textContent = 'Enter a key first.'; orKeyStatus.style.color = '#f87171'; } return; }
      await window.api.keys.save('openrouter', key);
      if (orKeyInput) orKeyInput.value = '';
      if (orKeyStatus) { orKeyStatus.textContent = 'Key saved to the Windows credential store.'; orKeyStatus.style.color = '#34d399'; }
      setTimeout(() => { if (orKeyStatus) orKeyStatus.textContent = ''; }, 3000);
      await loadKeyStatus();
    });

    wire(orKeyInput, 'keydown', 'OrKeyEnter', e => { if (e.key === 'Enter') btnSaveKey?.click(); });
  }

  // ── API Key Status ──────────────────────────────────────────────────────────

  async function loadKeyStatus() {
    const statusList = document.getElementById('key-status-list');
    if (!statusList) return;

    const keys = await window.api.keys.checkAll();
    const labels = { claude: 'Claude (Anthropic)', openai: 'OpenAI (GPT-4o + Whisper)', gemini: 'Google Gemini', openrouter: 'OpenRouter (open-source models)' };

    statusList.innerHTML = Object.entries(labels).map(([service, label]) => `
      <div class="key-status-row">
        <span class="ks-label">${label}</span>
        ${keys[service]
          ? '<span class="ks-set"><span class="status-dot ok" aria-hidden="true"></span>Set</span>'
          : '<span class="ks-unset"><span class="status-dot" aria-hidden="true"></span>Not set</span>'
        }
      </div>
    `).join('');

    wire(document.getElementById('btn-update-keys'), 'click', 'UpdateKeys', () => {
      showUpdateKeysDialog();
    });
  }

  function showUpdateKeysDialog() {
    // Inline key update within settings — open a mini modal
    const overlay = document.createElement('div');
    overlay.className = 'modal';
    overlay.innerHTML = `
      <div class="modal-card">
        <h3>Update API Keys</h3>
        <div class="form-row">
          <label>Claude (Anthropic)</label>
          <input type="password" id="upd-claude" placeholder="sk-ant-… (leave blank to keep existing)" autocomplete="off" />
        </div>
        <div class="form-row">
          <label>OpenAI</label>
          <input type="password" id="upd-openai" placeholder="sk-… (leave blank to keep existing)" autocomplete="off" />
        </div>
        <div class="form-row">
          <label>Google Gemini</label>
          <input type="password" id="upd-gemini" placeholder="AIza… (leave blank to keep existing)" autocomplete="off" />
        </div>
        <div class="modal-actions">
          <button class="btn-ghost"   id="upd-cancel">Cancel</button>
          <button class="btn-primary" id="upd-save">Save Keys</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#upd-cancel').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

    overlay.querySelector('#upd-save').addEventListener('click', async () => {
      const claude = overlay.querySelector('#upd-claude').value.trim();
      const openai = overlay.querySelector('#upd-openai').value.trim();
      const gemini = overlay.querySelector('#upd-gemini').value.trim();

      if (claude) await window.api.keys.save('claude', claude);
      if (openai) await window.api.keys.save('openai', openai);
      if (gemini) await window.api.keys.save('gemini', gemini);

      overlay.remove();
      await loadKeyStatus();
    });
  }

  // ── DB Export / Import ──────────────────────────────────────────────────────

  // Passphrase prompt (Electron has no window.prompt). Resolves to the
  // passphrase, or null when cancelled.
  function askPassphrase({ title, hint, confirmIt = false, error = '' }) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal';
      overlay.innerHTML = `
        <div class="modal-card" style="max-width:420px">
          <h3></h3>
          <p class="settings-hint" data-hint></p>
          <div class="form-row"><label>Passphrase</label>
            <input type="password" data-pp1 autocomplete="off" /></div>
          ${confirmIt ? `<div class="form-row"><label>Repeat passphrase</label>
            <input type="password" data-pp2 autocomplete="off" /></div>` : ''}
          <p class="settings-hint" data-err style="color:var(--danger, #e5484d)"></p>
          <div class="modal-actions">
            <button class="btn-ghost" data-cancel>Cancel</button>
            <button class="btn-primary" data-ok>Continue</button>
          </div>
        </div>`;
      overlay.querySelector('h3').textContent = title;
      overlay.querySelector('[data-hint]').textContent = hint || '';
      overlay.querySelector('[data-err]').textContent = error;
      document.body.appendChild(overlay);
      const pp1 = overlay.querySelector('[data-pp1]');
      pp1.focus();
      const done = (v) => { overlay.remove(); resolve(v); };
      overlay.querySelector('[data-cancel]').addEventListener('click', () => done(null));
      const submit = () => {
        const v = pp1.value;
        const err = overlay.querySelector('[data-err]');
        if (v.length < 8) { err.textContent = 'At least 8 characters.'; return; }
        if (confirmIt && overlay.querySelector('[data-pp2]').value !== v) { err.textContent = 'Passphrases do not match.'; return; }
        done(v);
      };
      overlay.querySelector('[data-ok]').addEventListener('click', submit);
      overlay.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') done(null); });
    });
  }

  async function loadStudentKeyStatus() {
    const el = document.getElementById('student-key-status');
    if (!el) return;
    const s = await window.api.studentKey.status();
    if (!s.ok) { el.textContent = ''; return; }
    if (s.encrypted && !s.loaded) el.textContent = 'Key missing on this computer: student names are hidden. Restore it from your recovery file.';
    else if (!s.loaded) el.textContent = 'No key yet.';
    else if (s.backedUpAt) el.textContent = `Key active. Recovery file saved ${new Date(s.backedUpAt).toLocaleString()}.`;
    else el.textContent = 'Warning: the key is active but no recovery file is saved yet. Save one so a new laptop can read your students\' names.';
  }

  function setupDbButtons() {
    loadStudentKeyStatus();

    wire(document.getElementById('btn-key-save-recovery'), 'click', 'KeySaveRecovery', async () => {
      const pp = await askPassphrase({ title: 'Save Recovery File', confirmIt: true,
        hint: 'You will need this passphrase to restore the key. It cannot be recovered if forgotten.' });
      if (pp == null) return;
      const result = await window.api.studentKey.saveRecovery(pp);
      if (result.ok) alert(`Recovery file saved to:\n${result.path}\n\nKeep it somewhere other than this computer.`);
      else if (result.error !== 'Cancelled') alert(`Could not save: ${result.error}`);
      loadStudentKeyStatus();
    });

    wire(document.getElementById('btn-key-restore'), 'click', 'KeyRestore', async () => {
      const pp = await askPassphrase({ title: 'Restore Student Data Key', hint: 'Enter the passphrase of your recovery file, then choose the file.' });
      if (pp == null) return;
      const result = await window.api.studentKey.restore(pp);
      if (result.ok) { alert('Key restored. Reloading…'); location.reload(); }
      else if (result.error !== 'Cancelled') alert(`Restore failed: ${result.error}`);
    });

    wire(document.getElementById('btn-db-export'), 'click', 'DbExport', async () => {
      let result = await window.api.db.export();
      if (result.needsPassphrase) {
        const pp = await askPassphrase({ title: 'Protect Export', confirmIt: true,
          hint: 'The export carries your student data key, locked with this passphrase. You will need it to import on another computer.' });
        if (pp == null) return;
        result = await window.api.db.export({ passphrase: pp });
      }
      if (result.ok) { alert(`Database exported to:\n${result.path}`); loadStudentKeyStatus(); }
      else if (result.error !== 'Cancelled') alert(`Export failed: ${result.error}`);
    });

    wire(document.getElementById('btn-db-import'), 'click', 'DbImport', async () => {
      const confirmed = confirm(
        'Importing a database will REPLACE all current data.\n\nContinue?'
      );
      if (!confirmed) return;
      let result = await window.api.db.import();
      while (result.needsPassphrase) {
        const pp = await askPassphrase({ title: 'Unlock Imported Database', error: result.error || '',
          hint: 'Enter the passphrase used when this database was exported.' });
        if (pp == null) return;
        result = await window.api.db.import({ passphrase: pp });
      }
      if (result.ok) {
        alert('Database imported successfully. Restarting…');
        location.reload();
      } else if (result.error !== 'Cancelled') {
        alert(`Import failed: ${result.error}`);
      }
    });
  }

  // ── Portable Mode ───────────────────────────────────────────────────────────

  // SWEEP-SETTINGS (B-14): the toggle asked for the PIN with window.prompt, which Electron does not
  // show, then said "Portable mode enabled" without calling anything: the preload exposes no call for
  // the main-process handler (config:set-portable-mode). A switch that lies breaks the demo rule, so
  // the group stays hidden until the preload offers window.api.config.setPortableMode.
  function setupPortableMode() {
    const toggle = document.getElementById('toggle-portable');
    if (!toggle) return;
    const group = toggle.closest('.settings-group') || toggle.closest('label') || toggle;
    const canSet = !!(window.api.config && typeof window.api.config.setPortableMode === 'function');
    group.classList.toggle('hidden', !canSet);
  }

  // ── Cortex: Rules ────────────────────────────────────────────────────────────

  async function loadRules() {
    if (!window.api.cortex) return;
    const listEl  = document.getElementById('rules-list');
    const emptyEl = document.getElementById('rules-empty');
    if (!listEl) return;

    const { ok, data } = await window.api.cortex.getRules();
    if (!ok || !data || data.length === 0) {
      if (emptyEl) emptyEl.style.display = '';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    // Remove existing rule items before re-rendering
    listEl.querySelectorAll('.rule-item').forEach(el => el.remove());

    data.forEach(rule => {
      const item = document.createElement('div');
      item.className = 'rule-item';
      item.dataset.id = rule.id;
      item.innerHTML = `
        <span class="rule-badge ${rule.rule_type}">${rule.rule_type}</span>
        <span class="rule-text">${escHtml(rule.rule_description)}</span>
        <button class="rule-delete" title="Remove rule">×</button>
      `;
      item.querySelector('.rule-delete').addEventListener('click', async () => {
        await window.api.cortex.deleteRule(rule.id);
        item.remove();
        const remaining = listEl.querySelectorAll('.rule-item').length;
        if (emptyEl) emptyEl.style.display = remaining === 0 ? '' : 'none';
      });
      listEl.appendChild(item);
    });
  }

  async function loadThoughts() {
    if (!window.api.cortex) return;
    const listEl = document.getElementById('thoughts-list');
    if (!listEl) return;

    const { ok, data } = await window.api.cortex.getThoughts();
    if (!ok || !data || data.length === 0) {   // BUG-SET2: never leave "Loading…" on screen
      listEl.innerHTML = '<p class="text-dim">No observations yet. They appear after a full day of use with the background assistant on.</p>';
      return;
    }

    listEl.innerHTML = '';
    data.forEach(t => {
      const date = t.created_at ? t.created_at.slice(0, 10) : '';
      const item = document.createElement('div');
      item.className = 'thought-item';
      item.innerHTML = `
        <div class="thought-meta">${escHtml(t.category)} · ${date}</div>
        <div class="thought-text">${escHtml(t.thought)}</div>
      `;
      listEl.appendChild(item);
    });
  }

  function setupCortexControls() {
    if (!window.api.cortex) return;

    // Add rule button
    const ruleInput = document.getElementById('rule-input');
    const btnAdd    = document.getElementById('btn-add-rule');

    // SWEEP-SETTINGS: "Add Rule" did nothing with an empty box and said nothing when adding failed.
    const ruleStatus = (msg) => {
      let s = document.getElementById('rule-status');
      if (!s && btnAdd) {
        s = document.createElement('p');
        s.id = 'rule-status';
        s.className = 'settings-hint';
        btnAdd.closest('.rule-input-row')?.insertAdjacentElement('afterend', s);
      }
      if (s) s.textContent = msg;
    };
    const doAddRule = async () => {
      const text = ruleInput?.value?.trim();
      if (!text) {
        ruleStatus('Type a rule in the box first, for example "Never interrupt me during class hours", then press Add Rule.');
        ruleInput?.focus();
        return;
      }
      ruleInput.value = '';
      btnAdd.textContent = 'Adding…';
      btnAdd.disabled = true;
      ruleStatus('');
      let r = null;
      try { r = await window.api.cortex.addRule({ text }); } catch (_) { r = null; }
      btnAdd.textContent = 'Add Rule';
      btnAdd.disabled = false;
      if (!r || !r.ok) {
        ruleInput.value = text;
        ruleStatus('The rule was not added. The AI could not read it: check that the AI is ready in Settings, then try again.');
        return;
      }
      await loadRules();
    };

    wire(btnAdd, 'click', 'AddRule', doAddRule);
    wire(ruleInput, 'keydown', 'AddRuleEnter', (e) => {
      if (e.key === 'Enter') doAddRule();
    });

    // Refresh thoughts
    wire(document.getElementById('btn-refresh-thoughts'), 'click', 'RefreshThoughts', async () => {
      document.getElementById('thoughts-list').innerHTML = '<p class="text-dim">Loading…</p>';
      await loadThoughts();
    });

    // Proactive toggle
    const proactiveToggle = document.getElementById('toggle-proactive');
    if (proactiveToggle) {
      // Load current state
      window.api.cortex.getState().then(({ ok, data }) => {
        if (ok && data) proactiveToggle.checked = data.proactive_enabled !== '0';
      });
      wire(proactiveToggle, 'change', 'Proactive', () => {
        window.api.cortex.setProactive(proactiveToggle.checked);
      });
    }
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  return { init };
})();

// Init when settings view is shown
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'settings') {
      SettingsModule.init();
      if (typeof refreshEmailMemory === 'function') refreshEmailMemory();   // EMAIL-MEMORY counts
    }
  });
});
