/**
 * email.js — Email Intelligence screen: Gmail inbox, full message reader, attachments.
 * Every email field is untrusted (BUG-S4): text is escaped, HTML is shown only inside a
 * sandboxed frame with no scripts.
 *
 * EMAIL-P3: the list is updated by key (one element per email, kept across updates), so an update
 * keeps the scroll position and the focused row, and a push that changes nothing changes nothing on
 * screen. The reader is a separate pane: while an email is open the list is hidden, never redrawn
 * under it, and Back returns to the same place in the list.
 */

'use strict';

const EmailModule = (() => {
  let isFetching = false;
  let cachedEmails = [];
  let filterText = '';   // EMAIL-FILTER: "Showing only student emails until tonight." ('' = no filter)
  let wired = false;          // BUG-EM3: wire listeners once, however often the screen is opened
  let openId = null;          // message shown in the reader, if any
  let current = null;         // the message object the reader shows
  let checking = null;        // the connection check in progress (one at a time)
  const fullCache = new Map(); // id -> full message (re-opening is instant); the newest FULL_CACHE_MAX only
  const FULL_CACHE_MAX = 20;   // EMAIL-P6: messages carry inline pictures as data URLs, so the cache is bounded

  // EMAIL-P3: keyed list state
  const rows = new Map();     // key (message id) -> { el, sig }
  let listReady = false;      // the page's placeholder was replaced by managed rows
  let bannerEl = null;        // the filter banner (first child while a filter is on)
  let emptyEl = null;         // "Inbox is empty" (last child while there are no rows)
  let moreEl = null;          // EMAIL-P7: the "Load more" button (last child while older mail exists)
  let hasMoreRows = false;    // main says an older page exists
  let loadingMore = false;
  let savedScroll = 0;        // list scroll position while the reader is open

  // EMAIL-P2: what kind of trouble a failed call reports (main.js sends .code)
  const STATE_FOR_CODE = { OFFLINE: 'offline', SERVER: 'offline', RATE_LIMIT: 'rate', AUTH_EXPIRED: 'expired', SCOPE_MISSING: 'scope', NOT_CONNECTED: 'signed-out', CLIENT: 'error', SETUP: 'error' };
  let lastSyncAt = null;      // when the list last came from Gmail
  let connectLabel = null;    // the Connect button's own label

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const $ = (id) => document.getElementById(id);
  const scroller = () => $('view-email');

  function init() {
    if (!wired) {
      wired = true;
      setupListeners();
      setupPushListeners();
      if (typeof setInterval === 'function') setInterval(refreshTimes, 60 * 1000);
    }
    if (!openId) checkConnectionStatus();
  }

  function setupPushListeners() {
    if (window.api?.email?.onInboxUpdate) {
      window.api.email.onInboxUpdate(({ emails, filter, more }) => {
        cachedEmails = Array.isArray(emails) ? emails : [];
        filterText = filter || '';
        hasMoreRows = !!more;
        lastSyncAt = Date.now();
        renderEmails();          // keyed: only what changed; hidden while a message is open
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
    // EMAIL-P2: the background sync's state (offline, sign-in ended, back to normal)
    if (window.api?.email?.onStatus) {
      window.api.email.onStatus((s) => applyStatus(s && s.state, s && s.message, s && s.lastSync));
    }
  }

  function setupListeners() {
    const btnConnect = $('btn-gmail-connect');
    const btnRefresh = $('btn-email-refresh');
    const btnSignout = $('btn-gmail-signout');

    btnSignout?.addEventListener('click', async () => {
      if (!confirm('Sign out from Gmail? You will need to reconnect to sync emails.')) return;
      btnSignout.disabled = true;
      const res = await window.api.email.signout();
      showDisconnected((res && res.warning) || 'Signed out. Connect Gmail again to see your inbox.');
      showBanner(null);
      cachedEmails = [];
      fullCache.clear();
      closeReader();
      clearList();
      btnSignout.disabled = false;
    });

    if (btnConnect) connectLabel = btnConnect.innerHTML;
    btnConnect?.addEventListener('click', async () => {
      btnConnect.textContent = 'Waiting for Google sign-in in your browser…';
      btnConnect.disabled = true;
      let warning = null;
      try {
        const res = await window.api.email.authenticate();
        if (res.ok) {
          warning = res.warning || null;   // EMAIL-P2: e.g. reading allowed, sending not
          await checkConnectionStatus();
        } else {
          showDisconnected('Could not connect: ' + (res.error || 'unknown error'));
        }
      } catch (err) {
        showDisconnected('Could not connect: ' + err.message);
      }
      btnConnect.innerHTML = connectLabel;
      btnConnect.disabled = false;
      if (warning) showBanner('notice', warning);
    });

    // the status banner's own button: Reconnect (sign in again) or Try again (sync now)
    $('email-status-banner')?.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-email-action]') : null;
      if (!b) return;
      if (b.dataset.emailAction === 'reconnect') $('btn-gmail-connect')?.click();
      else fetchEmails();
    });

    btnRefresh?.addEventListener('click', () => fetchEmails());

    // Open an email (delegated: rows come and go); the filter banner's "Show all"
    const list = $('email-inbox-list');
    list?.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.btn-email-filter-clear')) {
        e.stopPropagation?.();
        Promise.resolve(window.api.email.clearFilter?.()).catch(() => { /* the list refreshes on the next sync */ });
        return;
      }
      if (t && t.closest && t.closest('.email-load-more')) { e.stopPropagation?.(); loadMore(); return; }
      const row = t && t.closest ? t.closest('.email-item[data-id]') : null;
      if (row && row.dataset.id) openEmail(row.dataset.id);
    });
    list?.addEventListener('keydown', (e) => {
      const row = e.target && e.target.closest ? e.target.closest('.email-item[data-id]') : null;
      if (row && row.dataset.id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEmail(row.dataset.id); }
    });
    readerPane();   // the reader's buttons are delegated to the pane (it is rebuilt for every email)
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
    const btnConnect = $('btn-gmail-connect');
    if (btnConnect && connectLabel !== null && !btnConnect.disabled) btnConnect.innerHTML = connectLabel;
    showBanner(null);   // not connected is not "offline": no stale banner
  }

  // One check at a time (audit D12: two overlapping checks drew the list over an email just opened)
  function checkConnectionStatus() {
    if (checking) return checking;
    checking = runConnectionCheck().finally(() => { checking = null; });
    return checking;
  }

  async function runConnectionCheck() {
    const connectArea = $('gmail-connect-area');
    const btnRefresh  = $('btn-email-refresh');
    const btnSignout  = $('btn-gmail-signout');
    try {
      const res = await window.api.email.profile();
      if (res.ok && res.profile) {
        connectArea?.classList.add('hidden');
        if (btnRefresh) btnRefresh.disabled = false;
        if (btnSignout) btnSignout.style.display = 'inline-flex';
        updateProfileCard(res.profile.email);
        if (cachedEmails.length) renderEmails();
        await fetchEmails();
      } else if (!handleTrouble(res)) {
        // BUG-EM4: say why (expired or revoked Google sign-in is the usual cause)
        showDisconnected('Gmail is not connected, or Google has ended the saved sign-in (this happens after a password change or a few days for test apps). Click Connect to sign in again.');
      }
    } catch (_) {
      showDisconnected();
    }
  }

  // ── EMAIL-P2: offline is not "disconnected" ──────────────────────────────

  /** The banner above the list. kind: 'offline' | 'reconnect' | 'error' | 'notice' | null (hide). */
  function showBanner(kind, text = '', action = null) {
    const b = $('email-status-banner');
    if (!b) return;
    if (!kind) { b.className = 'email-status-banner hidden'; b.innerHTML = ''; b.dataset.kind = ''; return; }
    b.className = `email-status-banner ${kind}`;
    b.dataset.kind = kind;
    const label = action === 'reconnect' ? 'Reconnect' : 'Try again';
    b.innerHTML = `<span class="email-status-text">${esc(text)}</span>`
      + (action ? `<button type="button" class="btn-ghost small" data-email-action="${action}">${label}</button>` : '');
  }

  function syncedLabel() {
    if (!lastSyncAt) return 'the last list';
    return 'the list from ' + new Date(lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  /** Gmail cannot be reached (or is busy): keep the list, say so, offer Try again. */
  function showOffline(message, state = 'offline') {
    const badge = $('badge-gmail-status');
    if (badge) { badge.textContent = state === 'rate' ? 'Gmail busy' : 'Offline'; badge.style.color = 'var(--warning)'; }
    const btnRefresh = $('btn-email-refresh');
    if (btnRefresh) btnRefresh.disabled = false;
    $('gmail-connect-area')?.classList.add('hidden');
    const why = state === 'rate' ? 'Gmail asked FacultyMind to slow down.'
      : /having a problem/i.test(message || '') ? 'Gmail is having a problem right now.'
      : 'You are offline, or Gmail cannot be reached.';
    showBanner('offline', `${why} Showing ${syncedLabel()}; FacultyMind tries again on its own.`, 'retry');
  }

  /** Google ended the sign-in, or reading is not allowed: one clear message and a Reconnect button. */
  function showReconnect(message, state = 'expired') {
    const connectArea = $('gmail-connect-area');
    connectArea?.classList.remove('hidden');
    const hint = connectArea?.querySelector?.('.gmail-hint');
    const text = message || (state === 'scope'
      ? 'FacultyMind does not have permission to read your Gmail. Click Reconnect and allow it to read your email.'
      : 'Google has ended the saved Gmail sign-in. Click Reconnect to sign in again.');
    if (hint) hint.textContent = text;
    const btnConnect = $('btn-gmail-connect');
    if (btnConnect && !btnConnect.disabled) btnConnect.textContent = 'Reconnect Gmail';
    const badge = $('badge-gmail-status');
    if (badge) { badge.textContent = state === 'scope' ? 'Permission missing' : 'Sign-in ended'; badge.style.color = 'var(--danger)'; }
    showBanner('reconnect', text, 'reconnect');
  }

  /** A status from the background sync (push) or a failed call (its code). */
  function applyStatus(state, message, lastSync) {
    if (lastSync) lastSyncAt = lastSync;
    if (state === 'ok') {
      const kind = $('email-status-banner')?.dataset?.kind;
      if (kind === 'offline' || kind === 'reconnect' || kind === 'error') showBanner(null);
      if (kind === 'reconnect') {
        $('gmail-connect-area')?.classList.add('hidden');
        const btnConnect = $('btn-gmail-connect');
        if (btnConnect && connectLabel !== null) btnConnect.innerHTML = connectLabel;
      }
      updateRefreshTimestamp();
    } else if (state === 'offline' || state === 'rate') showOffline(message, state);
    else if (state === 'expired' || state === 'scope') showReconnect(message, state);
    else if (state === 'error' && message) showBanner('error', message);
  }

  /** A failed profile/fetch answer: show its kind. false when it means "not connected". */
  function handleTrouble(res) {
    const state = STATE_FOR_CODE[res && res.code] || (res && res.code ? 'error' : null);
    if (state === 'offline' || state === 'rate') {
      // keep the list: this screen's, or main's last snapshot when the screen has none yet
      if (!rows.size && Array.isArray(res.data) && res.data.length) {
        cachedEmails = res.data; filterText = res.filter || ''; renderEmails();
      }
      if (!rows.size) showListMessage('<div class="email-loading">Waiting for Gmail…</div>');
      applyStatus(state, res.error);
      return true;
    }
    if (state === 'expired' || state === 'scope') { applyStatus(state, res.error); return true; }
    if (state === 'error') {
      if (!rows.size) showListMessage(`<div class="email-error">${esc(res.error || 'Gmail did not answer.')}</div>`);
      showBanner('error', res.error || 'Gmail did not answer.');
      return true;
    }
    return false;   // not connected (or an older main without codes)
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
    const addr = String(email || '');
    if (nameEl)   nameEl.textContent  = addr.split('@')[0];
    if (emailEl)  emailEl.textContent = addr;
    if (avatarEl) avatarEl.textContent = addr.charAt(0).toUpperCase();
    updateRefreshTimestamp();
  }

  async function fetchEmails() {
    if (isFetching) return;
    isFetching = true;
    const btnRefresh = $('btn-email-refresh');
    if (btnRefresh) { btnRefresh.textContent = '↻ Syncing…'; btnRefresh.disabled = true; }
    if (!rows.size) showListMessage('<div class="email-loading">Loading your inbox…</div>');

    try {
      const res = await window.api.email.fetch();
      if (!res.ok) {
        if (handleTrouble(res)) { /* offline keeps the list; an ended sign-in asks to reconnect (EMAIL-P2) */ }
        else if (res.code === 'NOT_CONNECTED' || /invalid_grant|No keystore|refresh_token|not connected/i.test(res.error || '')) {
          showDisconnected('Gmail is not connected. Click Connect to sign in.');
          clearList();
        } else if (!rows.size) {
          showListMessage(`<div class="email-error">Could not load emails: ${esc(res.error)}. Check the internet connection and click Refresh.</div>`);
        }
      } else {
        cachedEmails = Array.isArray(res.data) ? res.data : [];
        filterText = res.filter || '';
        hasMoreRows = !!res.more;
        lastSyncAt = Date.now();
        $('gmail-connect-area')?.classList.add('hidden');
        applyStatus('ok');
        renderEmails();
      }
    } catch (e) {
      console.error(e);
    }

    if (btnRefresh) { btnRefresh.textContent = '↻ Refresh'; btnRefresh.disabled = false; }
    isFetching = false;
  }

  // EMAIL-P7: the next older page joins the list (the rows already shown stay as they are)
  async function loadMore() {
    if (loadingMore || !window.api?.email?.more) return;
    loadingMore = true;
    if (moreEl) { moreEl.textContent = 'Loading older emails…'; moreEl.disabled = true; }
    try {
      const res = await window.api.email.more();
      if (res && res.ok) {
        cachedEmails = Array.isArray(res.data) ? res.data : cachedEmails;
        filterText = res.filter || '';
        hasMoreRows = !!res.more;
      } else if (res && !handleTrouble(res)) {
        showBanner('error', res.error || 'Could not load older emails.');
      }
    } catch (e) { console.error(e); }
    loadingMore = false;
    if (moreEl) { moreEl.textContent = 'Load more'; moreEl.disabled = false; }
    renderEmails();
  }

  // RENDERER-3: the category badge shows the category's word in these colours. The emoji "icon" each entry
  // also held was never drawn (nothing read config.icon), so it is gone.
  function getCategoryConfig(cat) {
    switch (cat) {
      case 'Personal':      return { color: 'var(--text-secondary)', bg: 'var(--bg-tertiary)' };
      case 'Work':          return { color: 'var(--warning)',        bg: 'var(--bg-warning)' };
      case 'OTP':           return { color: 'var(--success)',        bg: 'var(--bg-success)' };
      case 'Advertisement': return { color: 'var(--danger)',         bg: 'var(--bg-danger)' };
      case 'Students':      return { color: 'var(--accent-primary)', bg: 'var(--bg-card)' };
      case 'Payments':      return { color: '#f59e0b',               bg: 'rgba(245,158,11,.1)' };
      default:              return { color: 'var(--text-secondary)', bg: 'var(--bg-tertiary)' };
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

  // EMAIL-P7: relative for the last week, then the date itself (this PC's calendar)
  function timeLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    if (Date.now() - d.getTime() < 7 * 24 * 3600 * 1000) return timeAgo(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString([], sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fullTime(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  }

  // ── The list (keyed) ──────────────────────────────────────────────────────

  /** A message in the list area while there are no rows (loading, error). The next render replaces it. */
  function showListMessage(html) {
    if (rows.size) return;
    const list = $('email-inbox-list');
    if (!list) return;
    list.innerHTML = html;
    listReady = false;
  }

  function clearList() {
    rows.clear();
    bannerEl = null; emptyEl = null; moreEl = null; hasMoreRows = false;
    const list = $('email-inbox-list');
    if (list) list.innerHTML = '';
    listReady = true;
  }

  function rowSig(e) {
    return JSON.stringify([e.id, e.from_name, e.from_email, e.subject, e.snippet, e.ai_summary, e.ai_category, !!e.unread, !!e.has_attachment, e.received_at]);
  }

  function rowInner(email) {
    const config = getCategoryConfig(email.ai_category);
    const badge = email.ai_category
      ? `<span class="badge-default" style="background:${config.bg}; color:${config.color};">${esc(email.ai_category)}</span>`
      : '';
    // EMAIL-P7: an unread dot and a paperclip, each with words for screen readers
    const unread = email.unread ? '<span class="email-unread-dot" role="img" aria-label="Unread" title="Unread"></span>' : '';
    const clip = email.has_attachment ? `<span class="email-clip" role="img" aria-label="Has attachments" title="Has attachments">${icon('paperclip')}</span>` : '';
    return `
          <div class="email-avatar">${esc(email.from_name ? String(email.from_name).charAt(0).toUpperCase() : '?')}</div>
          <div class="email-body">
            <div class="email-row1">
              ${unread}<span class="email-sender">${esc(email.from_name)}</span>
              ${badge}
            </div>
            <div class="email-subject">${esc(email.subject)}</div>
            <div class="email-preview">${email.ai_summary ? '<span class="email-summary-tag">Summary</span> ' + esc(email.ai_summary) : esc(email.snippet)}</div>
          </div>
          <div class="email-meta">${clip}<span class="email-time" data-t="${esc(email.received_at || '')}" title="${esc(fullTime(email.received_at))}">${esc(timeLabel(email.received_at))}</span></div>`;
  }

  function paintRow(el, email) {
    el.className = 'email-item' + (email.unread ? ' unread' : '');
    el.dataset.id = email.id || '';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.title = 'Open this email';
    el.innerHTML = rowInner(email);
  }

  function filterBannerInner() {
    return `<span class="email-filter-text">${icon('search')} ${esc(filterText)}</span>
      <button type="button" class="btn-email-filter-clear">Show all</button>`;
  }

  /**
   * Bring the list in line with cachedEmails by key: rows that are unchanged stay as they are (same
   * element, same focus), changed rows are repainted in place, new rows inserted, gone rows removed.
   */
  function renderEmails() {
    const list = $('email-inbox-list');
    if (!list) return;
    if (!listReady) { list.innerHTML = ''; listReady = true; }

    // the filter banner, first
    if (filterText) {
      if (!bannerEl) { bannerEl = document.createElement('div'); bannerEl.className = 'email-filter-bar'; bannerEl.dataset.text = ''; }
      if (bannerEl.dataset.text !== filterText) { bannerEl.innerHTML = filterBannerInner(); bannerEl.dataset.text = filterText; }
      if (list.firstChild !== bannerEl) list.insertBefore(bannerEl, list.firstChild);
    } else if (bannerEl) { bannerEl.remove(); bannerEl = null; }

    const items = cachedEmails.map((e, i) => ({ key: e && e.id ? String(e.id) : `#${i}`, e: e || {} }));
    const keep = new Set(items.map(x => x.key));
    const active = document.activeElement;
    let lostFocusAt = -1;
    let index = 0;
    for (const [key, r] of rows) {
      if (!keep.has(key)) {
        if (active && (r.el === active || (r.el.contains && r.el.contains(active)))) lostFocusAt = index;
        r.el.remove();
        rows.delete(key);
      }
      index++;
    }
    let prev = filterText ? bannerEl : null;
    for (const { key, e } of items) {
      let r = rows.get(key);
      if (!r) { r = { el: document.createElement('div'), sig: null }; rows.set(key, r); }
      const sig = rowSig(e);
      if (r.sig !== sig) { paintRow(r.el, e); r.sig = sig; }
      const want = prev ? prev.nextSibling : list.firstChild;
      if (want !== r.el) list.insertBefore(r.el, want || null);
      prev = r.el;
    }

    // EMAIL-P7: "Load more", after the rows, while older mail exists
    if (items.length && hasMoreRows) {
      if (!moreEl) {
        moreEl = document.createElement('button');
        moreEl.setAttribute('type', 'button');
        moreEl.className = 'email-load-more';
        moreEl.textContent = 'Load more';
      }
      if (prev ? prev.nextSibling !== moreEl : list.firstChild !== moreEl) list.insertBefore(moreEl, prev ? prev.nextSibling : list.firstChild);
    } else if (moreEl) { moreEl.remove(); moreEl = null; }

    // the empty state, last
    if (!items.length) {
      if (!emptyEl) { emptyEl = document.createElement('div'); emptyEl.className = 'empty-state email-list-empty'; emptyEl.dataset.mode = ''; }
      const mode = filterText ? 'filter' : 'empty';
      if (emptyEl.dataset.mode !== mode) {
        emptyEl.innerHTML = `
          <div class="empty-title">${filterText ? 'No emails match the filter' : 'Inbox is empty'}</div>
          <p class="empty-desc">${filterText ? 'Click Show all to see every email again.' : 'No emails in your Gmail inbox right now.'}</p>`;
        emptyEl.dataset.mode = mode;
      }
      if (emptyEl.parentNode !== list || list.lastChild !== emptyEl) list.appendChild(emptyEl);
    } else if (emptyEl) { emptyEl.remove(); emptyEl = null; }

    // the focused row was removed (archived elsewhere): focus its neighbour, not the page
    if (lostFocusAt >= 0 && !openId && items.length) {
      const next = rows.get(items[Math.min(lostFocusAt, items.length - 1)].key);
      try { next?.el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
    }
  }

  // relative times ("5m ago") age while the list does not change: refresh only their text
  function refreshTimes() {
    const list = $('email-inbox-list');
    if (!list || !list.querySelectorAll) return;
    for (const t of list.querySelectorAll('.email-time[data-t]')) {
      const label = timeLabel(t.dataset.t);
      if (t.textContent !== label) t.textContent = label;
    }
  }

  // ── Reader ────────────────────────────────────────────────────────────────

  let paneWired = null;
  function readerPane() {
    let pane = $('email-reader-pane');
    if (!pane) {   // older page markup: add the pane after the list
      const list = $('email-inbox-list');
      if (!list || !list.parentNode) return null;
      pane = document.createElement('div');
      pane.id = 'email-reader-pane';
      pane.className = 'email-reader-pane hidden';
      list.parentNode.insertBefore(pane, list.nextSibling);
    }
    if (paneWired !== pane) { pane.addEventListener('click', onReaderClick); paneWired = pane; }
    return pane;
  }

  function fmtSize(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  // UI-DARK pass 2: line icons (js/icons.js) in the text colour, not emoji
  function icon(name) { return typeof window.fmIcon === 'function' ? window.fmIcon(name) : ''; }
  function fileIcon(mime, name) {
    mime = String(mime || ''); name = String(name || '');
    if (/calendar|ics/.test(mime) || /\.ics$/i.test(name)) return icon('info');   // EMAIL-P6: invites named as such
    if (/rfc822/.test(mime) || /\.eml$/i.test(name)) return icon('message');
    if (/^image\//.test(mime)) return icon('eye');
    if (/pdf|sheet|excel|csv|word|document|presentation|powerpoint/.test(mime) || /\.(pdf|xlsx?|csv|docx?|pptx?)$/i.test(name)) return icon('file-text');
    return icon('paperclip');
  }

  async function openEmail(id) {
    const list = $('email-inbox-list');
    const pane = readerPane();
    if (!pane) return;
    if (!openId) savedScroll = scroller()?.scrollTop || 0;
    openId = id;
    list?.classList.add('hidden');
    pane.classList.remove('hidden');
    const summary = cachedEmails.find(e => e && e.id === id) || {};
    current = summary;
    pane.innerHTML = readerShell(summary, '<div class="email-loading">Opening email…</div>');
    if (scroller()) scroller().scrollTop = 0;

    let full = fullCache.get(id);
    if (full) {
      fullCache.delete(id); fullCache.set(id, full);   // most recently used
      try { window.api.email.focus?.(id); } catch (_) { /* tracking only */ }   // EMAIL-FOCUS
    }
    if (!full) {
      const res = await window.api.email.get(id);
      if (openId !== id) return; // closed or another email opened meanwhile
      if (!res.ok) {
        const body = $('email-reader-body');
        if (body) body.innerHTML = `<div class="email-error">Could not open this email: ${esc(res.error)}</div>`;
        return;
      }
      full = res.data;
      fullCache.set(id, full);
      while (fullCache.size > FULL_CACHE_MAX) fullCache.delete(fullCache.keys().next().value);
    }
    if (openId !== id) return;
    current = full;
    pane.innerHTML = readerShell(full, '');
    renderBody(full);
    // EMAIL-P7: the whole message knows its attachments for sure: correct the row's paperclip (hidden list)
    const row = cachedEmails.find(e => e && e.id === id);
    const hasFiles = Array.isArray(full.attachments) && full.attachments.length > 0;
    if (row && !!row.has_attachment !== hasFiles) { row.has_attachment = hasFiles; renderEmails(); }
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
            <div class="email-att-title">${icon('paperclip')} ${atts.length} attachment${atts.length > 1 ? 's' : ''}</div>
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

  async function onReaderClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const m = current || {};
    if (t.closest('#btn-email-back')) { closeReader(); return; }
    if (t.closest('#btn-email-gmail')) {
      window.open(`https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.threadId)}`, '_blank');
      return;
    }
    const btn = t.closest('[data-att-action]');
    if (!btn) return;
    e.stopPropagation?.();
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
        img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}
        hr{border:0;border-top:1px solid #d0d7de;margin:18px 0}.fm-attached-email{border-left:3px solid #d0d7de;padding-left:12px;color:#3d444d}</style></head><body>${m.html}</body></html>`;
      box.innerHTML = '';
      box.appendChild(frame);
      const note = document.createElement('div');
      note.className = 'email-frame-note text-dim';
      note.textContent = 'Pictures from the internet are not loaded, for privacy. Open in Gmail to see them.';
      box.appendChild(note);
    } else if (m.text) {
      box.innerHTML = `<div class="email-text">${linkify(esc(m.text))}</div>`;
      box.querySelectorAll?.('a').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); window.open(a.href, '_blank'); }));
    } else {
      box.innerHTML = `<div class="email-text text-dim">${esc(m.snippet || 'This email has no text.')}</div>`;
    }
  }

  function linkify(escaped) {
    return escaped.replace(/\bhttps:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" rel="noreferrer">${u}</a>`);
  }

  function closeReader() {
    const id = openId;
    openId = null;
    current = null;
    const pane = $('email-reader-pane');
    if (pane) { pane.innerHTML = ''; pane.classList.add('hidden'); }
    $('email-inbox-list')?.classList.remove('hidden');
    renderEmails();   // what arrived while reading (keyed: only the changes)
    if (!id) return;
    if (scroller()) scroller().scrollTop = savedScroll;   // back to the same place in the list
    const r = rows.get(id);
    if (r) { try { r.el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ } }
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

// EMAIL-P3: a new-mail notification was clicked: show the Email screen with that email (several: the inbox)
if (window.api?.email?.onOpen) {
  window.api.email.onOpen((p) => {
    const id = p && p.id;
    document.querySelector('.nav-item[data-view="email"]')?.click();
    if (id) EmailModule.open(id); else EmailModule.init();
  });
}
