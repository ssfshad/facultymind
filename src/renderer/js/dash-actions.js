/**
 * dash-actions.js — what DASH's buttons do, shared by the main chat and the floating chat (DASH-2..5).
 *
 * A reply's data.buttons = [{ label, action }] are drawn by chatSync.appendAiMsg as
 * <button data-action="dash" data-arg="<action>">; actions.js routes the click here.
 *   nav:<view>                 open a screen
 *   ask:<text>                 send <text> to DASH as if typed
 *   vault:open:<id>            show the item in the Vault (passwords ask for the PIN)
 *   vault:file:<id>            open a vault file in its default app
 *   vault:link:<id>            open a saved link in the browser
 *   schedule:delete:<id>       delete a class (the button is the confirmation)
 *   reminder:done:<id>         mark a reminder done / cancel it
 *   email:summary:<id>         summarise an email in the chat
 *   email:full:<id>            show the whole email text in the chat
 *   email:open:<id>            open the email in the Email screen
 *   email:att:<id>:<i>:open|vault   open attachment i, or keep it in the Vault
 *   email:att:<id>:<i>:pick         choose a folder for attachment i (folder dialog)
 *   email:att:<id>:<i>:save:<spec>  save attachment i to the folder the card showed
 *   email:send|discard|redraft:<draftId>   a reply draft: send it (the approval), drop it, or change it by voice
 *   email:edit:<draftId>       EMAIL-P5: change the draft's text by hand in a box under the card
 */

'use strict';

(() => {
  const say = (text, buttons) => window.chatSync.appendAiMsg(text, buttons);
  const nav = (view) => document.querySelector(`.nav-item[data-view="${view}"]`)?.click();
  /* eslint-disable no-undef */
  // top-level consts of the module scripts: shared global bindings, looked up at click time (CSP: no eval)
  const MODS = {
    VaultModule:    () => (typeof VaultModule !== 'undefined' ? VaultModule : null),
    ScheduleModule: () => (typeof ScheduleModule !== 'undefined' ? ScheduleModule : null),
    EmailModule:    () => (typeof EmailModule !== 'undefined' ? EmailModule : null),
  };
  /* eslint-enable no-undef */
  const mod = (name) => MODS[name]();

  // ── Busy wiring (DASH-UI2): light the brain branch DASH is using ─────────────
  // window.DashBrain (js/dash-brain.js) refcounts busy/done, so every busy() here is paired with
  // exactly one DashBrain.done(). The floating orb listens to the 'dash:busy' window event.
  let inFlight = 0;
  function orb(branch) {
    window.dispatchEvent(new CustomEvent('dash:busy', { detail: { busy: inFlight > 0, branch: branch || null } }));
  }
  /**
   * Start a busy period. Returns a handle: set(branch, label) relights it (ignored once done),
   * done(finalBranch) ends it (once; extra calls are ignored).
   */
  function busy(branch, label) {
    let calls = 0, ended = false, current = null;
    const light = (b, l) => {
      current = b;
      calls++;
      try { window.DashBrain?.busy(b, l); } catch (_) { /* the brain screen must never break a send */ }
      orb(b);
    };
    inFlight++;
    light(branch || 'chat', label || 'Thinking…');
    return {
      set(b, l) { if (!ended && b && b !== current) light(b, l); },
      done(finalBranch) {
        if (ended) return;
        ended = true;
        inFlight = Math.max(0, inFlight - 1);
        for (let k = 0; k < calls; k++) {
          try { window.DashBrain?.done(k === calls - 1 ? (finalBranch || current) : undefined); } catch (_) { /* ignore */ }
        }
        orb(inFlight > 0 ? current : null);
      },
    };
  }
  /** A message is being sent: show 'chat' at once, then the rule-based branch when the peek returns. */
  function startSend(text, midChat) {
    const h = busy('chat', 'Thinking…');
    try {
      window.api?.ai?.peekIntent?.(text, { midChat: !!midChat })
        .then(p => { if (p && p.branch) h.set(p.branch, p.label); })
        .catch(() => {});
    } catch (_) { /* no peek: stays 'chat' */ }
    return h;
  }
  /** Brief flash for something DASH did on its own (new email, reminder fired). */
  function flash(branch, label) {
    const h = busy(branch, label);
    setTimeout(() => h.done(branch), 700);
  }
  /** ai:proactive payload → flash Email / Schedule (by button action first, then the text's emoji). */
  function flashProactive(payload) {
    const text = String((typeof payload === 'string' ? payload : payload?.text) || '').trim();
    const acts = (payload?.buttons || []).map(b => String(b?.action || ''));
    // RENDERER-3: these match the first character of main's proactive notice (an envelope or an alarm clock
    // emoji in main's text); the renderer writes neither, so they are spelled as escapes here
    if (acts.some(a => a.startsWith('email:')) || text.startsWith('\u{1F4E7}')) return flash('email', 'New email…');
    if (acts.some(a => a.startsWith('reminder:')) || text.startsWith('\u{23F0}')) return flash('schedule', 'Reminder…');
  }
  const ACTION_BRANCH = {
    vault:    ['vault', 'Opening from your vault…'],
    email:    ['email', 'Working on the email…'],
    schedule: ['schedule', 'Updating your schedule…'],
    reminder: ['schedule', 'Updating your reminder…'],
  };

  /** Render an ai:send result and run its side effects. Used by both chats. */
  function showResult(result) {
    say(result.text, result.data?.buttons || []);
    if (result.data?.autoRun) run(result.data.autoRun);   // "open todo.txt" with one clear match: open it now
    const action = result.data?.action;
    if (action === 'vault:changed') mod('VaultModule')?.refresh?.();
    if (action === 'schedule:changed' || result.intent === 'LESSON_LOG') mod('ScheduleModule')?.reload?.();
    if (action === 'email:refresh') {
      window.api.email.refresh().catch(() => {});
      nav('email');
    }
    if (action === 'navigate') {
      nav(result.data.view);
      if (result.data.view === 'portal' && result.data.portal) {
        // "open BLC" / "open DIU portal" (BUG-MR2): nav() clicked the tab, which ran PortalsModule.init()
        const portals = typeof PortalsModule !== 'undefined' ? PortalsModule : null; // eslint-disable-line no-undef
        setTimeout(() => { portals?.init?.(); portals?.show?.(result.data.portal); }, 50);
      }
      if (result.data.view === 'diu-portal' && result.data.section) {
        setTimeout(() => { if (typeof showDiuSection === 'function') showDiuSection(result.data.section); }, 300); // eslint-disable-line no-undef
      }
    }
  }

  async function ask(text) {
    window.chatSync.appendUserMsg(text);
    window.sharedHistory = window.sharedHistory || [];
    const b = startSend(text, window.sharedHistory.length > 0);
    let branch;
    const userEntry = { role: 'user', content: text };
    window.sharedHistory.push(userEntry);
    const th = window.chatSync.appendThinking();
    try {
      const r = await window.api.ai.send(text, {}, { history: window.sharedHistory.slice(0, -1) });
      window.chatSync.removeThinking(th);
      if (!r.ok) { window.sharedHistory.pop(); say(r.error ? `DASH could not answer: ${r.error}` : 'DASH could not answer. Try again in a moment.'); return; }
      branch = r.branch;
      // CHAT-KEEP-LOCAL (PRIV-EMAIL-HISTORY / PRIV-ATTACH): a turn main kept local (email text, a student file, a
      // picture) is flagged in the shared history, as chat.js and floating-chat.js do; main also recognises it unflagged
      if (r.keepLocal === 'student') userEntry.keepLocal = 'student';
      window.sharedHistory.push(r.keepLocal ? { role: 'assistant', content: r.text, keepLocal: r.keepLocal } : { role: 'assistant', content: r.text });
      showResult(r);
    } catch (e) {
      window.chatSync.removeThinking(th);
      say(`DASH could not answer: ${e.message}`);
    } finally {
      b.done(branch);
    }
  }

  async function withThinking(label, fn) {
    const th = window.chatSync.appendThinking(label);
    try { return await fn(); } finally { window.chatSync.removeThinking(th); }
  }

  function fileResult(r, name) {
    if (r.ok && r.savedOnly) return `Programs, scripts and macro files are never opened directly. Saved **${name || 'the file'}** to ${r.path}.`;
    if (r.ok) return `Opened **${name || r.path}** in its default app.`;
    if (r.canceled) return null;
    return `Could not open it: ${r.error}`;
  }

  async function run(action, el) {
    const [kind, verb, ...rest] = String(action || '').split(':');
    const arg = rest.join(':');
    if (el && el.tagName === 'BUTTON' && kind !== 'nav') {
      // one press per button, in both chats (each reply is drawn in the main and the floating chat)
      const twins = [...document.querySelectorAll('button[data-action="dash"]')].filter(b => b.dataset.arg === el.dataset.arg);
      const once = kind === 'schedule' || kind === 'reminder' || verb === 'delete' || (kind === 'email' && verb === 'att' && /:(vault|save:.*)$/.test(arg))
        || (kind === 'email' && (verb === 'send' || verb === 'discard'));   // EMAIL-REPLY: one press
      twins.forEach(b => { b.disabled = true; });
      if (!once) setTimeout(() => twins.forEach(b => { b.disabled = false; }), 1500);
    }

    // DASH-UI2: vault / email / schedule buttons light their branch while they run
    const lit = ACTION_BRANCH[kind];
    if (!lit) return runAction(kind, verb, rest, arg, action, el);
    const h = busy(lit[0], lit[1]);
    try { return await runAction(kind, verb, rest, arg, action, el); } finally { h.done(lit[0]); }
  }

  async function runAction(kind, verb, rest, arg, action, el) {
    if (kind === 'nav' && verb === 'syllabus') { // Syllabus Doctor = the Syllabus mode of the Bloom's screen
      nav('blooms'); return setTimeout(() => document.getElementById('btn-mode-syllabus')?.click(), 0);
    }
    if (kind === 'nav') return nav(verb);
    if (kind === 'ask') return ask([verb, ...rest].join(':'));

    if (kind === 'vault') {
      if (verb === 'open') {
        nav('vault');
        const ok = await mod('VaultModule')?.openById?.(arg);
        if (ok === false) say('That vault item no longer exists.');
        return;
      }
      if (verb === 'file') {
        const r = await withThinking('Opening…', () => window.api.vault.openFile(Number(arg), 'open'));
        const msg = fileResult(r, r.name);
        if (msg) say(msg);
        return;
      }
      if (verb === 'delete') {
        const r = await window.api.vault.delete(Number(arg));
        mod('VaultModule')?.refresh?.();
        return say(r && r.ok === false ? `Could not delete it: ${r.error}` : 'Deleted from your vault.');
      }
      if (verb === 'link') {
        const res = await window.api.vault.get();
        const item = (res.data || []).find(i => i.id === Number(arg));
        if (!item || !item.url) return say('That link is no longer in your vault.');
        if (!/^https:\/\//i.test(item.url)) return say(`For safety I only open https links. **${item.title}** is ${item.url}: copy it from the Vault if you trust it.`);
        window.open(item.url, '_blank');        // main opens http(s) links in the default browser
        return say(`Opened **${item.title}** in your browser.`);
      }
    }

    if (kind === 'schedule' && verb === 'delete') {
      const r = await window.api.schedule.delete(Number(arg));
      mod('ScheduleModule')?.reload?.();
      return say(r && r.ok === false ? `Could not delete it: ${r.error}` : 'Deleted the class from your schedule.');
    }

    if (kind === 'reminder' && verb === 'done') {
      const r = await window.api.reminders.done(Number(arg));
      const cancelled = /Cancel/.test(el?.textContent || '');
      return say(r.ok ? (cancelled ? `Cancelled: **${r.title}**.` : `Done: **${r.title}**. I won't remind you about it again.`) : `Could not update the reminder: ${r.error}`);
    }
    if (kind === 'reminder' && verb === 'snooze') {
      const r = await window.api.reminders.snooze(Number(arg), 10);
      return say(r.ok ? `Snoozed **${r.title}** until ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : `Could not snooze it: ${r.error}`);
    }

    if (kind === 'email') {
      const [id, index, how] = [arg.split(':')[0], arg.split(':')[1], arg.split(':')[2]];
      if (verb === 'open') { nav('email'); return mod('EmailModule')?.open?.(id); }
      // EMAIL-REPLY: a reply draft's buttons (id = the draft id; main checks it is the pending one)
      if (verb === 'send') {
        const r = await withThinking('Sending the reply…', () => window.api.email.sendReply(id));
        if (r.ok) return say(r.text || `Sent your reply to **${r.to}**: "${r.subject}".`);
        return say(/^Gmail did not send it/.test(r.error || '') ? r.error : `Not sent: ${r.error}`);
      }
      if (verb === 'edit') {   // EMAIL-P5: the current text comes from main (the pending draft), never from the card's HTML
        const cur = await window.api.email.updateDraft(id);
        if (!cur || !cur.ok) return say((cur && cur.error) || 'That draft is no longer open.');
        return draftEditor(el, id, cur);
      }
      if (verb === 'discard') {
        const r = await window.api.email.discardReply(id);
        return say(r.ok ? r.text : r.error);
      }
      if (verb === 'redraft') {
        document.getElementById('chat-input')?.focus();
        return say('Tell me what to change, by voice or typing: "make it shorter", "add that the exam is on Sunday", '
          + '"change the tone to formal", or dictate it: "write: Dear Rahim, …". I\'ll show the new draft before anything is sent.');
      }
      if (verb === 'summary') {
        const r = await withThinking('Summarising the email…', () => window.api.email.summarize(id));
        return say(r.ok ? r.text : `Could not summarise it: ${r.error}`, r.ok ? r.buttons : []);
      }
      if (verb === 'full') {
        const r = await withThinking('Fetching the email…', () => window.api.email.get(id));
        if (!r.ok) return say(`Could not fetch it: ${r.error}`);
        const d = r.data || {};
        // EMAIL-FULL-HTML: the text main decoded (an HTML-only email too); the raw HTML is never shown here
        let body = String(r.plain || d.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
        if (!body && d.html) body = '(This email has no text to show here; press "Open in Email" to see it as sent.)';
        const cut = body.length > 6000;
        const atts = (d.attachments || []).map((a, i) => ({ a, i }));
        // RENDERER-3: main draws the same buttons with these same labels (src/modules/email/email-open.js,
        // src/main/main.js), so they keep main's emoji until both change together; spelled as escapes here
        const buttons = [{ label: '\u{2709}\u{FE0F} Open in Email', action: `email:open:${id}` }];
        for (const { a, i } of atts.slice(0, 3)) {
          buttons.push({ label: `\u{1F4CE} Open ${trim(a.filename)}`, action: `email:att:${id}:${i}:open` });
          buttons.push({ label: `\u{1F510} ${trim(a.filename)} → Vault`, action: `email:att:${id}:${i}:vault` });
          buttons.push({ label: `\u{1F4C1} Save ${trim(a.filename)} to folder…`, action: `email:att:${id}:${i}:pick` });
        }
        return say(`**${d.subject || '(no subject)'}**\nFrom: ${d.from_name || ''} ${d.from_email ? `<${d.from_email}>` : ''}\n\n${cut ? body.slice(0, 6000) + '\n\n… (the rest is in the Email screen)' : body}`
          + (atts.length ? `\n\nAttachments: ${atts.map(x => x.a.filename).join(', ')}` : ''), buttons);
      }
      if (verb === 'att' && (how === 'save' || how === 'pick')) {   // FILE-OPS: save to a named folder / a folder the person picks
        const r = await withThinking('Saving the attachment…',
          () => window.api.email.attachmentSaveTo({ messageId: id, index: Number(index), folder: arg.split(':')[3], pick: how === 'pick' }));
        if (r.canceled) return;
        if (!r.ok) return say(`Could not save it: ${r.error}`);
        if (r.viaDialog) return say(`**${r.name}** is a program or script type, so I never save it silently. Saved it to ${r.path} where you chose.`);
        return say(`Saved **${r.name}** to ${r.dir}${r.renamed ? ' (a file with that name was already there, so I added a number)' : ''}.`);
      }
      if (verb === 'att') {
        const r = await withThinking(how === 'vault' ? 'Saving to the Vault…' : 'Opening the attachment…',
          () => window.api.email.attachmentAt({ messageId: id, index: Number(index), action: how === 'vault' ? 'vault' : 'open' }));
        if (how === 'vault') {
          if (!r.ok) return say(`Could not save it: ${r.error}`);
          mod('VaultModule')?.refresh?.();
          return say(`Saved **${r.name}** to your Vault (encrypted). Ask me "open ${r.name} from the vault" any time.`,
            // the vault file button as main labels it (src/modules/ai/dash-commands.js); escape as above
            [{ label: `\u{1F4CE} Open ${trim(r.name)}`, action: `vault:file:${r.id}` }, { label: 'Show in Vault', action: `vault:open:${r.id}` }]);
        }
        const msg = fileResult(r, r.name);
        if (msg) say(msg);
        return;
      }
    }
    console.warn('[dash] unknown action', action);
  }

  function trim(s) { s = String(s || ''); return s.length > 22 ? s.slice(0, 21) + '…' : s; }

  /**
   * EMAIL-P5: a plain edit box under the draft card (built with DOM calls, no HTML from the draft). Save sends
   * the text to main, which gives the draft a new id (the old card's Send can no longer send it) and returns
   * the new card; Cancel just closes the box. Nothing is sent from here.
   */
  function draftEditor(el, id, cur) {
    const host = el && el.closest ? (el.closest('.proactive-actions') || el.parentElement) : null;
    if (!host || !host.parentElement) return say('Press Edit text on the draft card in the chat to edit it.');
    const open = host.parentElement.querySelector('.email-draft-editor');
    if (open) { const t = open.querySelector('textarea'); if (t) t.focus(); return undefined; }
    const box = document.createElement('div');
    box.className = 'email-draft-editor';
    box.style.cssText = 'margin-top:8px;display:flex;flex-direction:column;gap:6px;';
    const ta = document.createElement('textarea');
    ta.value = String(cur.body || '');
    ta.rows = Math.min(16, Math.max(6, ta.value.split('\n').length + 1));
    ta.setAttribute('aria-label', `Text of the email to ${cur.to || 'the recipient'}`);
    ta.style.cssText = 'width:100%;box-sizing:border-box;resize:vertical;font:inherit;line-height:1.45;padding:8px;border-radius:6px;'
      + 'border:1px solid var(--border-color, rgba(128,128,128,.4));background:var(--bg-secondary, transparent);color:inherit;';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
    const save = document.createElement('button');
    save.type = 'button'; save.className = 'proactive-btn'; save.textContent = 'Save text';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'proactive-btn'; cancel.textContent = 'Cancel';
    const note = document.createElement('span');
    note.style.cssText = 'font-size:12px;opacity:.8;';
    note.textContent = 'Saving shows the new draft. It is sent only when you press Send on it.';
    row.append(save, cancel, note);
    box.append(ta, row);
    host.parentElement.insertBefore(box, host.nextSibling);
    ta.focus();
    cancel.addEventListener('click', () => box.remove());
    save.addEventListener('click', async () => {
      save.disabled = true;
      note.textContent = 'Saving…';
      try {
        const r = await window.api.email.updateDraft(id, ta.value);
        if (!r || !r.ok) { note.textContent = (r && r.error) ? `Not saved: ${r.error}` : 'Not saved. Try again.'; save.disabled = false; return; }
        box.remove();
        say(r.text, r.buttons || []);
      } catch (e) { note.textContent = `Not saved: ${e.message}`; save.disabled = false; }
    });
    return undefined;
  }

  window.DashActions = { run, ask, showResult, busy, startSend, flashProactive };
})();
