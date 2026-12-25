'use strict';
// What Hands asks before doing, and when a spoken "yes" counts.
//
// A click or key that sends, buys, pays, submits, deletes, posts, publishes,
// quits or signs out is never taken on the model's say-so: a card drops by the
// DASH with Yes and Not now, and nothing else in that reply runs until the
// person answers. Typing with Enter into a message, chat or mail box asks too.
// A spoken "yes" that answers DASH's own question counts once, for that
// step, never for money. Pure functions and one small pending-card store.

// DASH: wider than before. Also asks for move / rename / overwrite, installs, power actions, and
// permission prompts (Allow, Grant, Run as administrator), on top of delete / send / pay / post.
const RISKY_LABEL = /\b(buy|purchase|pay|checkout|check out|place order|order now|confirm order|send|submit|delete|remove|discard|erase|trash|transfer|subscribe|sign out|log out|logout|book|publish|post|share|merge|deploy|uninstall|reset|format|empty|clear all|apply|save changes|turn in|hand in|move|move to|cut|rename|overwrite|replace|replace all|install|restart|shut ?down|sleep|hibernate|permanently|run as administrator|allow|grant|authori[sz]e|disable|turn off|wipe|clean up)\b/i;
const SAFE_LABEL = /\b(apply (filters?|changes?|settings?)|sort|filter|search|cancel|close|back|next|previous|open|view|show|details?|more|less|expand|collapse|refresh|reload|home|help)\b/i;
// A safe-sounding word never hides one of these.
const ALWAYS_RISKY = /\b(send|submit|buy|pay|delete|post|publish|move|rename|overwrite|replace|install|uninstall|shut ?down|restart|format|erase|permanently|wipe|run as administrator)\b/i;
// What the foreground window is, so the same key or drag is judged by where it lands.
const FILE_MANAGER = /^(explorer|files|totalcmd|totalcmd64|doublecmd|q-dir|onecommander)$/i;
const TERMINAL = /^(windowsterminal|wt|powershell|powershell_ise|pwsh|cmd|conhost|bash|wsl|wslhost|mintty|conemu|conemu64|alacritty|wezterm-gui)$/i;
const isFileManager = (ctx = {}) => FILE_MANAGER.test(String(ctx.process || ''));
const isTerminal = (ctx = {}) => TERMINAL.test(String(ctx.process || '')) || /\b(powershell|command prompt|cmd\.exe|windows terminal|bash|wsl)\b/i.test(String(ctx.windowTitle || ''));
const MONEY = /\b(buy|purchase|pay|checkout|check out|order|transfer|subscribe|donate|tip|card|price|\$)\b/i;
// Keys that end or send something on their own.
const RISKY_KEYS = /^(?:ctrl\+enter|ctrl\+return|alt\+f4|ctrl\+shift\+enter|ctrl\+q|shift\+ctrl\+q|delete|ctrl\+d)$/i;
const MESSAGE_FIELD = /\b(message|chat|reply|comment|compose|email|mail|to:|subject|post|tweet|status|dm|discord|slack|teams|whatsapp|messenger)\b/i;
const YES = /^\s*(?:(?:yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|confirm|please do|go for it|send it|submit it|that's right|correct)[\s.!]*)+$/i;
const NO = /^\s*(?:(?:no|nope|nah|not now|stop|cancel|don't|do not|never mind|nevermind|wait|hold on)[\s.!]*)+$/i;
const PENDING_TTL_MS = 120000;
// Files Windows runs rather than shows (security validation 2026-11-01, L1).
const RUNS_CODE = /\.(exe|msi|bat|cmd|com|scr|pif|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|cpl|jar|reg|msc)$/i;
const ENTER_KEY = /^(?:enter|return)$/i;
// Actions that carry words out of the PC: an address, a search, a question (DASH-TAINT).
const SENDS_OUT = new Set(['open_url', 'web_search', 'web_fetch', 'web_answer', 'download']);

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// The label on a control, plus what the model called it.
function riskyLabel(text) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (SAFE_LABEL.test(t) && !ALWAYS_RISKY.test(t)) return false;
  return RISKY_LABEL.test(t);
}
// File shortcuts that only matter in a file manager: cut and paste move files, shift+delete skips the bin.
const FILE_KEYS = /^(?:ctrl\+x|ctrl\+v|shift\+delete|ctrl\+shift\+delete)$/i;
function riskyKeys(keys, ctx) {
  const k = String(keys || '').replace(/\s+/g, '').toLowerCase();
  return RISKY_KEYS.test(k) || /^shift\+delete$/.test(k) || (FILE_KEYS.test(k) && isFileManager(ctx));
}
function moneyWords(text) { return MONEY.test(String(text || '')); }
// Typing that will be sent on Enter, into something that reads like a message box.
function riskyTyping({ submit, fieldName, windowTitle, nearby }) {
  if (!submit) return false;
  return MESSAGE_FIELD.test([fieldName, windowTitle, nearby].filter(Boolean).join(' '));
}

// -> null (go ahead) or { title, detail, firm } (a card; firm = a spoken yes is not enough).
function preview(action, ctx = {}) {
  const name = String(action && action.name || '');
  const a = (action && action.args) || {};
  const label = clip(a.label || a.text || ctx.targetName || '', 80);
  // Files, commands, the clipboard and windows are judged from their resolved plan (hands/system.js): the card
  // names the real paths and the exact command, and that same plan is what then runs. A plan with an error
  // changes nothing, so there is nothing to approve.
  const plan = ctx.plan || null;
  // DASH-TAINT (2026-12-25): once a task has read something of the person's (a file, the clipboard, a
  // command's output), a page it also read could try to walk that out in an address or a search. From then
  // on, anything that sends words to the web shows exactly what would be sent, and waits for a yes.
  if (ctx.tainted && SENDS_OUT.has(name) && !(plan && plan.error)) {
    const what = clip(a.url || a.question || a.query || '', 220);
    return { title: name === 'download' ? 'Download this?' : 'Send this to the web?', detail: (what ? '"' + what + '". ' : '') + 'This task has read something of yours, so I am asking first.', firm: false };
  }
  if (plan) {
    if (plan.error) return null;
    const base = (p) => { const n = String(String(p || '').split(/[\\/]/).filter(Boolean).pop() || p); return n.length > 50 ? n.slice(0, 30) + '…' + n.slice(-19) : n; };
    // Folders keep the END of the path (the part you are approving), cut from the left when long.
    const dir = (p) => { const d = String(p || '').replace(/[\\/][^\\/]*$/, ''); return d.length > 64 ? '…' + d.slice(-63) : d; };
    if (plan.batch && (plan.kind === 'file_move' || plan.kind === 'file_copy')) { const mv = plan.kind === 'file_move'; return { title: (mv ? 'Move ' : 'Copy ') + plan.count + ' ' + plan.exts.join('/') + ' file' + (plan.count === 1 ? '' : 's') + '?', detail: 'From ' + dir(plan.fromDir + '/x') + ' to ' + dir(plan.toDir + '/x') + '.' + (plan.skipped.length ? ' ' + plan.skipped.length + ' with the same name already there will be left alone.' : ''), firm: false }; }
    if (plan.kind === 'file_write') return { title: (plan.replace ? 'Replace "' : 'Create "') + base(plan.to) + '"?', detail: 'In ' + dir(plan.to) + '. ' + (plan.chars ? plan.chars + ' characters of text' + (plan.chars <= 60 ? ': "' + plan.text.replace(/\s+/g, ' ') + '"' : '') : 'An empty text file') + '.' + (plan.replace ? ' It replaces what is there; the old one goes to the Recycle Bin.' : ''), firm: Boolean(plan.replace) };
    if (plan.kind === 'file_move') return { title: 'Move "' + base(plan.from) + '"?', detail: 'From ' + dir(plan.from) + ' to ' + dir(plan.to) + '.' + (plan.overwrite ? ' It replaces what is there; the old one goes to the Recycle Bin.' : ''), firm: Boolean(plan.overwrite) };
    if (plan.kind === 'file_rename') return { title: 'Rename "' + base(plan.from) + '" to "' + base(plan.to) + '"?', detail: 'In ' + dir(plan.from) + '.', firm: false };
    if (plan.kind === 'file_delete') return { title: 'Move "' + base(plan.path) + '" to the Recycle Bin?', detail: (plan.isDir ? 'The folder and everything in it. ' : '') + 'You can restore it from the Recycle Bin.', firm: false };
    if (plan.kind === 'file_copy' && plan.overwrite) return { title: 'Copy "' + base(plan.from) + '" over the existing file?', detail: 'The old one goes to the Recycle Bin.', firm: true };
    if (plan.kind === 'run_command' && plan.mode !== 'readonly') return { title: 'Run this command?', detail: '"' + clip(plan.command, 220) + '". Its output is sent to Claude.', firm: true };
    if (plan.kind === 'clipboard_read') return { title: 'Read your clipboard?', detail: 'What you copied is sent to Claude. Anything that looks like a password or key is held back.', firm: false };
    if (plan.kind === 'window' && plan.op === 'close') return { title: 'Close "' + clip(plan.title, 50) + '"?', detail: 'It may ask to save first.', firm: false };
    // The action modules beside system.js (documents, the web, the PC's controls) word their own cards
    // from their own plans; the rule is the same: what the card says is what runs.
    if (typeof ctx.extraPreview === 'function') { try { const c = ctx.extraPreview(plan); if (c && c.title) return { title: clip(c.title, 90), detail: clip(c.detail || '', 260), firm: Boolean(c.firm) }; } catch (_) { /* no card from a module that threw: its action will refuse */ } }
    return null;
  }
  if (name === 'click') {
    const what = [label, ctx.targetName].filter(Boolean).join(' / ');
    if (riskyLabel(what)) return { title: clip('Click "' + (ctx.targetName || label) + '"?', 80), detail: 'This looks like it ' + verbFor(what) + '.', firm: moneyWords(what) };
    return null;
  }
  if (name === 'press') {
    if (riskyKeys(a.keys, ctx)) return { title: 'Press ' + clip(a.keys, 30) + '?', detail: isFileManager(ctx) && /ctrl\+[xv]/i.test(a.keys) ? 'That cuts or pastes files, which moves them.' : 'That key combination sends, deletes or closes something.', firm: false };
    // Enter in a terminal runs whatever is typed there: a command nobody has approved yet.
    if (ENTER_KEY.test(String(a.keys || '').trim()) && isTerminal(ctx)) return { title: 'Run what is typed in the terminal?', detail: 'Enter runs the command on your PC.', firm: true };
    // Enter on its own in a message window sends what a separate type step put
    // in the box, which the type card never saw (L1).
    if (ENTER_KEY.test(String(a.keys || '').trim()) && MESSAGE_FIELD.test([ctx.fieldName, ctx.windowTitle].filter(Boolean).join(' '))) return { title: 'Press Enter?', detail: 'That may send what is in the box.', firm: false };
    return null;
  }
  if (name === 'type') {
    // A command typed and sent in a terminal runs on the PC: always a button, never a spoken yes.
    if (a.submit && isTerminal(ctx)) return { title: 'Run this command?', detail: clip('"' + (a.text || '') + '" will run on your PC.', 160), firm: true };
    if (riskyTyping({ submit: Boolean(a.submit), fieldName: ctx.fieldName, windowTitle: ctx.windowTitle, nearby: ctx.nearby })) return { title: 'Send this?', detail: clip('"' + (a.text || '') + '" will be typed and sent with Enter.', 160), firm: false };
    return null;
  }
  if (name === 'drag') {
    if (/\b(trash|recycle|bin|delete)\b/i.test(String(ctx.toName || a.to_text || ''))) return { title: 'Drag to the ' + clip(ctx.toName || 'bin', 30) + '?', detail: 'That throws it away.', firm: false };
    // In a file manager (or on the desktop) a drag moves or copies files.
    if (isFileManager(ctx)) return { title: 'Drag to ' + clip(ctx.toName || a.to_text || 'there', 40) + '?', detail: 'In a file window that moves or copies files.', firm: false };
    return null;
  }
  if (name === 'open_app' && RUNS_CODE.test(String(a.name || ''))) return { title: 'Run ' + clip(a.name, 40) + '?', detail: 'That is a program or script, not an app by name.', firm: true };
  // open_file on a program runs it the same way open_app would (L1): same firm card.
  if (name === 'open_file' && RUNS_CODE.test(String(ctx.fileName || ''))) return { title: 'Run ' + clip(ctx.fileName, 40) + '?', detail: 'That is a program or script, not a document.', firm: true };
  if (name === 'tidy') return { title: 'Tidy ' + clip(a.folder || 'the folder', 40) + '?', detail: String(ctx.plan || 'Files move into folders by type. "Undo" puts them back.'), firm: false };
  return null;
}
function verbFor(text) {
  const t = String(text || '').toLowerCase();
  if (/buy|purchase|pay|checkout|check out|order|subscribe|transfer/.test(t)) return 'spends money';
  if (/delete|remove|discard|erase|trash|empty|clear all|reset|format|uninstall|wipe|permanently/.test(t)) return 'deletes something';
  if (/move|cut|rename|overwrite|replace|clean up/.test(t)) return 'moves, renames or overwrites files';
  if (/install/.test(t)) return 'installs software';
  if (/restart|shut ?down|sleep|hibernate/.test(t)) return 'turns off or restarts your PC';
  if (/allow|grant|authori[sz]e|administrator|disable|turn off/.test(t)) return 'changes permissions or security';
  if (/send|submit|post|publish|share|turn in|hand in|book|merge|deploy/.test(t)) return 'sends or submits something';
  if (/sign out|log out|logout|quit/.test(t)) return 'ends your session';
  return 'cannot be undone';
}

// The one pending card. ask() stores it; answer() resolves it from a button or
// a spoken word; anything else the person says cancels it.
function createPending({ now = () => Date.now() } = {}) {
  let pending = null;
  function ask(card, action, ctx) {
    return new Promise((resolve) => {
      pending = { card, action, ctx, at: now(), resolve };
    });
  }
  function current() { if (pending && now() - pending.at > PENDING_TTL_MS) { pending.resolve({ answered: false, reason: 'expired' }); pending = null; } return pending; }
  function answer(yes, how) {
    const p = current();
    if (!p) return false;
    pending = null;
    p.resolve({ answered: true, yes: Boolean(yes), how: how || 'button' });
    return true;
  }
  // Spoken words while a card is up: yes, no, or something else (which cancels).
  // opts.roomMic: the words came from the open mic, which hears the whole room,
  // so a yes there is not the user's yes (security audit 2026-11-01). opts.heardAt:
  // words heard before the card went up were not an answer to it.
  function spoken(text, opts = {}) {
    const p = current();
    if (!p) return null;
    const t = String(text || '');
    if (YES.test(t)) {
      if ((p.card && p.card.firm) || opts.roomMic || (opts.heardAt && opts.heardAt < p.at)) return 'needs-button';
      answer(true, 'voice'); return 'yes';
    }
    if (NO.test(t)) { answer(false, 'voice'); return 'no'; }
    answer(false, 'other'); return 'cancelled';
  }
  function cancel(reason) { const p = current(); if (!p) return false; pending = null; p.resolve({ answered: false, reason: reason || 'cancelled' }); return true; }
  return { ask, answer, spoken, cancel, current, get pending() { return current(); } };
}

module.exports = { preview, riskyLabel, riskyKeys, riskyTyping, moneyWords, createPending, YES, NO, PENDING_TTL_MS };
