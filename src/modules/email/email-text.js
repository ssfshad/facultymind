'use strict';
/**
 * email-text.js (EMAIL-P6) — turning an email into text, one way for every caller.
 *
 *   htmlToText(html, { links, maxLength })  an HTML body as readable text: scripts, styles and comments
 *                                    dropped, block tags become line breaks, list items "• ", every
 *                                    HTML entity decoded. links: true keeps a link's address after its text.
 *   decodeEntities(text)             &amp; &rsquo; &#8212; &#x1F600; ... -> characters
 *   messageText(message, opts)       the text of a getEmail() message: its text part, else its HTML as
 *                                    text, else the snippet (opts as htmlToText)
 *   decodeBytes(bytes, charset)      a MIME part's bytes -> string by the part's own charset; UTF-8 when
 *                                    none is named, and mislabelled 8-bit text falls back to windows-1252
 *   decodeMimeWords(header)          =?UTF-8?B?...?= / =?ISO-8859-1?Q?...?= in a header -> text
 *   localDate(isoOrMs)               'YYYY-MM-DD' in this PC's time zone (not UTC: audit D17)
 *
 * Pure: no electron, no I/O, nothing logged.
 */

// ── entities ────────────────────────────────────────────────────────────────

// HTML 4 (all 253) plus the HTML5 names emails use. Unknown names are left as they are.
const NAMED = {
  quot: 34, amp: 38, apos: 39, lt: 60, gt: 62, nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165,
  brvbar: 166, sect: 167, uml: 168, copy: 169, ordf: 170, laquo: 171, not: 172, shy: 173, reg: 174, macr: 175, deg: 176,
  plusmn: 177, sup2: 178, sup3: 179, acute: 180, micro: 181, para: 182, middot: 183, cedil: 184, sup1: 185, ordm: 186,
  raquo: 187, frac14: 188, frac12: 189, frac34: 190, iquest: 191, Agrave: 192, Aacute: 193, Acirc: 194, Atilde: 195,
  Auml: 196, Aring: 197, AElig: 198, Ccedil: 199, Egrave: 200, Eacute: 201, Ecirc: 202, Euml: 203, Igrave: 204,
  Iacute: 205, Icirc: 206, Iuml: 207, ETH: 208, Ntilde: 209, Ograve: 210, Oacute: 211, Ocirc: 212, Otilde: 213,
  Ouml: 214, times: 215, Oslash: 216, Ugrave: 217, Uacute: 218, Ucirc: 219, Uuml: 220, Yacute: 221, THORN: 222,
  szlig: 223, agrave: 224, aacute: 225, acirc: 226, atilde: 227, auml: 228, aring: 229, aelig: 230, ccedil: 231,
  egrave: 232, eacute: 233, ecirc: 234, euml: 235, igrave: 236, iacute: 237, icirc: 238, iuml: 239, eth: 240,
  ntilde: 241, ograve: 242, oacute: 243, ocirc: 244, otilde: 245, ouml: 246, divide: 247, oslash: 248, ugrave: 249,
  uacute: 250, ucirc: 251, uuml: 252, yacute: 253, thorn: 254, yuml: 255, OElig: 338, oelig: 339, Scaron: 352,
  scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732, Alpha: 913, Beta: 914, Gamma: 915, Delta: 916,
  Epsilon: 917, Zeta: 918, Eta: 919, Theta: 920, Iota: 921, Kappa: 922, Lambda: 923, Mu: 924, Nu: 925, Xi: 926,
  Omicron: 927, Pi: 928, Rho: 929, Sigma: 931, Tau: 932, Upsilon: 933, Phi: 934, Chi: 935, Psi: 936, Omega: 937,
  alpha: 945, beta: 946, gamma: 947, delta: 948, epsilon: 949, zeta: 950, eta: 951, theta: 952, iota: 953, kappa: 954,
  lambda: 955, mu: 956, nu: 957, xi: 958, omicron: 959, pi: 960, rho: 961, sigmaf: 962, sigma: 963, tau: 964,
  upsilon: 965, phi: 966, chi: 967, psi: 968, omega: 969, thetasym: 977, upsih: 978, piv: 982, ensp: 8194,
  emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212, lsquo: 8216,
  rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226,
  hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254, frasl: 8260,
  euro: 8364, image: 8465, weierp: 8472, real: 8476, trade: 8482, alefsym: 8501, larr: 8592, uarr: 8593, rarr: 8594,
  darr: 8595, harr: 8596, crarr: 8629, lArr: 8656, uArr: 8657, rArr: 8658, dArr: 8659, hArr: 8660, forall: 8704,
  part: 8706, exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713, ni: 8715, prod: 8719, sum: 8721,
  minus: 8722, lowast: 8727, radic: 8730, prop: 8733, infin: 8734, ang: 8736, and: 8743, or: 8744, cap: 8745,
  cup: 8746, int: 8747, there4: 8756, sim: 8764, cong: 8773, asymp: 8776, ne: 8800, equiv: 8801, le: 8804, ge: 8805,
  sub: 8834, sup: 8835, nsub: 8836, sube: 8838, supe: 8839, oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901,
  lceil: 8968, rceil: 8969, lfloor: 8970, rfloor: 8971, lang: 9001, rang: 9002, loz: 9674, spades: 9824, clubs: 9827,
  hearts: 9829, diams: 9830,
  // HTML5 names seen in mail
  Tab: 9, NewLine: 10, excl: 33, num: 35, dollar: 36, percnt: 37, lpar: 40, rpar: 41, ast: 42, plus: 43, comma: 44,
  period: 46, sol: 47, colon: 58, semi: 59, equals: 61, quest: 63, commat: 64, lsqb: 91, lbrack: 91, bsol: 92,
  rsqb: 93, rbrack: 93, Hat: 94, lowbar: 95, grave: 96, lcub: 123, lbrace: 123, verbar: 124, vert: 124, rcub: 125,
  rbrace: 125, hyphen: 8208, dash: 8208, horbar: 8213, hairsp: 8202, puncsp: 8200, numsp: 8199,
  MediumSpace: 8287, NoBreak: 8288, ZeroWidthSpace: 8203, check: 10003, checkmark: 10003, cross: 10007,
  star: 9734, starf: 9733, bigstar: 9733, phone: 9742, female: 9792, male: 9794, sung: 9834, flat: 9837,
  natural: 9838, sharp: 9839, rarrw: 8605, map: 8614, half: 189, frac13: 8531, frac23: 8532,
  frac15: 8533, frac25: 8534, frac35: 8535, frac45: 8536, frac16: 8537, frac56: 8538, frac18: 8539, frac38: 8540,
  frac58: 8541, frac78: 8542, copysr: 8471, telrec: 8981,
};

// Browsers read &#128;..&#159; as windows-1252 (a C1 control is never meant)
const CP1252_C1 = { 128: 8364, 130: 8218, 131: 402, 132: 8222, 133: 8230, 134: 8224, 135: 8225, 136: 710, 137: 8240,
  138: 352, 139: 8249, 140: 338, 142: 381, 145: 8216, 146: 8217, 147: 8220, 148: 8221, 149: 8226, 150: 8211,
  151: 8212, 152: 732, 153: 8482, 154: 353, 155: 8250, 156: 339, 158: 382, 159: 376 };

function fromCode(n) {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '�';
  if (CP1252_C1[n]) return String.fromCodePoint(CP1252_C1[n]);
  return String.fromCodePoint(n);
}

// One pass, so "&#38;lt;" stays "&lt;" (decoded once, as a browser does). The last alternative: the old
// names browsers also accept without ";" ("Q&amp A").
const ENTITY = /&(?:#[xX]([0-9a-fA-F]{1,6});?|#(\d{1,7});?|([A-Za-z][A-Za-z0-9]{1,31});|(amp|lt|gt|quot|nbsp|copy|reg)(?![A-Za-z0-9;]))/g;
const hasName = (n) => Object.prototype.hasOwnProperty.call(NAMED, n);

/** Every HTML entity in text -> its character (unknown named entities are kept as written). */
function decodeEntities(text) {
  return String(text ?? '').replace(ENTITY, (m, hex, dec, name, legacy) => {
    if (hex) return fromCode(parseInt(hex, 16));
    if (dec) return fromCode(parseInt(dec, 10));
    if (name) return hasName(name) ? String.fromCodePoint(NAMED[name]) : m;
    return String.fromCodePoint(NAMED[legacy]);
  });
}

// ── HTML to text ────────────────────────────────────────────────────────────

const INVISIBLE = /[​﻿͏­⁠-⁤]/g;   // zero-width spaces, soft hyphens, preheader padding
const PRE_NL = '\u0000';

/**
 * An HTML body as plain text. Never returns markup. opts.links: keep "text (address)" for links whose
 * address is not already the text. opts.maxLength: cut the result.
 */
function htmlToText(html, { links = false, maxLength = 0 } = {}) {
  let s = String(html ?? '');
  if (!s.trim()) return '';
  s = s
    .replace(/<!--[\s\S]*?-->/g, ' ')                                    // comments, Outlook conditional blocks
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ')
    .replace(/<!DOCTYPE[^>]*>/gi, ' ')
    .replace(/<(script|style|head|title|noscript|template|svg|object|iframe|xml)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(script|style|head|title|noscript|template|svg|object|iframe|xml)\b[^>]*\/?>/gi, ' ');
  // <pre> keeps its line breaks; everywhere else source whitespace is one space (as a browser shows it)
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, inner) => `${PRE_NL}${inner.replace(/\r\n?|\n/g, PRE_NL)}${PRE_NL}`);
  s = s.replace(/\s+/g, ' ');
  if (links) {
    s = s.replace(/<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (m, _q, d1, d2, d3, inner) => {
      const href = decodeEntities(d1 ?? d2 ?? d3 ?? '').trim();
      const label = inner.replace(/<[^>]*>/g, '').trim();
      if (!/^(https?:|mailto:)/i.test(href)) return inner;
      const plainHref = href.replace(/^mailto:/i, '');
      return decodeEntities(label).replace(/\s+/g, ' ').trim() === plainHref ? inner : `${inner} (${plainHref})`;
    });
  }
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(td|th)\s*>/gi, ' ')
    .replace(/<\/?(p|div|section|article|header|footer|main|aside|nav|h[1-6]|tr|table|thead|tbody|tfoot|ul|ol|dl|dt|dd|blockquote|address|figure|figcaption|center|form|fieldset)\b[^>]*>/gi, '\n')
    .replace(/<\/?[A-Za-z!][^>]*>/g, '');                                 // every other tag, never text like "a < b"
  s = decodeEntities(s)
    .replace(INVISIBLE, '')
    .replace(/ /g, ' ');
  s = s.split('\n').map(l => l.replace(/[ \t\f\v]+/g, ' ').trim()).join('\n')
    .split(PRE_NL).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return maxLength ? s.slice(0, maxLength) : s;
}

function plainText(t) {
  return String(t ?? '').replace(/\r\n?/g, '\n').replace(INVISIBLE, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The readable text of a message (getEmail shape: text, html, snippet). The text part wins, unless it is
 * only a stub ("View this email in your browser") next to a real HTML body.
 */
function messageText(m, { links = false, maxLength = 0 } = {}) {
  const text = plainText(m && m.text);
  let out = text;
  if (m && m.html && (!text || text.length < 200)) {
    const fromHtml = htmlToText(m.html, { links });
    if (!text || fromHtml.length > 5 * text.length) out = fromHtml || text;
  }
  if (!out) out = decodeEntities(String((m && m.snippet) || '')).trim();
  return maxLength ? out.slice(0, maxLength) : out;
}

// ── bytes and headers ───────────────────────────────────────────────────────

const CHARSET_ALIAS = {
  utf8: 'utf-8', 'unicode-1-1-utf-8': 'utf-8', latin1: 'windows-1252', 'latin-1': 'windows-1252', l1: 'windows-1252',
  'iso8859-1': 'windows-1252', 'iso_8859-1': 'windows-1252', 'iso-8859-1': 'windows-1252', cp1252: 'windows-1252',
  'x-cp1252': 'windows-1252', 'win-1252': 'windows-1252', ascii: 'windows-1252', 'us-ascii': 'windows-1252',
  ansi_x3_4_1968: 'windows-1252', 'ks_c_5601-1987': 'euc-kr', gb2312: 'gbk', cp936: 'gbk', 'x-gbk': 'gbk',
  sjis: 'shift_jis', 'x-sjis': 'shift_jis', cp1251: 'windows-1251', cp1250: 'windows-1250', cp1256: 'windows-1256',
};

function cp1252(bytes) {
  try { return new TextDecoder('windows-1252').decode(bytes); }
  catch (_) { return Array.from(bytes, b => String.fromCodePoint(CP1252_C1[b] || b)).join(''); }
}

/** Bytes of a MIME part as text, by the part's charset (see the header comment). */
function decodeBytes(bytes, charset) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  let label = String(charset || '').trim().replace(/^["']+|["']+$/g, '').toLowerCase();
  label = CHARSET_ALIAS[label] || label;
  if (label === 'windows-1252') return cp1252(buf);
  if (label && label !== 'utf-8') {
    try { return new TextDecoder(label).decode(buf); } catch (_) { /* an unknown label: guess below */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (_) { return cp1252(buf); }                       // 8-bit text sent as UTF-8 or with no charset
}

/** RFC 2047 encoded words in a header value -> text (Gmail usually decodes them; attached emails may not). */
function decodeMimeWords(value) {
  const s = String(value ?? '');
  if (!s.includes('=?')) return s;
  return s
    .replace(/(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?)/g, '$1')   // words side by side join
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g, (m, cs, enc, data) => {
      try {
        const bytes = enc.toUpperCase() === 'B'
          ? Buffer.from(data, 'base64')
          : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
        return decodeBytes(bytes, cs.split('*')[0]);
      } catch (_) { return m; }
    });
}

// ── dates ───────────────────────────────────────────────────────────────────

/** 'YYYY-MM-DD' of a date in this PC's time zone; '' when it is not a date. */
function localDate(value) {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 'YYYY-MM-DD HH:MM' in this PC's time zone. */
function localDateTime(value) {
  const day = localDate(value);
  if (!day) return '';
  const d = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value));
  const p = (n) => String(n).padStart(2, '0');
  return `${day} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

module.exports = { htmlToText, decodeEntities, messageText, decodeBytes, decodeMimeWords, localDate, localDateTime };
