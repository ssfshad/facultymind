// BUG-ER1 (live 2026-12-11): this file used `db.prepare` on the database MODULE, which only exports
// getDb(). Every filter save threw, the catch fell through to the AI parser, and the chat answered
// "Sorry, I couldn't understand that email rule" to a sentence the rules had parsed correctly.
// The open connection is looked up at call time (it does not exist when this module is first loaded).
function liveDb() { return require('../../database/db').getDb(); }

const RULE_PARSER_PROMPT = `You are converting a professor's natural language email filter instruction into a structured JSON filter rule object to control desktop notifications.

Available categories: Personal, Work, Students, OTP, Advertisement
HIGH priority emails always fire notifications regardless of rules unless explicitly blocked.

Respond ONLY with valid JSON.
Schema:
{
  "snooze_categories": ["Personal", ...],
  "allow_categories": ["Work", ...],
  "specific_senders_allow": ["email@domain.com", ...],
  "specific_senders_snooze": ["email@domain.com", ...],
  "duration_hours": number,
  "vip_request": {
     "is_vip_request": boolean,
     "email": "string",
     "name": "string"
  }
}`;

async function parseAndAddRule(aiRouter, instruction, apiKey, activeModel) {
  try {
    const response = await aiRouter.send(instruction, { role: 'system', content: RULE_PARSER_PROMPT }, { apiKey, model: activeModel, temperature: 0.1 });
    const cleanString = response.text.replace(/```json\n?/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanString);

    // If it's a VIP request, insert to vip_senders
    if (parsed.vip_request && parsed.vip_request.is_vip_request && parsed.vip_request.email) {
      liveDb().prepare(`INSERT OR IGNORE INTO vip_senders (email, name) VALUES (?, ?)`).run(parsed.vip_request.email, parsed.vip_request.name || 'VIP');
      return `Added ${parsed.vip_request.email} to VIP list.`;
    }

    // Otherwise, it's an email rule
    let expiresAt = null;
    if (parsed.duration_hours) {
      const d = new Date();
      d.setHours(d.getHours() + parsed.duration_hours);
      expiresAt = d.toISOString();
    }

    liveDb().prepare(`INSERT INTO email_rules (rule_json, active, expires_at) VALUES (?, 1, ?)`).run(JSON.stringify(parsed), expiresAt);
    return `Notification rule saved! Suppressing: ${parsed.snooze_categories?.join(', ') || 'none'}.`;

  } catch(e) {
    // DASH-UI8: content-free (V8's JSON.parse message quotes the AI reply).
    console.error("[RuleEngine] Parse Error:", e.name);
    return `Sorry, I couldn't understand that email rule.`;
  }
}

// ── Visibility filters ("only student mails today", "no advertisements today") ──
// Stored in email_rules as { kind:'visibility', mode, categories }. Parsed and applied by
// email-filter.js (pure). A new 'only' replaces the old 'only'; 'hide' filters add up.
const EF = require('./email-filter');

function activeFilters(now = Date.now(), database = liveDb()) {
  let rows = [];
  try { rows = database.prepare(`SELECT id, rule_json, expires_at FROM email_rules WHERE active = 1`).all(); } catch (_) { return []; }
  const out = [];
  for (const r of rows) {
    let j; try { j = JSON.parse(r.rule_json); } catch (_) { continue; }
    if (!j || j.kind !== 'visibility') continue;
    const f = { mode: j.mode, categories: j.categories || [], until: r.expires_at || null };
    if (EF.isLive(f, now)) out.push(f);
    else { try { database.prepare(`UPDATE email_rules SET active = 0 WHERE id = ?`).run(r.id); } catch (_) {} }
  }
  return out;
}

function saveFilter(f, database = liveDb()) {
  if (f.mode === 'only') {
    for (const r of database.prepare(`SELECT id, rule_json FROM email_rules WHERE active = 1`).all()) {
      try { const j = JSON.parse(r.rule_json); if (j.kind === 'visibility' && j.mode === 'only') database.prepare(`UPDATE email_rules SET active = 0 WHERE id = ?`).run(r.id); } catch (_) {}
    }
  }
  database.prepare(`INSERT INTO email_rules (rule_json, active, expires_at) VALUES (?, 1, ?)`)
    .run(JSON.stringify({ kind: 'visibility', mode: f.mode, categories: f.categories }), f.until || null);
}

function clearFilters(database = liveDb()) {
  let n = 0;
  for (const r of database.prepare(`SELECT id, rule_json FROM email_rules WHERE active = 1`).all()) {
    try { if (JSON.parse(r.rule_json).kind === 'visibility') { database.prepare(`UPDATE email_rules SET active = 0 WHERE id = ?`).run(r.id); n++; } } catch (_) {}
  }
  return n;
}

// The sentence-level entry point used by the chat: returns the reply text, or null when the
// sentence is not a rule this file understands (the caller then tries the AI parser).
function applyFilterCommand(text, now = Date.now(), database = liveDb()) {
  const cmd = EF.parseFilterCommand(text, now);
  if (!cmd) return null;
  if (cmd.clear) {
    const n = clearFilters(database);
    return n ? 'Email filters cleared. Showing all your emails again.' : 'There was no email filter on. You see all your emails.';
  }
  saveFilter(cmd, database);
  return EF.describeFilter(cmd, now) + ' Say "show all emails" to clear it.';
}

function getActiveRules() {
  const stmt = liveDb().prepare(`SELECT * FROM email_rules WHERE active = 1 AND (expires_at IS NULL OR expires_at > datetime('now'))`);
  return stmt.all().map(r => JSON.parse(r.rule_json));
}

function isVip(email) {
  const stmt = liveDb().prepare(`SELECT 1 FROM vip_senders WHERE email = ?`);
  return !!stmt.get(email);
}

module.exports = {
  parseAndAddRule,
  applyFilterCommand, activeFilters, saveFilter, clearFilters,
  getActiveRules,
  isVip
};
