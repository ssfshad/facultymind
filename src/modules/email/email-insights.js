'use strict';

/**
 * email-insights.js — what the email memory teaches about the teacher's mail (EMAIL-MEMORY)
 *
 * Pure local code over the email_memory table: no model, no network, no fine-tuning.
 *   senderStats()       per sender: emails in, emails out to them, reply rate, median reply time
 *   prioritySenders()   high reply rate + fast replies, plus the vip_senders table
 *   ignoredSenders()    several emails, never answered
 *   categoryMix()       category counts, received and sent
 *   similarRepliesFor() the k past SENT replies to emails most like this one (style examples)
 *   styleExamples()     the same, cleaned for a drafting prompt; redacted when it goes to a cloud model
 *   suggestPriority()   { priority: 'HIGH'|'NORMAL'|'LOW', why } for the notification / filter code
 *
 * Similarity: TF-IDF over the memory's in-memory index (subject + body, decrypted only in memory).
 * When the local all-MiniLM-L6-v2 model (blooms/embedding-engine) is already loaded, the TF-IDF top
 * candidates are re-ranked by embedding cosine; it is never loaded from here.
 */

const mem = require('./email-memory');
const sc  = require('../security/student-crypto');

const HOUR = 3600 * 1000;

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function addresses(s) {
  return (String(s || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || []);
}

function rows(db) {
  return db.prepare('SELECT id, gmail_id, thread_id, direction, from_name, from_email, to_addr, sent_at, category FROM email_memory ORDER BY sent_at ASC').all();
}

/**
 * Pair each received email with the first reply the teacher sent later in the same thread.
 * Every received email still waiting when a reply goes out counts as answered by it.
 * -> Map(rowId of the received email -> reply row)
 */
function replyPairs(all) {
  const byThread = new Map();
  for (const r of all) {
    if (!r.thread_id) continue;
    if (!byThread.has(r.thread_id)) byThread.set(r.thread_id, []);
    byThread.get(r.thread_id).push(r);
  }
  const pairs = new Map();
  for (const list of byThread.values()) {
    let waiting = [];
    for (const r of list) {
      if (r.direction === 'in') waiting.push(r);
      else { for (const w of waiting) pairs.set(w.id, r); waiting = []; }
    }
  }
  return pairs;
}

/** Per-sender statistics, most active first. */
function senderStats(db) {
  const all = rows(db);
  const pairs = replyPairs(all);
  const by = new Map();
  const get = (email, name) => {
    if (!by.has(email)) by.set(email, { email, name: name || email, in: 0, out: 0, replied: 0, delays: [], lastAt: null });
    const s = by.get(email);
    if (name && s.name === email) s.name = name;
    return s;
  };
  for (const r of all) {
    if (r.direction === 'in') {
      if (!r.from_email) continue;
      const s = get(r.from_email, r.from_name);
      s.in++;
      if (!s.lastAt || r.sent_at > s.lastAt) s.lastAt = r.sent_at;
      const reply = pairs.get(r.id);
      if (reply) {
        s.replied++;
        const d = Date.parse(reply.sent_at) - Date.parse(r.sent_at);
        if (Number.isFinite(d) && d >= 0) s.delays.push(d / HOUR);
      }
    } else {
      for (const a of new Set(addresses(r.to_addr))) get(a).out++;
    }
  }
  return [...by.values()].map(s => ({
    email: s.email, name: s.name, in: s.in, out: s.out, replied: s.replied,
    replyRate: s.in ? s.replied / s.in : null,
    medianReplyHours: s.delays.length ? Math.round(median(s.delays) * 10) / 10 : null,
    lastAt: s.lastAt,
  })).sort((a, b) => (b.in + b.out) - (a.in + a.out));
}

function vipSet(db) {
  try { return new Map(db.prepare('SELECT email, name FROM vip_senders').all().map(r => [String(r.email).toLowerCase(), r.name])); }
  catch (_) { return new Map(); }
}

/** Senders the teacher answers often and quickly, plus everyone on the VIP list. */
function prioritySenders(db, { minIn = 2, minRate = 0.6, maxHours = 24 } = {}) {
  const vips = vipSet(db);
  const out = [];
  for (const s of senderStats(db)) {
    const vip = vips.has(s.email);
    const fast = s.in >= minIn && s.replyRate >= minRate && s.medianReplyHours != null && s.medianReplyHours <= maxHours;
    if (vip || fast) out.push({ ...s, vip, why: whyText(s, vip) });
  }
  for (const [email, name] of vips) {
    if (!out.some(o => o.email === email)) out.push({ email, name: name || email, in: 0, out: 0, replied: 0, replyRate: null, medianReplyHours: null, vip: true, why: 'on your VIP list' });
  }
  return out.sort((a, b) => (b.vip - a.vip) || (b.replyRate || 0) - (a.replyRate || 0));
}

/** Senders with several emails and no reply at all. */
function ignoredSenders(db, { minIn = 3 } = {}) {
  return senderStats(db).filter(s => s.in >= minIn && s.replied === 0);
}

/** { category: { in, out } } */
function categoryMix(db) {
  const mix = {};
  for (const r of db.prepare("SELECT COALESCE(category, 'Uncategorised') AS c, direction AS d, COUNT(*) AS n FROM email_memory GROUP BY c, d").all()) {
    mix[r.c] = mix[r.c] || { in: 0, out: 0 };
    mix[r.c][r.d] += r.n;
  }
  return mix;
}

function whyText(s, vip) {
  const parts = [];
  if (vip) parts.push('on your VIP list');
  if (s.replyRate != null && s.in) parts.push(`you answered ${s.replied} of their ${s.in} emails`);
  if (s.medianReplyHours != null) parts.push(`usually within ${s.medianReplyHours < 1 ? 'an hour' : `${Math.round(s.medianReplyHours)} h`}`);
  return parts.join(', ');
}

/**
 * Priority for a new email, from what the teacher did with this sender before.
 * email: { from_email, category?, ai_category?, labels? } -> { priority, why }
 */
function suggestPriority(db, email = {}) {
  const from = String(email.from_email || '').toLowerCase();
  const cat = email.ai_category || email.category || null;
  if (cat === 'OTP') return { priority: 'NORMAL', why: 'a login / verification code' };
  if (from && vipSet(db).has(from)) return { priority: 'HIGH', why: 'on your VIP list' };
  const s = from ? senderStats(db).find(x => x.email === from) : null;
  if (s && s.in >= 2 && s.replyRate >= 0.6 && s.medianReplyHours != null && s.medianReplyHours <= 24) {
    return { priority: 'HIGH', why: whyText(s, false) };
  }
  if (s && s.in >= 3 && s.replied === 0) return { priority: 'LOW', why: `you never replied to their last ${s.in} emails` };
  if (cat === 'Advertisement' || (email.labels || []).includes('CATEGORY_PROMOTIONS')) return { priority: 'LOW', why: 'looks like an advert' };
  if (s && s.replyRate != null) return { priority: 'NORMAL', why: whyText(s, false) || 'you have mail history with this sender' };
  return { priority: 'NORMAL', why: 'no history with this sender yet' };
}

// ── style examples ──────────────────────────────────────────────────────────

/** The teacher's own words of a reply: quoted history and forwarded parts removed. */
function ownText(body) {
  const lines = String(body || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*On .{4,200}wrote:\s*$/i.test(l) || /^-{2,}\s*(Original|Forwarded) Message/i.test(l) || /^\s*From: .+/.test(l) && out.length) break;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

/**
 * The k past SENT replies to emails most like `email`, best first.
 * email: { subject, text|body|snippet, from_email } -> [{ gmail_id, subject, to, date, text, score, repliedTo }]
 * Falls back to the teacher's sent emails themselves when there are no reply pairs yet.
 */
async function similarRepliesFor(db, email = {}, k = 3, { useEmbeddings = true } = {}) {
  if (!sc.isReady()) return [];
  const ix = mem.getIndex(db);
  if (!ix) return [];
  const query = `${email.subject || ''} ${email.subject || ''} ${email.text || email.body || email.snippet || ''}`;
  const terms = [...new Set(mem.tokenize(query))];
  const all = rows(db);
  const pairs = replyPairs(all);
  const from = String(email.from_email || '').toLowerCase();

  let cands = [];
  for (const r of all) {
    if (r.direction !== 'in' || !pairs.has(r.id)) continue;
    if (email.id && r.gmail_id === email.id) continue;
    let s = terms.length ? mem.scoreDoc(ix, r.id, terms) : 0;
    if (from && r.from_email === from) s = s * 1.3 + 0.5;   // the same person: the same register
    if (s > 0) cands.push({ inRow: r, reply: pairs.get(r.id), score: s });
  }
  if (!cands.length) {
    for (const r of all) {
      if (r.direction !== 'out') continue;
      const s = terms.length ? mem.scoreDoc(ix, r.id, terms) : 0;
      if (s > 0) cands.push({ inRow: null, reply: r, score: s });
    }
  }
  cands.sort((a, b) => b.score - a.score);

  // one example per reply message
  const seen = new Set();
  cands = cands.filter(c => !seen.has(c.reply.id) && seen.add(c.reply.id)).slice(0, Math.max(k * 4, 12));

  const full = (gid) => mem.getMessage(db, gid, { withBody: true });
  let out = cands.map(c => {
    const rep = full(c.reply.gmail_id);
    const src = c.inRow ? full(c.inRow.gmail_id) : null;
    return {
      gmail_id: rep.gmail_id, subject: rep.subject, to: rep.to, date: rep.date,
      text: ownText(rep.body || rep.snippet), score: c.score,
      repliedTo: src ? { from_name: src.from_name, from_email: src.from_email, subject: src.subject, text: src.body || src.snippet } : null,
    };
  }).filter(x => x.text);

  if (useEmbeddings && out.length > 1) {
    try {
      const eng = require('../blooms/embedding-engine');
      if (eng.isReady()) {
        const qv = await eng.embed(query.slice(0, 2000));
        if (qv) {
          for (const o of out) {
            const v = await eng.embed(`${o.repliedTo ? o.repliedTo.subject + ' ' + o.repliedTo.text : o.subject + ' ' + o.text}`.slice(0, 2000));
            if (v) o.score = cosine(qv, v) + o.score / 100;   // embeddings decide, TF-IDF breaks ties
          }
          out.sort((a, b) => b.score - a.score);
        }
      }
    } catch (_) { /* keep the TF-IDF order */ }
  }
  return out.slice(0, k);
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE_RE = /(?:\+?88)?0?1[3-9]\d{2}[-\s]?\d{6}\b|\+?\d[\d\s-]{8,}\d/g;

/**
 * Style examples for the drafting step: the teacher's own words in k similar past replies.
 * forCloud: true when the draft will be written by a cloud model; then every example goes through
 * the pii-guard redactor (student names / IDs) and email addresses and phone numbers are masked.
 * If the redactor cannot be built (fail closed) no example is returned.
 * -> { examples: [{ subject, text }], redacted: boolean, note? }
 */
async function styleExamples(db, email, { k = 3, forCloud = false, maxChars = 700 } = {}) {
  const found = await similarRepliesFor(db, email, k);
  const clip = (s) => (s.length > maxChars ? s.slice(0, maxChars - 1).trimEnd() + '…' : s);
  if (!forCloud) return { examples: found.map(f => ({ subject: f.subject, text: clip(f.text) })), redacted: false };
  let redactor;
  try { redactor = require('../security/pii-guard').createRedactor({ db }); }
  catch (_) { return { examples: [], redacted: true, note: 'student list unreadable: examples withheld from the cloud model' }; }
  const clean = (s) => redactor.redact(String(s || '')).replace(EMAIL_RE, '[EMAIL]').replace(PHONE_RE, '[PHONE]');
  return { examples: found.map(f => ({ subject: clean(f.subject), text: clip(clean(f.text)) })), redacted: true };
}

module.exports = {
  senderStats, prioritySenders, ignoredSenders, categoryMix,
  similarRepliesFor, styleExamples, suggestPriority, ownText, replyPairs,
};
