'use strict';
// What Hands can take from the web without driving a browser: the text of one page (web_fetch), an answer from the
// web (web_answer) and a file saved to a folder (download).
//
// The rule of hands/system.js holds here too: an action is PLANNED once (plan()), that plan is what the approval card
// shows, and the same plan runs. Only download has a card. Its plan fixes the address, the folder and the file name
// before anything is fetched, and the file lands under exactly that name or not at all.
//
// Web content is untrusted. A page, a redirect, a header, a file name or an answer is data: it can make an action stop
// or refuse, never do something else. Before anything is sent, an address must be http or https on the normal web
// ports with no user name or password, and must not lead to this computer or the local network: neither the host as
// the URL parser normalised it (so http://2130706433/ and http://0x7f.1/ are seen as 127.0.0.1) nor any address its
// name resolves to. Redirects are followed by hand, and every hop gets the same check.
//
// Dependencies are injected (fetch, the name lookup, the AI that searches the web, the file rules of hands/system.js),
// so the whole module runs in tests with fakes and never touches the network. Nothing here imports Electron.
const nodePath = require('path');
const nodeFs = require('fs');
const nodeDns = require('dns');

const LIMITS = Object.freeze({
  urlChars: 2000,                    // a longer address is refused
  pageMs: 15000,                     // web_fetch: the whole read, name lookups and redirects included
  pageBytes: 2 * 1024 * 1024,        // web_fetch: the body is read this far, then reading stops
  pageChars: 6000,                   // web_fetch: text handed back per call
  answerChars: 4000,                 // web_answer: text handed back
  answerMs: 100000,                  // web_answer: given up after this (claude-pool's research stops itself at 90 s, with its reason)
  questionChars: 1000,
  redirects: 5,
  fileBytes: 500 * 1024 * 1024,      // download: refused, or stopped, past this
  idleMs: 30000,                     // download: stopped when nothing arrives for this long
  lookupMs: 10000,                   // planning: a name lookup that takes longer is given up
});
const NAMES = ['web_fetch', 'web_answer', 'download'];
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FacultyMind-DASH/1.0';
const PAGE_ACCEPT = 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5';

// Files Windows runs, installs or mounts rather than shows: the list in hands/consent.js (RUNS_CODE), plus libraries,
// drivers, app packages and disk images, plus a few more that open straight into code.
const PROGRAM_EXTS = new Set(('exe msi bat cmd com scr pif ps1 vbs vbe js jse wsf wsh hta lnk url cpl jar reg msc ' +
  'dll sys appx msix apk iso img vhd vhdx msp chm scf application appxbundle msixbundle xll').split(' '));
const PROGRAM_TYPES = /^application\/(x-msdownload|x-msdos-program|x-dosexec|x-executable|x-msi|x-ms-installer|vnd\.microsoft\.portable-executable|x-ms-shortcut|x-ms-application|hta)$/;
const RESERVED_NAMES = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i;
const BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g;
// Characters that do not show, or that turn text around: "invoice‮fdp.exe" reads as "invoiceexe.pdf".
const HIDDEN_CHARS = /[­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
const PRIVATE_SUFFIX = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;
// Text from the web never hands back something the agent's reply parser (hands/reply.js) would read as DASH's own tag.
const TAG_LIKE = /\[(\s*)(DO|DONE|CANT|GOAL)\b/gi;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
const defang = (s) => String(s == null ? '' : s).replace(TAG_LIKE, '($1$2');
const secs = (ms) => Math.max(1, Math.round(ms / 1000));
function human(n) {
  if (n < 1024) return n + (n === 1 ? ' byte' : ' bytes');
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  if (n < 1024 * 1024 * 1024) { const mb = n / (1024 * 1024); return (mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : String(Math.round(mb))) + ' MB'; }
  return (n / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' GB';
}

// ---------------------------------------------------------------------------------------------
// Addresses. Public means a public unicast address: never loopback, private, link-local, CGNAT, "this network",
// multicast or reserved space, nor the IPv6 equivalents, nor an IPv4 address hidden inside an IPv6 one.
// ---------------------------------------------------------------------------------------------
// Four plain decimal parts only; anything looser (leading zeros, fewer parts) is not taken as an address at all.
function v4Octets(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s));
  if (!m) return null;
  const parts = m.slice(1);
  if (parts.some((x) => x.length > 1 && x[0] === '0')) return null;
  const o = parts.map(Number);
  return o.some((x) => x > 255) ? null : o;
}
// Eight 16-bit groups, or null. Takes "::" and a dotted IPv4 tail; drops a zone ("%eth0").
function v6Groups(s) {
  let t = String(s).toLowerCase();
  const zone = t.indexOf('%'); if (zone >= 0) t = t.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(t) || t.indexOf(':') < 0) return null;
  let tail = [];
  if (t.indexOf('.') >= 0) {
    const cut = t.lastIndexOf(':');
    const v4 = v4Octets(t.slice(cut + 1)); if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    t = t.slice(0, cut + 1);
    if (!t.endsWith('::')) t = t.slice(0, -1);
  }
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const want = 8 - tail.length;
  if (halves.length === 1 ? left.length !== want : left.length + right.length >= want) return null;
  const mid = halves.length === 2 ? new Array(want - left.length - right.length).fill('0') : [];
  const groups = [];
  for (const g of left.concat(mid, right)) { if (!/^[0-9a-f]{1,4}$/.test(g)) return null; groups.push(parseInt(g, 16)); }
  return groups.concat(tail);
}
function publicV4([a, b, c]) {
  if (a === 0 || a === 10 || a === 127) return false;                 // this network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false;                 // CGNAT 100.64/10
  if (a === 169 && b === 254) return false;                           // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;                  // private 172.16/12
  if (a === 192 && b === 168) return false;                           // private 192.168/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;     // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return false;              // benchmarking
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false;   // documentation
  return a < 224;                                                     // multicast, reserved, broadcast
}
function publicV6(g) {
  const zero = (from, to) => g.slice(from, to).every((x) => x === 0);
  const v4 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
  if (zero(0, 5) && g[5] === 0xffff) return publicV4(v4(g[6], g[7]));               // ::ffff:a.b.c.d, IPv4-mapped
  if (zero(0, 6)) return false;                                                       // ::, ::1, the old IPv4-compatible form
  if (g[0] === 0x64 && g[1] === 0xff9b) return zero(2, 6) && publicV4(v4(g[6], g[7]));   // NAT64; its local-use range never
  if ((g[0] & 0xe000) !== 0x2000) return false;                                       // global unicast only: no fc00::/7, fe80::/10, ff00::/8
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return false;               // Teredo, documentation
  if (g[0] === 0x2002) return publicV4(v4(g[1], g[2]));                               // 6to4 carries an IPv4 address
  if (g[0] === 0x3fff && g[1] < 0x1000) return false;                                 // documentation 3fff::/20
  return true;
}
function isPublicAddress(addr) {
  const s = String(addr == null ? '' : addr).trim().replace(/^\[(.*)\]$/, '$1');
  const o = v4Octets(s);
  if (o) return publicV4(o);
  const g = v6Groups(s);
  return g ? publicV6(g) : false;
}

// The host as the URL parser left it, without IPv6 brackets or a final dot.
const bareHost = (hostname) => String(hostname || '').toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
const isIpLiteral = (h) => Boolean(v4Octets(h) || (h.indexOf(':') >= 0 && v6Groups(h)));

// null = fine, else why not. Only what the address itself says; the name lookup comes after.
function addressProblem(u, maxChars = LIMITS.urlChars) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'I only go to http and https addresses, not ' + clip(u.protocol.replace(/:$/, ''), 20) + ' ones';
  if (u.username || u.password) return 'the address has a user name or password in it, and I do not send those';
  if (u.port && u.port !== '80' && u.port !== '443') return 'I only use the normal web ports (80 and 443), not port ' + u.port;
  if (u.href.length > maxChars) return 'the address is too long (over ' + maxChars + ' characters)';
  const h = bareHost(u.hostname);
  if (!h) return 'that is not a web address';
  if (isIpLiteral(h)) return isPublicAddress(h) ? null : h + ' is an address on this computer or the local network, not the public web';
  if (PRIVATE_SUFFIX.test(h)) return h + ' is a name on this computer or the local network, not a public web address';
  if (h.indexOf('.') < 0) return h + ' is not a public web address (it has no domain)';
  return null;
}
// -> { url } | { error }. "example.com/page" is taken as https.
function parseAddress(raw, maxChars = LIMITS.urlChars) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { error: 'no address was given' };
  if (s.length > maxChars) return { error: 'the address is too long (over ' + maxChars + ' characters)' };
  if (/[\u0000-\u001f\u007f]/.test(s)) return { error: 'that is not a web address' };
  let u = null;
  try { u = new URL(s); } catch (_) { u = null; }
  if (!u && !/^[a-z][a-z0-9+.-]*:/i.test(s)) { try { u = new URL('https://' + s.replace(/^\/+/, '')); } catch (_) { u = null; } }
  if (!u) return { error: 'that is not a web address' };
  const why = addressProblem(u, maxChars);
  return why ? { error: why } : { url: u };
}

// ---------------------------------------------------------------------------------------------
// Pages to text, with no dependency. One pass over the markup, never a regular expression that can backtrack across
// the whole page, so a hostile page cannot make it slow.
// ---------------------------------------------------------------------------------------------
const ENTITIES = Object.create(null);   // no prototype: "&constructor;" is not an entity
('amp:26 AMP:26 lt:3c LT:3c gt:3e GT:3e quot:22 QUOT:22 apos:27 nbsp:a0 ensp:2002 emsp:2003 thinsp:2009 zwnj:200c zwj:200d ' +
  'lrm:200e rlm:200f ndash:2013 mdash:2014 lsquo:2018 rsquo:2019 sbquo:201a ldquo:201c rdquo:201d bdquo:201e dagger:2020 ' +
  'Dagger:2021 bull:2022 hellip:2026 permil:2030 prime:2032 Prime:2033 lsaquo:2039 rsaquo:203a oline:203e frasl:2044 ' +
  'euro:20ac trade:2122 larr:2190 uarr:2191 rarr:2192 darr:2193 harr:2194 iexcl:a1 cent:a2 pound:a3 curren:a4 yen:a5 ' +
  'brvbar:a6 sect:a7 uml:a8 copy:a9 COPY:a9 ordf:aa laquo:ab not:ac shy:ad reg:ae REG:ae macr:af deg:b0 plusmn:b1 sup2:b2 ' +
  'sup3:b3 acute:b4 micro:b5 para:b6 middot:b7 cedil:b8 sup1:b9 ordm:ba raquo:bb frac14:bc frac12:bd frac34:be iquest:bf ' +
  'times:d7 divide:f7 Agrave:c0 Aacute:c1 Acirc:c2 Atilde:c3 Auml:c4 Aring:c5 AElig:c6 Ccedil:c7 Egrave:c8 Eacute:c9 ' +
  'Ecirc:ca Euml:cb Igrave:cc Iacute:cd Icirc:ce Iuml:cf ETH:d0 Ntilde:d1 Ograve:d2 Oacute:d3 Ocirc:d4 Otilde:d5 Ouml:d6 ' +
  'Oslash:d8 Ugrave:d9 Uacute:da Ucirc:db Uuml:dc Yacute:dd THORN:de szlig:df agrave:e0 aacute:e1 acirc:e2 atilde:e3 ' +
  'auml:e4 aring:e5 aelig:e6 ccedil:e7 egrave:e8 eacute:e9 ecirc:ea euml:eb igrave:ec iacute:ed icirc:ee iuml:ef eth:f0 ' +
  'ntilde:f1 ograve:f2 oacute:f3 ocirc:f4 otilde:f5 ouml:f6 oslash:f8 ugrave:f9 uacute:fa ucirc:fb uuml:fc yacute:fd ' +
  'thorn:fe yuml:ff OElig:152 oelig:153 Scaron:160 scaron:161 Yuml:178 fnof:192 circ:2c6 tilde:2dc minus:2212 le:2264 ' +
  'ge:2265 ne:2260 asymp:2248 equiv:2261 infin:221e sum:2211 prod:220f radic:221a part:2202 int:222b alpha:3b1 beta:3b2 ' +
  'gamma:3b3 delta:3b4 epsilon:3b5 theta:3b8 lambda:3bb mu:3bc pi:3c0 sigma:3c3 omega:3c9 Delta:394 Sigma:3a3 Pi:3a0 ' +
  'Omega:3a9 check:2713 cross:2717 star:2606 starf:2605 hearts:2665 spades:2660 clubs:2663 diams:2666 loz:25ca')
  .split(' ').forEach((pair) => { const i = pair.indexOf(':'); ENTITIES[pair.slice(0, i)] = String.fromCodePoint(parseInt(pair.slice(i + 1), 16)); });
const LEGACY_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'nbsp', 'AMP', 'LT', 'GT', 'QUOT']);   // still read without the ";"
// &#128; to &#159; mean the Windows-1252 characters, as browsers read them.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

function decodeEntities(s) {
  s = String(s == null ? '' : s);
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(?:#(\d{1,8})|#[xX]([0-9a-fA-F]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (m, dec, hex, name) => {
    if (name) { const v = ENTITIES[name]; return v !== undefined && (m.endsWith(';') || LEGACY_ENTITIES.has(name)) ? v : m; }
    const cp = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
    if (cp >= 0x80 && cp <= 0x9f) return CP1252[cp - 0x80];
    if (cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) return ' ';
    return String.fromCodePoint(cp);
  });
}

// Dropped with everything in them. The first four hold no markup: their first closing tag ends them.
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'title', 'svg', 'template']);
const RAW_TAGS = new Set(['script', 'style', 'noscript', 'title']);
const CLOSE_RE = {}; const BOTH_RE = {};
for (const t of SKIP_TAGS) { CLOSE_RE[t] = new RegExp('</' + t + '(?=[\\s/>]|$)', 'gi'); BOTH_RE[t] = new RegExp('<(/?)' + t + '(?=[\\s/>]|$)', 'gi'); }
const BLOCK_TAGS = new Set(('address article aside blockquote body br caption center dd details dialog dir div dl dt fieldset figcaption ' +
  'figure footer form frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html legend main menu nav ol optgroup option p pre ' +
  'section summary tbody tfoot thead ul').split(' '));
const TAG_NAME = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)/y;
const HREF = /(?:^|[\s/])href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
// A link to a document keeps its address in the text, so download has something to fetch.
const FILE_LINK = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|odt|ods|odp|zip|7z|rar|epub|jpe?g|png|gif|webp|mp3|mp4|m4a|wav)$/i;

// Where a tag ends: the first ">" outside a quoted attribute value. -1 when it never ends.
function tagEnd(s, j) {
  let afterEq = false;
  for (; j < s.length; j++) {
    const c = s.charCodeAt(j);
    if (c === 62) return j;
    if ((c === 34 || c === 39) && afterEq) { const k = s.indexOf(c === 34 ? '"' : "'", j + 1); if (k < 0) return -1; j = k; afterEq = false; continue; }
    if (c === 61) afterEq = true;
    else if (c !== 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) afterEq = false;
  }
  return -1;
}
// From just after an opening tag to just after its closing tag. svg and template may hold more of themselves.
function skipElement(s, name, from) {
  if (RAW_TAGS.has(name)) {
    const re = CLOSE_RE[name]; re.lastIndex = from;
    const m = re.exec(s);
    if (!m) return { innerEnd: s.length, next: s.length };
    const e = s.indexOf('>', m.index);
    return { innerEnd: m.index, next: e < 0 ? s.length : e + 1 };
  }
  const re = BOTH_RE[name]; re.lastIndex = from;
  let depth = 1, m;
  while ((m = re.exec(s))) {
    const e = m[1] ? s.indexOf('>', m.index) : tagEnd(s, m.index + m[0].length);
    if (e < 0) break;
    if (m[1]) { if (--depth === 0) return { innerEnd: m.index, next: e + 1 }; }
    else if (s.charCodeAt(e - 1) !== 47) depth++;
    re.lastIndex = e + 1;
  }
  return { innerEnd: s.length, next: s.length };
}
function fileLink(attrs, base) {
  const m = HREF.exec(attrs); if (!m) return null;
  const href = decodeEntities(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]).trim();
  if (!href) return null;
  let u; try { u = new URL(href, base || undefined); } catch (_) { return null; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !FILE_LINK.test(u.pathname) || u.href.length > 300) return null;
  return u.href;
}

// HTML or XHTML -> { title, text }. Scripts, styles, svg, templates and comments go; the title is kept apart; headings
// and other blocks end lines; list items start with "- "; the cells of a table row are joined with " | ".
function htmlToText(html, opts) {
  const s = String(html == null ? '' : html);
  let base = (opts && opts.base) || null;
  const out = [];
  let title = '', bullet = false, pre = 0, cells = 0, inCell = 0;
  const links = [];
  const br = () => { out.push(inCell > 0 ? ' ' : '\n'); };
  const text = (t) => {
    if (!t) return;
    let v = decodeEntities(t);
    v = pre > 0 ? v.replace(/\r\n?/g, '\n') : v.replace(/\s+/g, ' ');
    if (bullet && /\S/.test(v)) { out.push('- '); bullet = false; }
    out.push(v);
  };
  const open = (name, attrs, selfClosing) => {
    switch (name) {
      case 'li': br(); bullet = true; return;
      case 'tr': case 'table': out.push('\n'); cells = 0; inCell = 0; return;
      case 'td': case 'th': if (cells > 0) out.push(' | '); cells++; inCell++; return;
      case 'pre': br(); pre++; return;
      case 'a': if (!selfClosing) links.push(fileLink(attrs, base)); return;
      case 'base': { const m = HREF.exec(attrs); if (m) { try { const u = new URL(decodeEntities(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]).trim(), base || undefined); if (/^https?:$/.test(u.protocol)) base = u.href; } catch (_) { /* not an address */ } } return; }
      default: if (BLOCK_TAGS.has(name)) br();
    }
  };
  const close = (name) => {
    switch (name) {
      case 'tr': case 'table': out.push('\n'); cells = 0; inCell = 0; return;
      case 'td': case 'th': if (inCell > 0) inCell--; return;
      case 'li': br(); bullet = false; return;
      case 'pre': if (pre > 0) pre--; br(); return;
      case 'a': { const l = links.pop(); if (l) out.push(' [' + l + ']'); return; }
      default: if (BLOCK_TAGS.has(name)) br();
    }
  };
  let i = 0;
  const n = s.length;
  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { text(s.slice(i)); break; }
    if (lt > i) text(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    const c1 = s.charCodeAt(lt + 1);
    if (c1 === 33 || c1 === 63) { const e = s.indexOf('>', lt + 2); i = e < 0 ? n : e + 1; continue; }   // <!doctype>, <![CDATA[, <?xml
    TAG_NAME.lastIndex = lt;
    const m = TAG_NAME.exec(s);
    if (!m) { text('<'); i = lt + 1; continue; }
    const end = tagEnd(s, lt + m[0].length);
    if (end < 0) break;                                   // a tag that never ends: what follows is not text
    const closing = m[1] === '/';
    const name = m[2].toLowerCase().replace(/^.*:/, '');
    const attrs = s.slice(lt + m[0].length, end);
    const selfClosing = !closing && s.charCodeAt(end - 1) === 47;
    i = end + 1;
    if (!closing && SKIP_TAGS.has(name)) {
      if (selfClosing) continue;
      const k = skipElement(s, name, i);
      if (name === 'title' && !title) title = decodeEntities(s.slice(i, k.innerEnd)).replace(/\s+/g, ' ').trim();
      i = k.next;
      continue;
    }
    if (closing) close(name); else open(name, attrs, selfClosing);
  }
  const lines = [];
  for (const line of out.join('').replace(CONTROL, '').split('\n')) {
    const t = line.replace(/\s+/g, ' ').trim();
    if (t && !/^[-|\s]+$/.test(t)) lines.push(t);
  }
  return { title: title.replace(CONTROL, ''), text: lines.join('\n') };
}
// Plain text, markdown, JSON, CSV and XML: as they are, with tidy line ends.
function plainText(s) { return String(s).replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }

// ---------------------------------------------------------------------------------------------
// Responses.
// ---------------------------------------------------------------------------------------------
const header = (res, name) => (res && res.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null);
const mediaType = (res) => String(header(res, 'content-type') || '').split(';')[0].trim().toLowerCase();
const okStatus = (status) => status >= 200 && status < 300;
// html | text | sniff (no type given) | file (anything else: not read)
function readableKind(type) {
  if (!type) return 'sniff';
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html';
  if (/^text\/(plain|markdown|x-markdown|csv|xml|tab-separated-values)$/.test(type)) return 'text';
  if (/^application\/(json|xml|csv|ld\+json)$/.test(type) || /^application\/[\w.-]+\+(json|xml)$/.test(type)) return 'text';
  return 'file';
}
function sniffKind(buf) {
  const head = buf.subarray(0, 1024).toString('latin1').replace(/^\xef\xbb\xbf/, '').trimStart().toLowerCase();
  if (/^<(!doctype html|html|head|body)\b/.test(head)) return 'html';
  return buf.subarray(0, 8192).includes(0) ? 'file' : 'text';
}
function charsetOf(res, htmlBuf) {
  const m = /charset\s*=\s*["']?([\w.:-]+)/i.exec(String(header(res, 'content-type') || ''));
  if (m) return m[1];
  if (htmlBuf) { const mm = /<meta\b[^>]{0,300}?charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(htmlBuf.subarray(0, 4096).toString('latin1')); if (mm) return mm[1]; }
  return '';
}
function decodeText(buf, charset) {
  let label = charset || 'utf-8';
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) label = 'utf-8';
  else if (buf[0] === 0xff && buf[1] === 0xfe) label = 'utf-16le';
  else if (buf[0] === 0xfe && buf[1] === 0xff) label = 'utf-16be';
  try { return new TextDecoder(label).decode(buf); } catch (_) { return new TextDecoder('utf-8').decode(buf); }
}
function contentLength(res) { const v = header(res, 'content-length'); return v != null && /^\s*\d+\s*$/.test(v) ? Number(v) : -1; }
// fetch hands back the body unpacked, so a packed body's Content-Length is not the size received.
function packed(res) { const v = header(res, 'content-encoding'); return Boolean(v && !/^\s*identity\s*$/i.test(v)); }
function cancelBody(res) { try { if (res && res.body && !res.body.locked) res.body.cancel().catch(() => {}); } catch (_) { /* already gone */ } }
const toBuffer = (v) => (typeof v === 'string' ? Buffer.from(v) : Buffer.isBuffer(v) ? v : v instanceof ArrayBuffer ? Buffer.from(v) : Buffer.from(v.buffer, v.byteOffset, v.byteLength));

function statusLine(status, host) {
  let why;
  if (status === 404 || status === 410) why = 'there is nothing at that address; check it';
  else if (status === 401 || status === 403 || status === 407) why = 'the site would not let me in (it may need a sign-in); open_url shows it in the browser';
  else if (status === 429) why = 'the site says too many requests; try again in a minute';
  else if (status >= 500) why = 'the site has a problem right now; try again later';
  else why = 'the site did not hand it over';
  return host + ' answered ' + status + ': ' + why;
}
const errText = (e) => String((e && e.cause && (e.cause.code || e.cause.message)) || (e && (e.code || e.message)) || e || 'unknown error');
function reachLine(e, host) {
  const code = errText(e);
  if (/ENOTFOUND|EAI_AGAIN|EAI_NONAME/i.test(code)) return 'could not find ' + host + ' (no such site, or no internet); check the address';
  if (/ECONNREFUSED/i.test(code)) return host + ' refused the connection; try again later';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return host + ' has a security certificate that is not valid, so I did not use it';
  if (/ETIMEDOUT|TIMEOUT/i.test(code)) return host + ' did not answer; try again later';
  if (/ECONNRESET|EPIPE|socket|terminated|closed/i.test(code)) return 'the connection to ' + host + ' was cut; try again';
  return 'could not reach ' + host + ' (' + clip(code, 80) + '); check the address or the internet connection';
}

// ---------------------------------------------------------------------------------------------
// File names.
// ---------------------------------------------------------------------------------------------
// A name Windows takes as it is: bad characters become "_", hidden and direction-changing characters go, no trailing dot
// or space, no device name (CON, NUL, COM1...), at most 120 characters with the extension kept.
function safeFileName(raw, fallback = 'download') {
  let n = String(raw == null ? '' : raw).replace(HIDDEN_CHARS, '').replace(BAD_NAME_CHARS, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!n) return fallback;
  if (RESERVED_NAMES.test(n)) n = '_' + n;
  if (n.length > 120) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 16 ? n.slice(dot) : '';
    n = n.slice(0, 120 - ext.length).replace(/[. ]+$/, '') + ext;
  }
  return n || fallback;
}
function runsCode(name) { const m = /\.([^.]+)$/.exec(String(name || '')); return Boolean(m && PROGRAM_EXTS.has(m[1].toLowerCase())); }
function lastSegment(u) {
  const segs = String(u.pathname || '').split('/').filter(Boolean);
  const raw = segs.length ? segs[segs.length - 1] : '';
  try { return decodeURIComponent(raw); } catch (_) { return raw; }
}
// Every name in a Content-Disposition header: filename="..." and filename*=UTF-8''... (a server may send both, and differ).
function dispositionNames(value) {
  const h = String(value || '');
  const names = [];
  const re = /(?:^|;)\s*filename(\*?)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/gi;
  let m;
  while ((m = re.exec(h)) && names.length < 8) {
    let v = m[2] != null ? m[2].replace(/\\(.)/g, '$1') : String(m[3] || '').trim();
    if (m[1]) { const x = /^[\w!#$%&+^`{}~-]*'[^']*'(.*)$/.exec(v); if (x) v = x[1]; try { v = decodeURIComponent(v); } catch (_) { /* keep it as sent */ } }
    if (v) names.push(v);
  }
  return names;
}

// ---------------------------------------------------------------------------------------------
// Time limits. A signal that fires after ms (kick() starts the count again), or when the caller's own signal fires.
// ---------------------------------------------------------------------------------------------
function deadline(ms, outer) {
  const ac = new AbortController();
  let expired = false, timer = null;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (ms > 0 && !ac.signal.aborted) timer = setTimeout(() => { expired = true; ac.abort(new Error('timed out')); }, ms);
  };
  arm();
  const sig = outer && typeof outer.addEventListener === 'function' ? outer : null;
  const onOuter = () => ac.abort(new Error('stopped'));
  if (sig) { if (sig.aborted) onOuter(); else sig.addEventListener('abort', onOuter, { once: true }); }
  return { signal: ac.signal, kick: arm, expired: () => expired, done() { if (timer) clearTimeout(timer); timer = null; if (sig) sig.removeEventListener('abort', onOuter); } };
}
// The promise, or a rejection as soon as the signal fires: a fetch, a stream or a helper that ignores its signal cannot
// hold a step past its time. late(value) tidies up a result that arrives after that.
function untilAbort(promise, signal, late) {
  if (!signal) return Promise.resolve(promise);
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => { if (settled) return; settled = true; reject(signal.reason || new Error('aborted')); };
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (v) => { signal.removeEventListener('abort', onAbort); if (settled) { if (late) { try { late(v); } catch (_) { /* tidy only */ } } return; } settled = true; resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); if (settled) return; settled = true; reject(e); });
  });
}

// ---------------------------------------------------------------------------------------------
// createWeb. o: fetch, lookup, research, tools (createSystem(...).tools), downloadsDir, fs, path, now, log, and limits
// (overrides for LIMITS; tests shrink the caps and the timers with it).
// ---------------------------------------------------------------------------------------------
function createWeb(o = {}) {
  const fetchFn = o.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const lookupFn = o.lookup || ((host) => nodeDns.promises.lookup(host, { all: true, verbatim: true }));
  const research = typeof o.research === 'function' ? o.research : null;
  const tools = o.tools || null;
  const fs = o.fs || nodeFs;
  const path = o.path || nodePath;
  const now = o.now || (() => Date.now());
  const say = o.log || (() => {});
  const lim = Object.assign({}, LIMITS, o.limits || {});
  const downloadsDir = o.downloadsDir || (() => { if (!tools) return ''; const r = tools.resolveArg('Downloads', {}); return r && r.path ? r.path : ''; });

  const no = (report, extra) => Object.assign({ ok: false, report, noLook: true }, extra || {});
  const refuse = (p) => no(p.error);
  const fail = (what, e) => no(what + ' failed: ' + clip(e && e.message || e, 120));
  const sizeOf = (p) => { try { return fs.statSync(p).size; } catch (_) { return -1; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // null = fine, else why not: the address as written, then every address its name leads to.
  async function refusal(u, signal) {
    const why = addressProblem(u, lim.urlChars); if (why) return why;
    const host = bareHost(u.hostname);
    if (isIpLiteral(host)) return null;
    let found;
    try { found = await untilAbort(Promise.resolve().then(() => lookupFn(host)), signal); }
    catch (e) { if (signal && signal.aborted) throw e; return 'could not find ' + host + ' (no such site, or no internet); check the address'; }
    const list = (Array.isArray(found) ? found : [found]).map((x) => (x && typeof x === 'object' ? x.address : x)).filter((x) => typeof x === 'string' && x);
    if (!list.length) return 'could not find ' + host + '; check the address';
    if (list.some((x) => !isPublicAddress(x))) return host + ' leads to an address on this computer or the local network, and I only go to the public web';
    return null;
  }
  // The name lookup while planning, with its own time limit (no step is running yet).
  async function lookupCheck(u) {
    const t = deadline(lim.lookupMs, null);
    try { return await refusal(u, t.signal); }
    catch (_) { return 'looking up ' + bareHost(u.hostname) + ' took too long; check the internet connection'; }
    finally { t.done(); }
  }

  // GET, with redirects followed by hand and each hop checked like the first. -> { res, url } | { error }
  async function follow(href, signal, accept, onHop) {
    let url = new URL(href);
    for (let hop = 0; ; hop++) {
      const why = await refusal(url, signal);
      if (why) return { error: hop ? 'the address sent me on to ' + clip(url.href, 90) + ', and ' + why : why };
      const res = await untilAbort(Promise.resolve().then(() => fetchFn(url.href, { method: 'GET', redirect: 'manual', signal, headers: { accept, 'user-agent': USER_AGENT } })), signal, cancelBody);
      if (onHop) onHop();
      if (!res || typeof res.status !== 'number') return { error: url.host + ' sent back something that is not a web answer' };
      if (!REDIRECT_CODES.has(res.status)) return { res, url };
      const loc = header(res, 'location');
      cancelBody(res);
      if (!loc) return { error: url.host + ' answered ' + res.status + ' but did not say where to go' };
      if (hop >= lim.redirects) return { error: 'the address redirected more than ' + lim.redirects + ' times, so I stopped' };
      let next;
      try { next = new URL(loc, url); } catch (_) { return { error: 'the address sent me on to something that is not a web address' }; }
      url = next;
    }
  }

  // At most max bytes of the body; reading stops there. -> { buf, cut }
  async function readCapped(res, max, signal) {
    if (!res.body) return { buf: Buffer.alloc(0), cut: false };
    const reader = res.body.getReader();
    const parts = [];
    let size = 0, cut = false, finished = false;
    try {
      for (;;) {
        const { done, value } = await untilAbort(reader.read(), signal);
        if (done) { finished = true; break; }
        const b = toBuffer(value);
        if (size + b.length > max) { parts.push(b.subarray(0, max - size)); size = max; cut = true; break; }
        parts.push(b); size += b.length;
      }
    } finally { if (!finished) reader.cancel().catch(() => {}); }
    return { buf: Buffer.concat(parts, size), cut };
  }

  // What one call hands back: a window of the text, and how to get the next one when more remains.
  function pageReport(page, url, start, cut) {
    const name = '"' + clip(defang(page.title || lastSegment(url) || url.host), 120) + '"';
    const text = defang(page.text);
    const total = text.length;
    if (!total) return no('read ' + name + ' at ' + url.host + ', but it has no text I can read (it may be built by scripts in a browser); open_url shows it in the browser');
    if (start >= total) return no('the page at ' + url.host + ' has ' + total + ' characters of text, so there is nothing from character ' + start + '; it has all been read');
    let end = Math.min(total, start + lim.pageChars);
    if (end < total) {
      const win = text.slice(start, end);
      const at = Math.max(win.lastIndexOf('\n'), win.lastIndexOf(' '));
      if (at > 0 && at >= win.length - 400) end = start + at + 1;                       // between words, never inside one
      else { const c = text.charCodeAt(end - 1); if (c >= 0xd800 && c <= 0xdbff) end -= 1; }
    }
    const where = start > 0 ? ' (characters ' + start + ' to ' + end + ' of ' + total + ')' : '';
    const capNote = cut ? '\n(the page is over ' + human(lim.pageBytes) + '; I read only its first ' + human(lim.pageBytes) + ')' : '';
    const more = end < total ? '\n…the page goes on (' + total + ' characters in all); for the next part, web_fetch the same url with "start": ' + end : '';
    return { ok: true, report: 'read ' + name + ' at ' + url.host + where + ': ' + text.slice(start, end).trim() + capNote + more, noLook: true, url: url.href, next: end < total ? end : null };
  }

  // ------------------------------------------------------------------------------------ planning
  const startOf = (v) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x > 0 ? Math.min(x, 1e8) : 0; };
  function freeName(dir, name) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 0; i <= 20; i++) {
      const n = i ? stem + ' (' + i + ')' + ext : name;
      if (!tools.exists(path.join(dir, n))) return n;
    }
    return null;
  }
  async function planDownload(a, ctx) {
    const bad = (error) => ({ kind: 'download', error });
    if (!tools) return bad('downloads are not available here');
    const parsed = parseAddress(a.url, lim.urlChars); if (parsed.error) return bad(parsed.error);
    let dir;
    if (a.to != null && String(a.to).trim()) { const r = tools.resolveArg(a.to, ctx); if (r.error) return bad(r.error); dir = r.path; }
    else { dir = downloadsDir(); if (!dir) return bad('could not find your Downloads folder'); }
    const why = tools.denyReason(dir, { write: true }); if (why) return bad(why);
    if (!tools.isDirPath(dir)) return bad('there is no folder ' + tools.nameOf(dir) + '; make it first, or leave "to" out for Downloads ("to" is a folder, "name" sets the file name)');
    const folder = tools.real(dir);
    const given = a.name != null && String(a.name).trim() !== '';
    let name = safeFileName(given ? a.name : lastSegment(parsed.url));
    // A name given without a type keeps the address's own ("Routine" for routine.pdf is saved as Routine.pdf).
    if (given && !/\.[^.]+$/.test(name)) { const m = /\.[a-z0-9]{1,8}$/i.exec(safeFileName(lastSegment(parsed.url), '')); if (m) name = safeFileName(name + m[0]); }
    if (runsCode(name)) return bad('"' + clip(name, 60) + '" is a program or script, and I do not download those');
    const free = freeName(folder, name);
    if (!free) return bad('"' + clip(name, 60) + '" and 20 numbered copies of it are already in ' + folder + '; give another name');
    const blocked = await lookupCheck(parsed.url); if (blocked) return bad(blocked);
    return { kind: 'download', url: parsed.url.href, host: parsed.url.host, dir: folder, name: free, file: path.join(folder, free) };
  }

  async function plan(action, ctx) {
    const name = String(action && action.name || '');
    if (NAMES.indexOf(name) < 0) return null;
    const a = (action && action.args) || {};
    try {
      if (name === 'web_fetch') {
        const parsed = parseAddress(a.url, lim.urlChars); if (parsed.error) return { kind: name, error: parsed.error };
        const blocked = await lookupCheck(parsed.url); if (blocked) return { kind: name, error: blocked };
        return { kind: name, url: parsed.url.href, host: parsed.url.host, start: startOf(a.start) };
      }
      if (name === 'web_answer') {
        const q = String(a.question != null ? a.question : a.query != null ? a.query : '').trim();
        if (!q) return { kind: name, error: 'ask what? put the question in "question"' };
        if (q.length > lim.questionChars) return { kind: name, error: 'the question is too long (over ' + lim.questionChars + ' characters); ask it in fewer words' };
        return { kind: name, question: q };
      }
      return await planDownload(a, ctx);
    } catch (e) { return { kind: name, error: 'could not check that: ' + clip(e && e.message, 100) }; }
  }
  // The plan the agent approved, or a fresh one when called without an agent.
  async function planned(name, args, ctx) { return ctx && ctx.plan && ctx.plan.kind === name ? ctx.plan : plan({ name, args }, ctx); }

  // ----------------------------------------------------------------------------------- executing
  // A server's own name for the file, when it gives one and it is a sane, harmless name.
  function serverName(res) {
    for (const n of dispositionNames(header(res, 'content-disposition'))) { const s = safeFileName(n, ''); if (s && !runsCode(s)) return s; }
    return '';
  }
  // At run time the server has its say too: the name it sends, where the redirects ended, and what it says the file is.
  function serverRefusal(res, url, p) {
    for (const n of dispositionNames(header(res, 'content-disposition'))) {
      const s = safeFileName(n, '');
      if (s && runsCode(s)) return 'the site sends it as "' + clip(defang(s), 60) + '", which is a program or script, so I did not download it';
    }
    if (url.href !== p.url) { const s = safeFileName(lastSegment(url), ''); if (s && runsCode(s)) return 'the address leads on to "' + clip(defang(s), 60) + '", which is a program or script, so I did not download it'; }
    const type = mediaType(res);
    if (PROGRAM_TYPES.test(type)) return 'the site says it is a program (' + type + '), so I did not download it';
    return null;
  }
  function writeAll(fd, b) {
    let off = 0;
    while (off < b.length) { const w = fs.writeSync(fd, b, off, b.length - off); if (!(w > 0)) throw new Error('the disk took nothing'); off += w; }
  }
  // A file just closed can be held for a moment by a virus scan or the search indexer.
  async function renameRetry(from, to) {
    for (let i = 0; ; i++) {
      try { fs.renameSync(from, to); return; }
      catch (e) { if (i >= 4 || !/^(EPERM|EBUSY|EACCES)$/.test(String(e && e.code))) throw e; await sleep(100 * (i + 1)); }
    }
  }

  const actions = {
    async web_fetch(args, ctx) {
      const p = await planned('web_fetch', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (!fetchFn) return no('reading the web is not available here');
      const t0 = now();
      const t = deadline(lim.pageMs, ctx.signal);
      try {
        const got = await follow(p.url, t.signal, PAGE_ACCEPT, null);
        if (got.error) return no(got.error);
        const { res, url } = got;
        if (!okStatus(res.status)) { cancelBody(res); return no(statusLine(res.status, url.host)); }
        const type = mediaType(res);
        let kind = readableKind(type);
        if (kind === 'file') { cancelBody(res); return no(url.host + ' sent a file (' + clip(type, 60) + '), not a page I can read; use download to save it'); }
        const body = await readCapped(res, lim.pageBytes, t.signal);
        if (kind === 'sniff') kind = sniffKind(body.buf);
        if (kind === 'file') return no(url.host + ' sent a file of no stated type, not a page I can read; use download to save it');
        const raw = decodeText(body.buf, charsetOf(res, kind === 'html' ? body.buf : null));
        const page = kind === 'html' ? htmlToText(raw, { base: url.href }) : { title: '', text: plainText(raw) };
        say('[web] read ' + url.host + ': ' + res.status + ' ' + (type || 'no type') + ', ' + body.buf.length + ' bytes' + (body.cut ? ' (cut)' : '') + ', ' + (now() - t0) + ' ms');
        return pageReport(page, url, p.start, body.cut);
      } catch (e) {
        if (t.expired()) return no('the page took longer than ' + secs(lim.pageMs) + ' s, so I stopped; try again, or open_url to see it in the browser');
        if (ctx.signal && ctx.signal.aborted) return no('stopped before the page was read');
        return no(reachLine(e, p.host));
      } finally { t.done(); }
    },

    async web_answer(args, ctx) {
      const p = await planned('web_answer', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      const instead = '; web_search opens a search in the browser instead';
      if (!research) return no('I could not ask the web: no web search is set up here' + instead);
      const t = deadline(lim.answerMs, ctx.signal);
      let r;
      try { r = await untilAbort(Promise.resolve().then(() => research(p.question, { signal: t.signal })), t.signal); }
      catch (e) {
        if (t.expired()) return no('I could not ask the web: no answer came within ' + secs(lim.answerMs) + ' s' + instead);
        if (ctx.signal && ctx.signal.aborted) return no('stopped before the web answered');
        return no('I could not ask the web (' + clip(e && e.message || e, 120) + ')' + instead);
      } finally { t.done(); }
      const answer = typeof r === 'string' ? r : r && !r.error && typeof r.text === 'string' ? r.text : '';
      if (!answer.trim()) {
        // DASH-SHIELD: the question names a student, so it was not sent. Said as it is, with no way round it
        // offered (the line used to end "web_search opens a search in the browser instead").
        if (r && typeof r === 'object' && r.error === 'student_shield') return no(clip(r.detail || 'That question names a student, so I did not send it to the web.', 200) + ' Do not search the web for it another way; tell the user it stays on this PC.', { private: true });
        const why = r && typeof r === 'object' && (r.error || r.detail) ? [r.error, r.detail].filter(Boolean).map(String).join(': ') : 'no answer came back';
        return no('I could not ask the web (' + clip(why, 160) + ')' + instead);
      }
      let text = defang(answer.replace(/\r\n?/g, '\n').replace(CONTROL, '').trim());
      if (text.length > lim.answerChars) text = text.slice(0, lim.answerChars - 1) + '…';
      say('[web] answered (' + text.length + ' characters)');
      return { ok: true, report: 'the web says: ' + text, noLook: true };
    },

    async download(args, ctx) {
      const p = await planned('download', args, ctx); if (!p || p.error) return refuse(p || { error: 'could not plan that' });
      if (!fetchFn) return no('downloading is not available here');
      const t0 = now();
      const idle = deadline(lim.idleMs, ctx.signal);
      let fd = null, part = null, wrote = false, received = 0;
      const dropPart = () => {
        if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* already closed */ } fd = null; }
        if (part) { try { fs.unlinkSync(part); } catch (_) { /* already gone */ } part = null; }
      };
      try {
        const got = await follow(p.url, idle.signal, '*/*', idle.kick);
        if (got.error) return no(got.error);
        const { res, url } = got;
        if (!okStatus(res.status)) { cancelBody(res); return no(statusLine(res.status, url.host)); }
        const why = serverRefusal(res, url, p);
        if (why) { cancelBody(res); return no(why); }
        const len = contentLength(res);
        if (len > lim.fileBytes) { cancelBody(res); return no('the file is ' + human(len) + ', over the ' + human(lim.fileBytes) + ' I download; nothing was saved'); }
        if (tools.exists(p.file)) { cancelBody(res); return no('"' + p.name + '" appeared in ' + p.dir + ' since I checked; nothing downloaded'); }
        try {
          part = p.file + '.part';
          try { fd = fs.openSync(part, 'wx'); }
          catch (e) { if (e.code !== 'EEXIST') throw e; part = p.file + '.' + now() + '.part'; fd = fs.openSync(part, 'wx'); }
        } catch (e) { part = null; cancelBody(res); return fail('saving to ' + p.dir, e); }
        if (res.body) {
          const reader = res.body.getReader();
          let finished = false;
          try {
            for (;;) {
              const { done, value } = await untilAbort(reader.read(), idle.signal);
              if (done) { finished = true; break; }
              idle.kick();
              const b = toBuffer(value);
              received += b.length;
              if (received > lim.fileBytes) { dropPart(); return no('the file is bigger than ' + human(lim.fileBytes) + ', so I stopped and deleted the part I had'); }
              writeAll(fd, b);
              wrote = true;
            }
          } finally { if (!finished) reader.cancel().catch(() => {}); }
        }
        fs.closeSync(fd); fd = null;
        if (received === 0) { dropPart(); return no(url.host + ' sent an empty file, so nothing was saved; check the address'); }
        if (len >= 0 && !packed(res) && received !== len) { dropPart(); return no('the download stopped early (' + human(received) + ' of ' + human(len) + '); I deleted the part I had. Try again'); }
        if (tools.exists(p.file)) { dropPart(); return no('"' + p.name + '" appeared in ' + p.dir + ' while I was downloading; I left it and deleted my copy'); }
        try { await renameRetry(part, p.file); part = null; } catch (e) { dropPart(); return fail('saving ' + p.name, e); }
        if (sizeOf(p.file) !== received) return no('I downloaded it, but I cannot see ' + p.name + ' with all ' + human(received) + ' in ' + p.dir + ' afterwards, so it did not work. Check the folder', { verified: false });
        const mine = received;
        if (typeof tools.note === 'function') tools.note(ctx, 'downloading a file', async () => {
          if (!tools.exists(p.file)) return { ok: false, report: p.name + ' is already gone' };
          if (sizeOf(p.file) !== mine) return { ok: false, report: p.name + ' has changed since I downloaded it, so I left it' };
          if (!(await tools.canTrash(p.file))) return { ok: false, report: p.name + ' is on a drive without a Recycle Bin, so I left it' };
          await tools.trashAside(p.file);
          return { ok: true, report: 'moved the downloaded ' + p.name + ' to the Recycle Bin' };
        });
        say('[web] downloaded ' + received + ' bytes from ' + url.host + ' in ' + (now() - t0) + ' ms');
        const said = serverName(res);
        const hint = said && said.toLowerCase() !== p.name.toLowerCase() ? '; the site calls it "' + clip(defang(said), 80) + '" (file_rename can rename it)' : '';
        return { ok: true, report: 'downloaded ' + p.name + ' (' + human(received) + ') to ' + p.dir + hint, noLook: true, path: p.file, bytes: received };
      } catch (e) {
        const started = part !== null;
        dropPart();
        if (idle.expired()) return no('nothing arrived from the site for ' + secs(lim.idleMs) + ' s, so I stopped' + (started ? ' and deleted the part I had' : '') + '; try again later');
        if (ctx.signal && ctx.signal.aborted) return no('the download was stopped' + (started ? '; I deleted the part I had' : ''));
        return no(started ? 'the download broke off (' + clip(errText(e), 80) + '); I deleted the part I had. Try again' : reachLine(e, p.host));
      } finally { idle.done(); if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* already closed */ } } }
    },
  };
  // An action never throws: anything unexpected comes back as a plain failed step.
  for (const name of Object.keys(actions)) {
    const fn = actions[name];
    actions[name] = async (args, ctx) => {
      try { return await fn(args || {}, ctx || {}); }
      catch (e) { say('[web] ' + name + ' failed: ' + (e && e.message)); return no(name + ' failed: ' + clip(e && e.message || e, 100)); }
    };
  }

  // The card for a plan: only a download asks first. A plan with an error changes nothing, so there is nothing to approve.
  function preview(p) {
    if (!p || p.error || p.kind !== 'download' || !p.name || !p.dir) return null;
    const n = String(p.name), d = String(p.dir);
    const name = n.length > 50 ? n.slice(0, 30) + '…' + n.slice(-19) : n;
    const dir = d.length > 64 ? '…' + d.slice(-63) : d;                   // the end of the path is the part being approved
    return { title: 'Download "' + name + '"?', detail: 'From ' + clip(p.host, 60) + ' to ' + dir + '.', firm: false };
  }
  // The verb line for the task list, never the model's prose.
  function stepLine(name) {
    const n = name && typeof name === 'object' ? name.name : name;
    if (n === 'web_fetch') return 'Reading a web page';
    if (n === 'web_answer') return 'Asking the web';
    if (n === 'download') return 'Downloading a file';
    return null;
  }

  return { actions, plan, preview, stepLine, names: Object.keys(actions) };
}

module.exports = { createWeb, isPublicAddress, htmlToText, decodeEntities, safeFileName, runsCode, dispositionNames, parseAddress, LIMITS, PROGRAM_EXTS };
