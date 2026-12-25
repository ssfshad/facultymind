/**
 * chat.js — Natural Language Interface + WhisperFlow UI
 * Intent classification → module routing → response display
 */

'use strict';

// SWEEP-CHAT-ERRORS (B-15): AI failures reached the teacher raw ("Error invoking remote method
// 'ai:send': …", "Something went wrong processing your request: Claude login call timed out (90 s)…"),
// and that ok:true failure text was kept in the history sent with every later message. Both chats
// (this one and the floating chat) show one plain sentence instead and keep failures out of the history.
const FAILED_REPLY = /^Something went wrong processing your request:/;
function isFailedReply(text) { return FAILED_REPLY.test(String(text == null ? '' : text)); }
function plainAiError(raw) {
  const s = String(raw == null ? '' : raw);
  if (/\blocked\b/i.test(s)) return 'FacultyMind is locked. Enter your PIN, then ask again.';
  if (/ENOENT|spawn|not available|not installed|not loaded|ECONNREFUSED|11434|ollama/i.test(s)) return 'The AI is not available on this computer right now. Choose another AI in Settings, then ask again.';
  if (/timed out|timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|network|offline/i.test(s)) return 'The AI did not answer in time. Check the internet connection, or choose Local AI in Settings, then ask again.';
  if (/not logged in|signed out|log ?in|sign ?in/i.test(s)) return 'Claude is signed out on this computer. Sign in to Claude, or choose another AI in Settings, then ask again.';
  if (/api key|\b401\b|\b403\b|unauthori[sz]ed/i.test(s)) return 'The AI key was not accepted. Check the key in Settings, then ask again.';
  if (/spend|billing|quota|rate limit|\b429\b/i.test(s)) return 'The AI account has reached its limit for now. Try again later, or choose Local AI in Settings.';
  return 'DASH could not answer that just now. Ask again in a moment; if it keeps happening, check the AI in Settings.';
}
window.plainAiError = plainAiError;
window.isFailedReply = isFailedReply;

// SWEEP-PLAIN-ERRORS: the other screens (Schedule, ShadSync, Vault, DIU portal) show a failed save with
// this. A short message from the app ("Select a date first") is kept; anything that looks like a raw
// technical error (exception names, SQLite, file paths, "Error: …") becomes the screen's own sentence.
function plainErrorText(raw, fallback) {
  const s = String(raw == null ? '' : raw).trim();
  if (/\blocked\b/i.test(s)) return 'FacultyMind is locked. Enter your PIN, then try again.';
  if (!s || s.length > 160 || /error:|exception|ENOENT|EACCES|EPERM|EBUSY|sqlite|constraint|invoking remote|undefined|\bnull\b|TypeError|ReferenceError|\bat \S+ \(|\\|\/[\w.-]+\//i.test(s)) return fallback;
  return s;
}
window.plainErrorText = plainErrorText;

if (!window.chatSync) {
  const _csStatic  = document.getElementById('chat-messages');
  const _csFloat   = document.getElementById('fc-messages');

  function _csEsc(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function _csMd(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/^• (.+)$/gm, '<span style="display:block;padding-left:12px">• $1</span>')
      .replace(/\n/g, '<br>');
  }
  function _csScroll(el) { if (el) el.scrollTop = el.scrollHeight; }

  window.chatSync = {
    appendUserMsg(text) {
      const esc = _csEsc(text);
      const ts = Date.now();
      if (_csStatic) {
        _csStatic.insertAdjacentHTML('beforeend',
          '<div class="msg user" id="su-'+ts+'"><div class="msg-avatar">You</div><div class="msg-bubble">'+esc+'</div></div>');
        _csScroll(_csStatic);
      }
      if (_csFloat) {
        _csFloat.insertAdjacentHTML('beforeend',
          '<div class="fc-msg fc-msg-user" id="suf-'+ts+'"><div class="fc-bubble-user">'+esc+'</div></div>');
        _csScroll(_csFloat);
      }
    },
    // buttons: [{ label, action }] -> clickable, run by js/dash-actions.js (DASH-2..5)
    appendAiMsg(text, buttons) {
      const btns = (buttons || []).filter(b => b && b.label && b.action).map(b =>
        '<button class="proactive-btn fc-action-btn" data-action="dash" data-arg="' + _csEsc(b.action) + '">' + _csEsc(b.label) + '</button>').join('');
      const html = _csMd(_csEsc(text)) + (btns ? '<div class="proactive-actions fc-actions">' + btns + '</div>' : '');
      const ts = Date.now() + '-' + Math.random().toString(36).slice(2,7);
      if (_csStatic) {
        _csStatic.insertAdjacentHTML('beforeend',
          '<div class="msg ai" id="sa-'+ts+'"><div class="msg-avatar">D</div><div class="msg-bubble">'+html+'</div></div>');
        _csScroll(_csStatic);
      }
      if (_csFloat) {
        _csFloat.insertAdjacentHTML('beforeend',
          '<div class="fc-msg fc-msg-ai" id="saf-'+ts+'"><div class="fc-avatar-sm">D</div><div class="fc-bubble-ai">'+html+'</div></div>');
        _csScroll(_csFloat);
      }
    },
    appendThinking(label) {
      const id = 'sth-' + Date.now();
      const lbl = _csEsc(label || 'Thinking\u2026');
      if (_csStatic) {
        _csStatic.insertAdjacentHTML('beforeend',
          '<div class="msg ai msg-thinking" id="'+id+'-s"><div class="msg-avatar">D</div><div class="msg-bubble"><span>'+lbl+'</span><span class="typing-dots"><span></span><span></span><span></span></span></div></div>');
        _csScroll(_csStatic);
      }
      if (_csFloat) {
        _csFloat.insertAdjacentHTML('beforeend',
          '<div class="fc-msg fc-msg-ai" id="'+id+'-f"><div class="fc-avatar-sm">D</div><div class="fc-bubble-ai fc-thinking"><span></span><span></span><span></span></div></div>');
        _csScroll(_csFloat);
      }
      return id;
    },
    removeThinking(id) {
      document.getElementById(id + '-s')?.remove();
      document.getElementById(id + '-f')?.remove();
    },
    escHtml: _csEsc,
    fmtMd: _csMd,
  };
}

const ChatModule = (() => {

  const msgsEl   = document.getElementById('chat-messages');
  const inputEl  = document.getElementById('chat-input');
  const btnSend  = document.getElementById('btn-send');
  const btnMic   = document.getElementById('btn-mic');
  const recInd   = document.getElementById('recording-indicator');

  let mediaRecorder = null;
  let audioChunks   = [];
  let isRecording   = false;
  let isSending     = false; // prevent double-send on rapid Enter

  // ── Shared conversation history (synced with floating chat) ────────────────
  // window.sharedHistory is the single source of truth for both UIs
  if (!window.sharedHistory) window.sharedHistory = [];
  const MAX_HISTORY = 30;

  // ── Init ────────────────────────────────────────────────────────────────────

  function init() {
    appendWelcome();
    setupInput();
    setupVoice();
    setupModelBadge();

    if (window.api && window.api.ai.onProactive) {
      window.api.ai.onProactive((payload) => {
        if (typeof payload === 'string') {
          appendProactiveMessage(payload, []);
        } else if (payload && payload.text) {
          appendProactiveMessage(payload.text, payload.buttons || []);
        }
      });
    }

    // Listen for auto-model-switch events (e.g. Ollama auto-detected)
    if (window.api && window.api.ai.onModelChanged) {
      window.api.ai.onModelChanged((model) => {
        updateModelBadge(model);
      });
    }

    if (window.api && window.api.cortex) {
      window.api.cortex.navLog('chat');
    }
  }

  // ── Model badge ─────────────────────────────────────────────────────────────

  function setupModelBadge() {
    if (!window.api) return;
    window.api.ai.getActiveModel().then(model => updateModelBadge(model));
    // SWEEP-CHIP: the AI chip in DASH's top bar looks like a button (pointer, hover) but did nothing.
    // It opens Settings at "AI & keys", where the AI is chosen.
    const chip = document.getElementById('model-badge');
    if (chip && !chip.dataset.wired) {
      chip.dataset.wired = '1';
      chip.setAttribute('role', 'button');
      chip.title = 'Choose the AI in Settings';
      chip.addEventListener('click', () => {
        document.querySelector('.nav-item[data-view="settings"]')?.click();
        setTimeout(() => document.querySelector('#settings-nav a[data-target="set-ai"]')?.click(), 300);
      });
    }
  }

  function updateModelBadge(model) {
    const badgeEl = document.getElementById('model-badge');
    if (!badgeEl) return;
    const labels = {
      'claude-login': 'Claude (my login)',
      claude:      'Claude API',
      gpt4o:       'GPT-4o',
      gemini:      'Gemini',
      openrouter:  'OpenRouter',
      ollama:      'Local AI',
    };
    const displayName = labels[model] || model;
    badgeEl.innerHTML = `<span class="status-dot"></span>${displayName}`;
    
    // Highlight local AI badge differently
    badgeEl.style.background = model === 'ollama' ? '#10B981' : '';
    badgeEl.style.color      = model === 'ollama' ? '#fff'    : '';
  }

  function appendWelcome() {
    appendAiMessage(
      `Hey! I'm **DASH** — your AI academic assistant.\n\n` +
      `I can help you with:\n` +
      `• **Schedule** — check today's classes, set reminders\n` +
      `• **ShadSync OBE** — query student marks, CLO/PO attainment\n` +
      `• **Bloom's Engine** — generate lesson plans from a PDF\n` +
      `• **Email** — classify and draft replies\n` +
      `• **Vault** — save and find your notes and files\n\n` +
      `What would you like to do today?`
    );
  }

  // ── Input ───────────────────────────────────────────────────────────────────

  function setupInput() {
    btnSend.addEventListener('click', sendMessage);

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    // Auto-resize textarea
    inputEl.addEventListener('input', () => {
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + 'px';
    });
  }

  async function sendMessage() {
    if (isSending) return;
    const text = inputEl.value.trim();
    if (!text) return;
    isSending = true;

    inputEl.value = '';
    inputEl.style.height = 'auto';

    window.chatSync.appendUserMsg(text);

    if (window.api && window.api.cortex) {
      window.api.cortex.log('query_sent', 'chat', { length: text.length });
    }

    // DASH-UI2: light the brain branch at once (the peek runs alongside, the send is not delayed)
    const busy = window.DashActions?.startSend?.(text, window.sharedHistory.length > 0);
    let branch;

    // Push to shared history
    window.sharedHistory.push({ role: 'user', content: text });
    while (window.sharedHistory.length > MAX_HISTORY) window.sharedHistory.shift();

    const thinkingId = window.chatSync.appendThinking();

    try {
      const result = await window.api.ai.send(text, {}, {
        history: window.sharedHistory.slice(0, -1),
      });

      window.chatSync.removeThinking(thinkingId);

      if (!result.ok || isFailedReply(result.text)) {
        window.sharedHistory.pop();
        window.chatSync.appendAiMsg(plainAiError(result.ok ? result.text : result.error));
        return;
      }

      // PRIV-EMAIL-HISTORY: an email reply is flagged; main also recognises it without the flag
      window.sharedHistory.push(result.keepLocal ? { role: 'assistant', content: result.text, keepLocal: result.keepLocal } : { role: 'assistant', content: result.text });
      branch = result.branch;
      // reply text + buttons + side effects (vault refresh, navigation, email refresh): shared with floating chat
      window.DashActions.showResult(result);

    } catch (err) {
      window.chatSync.removeThinking(thinkingId);
      window.sharedHistory.pop();
      window.chatSync.appendAiMsg(plainAiError(err && err.message));
    } finally {
      isSending = false;
      busy?.done(branch);
    }
  }

  // ── Voice (WhisperFlow) ─────────────────────────────────────────────────────

  function setupVoice() {
    const down = () => { micPressed = true; startRecording(); };
    const up   = () => { micPressed = false; stopRecording(); };
    btnMic.addEventListener('mousedown', down);
    btnMic.addEventListener('mouseup',   up);
    btnMic.addEventListener('mouseleave', () => { if (micPressed) up(); });

    // Touch support
    btnMic.addEventListener('touchstart', (e) => { e.preventDefault(); down(); });
    btnMic.addEventListener('touchend',   (e) => { e.preventDefault(); up(); });
    voiceKeyPresent();   // look the key up early so a press starts at once
  }

  // BUG-VC2: voice needs an OpenAI key (Whisper); a plain click gives no feedback
  let recStartedAt = 0;
  let micPressed = false;
  let hasVoiceKey = null;
  async function voiceKeyPresent() {
    if (hasVoiceKey === null) {
      try { hasVoiceKey = !!(await window.api.keys.checkAll()).openai; } catch (_) { hasVoiceKey = false; }
    }
    return hasVoiceKey;
  }

  async function startRecording() {
    if (isRecording) return;
    if (!(await voiceKeyPresent())) {
      hasVoiceKey = null; // check again next time (the key may be added in Settings)
      window.chatSync.appendAiMsg('🎤 Voice input uses OpenAI Whisper, so it needs an OpenAI API key. Add one in Settings → API Keys, then hold the mic button and speak. You can always type instead.');
      return;
    }
    recStartedAt = Date.now();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks  = [];
      mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
      };

      if (!micPressed) {   // released while the microphone was starting: a click, not a hold
        stream.getTracks().forEach(t => t.stop());
        window.chatSync.appendAiMsg('🎤 Hold the mic button while you speak, then let go. I will turn your words into text you can edit before sending.');
        return;
      }
      mediaRecorder.start(100); // collect in 100ms chunks
      isRecording = true;

      btnMic.classList.add('recording');
      recInd.classList.remove('hidden');
    } catch (err) {
      window.chatSync.appendAiMsg('The microphone could not start. Allow microphone access for FacultyMind in Windows Settings (Privacy, Microphone), then hold the mic button again.');
    }
  }

  async function stopRecording() {
    if (!isRecording || !mediaRecorder) return;
    isRecording = false;

    btnMic.classList.remove('recording');
    recInd.classList.add('hidden');

    mediaRecorder.stop();
    mediaRecorder.stream.getTracks().forEach(t => t.stop());

    await new Promise(r => (mediaRecorder.onstop = r));
    if (Date.now() - recStartedAt < 500) {
      window.chatSync.appendAiMsg('🎤 Hold the mic button while you speak, then let go. I will turn your words into text you can edit before sending.');
      return;
    }

    const blob   = new Blob(audioChunks, { type: 'audio/webm' });
    const buffer = await blob.arrayBuffer();

    const thinkingId = window.chatSync.appendThinking('Transcribing…');
    const result = await window.api.voice.transcribe(buffer);
    window.chatSync.removeThinking(thinkingId);

    if (result.ok && result.transcript) {
      inputEl.value = result.transcript;
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + 'px';
      inputEl.focus();
      // Highlight text so user can edit before sending
      inputEl.select();
    } else {
      window.chatSync.appendAiMsg(/key|401|403/i.test(String(result.error || ''))
        ? 'Your words could not be turned into text: voice typing needs an OpenAI key in Settings. You can type the message instead.'
        : 'Your words could not be turned into text. Hold the mic button and try again, or type the message.');
    }
  }

  // ── Message rendering ───────────────────────────────────────────────────────

  function appendUserMessage(text) {
    const id = `msg-${Date.now()}`;
    msgsEl.insertAdjacentHTML('beforeend', `
      <div class="msg user" id="${id}">
        <div class="msg-avatar">You</div>
        <div class="msg-bubble">${escHtml(text)}</div>
      </div>
    `);
    scrollToBottom();
    return id;
  }

  function appendAiMessage(text) {
    window.chatSync.appendAiMsg(text);
  }

  /**
   * Proactive message — visually distinct from regular AI messages.
   * Has a pulsing cortex indicator and optional quick-action buttons.
   * @param {string}   text
   * @param {object[]} buttons — [{ label, action }] where action is 'nav:email' etc.
   */
  function appendProactiveMessage(text, buttons = []) {
    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const buttonsHtml = buttons.length > 0
      ? `<div class="proactive-actions">${
          buttons.map(b =>
            `<button class="proactive-btn" data-action="dash" data-arg="${escHtml(b.action)}">${escHtml(b.label)}</button>`
          ).join('')
        }</div>`
      : '';

    msgsEl.insertAdjacentHTML('beforeend', `
      <div class="msg ai proactive" id="${id}">
        <div class="msg-avatar cortex">
          <span class="cortex-pulse"></span>
          D
        </div>
        <div class="msg-bubble proactive-bubble">
          <div class="proactive-label">DASH</div>
          ${formatMarkdown(escHtml(text))}
          ${buttonsHtml}
        </div>
      </div>
    `);

    // Buttons are run by js/dash-actions.js through the delegated data-action="dash" listener
    scrollToBottom();
    return id;
  }

  function appendThinking(label = 'Thinking…') {
    const id = `thinking-${Date.now()}`;
    msgsEl.insertAdjacentHTML('beforeend', `
      <div class="msg ai msg-thinking" id="${id}">
        <div class="msg-avatar">D</div>
        <div class="msg-bubble">
          <span>${escHtml(label)}</span>
          <span class="typing-dots">
            <span></span><span></span><span></span>
          </span>
        </div>
      </div>
    `);
    scrollToBottom();
    return id;
  }

  function removeThinking(id) {
    document.getElementById(id)?.remove();
  }

  function scrollToBottom() {
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  // Basic markdown: **bold**, *italic*, bullet lines
  function formatMarkdown(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/^• (.+)$/gm, '<span style="display:block;padding-left:12px">• $1</span>');
  }

  function escHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return { init };
})();
