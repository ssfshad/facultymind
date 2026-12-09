'use strict';
/**
 * email-open.js (EMAIL-FOCUS) — the EMAIL_FOCUS handler: show or summarise the email DASH is
 * talking about, and "open the email from X".
 *
 *   "open the email from Rahim"   -> Gmail search; one hit: the whole email in the chat (+ focus);
 *                                    several: a numbered list, "which one?" ("open number 2")
 *   "open it" / "what does it say" / "open number 3"  -> the whole email of the focus / list item
 *   "summarise it" / "summarise the second one"       -> main's email:summarize (same local-only rule)
 *
 * Which email: email-focus.resolve (ordinal -> focus -> ask). Never a silent guess. Nothing here
 * sends text to a model except through the configured summarize (main.js, PII-guarded); nothing is logged.
 */

const focus = require('./email-focus');

const state = { loadEmail: null, summarize: null, recentEmails: null };

/** main.js wires getEmailCached / the email:summarize body / the inbox snapshot; tests pass fakes. */
function configure(o = {}) {
  for (const k of ['loadEmail', 'summarize', 'recentEmails']) if (typeof o[k] === 'function') state[k] = o[k];
}
function reset() { state.loadEmail = null; state.summarize = null; state.recentEmails = null; }

const recent = () => { try { return (state.recentEmails && state.recentEmails()) || require('./notifications').getRecentEmails() || []; } catch (_) { return []; } };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const trim = (s) => clip(s, 24);

function htmlText(h) {
  return String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** The whole email as a chat message: the same text and buttons as the email:full button (dash-actions.js). */
function fullMessage(d) {
  const id = d.id;
  let body = String(d.text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!body && d.html) body = htmlText(d.html) || '(This email is formatted; press "Open in Email" to see it as sent.)';
  const cut = body.length > 6000;
  const atts = (d.attachments || []).map((a, i) => ({ a, i }));
  const buttons = [{ label: '✉️ Open in Email', action: `email:open:${id}` }, { label: '↩️ Reply', action: 'ask:reply to it' }];
  for (const { a, i } of atts.slice(0, 3)) {
    buttons.push({ label: `📎 Open ${trim(a.filename)}`, action: `email:att:${id}:${i}:open` });
    buttons.push({ label: `🔐 ${trim(a.filename)} → Vault`, action: `email:att:${id}:${i}:vault` });
    buttons.push({ label: `📁 Save ${trim(a.filename)} to folder…`, action: `email:att:${id}:${i}:pick` });
  }
  const from = `${d.from_name || ''} ${d.from_email ? `<${d.from_email}>` : ''}`.trim();
  return {
    // first line names the email: DASH's overlay shows (and says) only that line
    text: `**${d.subject || '(no subject)'}**\nFrom: ${from}\n\n${cut ? body.slice(0, 6000) + '\n\n… (the rest is in the Email screen)' : body}`
      + (atts.length ? `\n\nAttachments: ${atts.map(x => x.a.filename).join(', ')}` : ''),
    data: { action: 'email:full', id, buttons },
  };
}

async function showWhole(id) {
  if (!state.loadEmail) return { text: 'Email is not connected yet. Connect Gmail in the Email screen first.' };
  let d;
  try { d = await state.loadEmail(id); } catch (e) { return { text: `⚠️ I couldn't open that email: ${e.message}` }; }
  if (!d || !d.id) return { text: "⚠️ I couldn't open that email." };
  focus.set(d, 'open');
  return fullMessage(d);
}

async function summarise(id) {
  if (!state.summarize) return { text: 'Email is not connected yet. Connect Gmail in the Email screen first.' };
  const r = await state.summarize(id);
  if (!r || !r.ok) return { text: `⚠️ Could not summarise it: ${(r && r.error) || 'unknown error'}` };
  focus.set(id, 'summary');
  return { text: r.text, data: { action: 'email:summary', id, buttons: r.buttons || [] } };
}

/** "open the email from Rahim": search Gmail, show the one hit, or list several and ask. */
async function openBySearch(cmd, raw, deps) {
  const { parseEmailSearch } = require('./email-search-parse');
  const said = focus.clean(raw);
  const parsed = cmd.from ? parseEmailSearch(`find email from ${cmd.from}`) : (parseEmailSearch(said) || parseEmailSearch(`find ${said}`));
  if (!parsed) return { text: 'Which email should I open? For example: "open the email from the dean".' };
  let list;
  try {
    const notif = deps.notif || require('./notifications');
    const keychain = deps.keychain || (notif.getKeychain && notif.getKeychain());
    list = await require('./email-backend').searchEmails(keychain, parsed.q, { max: 5, gmail: deps.gmail });
  } catch (e) {
    if (/not connected/i.test(e.message || '')) return { text: 'Gmail is not connected. Connect it in the Email screen and I can open your mail.' };
    return { text: 'I could not search Gmail just now. Please try again in a moment.' };
  }
  if (!list.length) return { text: 'I found no email matching that.', data: { action: 'email:search', count: 0 } };
  if (list.length === 1) { focus.setList(list, { source: 'search' }); return showWhole(list[0].id); }
  focus.setList(list, { source: 'search' });
  const lines = list.map((m, i) => {
    const d = m.received_at ? new Date(m.received_at) : null;
    const when = d && !isNaN(d) ? d.toISOString().slice(0, 10) : 'unknown date';
    return `${i + 1}. **${clip(m.from_name || m.from_email || 'Unknown', 30)}**: ${clip(m.subject || '(no subject)', 70)} (${when})`;
  });
  const buttons = list.slice(0, 3).map((m, i) => ({ label: `Show #${i + 1}`, action: `email:full:${m.id}` }));
  return {
    text: `${list.length} emails match. Which one?\n${lines.join('\n')}\nSay "open number 1" (or the second one, …), or "reply to number 2".`,
    data: { action: 'email:search', count: list.length, buttons },
  };
}

/** The module-router handler for EMAIL_FOCUS. */
async function handle(intent, deps = {}) {
  const raw = (intent && intent.raw_query) || '';
  const cmd = focus.parseCommand(raw) || { op: (intent && intent.entities && intent.entities.op) || 'full', kind: 'pronoun' };
  if (cmd.op === 'open' && cmd.kind === 'search') return openBySearch(cmd, raw, deps);
  const verb = cmd.op === 'summary' ? 'summarise' : 'open';
  const pick = focus.resolve(raw, { recent: recent(), verb });
  if (pick.ask) return { text: pick.ask, data: { buttons: pick.buttons } };
  return cmd.op === 'summary' ? summarise(pick.id) : showWhole(pick.id);
}

module.exports = { configure, reset, handle, fullMessage, openBySearch };
