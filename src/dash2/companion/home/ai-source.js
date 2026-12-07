// "Which AI should DASH use?" — Claude Code, a free Gemini key, or a model on this PC.
// One component, shown as a banner on first run (nothing chosen yet) and in Settings.
// Talks to src/main-companion.js through window.home (preload.js: ai*).
(() => {
  'use strict';
  const api = window.home;
  if (!api || !api.aiStatus) return;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // DASH-UI8: inside FacultyMind, FacultyMind's names for the AI, and the picker only
  // when no AI answers DASH (embed.js aiPicker). Sub-tabs show their own content first.
  const fm = window.fmEmbed || null;
  const embedded = !!(fm && fm.embedded);
  const NAMES = (fm && fm.AI_NAMES) || { 'claude-code': 'Claude (my login)', gemini: 'Gemini', local: 'Local AI' };
  const pickerMode = (s) => (fm && fm.aiPicker ? fm.aiPicker(s, embedded) : ((s && (!s.choice || s.none)) ? 'full' : 'hidden'));
  const loadedAt = Date.now();
  let expanded = false, recheck = null;
  let status = null, plan = null, progress = null, busy = false, note = '';

  const gb = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10) + ' GB';
  const mb = (b) => Math.round(b / 1048576) + ' MB';
  const src = (id) => (status && status.sources.find((s) => s.id === id)) || { ready: false, usable: false, why: '' };

  function progressHtml() {
    if (!progress) return '';
    if (progress.stage === 'error') return '<p class="ai-err">' + esc(progress.message || 'That did not work.') + '</p>';
    if (progress.stage === 'done') return '';
    const label = { starting: 'Starting', runtime: 'Downloading the local runtime (Ollama)', installing: 'Installing the runtime', model: 'Downloading the model', warming: 'Loading it into memory' }[progress.stage] || 'Working';
    const pct = progress.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
    const size = progress.total ? ' · ' + mb(progress.done) + ' of ' + mb(progress.total) : '';
    return '<div class="ai-prog"><div class="ai-bar"><i style="width:' + pct + '%"></i></div><p>' + esc(label) + size + '</p><button type="button" data-ai="cancel" class="quiet">Cancel</button></div>';
  }

  function claudeRow() {
    const s = src('claude-code'), on = status.choice === 'claude-code';
    const state = s.ready ? (s.usable ? 'Ready' : 'Resting: ' + s.why) : 'Not found';
    return row('claude-code', NAMES['claude-code'], 'Your Claude Pro or Max login. Best answers, no key, uses your plan.', state, s.ready, on,
      s.ready ? '' : '<p class="muted">Install the claude command-line tool and sign in with your plan, then come back. Not needed if you use Gemini or Local AI.</p>');
  }
  function geminiRow() {
    const s = src('gemini'), g = status.gemini, on = status.choice === 'gemini';
    const state = s.ready ? g.used + ' of ' + g.limit + ' asks used today' : 'No key yet';
    const body = s.ready
      ? '<label class="ai-limit">Daily limit <input type="number" min="1" max="1000" value="' + g.limit + '" data-ai-limit> <button type="button" data-ai="limit" class="quiet">Save</button></label><small class="muted">Google\'s free tier changes; set this to what your key allows. DASH counts every call it sends to Gemini and goes to the next source when it runs out. It resets at midnight Pacific.</small>'
      : '<ol class="ai-steps"><li><button type="button" data-ai="studio" class="link">Open Google AI Studio</button> and sign in.</li><li>Press "Create API key" and copy it.</li><li>Paste it here: <input type="password" data-ai-key placeholder="AQ.… or AIza…" autocomplete="off"> <button type="button" data-ai="savekey">Save key</button></li></ol>';
    return row('gemini', 'Gemini (free key)', 'Free, fast, about 20 asks a day.', state, s.ready, on, body);
  }
  function localRow() {
    const s = src('local'), on = status.choice === 'local';
    let body = '', state = s.ready ? 'Ready' + (status.localModel ? ' · ' + status.localModel : '') : 'Not set up';
    if (!s.ready && plan) {
      const rec = plan.rec, hw = plan.hw;
      const pc = hw.ramGb + ' GB memory' + (hw.gpu ? ', ' + hw.gpu.name + ' ' + hw.gpu.vramGb + ' GB' : ', no supported graphics card (it will run on the CPU)');
      if (rec.ok && rec.model) {
        const parts = [];
        if (!plan.ollama.installed) parts.push('runtime ' + gb(plan.runtimeGb));
        if (!rec.already) parts.push('model ' + gb(rec.model.gb));
        body = '<p>This PC: ' + esc(pc) + '.<br><strong>' + esc(rec.model.label) + '</strong> fits. ' + esc(rec.model.blurb) + '</p><p class="muted">Download: ' + (parts.join(' + ') || 'nothing more') + ' (about ' + gb(rec.needsGb) + '). Runs on this PC, free, works offline. Slower than Claude or Gemini and weaker with screenshots.</p>'
          + (busy ? '' : '<button type="button" class="primary" data-ai="setup" data-tag="' + esc(rec.model.tag) + '">Download and use ' + esc(rec.model.label) + '</button>');
      } else body = '<p>This PC: ' + esc(pc) + '.</p><p class="muted">' + esc((rec && rec.why) || 'A local model is not a good fit here.') + '</p>';
    } else if (s.ready && !on) body = '<small class="muted">Works offline. Weaker with screenshots, so pointing may be less exact.</small>';
    return row('local', NAMES.local, 'Qwen, running locally through Ollama. Free and private.', state, s.ready, on, body + progressHtml());
  }
  function row(id, title, blurb, state, ready, on, body) {
    const dot = ready ? 'ok' : 'off';
    return '<div class="ai-row' + (on ? ' on' : '') + '"><div class="ai-head"><span class="ai-dot ' + dot + '"></span><div><strong>' + esc(title) + '</strong><small class="muted">' + esc(blurb) + '</small></div><span class="badge' + (ready ? ' set' : '') + '">' + esc(state) + '</span>'
      + (ready ? '<button type="button" data-ai="choose" data-src="' + id + '"' + (on ? ' disabled' : '') + '>' + (on ? 'In use' : 'Use this') + '</button>' : '') + '</div>' + (body ? '<div class="ai-body">' + body + '</div>' : '') + '</div>';
  }

  function render() {
    if (!status) return;
    // Inside FacultyMind an answering AI is not a first run, even with nothing picked yet.
    const first = !status.choice && (!embedded || status.none);
    const names = NAMES;
    let now;
    if (status.none) now = 'No AI is ready yet.';
    else now = 'Answering now: <strong>' + esc(names[status.active]) + '</strong>' + (status.fellBack ? ' <span class="muted">(your choice, ' + esc(names[status.choice]) + ', is unavailable right now; DASH goes back to it when it is)</span>' : '');
    const head = first
      ? '<h3>What do you have?</h3><p class="muted">DASH needs an AI to answer. Pick what you have; DASH checked this PC and shows what fits. Your pick is kept until it runs out, then DASH moves to the next one that is ready and tells you.</p>'
      : '<h3>Which AI answers</h3><p class="muted">Your pick is kept until it runs out or is unavailable, then DASH uses the next ready one and goes back by itself.</p>';
    const html = head + '<p class="ai-now">' + now + '</p>' + claudeRow() + geminiRow() + localRow() + (note ? '<p class="ai-err">' + esc(note) + '</p>' : '');
    const settings = document.querySelector('#ai-settings');
    if (settings) { settings.innerHTML = html; settings.hidden = false; }
    const banner = document.querySelector('#ai-banner');
    if (!banner) return;
    let mode = expanded ? 'full' : pickerMode(status);
    // Inside FacultyMind the host checks the AI a few seconds after it starts: until then
    // nothing reads as ready. Check again before saying "no AI" so the line never flashes.
    if (mode === 'line' && Date.now() - loadedAt < 6000) {
      mode = 'hidden';
      if (!recheck) recheck = setTimeout(() => refresh(), 6000 - (Date.now() - loadedAt) + 100);
    }
    if (mode === 'full') banner.innerHTML = html;
    else if (mode === 'line') banner.innerHTML = '<p class="ai-now">No AI is answering DASH yet. <button type="button" data-ai="expand" class="link">Choose one</button></p>';
    else banner.innerHTML = '';
    banner.hidden = mode === 'hidden';
  }

  async function refresh(withPlan) {
    try {
      status = await api.aiStatus();
      if (withPlan || !plan) plan = await api.aiPlan();
      if (status.job) progress = status.job;
    } catch (e) { note = String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': Error: /, ''); }
    render();
  }

  async function click(e) {
    const b = e.target.closest('[data-ai]'); if (!b) return;
    const act = b.dataset.ai;
    note = '';
    try {
      if (act === 'expand') { expanded = true; render(); }
      else if (act === 'choose') { await api.aiChoose(b.dataset.src); await refresh(); }
      else if (act === 'studio') api.openExternal(plan ? plan.aiStudioUrl : 'https://aistudio.google.com/apikey');
      else if (act === 'limit') { const v = Number(document.querySelector('[data-ai-limit]').value); await api.aiGeminiLimit(v); await refresh(); }
      else if (act === 'savekey') {
        const input = document.querySelector((e.target.closest('#ai-banner') ? '#ai-banner' : '#ai-settings') + ' [data-ai-key]');
        const key = input && input.value.trim(); if (!key) { note = 'Paste the key first.'; render(); return; }
        await api.settingsSet({ apiKeys: { gemini: key } });
        const t = (await api.keysTest('gemini')).gemini;
        if (!t || !t.ok) { await api.settingsSet({ apiKeys: { gemini: '' } }); note = (t && t.message) || 'That key did not work.'; await refresh(); return; }
        if (!status.choice || !src('claude-code').ready) await api.aiChoose('gemini'); else await api.aiStatus();
        await refresh(true);
      } else if (act === 'setup') {
        busy = true; progress = { stage: 'starting', done: 0, total: 0 }; render();
        // Select it for the person unless they already have Claude Code or chose something else.
        const select = !status.choice && !(plan && plan.claude);
        const r = await api.aiLocalSetup(b.dataset.tag, select);
        busy = false; if (r && !r.ok) note = r.message; else progress = null;
        await refresh(true);
      } else if (act === 'cancel') api.aiLocalCancel();
    } catch (err) { busy = false; note = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': Error: /, ''); render(); }
  }

  document.addEventListener('click', click);
  api.on('home:ai', (s) => { if (status) { status = { ...status, ...s }; render(); } });
  api.on('home:ai-progress', (p) => { progress = p; if (status) render(); });
  refresh(true);
  setInterval(() => { if (!busy) refresh(); }, 30000);
})();
