/**
 * email.js — Email Intelligence screen: Gmail inbox, full message reader, attachments.
 * Every email field is untrusted (BUG-S4): text is escaped, HTML is shown only inside a
 * sandboxed frame with no scripts.
 */

'use strict';

const EmailModule = (() => {
  let isFetching = false;
  let cachedEmails = [];
  let filterText = '';   // EMAIL-FILTER: "Showing only student emails until tonight." ('' = no filter)
  let wired = false;          // BUG-EM3: wire listeners once, however often the screen is opened
  let openId = null;          // message shown in the reader, if any
  const fullCache = new Map(); // id -> full message (re-opening is instant)

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const $ = (id) => document.getElementById(id);

  function init() {
    if (!wired) {
      wired = true;
      setupListeners();
      setupPushListeners();
    }
    if (!openId) checkConnectionStatus();
  }

  function setupPushListeners() {
    if (window.api?.email?.onInboxUpdate) {
      window.api.email.onInboxUpdate(({ emails, filter }) => {
        cachedEmails = emails;
        filterText = filter || '';
        if (!openId) renderEmails();
        updateRefreshTimestamp();
      });
    }
    if (window.api?.email?.onNewCount) {
      window.api.email.onNewCount(({ count }) => {
        const btn = $('btn-email-refresh');
        if (btn && count > 0) btn.textContent = `↻ ${count} new`;
        setTimeout(() => { if (btn) btn.textContent = '↻ Refresh'; }, 5000);
      });
    }
  }

  function setupListeners() {
    const btnConnect = $('btn-gmail-connect');
    const btnRefresh = $('btn-email-refresh');
    const btnSignout = $('btn-gmail-signout');

    btnSignout?.addEventListener('click', async () => {
      if (!confirm('Sign out from Gmail? You will need to reconnect to sync emails.')) return;
      btnSignout.disabled = true;
      await window.api.email.signout();
      showDisconnected('Signed out. Connect Gmail again to see your inbox.');
      cachedEmails = [];
      fullCache.clear();
      closeReader();
      $('email-inbox-list').innerHTML = '';
      btnSignout.disabled = false;
    });

    btnConnect?.addEventListener('click', async () => {
      const label = btnConnect.innerHTML;
      btnConnect.textContent = 'Waiting for Google sign-in in your browser…';
      btnConnect.disabled = true;
      try {
        const res = await window.api.email.authenticate();
        if (res.ok) {
          await checkConnectionStatus();
        } else {
          showDisconnected('Could not connect: ' + (res.error || 'unknown error'));
        }
      } catch (err) {
        showDisconnected('Could not connect: ' + err.message);
      }
      btnConnect.innerHTML = label;
      btnConnect.disabled = false;
    });

    btnRefresh?.addEventListener('click', () => fetchEmails());

    // Open an email (delegated: rows are re-rendered)
    $('email-inbox-list')?.addEventListener('click', (e) => {
      const row = e.target.closest('.email-item[data-id]');
      if (row) openEmail(row.dataset.id);
    });
    $('email-inbox-list')?.addEventListener('keydown', (e) => {
      const row = e.target.closest('.email-item[data-id]');
      if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEmail(row.dataset.id); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && openId && !$('view-email')?.classList.contains('hidden')) closeReader();
    });
  }

  function showDisconnected(reason) {
    const connectArea = $('gmail-connect-area');
    const statusBadge = $('badge-gmail-status');
    const btnRefresh  = $('btn-email-refresh');
    const btnSignout  = $('btn-gmail-signout');
    connectArea?.classList.remove('hidden');
    if (btnRefresh) btnRefresh.disabled = true;
    if (btnSignout) btnSignout.style.display = 'none';
    if (statusBadge) { statusBadge.textContent = 'Not connected'; statusBadge.style.color = 'var(--danger)'; }
    const hint = connectArea?.querySelector('.gmail-hint');
    if (hint) hint.textContent = reason || 'Connect your Gmail account to see your inbox here. Sign-in happens in your browser; FacultyMind only reads mail.';
    const nameEl = document.querySelector('#view-email .profile-name');
    const emailEl = document.querySelector('#view-email .profile-email');
    const avatarEl = document.querySelector('#view-email .profile-avatar');
    if (nameEl) nameEl.textContent = 'Not connected';
    if (emailEl) emailEl.textContent = 'Connect Gmail to see your account';
    if (avatarEl) avatarEl.textContent = '?';
  }

  async function checkConnectionStatus() {
    const connectArea = $('gmail-connect-area');
    const btnRefresh  = $('btn-email-refresh');
    const btnSignout  = $('btn-gmail-signout');
    try {
      const res = await window.api.email.profile();
      if (res.ok && res.profile) {
        connectArea.classList.add('hidden');
        btnRefresh.disabled = false;
        if (btnSignout) btnSignout.style.display = 'inline-flex';
        updateProfileCard(res.profile.email);
        if (cachedEmails.length) renderEmails();
        await fetchEmails();
      } else {
        // BUG-EM4: say why (expired or revoked Google sign-in is the usual cause)
        showDisconnected('Gmail is not connected, or Google has ended the saved sign-in (this happens after a password change or a few days for test apps). Click Connect to sign in again.');
      }
    } catch (_) {
      showDisconnected();
    }
  }

  function updateRefreshTimestamp() {
    const badge = $('badge-gmail-status');
    if (badge) {
      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      badge.textContent = `Synced ${t}`;
      badge.style.color = 'var(--success)';
    }
  }

  function updateProfileCard(email) {
    const nameEl   = document.querySelector('#view-email .profile-name');
    const emailEl  = document.querySelector('#view-email .profile-email');
    const avatarEl = document.querySelector('#view-email .profile-avatar');
    if (nameEl)   nameEl.textContent  = email.split('@')[0];
    if (emailEl)  emailEl.textContent = email;
    if (avatarEl) avatarEl.textContent = email.charAt(0).toUpperCase();
    updateRefreshTimestamp();
  }

  async function fetchEmails() {
    if (isFetching) return;
    isFetching = true;
    const btnRefresh = $('btn-email-refresh');
    btnRefresh.textContent = '↻ Syncing…';
    btnRefresh.disabled = true;
    if (!cachedEmails.length && !openId) {
      $('email-inbox-list').innerHTML = '<div class="email-loading">Loading your inbox…</div>';
    }

    try {
      const res = await window.api.email.fetch();
      if (!res.ok) {
        if (/invalid_grant|No keystore|refresh_token|not connected/i.test(res.error || '')) {
          showDisconnected('Google has ended the saved Gmail sign-in. Click Connect to sign in again.');
          $('email-inbox-list').innerHTML = '';
        } else {
          $('email-inbox-list').innerHTML = `<div class="email-error">Could not load emails: ${esc(res.error)}. Check the internet connection and click Refresh.</div>`;
        }
      } else {
        cachedEmails = res.data;
        filterText = res.filter || '';
        $('gmail-connect-area').classList.add('hidden');
        updateRefreshTimestamp();
        if (!openId) renderEmails();
      }
    } catch (e) {
      console.error(e);
    }

    btnRefresh.textContent = '↻ Refresh';
    btnRefresh.disabled = false;
    isFetching = false;
  }

  function getCategoryConfig(cat) {
    switch (cat) {
      case 'Personal':      return { color: 'var(--text-secondary)', bg: 'var(--bg-tertiary)', icon: '👤' };
      case 'Work':          return { color: 'var(--warning)',        bg: 'var(--bg-warning)',  icon: '💼' };
      case 'OTP':           return { color: 'var(--success)',        bg: 'var(--bg-success)',  icon: '🔑' };
      case 'Advertisement': return { color: 'var(--danger)',         bg: 'var(--bg-danger)',   icon: '🛒' };
      case 'Students':      return { color: 'var(--accent-primary)', bg: 'var(--bg-card)',     icon: '🎓' };
      case 'Payments':      return { color: '#f59e0b',               bg: 'rgba(245,158,11,.1)', icon: '💳' };
      default:              return { color: 'var(--text-secondary)', bg: 'var(--bg-tertiary)', icon: '✉️' };
    }
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const diffMins = Math.floor((Date.now() - new Date(iso)) / 60000);
    if (diffMins < 1) return 'now';
    if (diffMins < 60) return diffMins + 'm ago';
    if (diffMins < 1440) return Math.floor(diffMins / 60) + 'h ago';
    return Math.floor(diffMins / 1440) + 'd ago';
  }

  function filterBanner() {
    if (!filterText) return '';
    return `<div class="email-filter-bar" style="display:flex;align-items:center;gap:10px;padding:8px 12px;margin-bottom:8px;border-radius:8px;background:var(--bg-tertiary);color:var(--text-secondary);font-size:13px;">
      <span style="flex:1">🔎 ${esc(filterText)}</span>
      <button type="button" class="btn-email-filter-clear" style="cursor:pointer;border:0;border-radius:6px;padding:4px 10px;background:var(--accent-primary);color:#fff;">Show all</button>
    </div>`;
  }
  function wireFilterBanner(listArea) {
    listArea.querySelector('.btn-email-filter-clear')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try { await window.api.email.clearFilter(); } catch (_) { /* the list refreshes on the next sync */ }
    });
  }

  function renderEmails() {
    const listArea = $('email-inbox-list');
    if (cachedEmails.length === 0) {
      listArea.innerHTML = filterBanner() + `
        <div class="empty-state">
          <div class="empty-title">${filterText ? 'No emails match the filter' : 'Inbox is empty'}</div>
          <p class="empty-desc">${filterText ? 'Click Show all to see every email again.' : 'No emails in your Gmail inbox right now.'}</p>
        </div>`;
      wireFilterBanner(listArea);
      return;
    }

    listArea.innerHTML = filterBanner() + cachedEmails.map(email => {
      const config = getCategoryConfig(email.ai_category);
      const badge = email.ai_category
        ? `<span class="badge-default" style="background:${config.bg}; color:${config.color};">${config.icon} ${esc(email.ai_category)}</span>`
        : '';
      return `
        <div class="email-item${email.unread ? ' unread' : ''}" data-id="${esc(email.id)}" role="button" tabindex="0" title="Open this email">
          <div class="email-avatar">${esc(email.from_name ? email.from_name.charAt(0).toUpperCase() : '?')}</div>
          <div class="email-body">
            <div class="email-row1">
              <span class="email-sender">${esc(email.from_name)}</span>
              ${badge}
            </div>
            <div class="email-subject">${esc(email.subject)}</div>
            <div class="email-preview">${esc(email.ai_summary ? '✨ ' + email.ai_summary : email.snippet)}</div>
          </div>
          <div class="email-meta"><span class="email-time">${timeAgo(email.received_at)}</span></div>
        </div>`;
    }).join('');
    wireFilterBanner(listArea);
  }

  // ── Reader ────────────────────────────────────────────────────────────────

  function fmtSize(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function fileIcon(mime, name) {
    if (/pdf/.test(mime) || /\.pdf$/i.test(name)) return '📕';
    if (/^image\//.test(mime)) return '🖼️';
    if (/sheet|excel|csv/.test(mime) || /\.(xlsx?|csv)$/i.test(name)) return '📊';
    if (/word|document/.test(mime) || /\.docx?$/i.test(name)) return '📄';
    if (/presentation|powerpoint/.test(mime) || /\.pptx?$/i.test(name)) return '📽️';
    if (/zip|rar|7z|compressed/.test(mime)) return '🗜️';
    return '📎';
  }

  async function openEmail(id) {
    openId = id;
    const listArea = $('email-inbox-list');
    const summary = cachedEmails.find(e => e.id === id) || {};
    listArea.innerHTML = readerShell(summary, '<div class="email-loading">Opening email…</div>');
    wireReader(summary);

    let full = fullCache.get(id);
    if (full) { try { window.api.email.focus?.(id); } catch (_) { /* tracking only */ } }   // EMAIL-FOCUS
    if (!full) {
      const res = await window.api.email.get(id);
      if (openId !== id) return; // closed or another email opened meanwhile
      if (!res.ok) {
        $('email-reader-body').innerHTML = `<div class="email-error">Could not open this email: ${esc(res.error)}</div>`;
        return;
      }
      full = res.data;
      fullCache.set(id, full);
    }
    if (openId !== id) return;
    listArea.innerHTML = readerShell(full, '');
    wireReader(full);
    renderBody(full);
  }

  function readerShell(m, bodyHtml) {
    const when = m.received_at ? new Date(m.received_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const atts = (m.attachments || []);
    return `
      <div class="email-reader">
        <div class="email-reader-bar">
          <button class="btn-ghost" id="btn-email-back" title="Back to inbox (Esc)">← Inbox</button>
          ${m.threadId ? '<button class="btn-ghost" id="btn-email-gmail" title="Open this email in Gmail in your browser">Open in Gmail ↗</button>' : ''}
        </div>
        <h2 class="email-reader-subject">${esc(m.subject || '(no subject)')}</h2>
        <div class="email-reader-meta">
          <div class="email-avatar">${esc((m.from_name || '?').charAt(0).toUpperCase())}</div>
          <div class="email-reader-from">
            <div><strong>${esc(m.from_name || '')}</strong> <span class="text-dim">&lt;${esc(m.from_email || '')}&gt;</span></div>
            ${m.to ? `<div class="text-dim">To: ${esc(m.to)}</div>` : ''}
            ${m.cc ? `<div class="text-dim">Cc: ${esc(m.cc)}</div>` : ''}
          </div>
          <div class="email-reader-date text-dim">${esc(when)}</div>
        </div>
        ${atts.length ? `
          <div class="email-attachments">
            <div class="email-att-title">📎 ${atts.length} attachment${atts.length > 1 ? 's' : ''}</div>
            <div class="email-att-list">
              ${atts.map((a, i) => `
                <div class="email-att" data-i="${i}">
                  <span class="email-att-icon">${fileIcon(a.mimeType, a.filename)}</span>
                  <span class="email-att-name" title="${esc(a.filename)}">${esc(a.filename)}</span>
                  <span class="email-att-size text-dim">${fmtSize(a.size)}</span>
                  <button class="btn-ghost small" data-att-action="open" data-i="${i}" title="Open with the default app">Open</button>
                  <button class="btn-ghost small" data-att-action="save" data-i="${i}" title="Save to a folder">Save</button>
                </div>`).join('')}
            </div>
            <div class="email-att-status text-dim" id="email-att-status"></div>
          </div>` : ''}
        <div class="email-reader-body" id="email-reader-body">${bodyHtml}</div>
      </div>`;
  }

  function wireReader(m) {
    $('btn-email-back')?.addEventListener('click', closeReader);
    $('btn-email-gmail')?.addEventListener('click', () => {
      window.open(`https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.threadId)}`, '_blank');
    });
    document.querySelectorAll('[data-att-action]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const a = (m.attachments || [])[Number(btn.dataset.i)];
        if (!a) return;
        const status = $('email-att-status');
        const action = btn.dataset.attAction;
        btn.disabled = true;
        if (status) status.textContent = `${action === 'open' ? 'Opening' : 'Downloading'} ${a.filename}…`;
        const res = await window.api.email.attachment({
          messageId: m.id, attachmentId: a.attachmentId, partId: a.partId, filename: a.filename, action,
        });
        btn.disabled = false;
        if (!status) return;
        if (res.ok && res.savedOnly) status.textContent = `${a.filename} is a program or macro file, so it was saved (not opened): ${res.path}`;
        else if (res.ok && action === 'save') status.textContent = `Saved: ${res.path}`;
        else if (res.ok) status.textContent = `Opened ${a.filename}.`;
        else if (res.canceled) status.textContent = '';
        else status.textContent = `Could not ${action} ${a.filename}: ${res.error}`;
      });
    });
  }

  function renderBody(m) {
    const box = $('email-reader-body');
    if (!box) return;
    if (m.html) {
      const frame = document.createElement('iframe');
      frame.className = 'email-frame';
      // No allow-scripts / allow-same-origin: email content cannot run code or reach the app.
      // Links open in the browser (popups go through the main window's open handler).
      frame.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank">
        <style>body{margin:16px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1f2328;background:#fff;word-wrap:break-word}
        img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}</style></head><body>${m.html}</body></html>`;
      box.innerHTML = '';
      box.appendChild(frame);
      const note = document.createElement('div');
      note.className = 'email-frame-note text-dim';
      note.textContent = 'Pictures from the internet are not loaded, for privacy. Open in Gmail to see them.';
      box.appendChild(note);
    } else if (m.text) {
      box.innerHTML = `<div class="email-text">${linkify(esc(m.text))}</div>`;
      box.querySelectorAll('a').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); window.open(a.href, '_blank'); }));
    } else {
      box.innerHTML = `<div class="email-text text-dim">${esc(m.snippet || 'This email has no text.')}</div>`;
    }
  }

  function linkify(escaped) {
    return escaped.replace(/\bhttps:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" rel="noreferrer">${u}</a>`);
  }

  function closeReader() {
    openId = null;
    renderEmails();
  }

  return { init, open: (id) => { init(); return openEmail(id); } };
})();

window.EmailModule = EmailModule;

// Init when the Email view is opened (init itself wires listeners only once)
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    if (item.dataset.view === 'email') EmailModule.init();
  });
});
