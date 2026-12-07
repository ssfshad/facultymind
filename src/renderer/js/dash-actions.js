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
      if (result.data.view === 'diu-portal' && result.data.section) {
        setTimeout(() => { if (typeof showDiuSection === 'function') showDiuSection(result.data.section); }, 300); // eslint-disable-line no-undef
      }
    }
  }

  async function ask(text) {
    window.chatSync.appendUserMsg(text);
    window.sharedHistory = window.sharedHistory || [];
    window.sharedHistory.push({ role: 'user', content: text });
    const th = window.chatSync.appendThinking();
    try {
      const r = await window.api.ai.send(text, {}, { history: window.sharedHistory.slice(0, -1) });
      window.chatSync.removeThinking(th);
      if (!r.ok) { window.sharedHistory.pop(); say(`⚠️ ${r.error || 'DASH could not answer.'}`); return; }
      window.sharedHistory.push({ role: 'assistant', content: r.text });
      showResult(r);
    } catch (e) {
      window.chatSync.removeThinking(th);
      say(`⚠️ ${e.message}`);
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
    return `⚠️ Could not open it: ${r.error}`;
  }

  async function run(action, el) {
    const [kind, verb, ...rest] = String(action || '').split(':');
    const arg = rest.join(':');
    if (el && el.tagName === 'BUTTON' && kind !== 'nav') {
      // one press per button, in both chats (each reply is drawn in the main and the floating chat)
      const twins = [...document.querySelectorAll('button[data-action="dash"]')].filter(b => b.dataset.arg === el.dataset.arg);
      const once = kind === 'schedule' || kind === 'reminder' || verb === 'delete' || (kind === 'email' && verb === 'att' && /:vault$/.test(arg));
      twins.forEach(b => { b.disabled = true; });
      if (!once) setTimeout(() => twins.forEach(b => { b.disabled = false; }), 1500);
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
        return say(r && r.ok === false ? `⚠️ Could not delete it: ${r.error}` : '🗑 Deleted from your vault.');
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
      return say(r && r.ok === false ? `⚠️ Could not delete it: ${r.error}` : '🗑 Deleted the class from your schedule.');
    }

    if (kind === 'reminder' && verb === 'done') {
      const r = await window.api.reminders.done(Number(arg));
      const cancelled = /Cancel/.test(el?.textContent || '');
      return say(r.ok ? (cancelled ? `✕ Cancelled: **${r.title}**.` : `✓ Done: **${r.title}**. I won't remind you about it again.`) : `⚠️ ${r.error}`);
    }
    if (kind === 'reminder' && verb === 'snooze') {
      const r = await window.api.reminders.snooze(Number(arg), 10);
      return say(r.ok ? `😴 Snoozed **${r.title}** until ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : `⚠️ ${r.error}`);
    }

    if (kind === 'email') {
      const [id, index, how] = [arg.split(':')[0], arg.split(':')[1], arg.split(':')[2]];
      if (verb === 'open') { nav('email'); return mod('EmailModule')?.open?.(id); }
      if (verb === 'summary') {
        const r = await withThinking('Summarising the email…', () => window.api.email.summarize(id));
        return say(r.ok ? r.text : `⚠️ Could not summarise it: ${r.error}`, r.ok ? r.buttons : []);
      }
      if (verb === 'full') {
        const r = await withThinking('Fetching the email…', () => window.api.email.get(id));
        if (!r.ok) return say(`⚠️ Could not fetch it: ${r.error}`);
        const d = r.data || {};
        let body = String(d.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
        if (!body && d.html) body = '(This email is formatted; press "Open in Email" to see it as sent.)';
        const cut = body.length > 6000;
        const atts = (d.attachments || []).map((a, i) => ({ a, i }));
        const buttons = [{ label: '✉️ Open in Email', action: `email:open:${id}` }];
        for (const { a, i } of atts.slice(0, 3)) {
          buttons.push({ label: `📎 Open ${trim(a.filename)}`, action: `email:att:${id}:${i}:open` });
          buttons.push({ label: `🔐 ${trim(a.filename)} → Vault`, action: `email:att:${id}:${i}:vault` });
        }
        return say(`**${d.subject || '(no subject)'}**\nFrom: ${d.from_name || ''} ${d.from_email ? `<${d.from_email}>` : ''}\n\n${cut ? body.slice(0, 6000) + '\n\n… (the rest is in the Email screen)' : body}`
          + (atts.length ? `\n\nAttachments: ${atts.map(x => x.a.filename).join(', ')}` : ''), buttons);
      }
      if (verb === 'att') {
        const r = await withThinking(how === 'vault' ? 'Saving to the Vault…' : 'Opening the attachment…',
          () => window.api.email.attachmentAt({ messageId: id, index: Number(index), action: how === 'vault' ? 'vault' : 'open' }));
        if (how === 'vault') {
          if (!r.ok) return say(`⚠️ Could not save it: ${r.error}`);
          mod('VaultModule')?.refresh?.();
          return say(`🔐 Saved **${r.name}** to your Vault (encrypted). Ask me "open ${r.name} from the vault" any time.`,
            [{ label: `📎 Open ${trim(r.name)}`, action: `vault:file:${r.id}` }, { label: 'Show in Vault', action: `vault:open:${r.id}` }]);
        }
        const msg = fileResult(r, r.name);
        if (msg) say(msg);
        return;
      }
    }
    console.warn('[dash] unknown action', action);
  }

  function trim(s) { s = String(s || ''); return s.length > 22 ? s.slice(0, 21) + '…' : s; }

  window.DashActions = { run, ask, showResult };
})();
