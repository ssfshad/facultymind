'use strict';
/**
 * rule-engine.js — the teacher's email rules, kept in email_rules (EMAIL-FILTER, EMAIL-P9).
 *
 * EMAIL-P9 (2026-12-25, audit D4): every rule sentence is read by code (email-filter.parseRuleCommand) and
 * no sentence goes to any AI model: a teacher's words can name a student. The old AI rule parser is gone
 * (its prompt was passed in the wrong argument, and nothing ever read the rules it saved).
 *   { kind: 'visibility', mode, categories }            "only student emails today", "no advertisements today"
 *   { kind: 'sender', mode: 'only'|'hide', senders }    "only show me emails from Rahim today", "mute Facebook"
 *   { kind: 'vip', senders }                            "make the dean a VIP": their mail passes every filter
 * A new "only" (by category or by sender) replaces the earlier "only"; "hide" rules add up; VIPs have no end.
 * notifications.visible() reads activeFilters() + email-filter.applyFilters(), so the inbox list, its banner
 * and new-email alerts all follow without changes there. Rows of the removed AI parser are never applied
 * (they never were); its vip_senders rows are honoured as VIP addresses.
 *
 * BUG-ER1 (live 2026-12-11): the open connection is looked up at call time (db.js exports getDb(), not a
 * connection, and the connection does not exist yet when this module is first loaded).
 */

const EF = require('./email-filter');

function liveDb() { return require('../../database/db').getDb(); }

function activeRows(database) {
  try { return database.prepare('SELECT id, rule_json, expires_at FROM email_rules WHERE active = 1 ORDER BY id').all(); } catch (_) { return []; }
}
function ruleOf(r) {
  let j; try { j = JSON.parse(r.rule_json); } catch (_) { return null; }
  if (!j) return null;
  if (j.kind === 'visibility' && Array.isArray(j.categories)) return { id: r.id, kind: 'visibility', mode: j.mode, categories: j.categories, until: r.expires_at || null };
  if (j.kind === 'sender' && Array.isArray(j.senders) && j.senders.length) return { id: r.id, kind: 'sender', mode: j.mode, senders: j.senders, until: r.expires_at || null };
  if (j.kind === 'vip' && Array.isArray(j.senders) && j.senders.length) return { id: r.id, kind: 'vip', senders: j.senders, until: null };
  return null;
}
function deactivate(database, id) { try { database.prepare('UPDATE email_rules SET active = 0 WHERE id = ?').run(id); } catch (_) { /* best effort */ } }
function insert(database, json, until) {
  database.prepare('INSERT INTO email_rules (rule_json, active, expires_at) VALUES (?, 1, ?)').run(JSON.stringify(json), until || null);
}
function legacyVips(database) {
  try {
    return database.prepare('SELECT email, name FROM vip_senders').all()
      .map((v) => ({ label: String(v.name || v.email || ''), words: [], address: String(v.email || '').trim().toLowerCase() }))
      .filter((s) => s.address);
  } catch (_) { return []; }
}

/** The rules in force now; expired ones are switched off on the way. */
function activeFilters(now = Date.now(), database = liveDb()) {
  const out = [];
  for (const r of activeRows(database)) {
    const f = ruleOf(r);
    if (!f) continue;
    if (EF.isLive(f, now)) out.push(f); else deactivate(database, r.id);
  }
  const legacy = legacyVips(database);
  if (legacy.length) out.push({ kind: 'vip', legacy: true, senders: legacy, until: null });
  return out;
}

/** Save a category or sender filter. -> the earlier "only" filters it replaced */
function saveFilter(f, database = liveDb()) {
  const replaced = [];
  if (f.mode === 'only') {
    for (const r of activeRows(database)) {
      const old = ruleOf(r);
      if (old && old.kind !== 'vip' && old.mode === 'only') { replaced.push(old); deactivate(database, r.id); }
    }
  }
  if (f.kind === 'sender') insert(database, { kind: 'sender', mode: f.mode, senders: f.senders }, f.until);
  else insert(database, { kind: 'visibility', mode: f.mode, categories: f.categories }, f.until);
  return replaced;
}

/** "Show all emails" / the banner's Show all: every category and sender filter off; VIPs stay. -> how many */
function clearFilters(database = liveDb()) {
  let n = 0;
  for (const r of activeRows(database)) {
    const f = ruleOf(r);
    if (f && f.kind !== 'vip') { deactivate(database, r.id); n++; }
  }
  return n;
}

/** "Clear my email rules": everything off, VIPs too. -> { filters, vips } */
function clearAll(database = liveDb()) {
  const now = activeFilters(Date.now(), database);
  const filters = now.filter((f) => f.kind !== 'vip').length;
  const vips = now.filter((f) => f.kind === 'vip').reduce((n, f) => n + f.senders.length, 0);
  for (const r of activeRows(database)) deactivate(database, r.id);   // the removed AI parser's rows too
  try { database.prepare('DELETE FROM vip_senders').run(); } catch (_) { /* table missing */ }
  return { filters, vips };
}

const same = (a, b) => (a.address || b.address) ? a.address === b.address : (a.words || []).join(' ') === (b.words || []).join(' ');
/** Does the name the teacher said ("the dean", "dean", an address) point at this saved sender? */
function names(key, s) {
  if (same(key, s)) return true;
  if (key.address) return s.address === key.address;
  const have = new Set([...(s.words || []), ...EF.tokens(s.label), ...EF.tokens(String(s.address || '').split('@')[0])]);
  return key.words.length > 0 && key.words.every((w) => have.has(w));
}

function addVips(senders, database = liveDb()) {
  const current = activeFilters(Date.now(), database).filter((f) => f.kind === 'vip').flatMap((f) => f.senders);
  const added = senders.filter((s) => !current.some((c) => same(c, s)));
  if (added.length) insert(database, { kind: 'vip', senders: added }, null);
  return { added, already: senders.filter((s) => !added.includes(s)) };
}

/** Take senders out of the rows of one kind ('vip', or 'sender' rules with mode 'hide'). -> the removed senders */
function removeSenders(keys, kind, database = liveDb()) {
  const removed = [];
  for (const r of activeRows(database)) {
    const f = ruleOf(r);
    if (!f || f.kind !== kind || (kind === 'sender' && f.mode !== 'hide')) continue;
    const keep = f.senders.filter((s) => !keys.some((k) => names(k, s)));
    if (keep.length === f.senders.length) continue;
    removed.push(...f.senders.filter((s) => !keep.includes(s)));
    deactivate(database, r.id);
    if (keep.length) insert(database, kind === 'vip' ? { kind, senders: keep } : { kind, mode: f.mode, senders: keep }, f.until);
  }
  if (kind === 'vip') {
    for (const v of legacyVips(database)) {
      if (!keys.some((k) => names(k, v))) continue;
      try { database.prepare('DELETE FROM vip_senders WHERE lower(email) = ?').run(v.address); removed.push(v); } catch (_) { /* table missing */ }
    }
  }
  return removed;
}

function isVip(email, database = liveDb()) {
  return activeFilters(Date.now(), database).filter((f) => f.kind === 'vip')
    .some((f) => f.senders.some((s) => EF.senderMatches(s, { from_email: email })));
}
/** Every rule in force (kept for older callers). */
function getActiveRules(database = liveDb()) { return activeFilters(Date.now(), database); }

// ── the chat's answers ──────────────────────────────────────────────────────

const quoted = (senders) => {
  const q = senders.map((s) => `“${s.label}”`);
  return q.length > 1 ? `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}` : q[0] || '';
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const FORMS_TEXT = `These are the email rules I can keep (on this computer; no AI reads them):\n${EF.RULE_FORMS.map((f) => `• ${f}`).join('\n')}`;

/** The answer when a sentence was meant as an email rule but did not read as one. */
function notUnderstood() {
  return `I didn't understand that as an email rule, so nothing was saved.\n${FORMS_TEXT}`;
}

function listText(now, database) {
  const rules = activeFilters(now, database);
  if (!rules.length) return `You have no email rules. ${FORMS_TEXT}`;
  const lines = rules.map((f) => `• ${EF.describeFilter(f, now)}`);
  return `Your email rules:\n${lines.join('\n')}\nSay "clear my email rules" to remove them all, or "show all emails" to turn the filters off and keep your VIPs.`;
}

/**
 * The sentence-level entry point used by the chat: { text, changed } or null when the sentence is not a rule.
 * Pure code and the local database: nothing here calls a model or the network.
 */
function applyRuleCommand(text, now = Date.now(), database = liveDb()) {
  const cmd = EF.parseRuleCommand(text, now);
  if (!cmd) return null;
  if (cmd.type === 'list') return { text: listText(now, database), changed: false };
  if (cmd.type === 'clear') {
    const n = clearFilters(database);
    return { text: n ? 'Email filters cleared. Showing all your emails again.' : 'There was no email filter on. You see all your emails.', changed: n > 0 };
  }
  if (cmd.type === 'clearAll') {
    const { filters, vips } = clearAll(database);
    if (!filters && !vips) return { text: 'There were no email rules to clear.', changed: false };
    const parts = [filters ? plural(filters, 'filter', 'filters') : '', vips ? plural(vips, 'VIP', 'VIPs') : ''].filter(Boolean).join(' and ');
    return { text: `Cleared all your email rules: ${parts}. Your inbox shows every email again${vips ? ' and nobody is a VIP' : ''}.`, changed: true };
  }
  if (cmd.type === 'vip') {
    const { added, already } = addVips(cmd.senders, database);
    if (!added.length) return { text: `${quoted(already)} ${already.length > 1 ? 'are' : 'is'} already a VIP. Nothing changed.`, changed: false };
    return { text: `Saved: ${quoted(added)} ${added.length > 1 ? 'are VIPs' : 'is a VIP'}. Their emails always show in the inbox list and in new-email alerts, even under an "only …" filter. `
      + `Say "remove ${added[0].label} from my VIPs" to undo.`, changed: true };
  }
  if (cmd.type === 'unvip') {
    const removed = removeSenders(cmd.senders, 'vip', database);
    if (removed.length) return { text: `Removed ${quoted(removed)} from your VIPs.`, changed: true };
    const vips = activeFilters(now, database).filter((f) => f.kind === 'vip').flatMap((f) => f.senders);
    return { text: `${quoted(cmd.senders)} ${cmd.senders.length > 1 ? 'are' : 'is'} not on your VIP list. ${vips.length ? `Your VIPs: ${quoted(vips)}.` : 'You have no VIPs.'}`, changed: false };
  }
  if (cmd.type === 'unmute') {
    const removed = removeSenders(cmd.senders, 'sender', database);
    return removed.length ? { text: `Unmuted: emails from ${quoted(removed)} show again.`, changed: true }
      : { text: `There was no mute for ${quoted(cmd.senders)}. Nothing changed.`, changed: false };
  }
  // a filter: by category or by sender
  const f = cmd.filter;
  const replaced = saveFilter(f, database);
  const what = EF.describeFilter(f, now);
  const vips = activeFilters(now, database).some((x) => x.kind === 'vip');
  const undo = f.kind === 'sender' && f.mode === 'hide' ? `Say "unmute ${f.senders[0].label}" to undo.` : 'Say "show all emails" to clear it.';
  const scope = ` It applies to the inbox list and to new-email alerts${vips ? '; your VIPs always show' : ''}.`;
  const rep = replaced.length ? ` This replaces: ${replaced.map((r) => EF.describeFilter(r, now)).join(' ')}` : '';
  return { text: `Saved: ${what}${scope} ${undo}${rep}`, changed: true };
}

/** Older entry point (tests, callers): the reply text, or null when the sentence is not a rule. */
function applyFilterCommand(text, now = Date.now(), database = liveDb()) {
  const r = applyRuleCommand(text, now, database);
  return r ? r.text : null;
}

module.exports = {
  applyRuleCommand, applyFilterCommand, notUnderstood,
  activeFilters, saveFilter, clearFilters, clearAll, addVips, removeSenders,
  getActiveRules, isVip,
};
