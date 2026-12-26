'use strict';
/**
 * HEARD-NAMES (live 2026-12-25): "open ShadSync" came out of the speech engine as "open shot sync", "Shad Singh" and
 * "in shot sync"; "open Bloom's engine" as "bloom sends in", "Bloom Senji" and "and blooms the engine". A list of
 * wrong spellings never ends, so FacultyMind's own screen names are compared by SOUND: vowels out, letters that sound
 * alike made one ("shot sync" and "ShadSync" are then the same word).
 *
 * Voice only, a whole short order only ("open <name>"), and each name has an anchor: a sound that must be there, so
 * that "open calendar" is never the CLO Mapper. Anything the PC's own apps are called is not looked at.
 */
const CLASSES = [
  [/tch|sch|sh|ch/g, '1'], [/ght/g, 't'], [/gh/g, ''], [/ph/g, 'f'], [/ck|qu/g, 'k'], [/x/g, 'ks'], [/c(?=[eiy])/g, 's'],
  [/[cgjkq]/g, 'k'], [/z/g, 's'], [/d/g, 't'], [/b/g, 'p'], [/v/g, 'f'], [/m/g, 'n'], [/[aeiouwhy]/g, ''],
];
function soundKey(s) {
  let t = String(s || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()
    .split(' ').map((w) => { for (const [re, to] of CLASSES) w = w.replace(re, to); return w; }).join('');
  return t.replace(/(.)\1+/g, '$1');
}
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// say: the words the router knows. anchor: must be in what was heard. bare: may be said without a verb.
const NAMES = [
  { say: 'ShadSync', anchor: /^(?:s?ch|s)h?[aeiou]+[a-z]*\s?(?:s[aeiouy]+n|sc[ei]n|s[aeiou]ng|z[iy]n)/i, bare: true },
  { say: "Bloom's Engine", as: 'blooms engine', anchor: /^(?:the )?(?:bl|pl)[aeiou]+m/i, bare: true },
  { say: 'Syllabus Doctor', anchor: /^(?:the )?[sc][iy]l+[aeiouy]/i, bare: true },
  { say: 'CLO Mapper', anchor: /[mn]ap(?:p|\s?h?er\b|\s?a\b)/i, bare: true },
  { say: 'Knowledge Base', anchor: /^(?:the )?(?:k?no|na)[a-z]*l/i, bare: true },
  { say: 'Teachers Portal', anchor: /teach.*(?:port|sport)/i, bare: true },
  { say: 'Quick Portal', anchor: /^(?:the )?(?:quick|quit|week|wick).*(?:port|sport)/i, bare: true },
  { say: 'Lesson Plan', anchor: /^(?:the )?less?[aeiou]n/i, bare: false },
].map((n) => ({ ...n, key: soundKey(n.as || n.say) }));
// Too short for a sound match: the ways "vault" has been or would be heard, and only after "open" / "go to".
const VAULT = /^(?:the |my )?(?:local )?(?:volt|volts|vaults|fault|vote|wault|walt|vaunt|vol|valt|bolt)$/i;

const LEAD = /^\s*(?:(?:hey|hi|ok|okay|so|now|please|dash|can you|could you)[\s,]+)*/i;
const VERB = /^(?:open(?: up)?|opened|opening|go to|goto|take me to|switch to|bring up|pull up|show(?: me)?|launch|start)\s+/i;
// What is left of "open" when the start of the word was cut off, or it was misheard.
const CLIPPED = /^(?:in|and|an|on|or|oh|uh|up|the|then|hope in|oppen|upon|often|open the|pin|pen)\s+/i;
const TAIL = /[\s,]*(?:screen|page|please|now|for me)?[\s.!?]*$/i;

/** "open shot sync" -> "open ShadSync"; anything else -> null. isKnown(name): an installed app or a site of that name. */
function heardScreen(text, { isKnown = () => false } = {}) {
  const t = String(text || '').replace(LEAD, '').replace(TAIL, '').trim();
  if (!t || t.split(/\s+/).length > 7) return null;
  const v = VERB.exec(t), c = v ? null : CLIPPED.exec(t);
  const what = (v ? t.slice(v[0].length) : c ? t.slice(c[0].length) : t).replace(/^(?:the|my)\s+/i, '').trim();
  if (!what || what.split(/\s+/).length > 5 || /\d/.test(what)) return null;
  if (isKnown(what) || /^(?:google|microsoft|windows)\b/i.test(what)) return null;      // "google maps" is not the CLO Mapper
  if (v && VAULT.test(what)) return 'open Vault';
  const key = soundKey(what);
  if (key.length < 3) return null;
  let best = null;
  for (const n of NAMES) {
    if ((!v && !n.bare) || !n.anchor.test(what)) continue;
    const off = distance(key, n.key) / Math.max(key.length, n.key.length);
    if (off <= (v ? 0.3 : 0.2) && (!best || off < best.off)) best = { say: n.say, off };
  }
  return best ? 'open ' + best.say : null;
}

// "the byte report", "buy tea report": BAETE, only as the thing of an order about a report.
const BAETE_HEARD = /\b(?:byte|bite|bight|bayt|beta|betty|baiting|batey|(?:bae|bay|buy|by|bye|pay|bey) ?t(?:ea|ee|e|i|y|a)?|be ?a ?te|b ?a ?e ?t ?e|bait(?:y|e)?|baet|biet|buy to|by to)\b(?=\s+(?:reports?|exports?|pdfs?|accreditation)\b)/i;
const REPORT_ORDER = /^\W*(?:(?:hey|ok|okay|please|dash|now|can you|could you)[\s,]+)*(?:export|expert|exports|download|print|generate|create|make|prepare|save|get|give me|or|for|and)\b/i;
function heardBaete(text) {
  const t = String(text || '');
  if (!REPORT_ORDER.test(t) || !BAETE_HEARD.test(t)) return t;
  return t.replace(BAETE_HEARD, 'BAETE').replace(/^(\W*)(?:expert|exports|or|for|and)\b(?=\s+(?:the\s+)?BAETE)/i, '$1export');
}

// "weak seal ohs", "week COLOS", "the week CLS": weak CLOs. Only next to words about attainment.
function heardClos(text) {
  let t = String(text || '');
  t = t.replace(/\b(?:c\s?l\s?o'?\s?s|clo's|colos|see ?los|sea ?los|sealos|seal ?o'?s|seal ohs?|celos|cee los|clos)\b/gi, 'CLOs');
  t = t.replace(/\b(weak|week|weakest|which|show(?: me)?|my)\s+(?:cls|cl|clothes|close|cielos)\b(?=.*\b(?:\w{2,3}\s?\d{3,4}|for|from|of|in|are)\b)/gi, (m, a) => a + ' CLOs');
  return t.replace(/\b(?:week|wick|weeks)\s+(?=CLOs?\b)/gi, 'weak ');
}

/** "IC301" / "ICE234": the one course of this teacher it can be. codes: ['ICE301', 'ICE2341', ...] */
function heardCourse(text, codes = []) {
  const list = codes.map((c) => String(c || '').toUpperCase().replace(/\s+/g, '')).filter(Boolean);
  if (!list.length) return text;
  return String(text || '').replace(/\b(i\s?c\s?e|i\s?c|ice|i\s?see|icy|c\s?s\s?e|c\s?s|e\s?e\s?e|s\s?w\s?e|[a-z]{2,4})\s?-?(\d{3,4})\b/gi, (all, d, n) => {
    const dept = d.toUpperCase().replace(/\s+/g, '').replace(/^(?:IC|ISEE|ICY)$/, 'ICE');
    if (list.includes(dept + n)) return dept + n;
    const near = list.filter((c) => c.startsWith(dept) && c.slice(dept.length).startsWith(n));
    return near.length === 1 ? near[0] : all;
  });
}

/** "And my vault": the start of "open" was lost. The same words with "open" in front, or null; the router decides if that is a screen. */
function clippedOpen(text) {
  const t = String(text || '').trim();
  const c = CLIPPED.exec(t);
  return c && t.split(/\s+/).length <= 5 ? 'open ' + t.slice(c[0].length) : null;
}

module.exports = { clippedOpen, heardScreen, heardBaete, heardClos, heardCourse, soundKey };
