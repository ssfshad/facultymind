const CATEGORY_SYSTEM_PROMPT = `You are an email triage assistant for a university professor in Bangladesh (Daffodil International University).
Classify each email into EXACTLY one category. Be strict — do not default to Personal when another category fits better.
Decide from what the email SAYS (subject and body), never from the sender alone: Google, Microsoft, Facebook, banks and universities each send many different kinds of mail.

CATEGORY RULES (read carefully):

"Students"
→ Any email from a student. Signs: student email addresses (@diu.edu.bd, @std.diu.edu.bd, @s.diu.edu.bd, gmail with student names), mentions of marks/grades/assignments/submission/exam/result/course/teacher/sir/ma'am, requests for help with coursework, attendance queries, permission requests.
→ Examples: "Sir can I get an extension?", "My assignment marks were wrong", "I missed class today"

"Work"
→ Professional/institutional emails. Signs: from university admin, department heads, colleagues, official notices, meeting invitations, policy updates, DIU official email (@daffodilvarsity.edu.bd, @diu.edu.bd from staff), research collaboration, conference invitations, journal submissions.
→ Examples: "Faculty meeting this Thursday", "Please submit your course outline", "Research grant opportunity"

"OTP"
→ ONLY an email whose body carries a code to type in. Signs: "OTP", "verification code", "your code is", "security code", "one-time password", and the digits of the code.
→ Examples: "Your OTP is 482910", "Verify your email with code 7823"
→ NOT security alerts, new sign-in notices, "password changed", "2-Step Verification turned on", account recovery, storage or privacy notices — those carry no code: "Personal" (or "Work" when about a university account).
→ NOT for payment confirmations or bank alerts — those are "Payments"

"Payments"
→ Anything related to money, banking, transactions, bills, subscriptions. Signs: payment received/sent, transaction alert, bill due, invoice, card usage, bank statement, debit/credit alert, bKash, Nagad, Rocket, mobile banking, utility bill, recharge.
→ Examples: "Your card was charged BDT 500", "Payment received from...", "Invoice #1234 due", "bKash transaction successful", "Your electricity bill is due", "Subscription renewal", "Bank statement"

"Advertisement"
→ Promotional, marketing, newsletters, sales, offers. Signs: "unsubscribe", "offer", "discount", "deal", "shop now", "sale", "newsletter", "promotional", no direct personal addressing.
→ Examples: Marketing emails, LinkedIn notifications, app promotions, news digests

"Personal"
→ ONLY use this when none of the above fit. True personal emails from friends/family with no academic/work/OTP/promo content.

PRIORITY RULES:
- "HIGH": Dean/admin requiring action, urgent deadlines, student in distress, exam irregularities
- "NORMAL": Standard work emails, student queries, routine communication
- "LOW": Newsletters, FYI-only emails, automatic notifications

Valid categories are: "Students", "Work", "OTP", "Advertisement", "Payments", "Personal"

Respond ONLY with a valid JSON array. No markdown. No explanation. No \`\`\`json wrapper.
Schema: [{"id":"...","category":"...","priority":"...","summary":"..."}]`;

/**
 * Perform batch AI classification on an array of raw emails.
 *
 * EMAIL-P8 (audit D7/D8, 2026-12-25):
 *  - the reply is validated: only the six categories and three priorities count. An email whose entry is
 *    missing, garbled or outside the six keeps its instant category (or stays unclassified) and is tried
 *    again later; it is never relabelled "Personal". Object-wrapped arrays ({"emails":[…]}) and JSON in
 *    prose are read (src/utils/json-loose.js).
 *  - when the local model is not there (LOCAL_ONLY_UNAVAILABLE, or it cannot be reached) the classifier
 *    backs off: 2, 4, 8 … up to 30 minutes with no model call, unless the local model answers its ping
 *    again. shouldClassify(aiRouter) says whether it would try, so a caller can skip fetching bodies too.
 *  - entries the model classified carry ai_classified: true; the instant ones returned untouched do not.
 */
const { parseJsonLoose } = require('../../utils/json-loose');

const BATCH_SIZE = 10; // classify in chunks so model doesn't lose focus
const BODY_CAP = 900;  // characters of body per email in the prompt (EMAIL-CAT)
const CATEGORIES = ['Students', 'Work', 'OTP', 'Advertisement', 'Payments', 'Personal'];
const PRIORITIES = ['HIGH', 'NORMAL', 'LOW'];

/** One of the six categories (case and a plural "s" forgiven), else null. */
function validCategory(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  return CATEGORIES.find((c) => { const k = c.toLowerCase(); return s === k || s === k.replace(/s$/, '') || s === `${k}s`; }) || null;
}
/** One of the three priorities, else null. */
function validPriority(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  return PRIORITIES.includes(s) ? s : null;
}

/** The first balanced [...] in the text, parsed, or null. */
function firstArray(s) {
  const start = s.indexOf('[');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) {
      try { const a = JSON.parse(s.slice(start, i + 1)); return Array.isArray(a) ? a : null; } catch (_) { return null; }
    }
  }
  return null;
}

/** The entries of the model's reply: a bare array, an array in prose, or an object wrapping one. Throws when there is no JSON. */
function entriesOf(text) {
  const s = String(text == null ? '' : text).replace(/```(?:json)?/gi, '').trim();
  let v;
  try { v = JSON.parse(s); } catch (_) {
    const a = s.indexOf('['), o = s.indexOf('{');
    v = a >= 0 && (o < 0 || a < o) ? firstArray(s) : null;
    if (v == null) v = parseJsonLoose(s);   // {"emails": [...]} with prose around it
  }
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') {
    const inner = Object.values(v).find(Array.isArray);
    if (inner) return inner;
    if (v.id != null) return [v];
  }
  return [];
}

// D8: no local model -> back off instead of trying (and re-downloading bodies) on every poll. While backing off,
// the only check is model-router's own local ping (isOllamaAvailable, cached 60 s); the moment the local model
// answers, classifying resumes.
const BACKOFF_MIN_MS = 2 * 60 * 1000;
const BACKOFF_MAX_MS = 30 * 60 * 1000;
const backoff = { failures: 0, until: 0, now: () => Date.now() };
function readyToClassify(now = backoff.now()) { return now >= backoff.until; }
function backoffState() { return { failures: backoff.failures, until: backoff.until }; }
function resetBackoff({ now } = {}) { backoff.failures = 0; backoff.until = 0; backoff.now = typeof now === 'function' ? now : () => Date.now(); }
function unavailable(err) {
  const s = `${(err && err.code) || ''} ${(err && err.message) || ''}`;
  return /LOCAL_ONLY_UNAVAILABLE|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|socket hang up|not running/i.test(s);
}
/**
 * Should a classification be tried now? false while backing off and the local model still does not answer.
 * Callers that fetch email bodies for the classifier should ask this first (notifications.classifyInBackground).
 */
async function shouldClassify(aiRouter) {
  if (readyToClassify()) return true;
  let up = false;
  try { up = !!(aiRouter && typeof aiRouter.isOllamaAvailable === 'function' && await aiRouter.isOllamaAvailable()); } catch (_) { up = false; }
  if (up) { backoff.failures = 0; backoff.until = 0; }
  return up;
}

async function classifyBatch(aiRouter, emails, apiKey, activeModel) {
  if (!emails || emails.length === 0) return [];
  if (!await shouldClassify(aiRouter)) return emails;   // backing off: no model call, instant categories stay
  const results = [];
  for (let i = 0; i < emails.length; i += BATCH_SIZE) {
    const chunk = emails.slice(i, i + BATCH_SIZE);
    if (!readyToClassify()) { results.push(...chunk); continue; }   // the model went away during this batch: no more calls
    results.push(...await classifyChunk(aiRouter, chunk, apiKey, activeModel));
  }
  return results;
}

async function classifyChunk(aiRouter, emails, apiKey, activeModel) {
  // EMAIL-CAT: the body (fetched for categorising) decides; capped so ten emails fit the local model
  const batchList = emails.map(e => {
    const body = String(e.body || e.snippet || '').replace(/\s+/g, ' ').trim().slice(0, BODY_CAP);
    return `ID: ${e.id}\nFrom: ${e.from_name} <${e.from_email}>\nSubject: ${e.subject}\nBody: ${body}`;
  }).join('\n\n---\n\n');

  let response;
  try {
    // Student emails carry names/IDs: local model only (S2 local-only policy)
    response = await aiRouter.send(batchList, {}, {
      apiKey,
      model: activeModel,
      localOnly: true,
      systemPrompt: CATEGORY_SYSTEM_PROMPT,
      maxTokens: 1200,
    });
  } catch (err) {
    console.error('[EmailClassifier] Router error:', err && err.code ? err.code : (err && err.name) || 'error');
    if (unavailable(err)) {
      backoff.failures++;
      backoff.until = backoff.now() + Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (backoff.failures - 1));
    }
    return emails;     // no AI (e.g. local model down) → keep the instant category
  }
  backoff.failures = 0; backoff.until = 0;

  let entries;
  try {
    entries = entriesOf(response && response.text);
  } catch (err) {
    // DASH-UI8: no content in logs (the reply holds email summaries; V8's JSON.parse
    // message quotes the input too), so only the error type and the reply length.
    console.error('[EmailClassifier] Parse error:', err.name, '| reply length:', String((response && response.text) || '').length);
    return emails;   // BUG-EM2: unparsed → keep the instant category, try again next sync
  }

  const byId = new Map();
  for (const p of entries) if (p && p.id != null) byId.set(String(p.id).trim(), p);
  return emails.map(e => {
    const r = byId.get(String(e.id));
    const category = r && validCategory(r.category);
    if (!category) return e;   // D7: missing, garbled or not one of the six -> the instant category (or none) stays
    return {
      ...e,
      ai_category: category,
      ai_priority: validPriority(r.priority) || validPriority(e.ai_priority) || 'NORMAL',
      ai_summary: typeof r.summary === 'string' && r.summary.trim() ? r.summary.trim().slice(0, 300) : (e.snippet || ''),
      ai_classified: true,
    };
  });
}

module.exports = {
  classifyBatch, validCategory, validPriority, entriesOf, readyToClassify, shouldClassify, backoffState, resetBackoff, CATEGORIES, PRIORITIES,
};
