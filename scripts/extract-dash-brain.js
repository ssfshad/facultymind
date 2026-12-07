// Pulls the brain <svg> out of Shad's mockup into src/renderer/js/dash-brain-svg.js (a JS string, CSP-safe).
// Output: several stacked full-size SVG layers (same viewBox) so the big moving parts (halo, rings, core,
// idle twinkles) animate as whole composited layers instead of repainting the main drawing every frame.
const fs = require('fs');
const src = fs.readFileSync('D:/Projects/facultymind/UI Suggestion/dash/Dash.dc.html', 'utf8');
let svg = src.slice(src.indexOf('<svg role="img"'), src.indexOf('</svg>') + 6);

const VB = '160 90 1180 770'; // tight box around the drawing (core at 760,470)
const BRANCH = { '#60a5fa': 'blooms', '#2dd4bf': 'shadsync', '#a3e635': 'syllabus', '#fb7185': 'email',
  '#a78bfa': 'vault', '#fb923c': 'schedule', '#facc15': 'chat' };
const IDLE_FLOW = new Set(['shadsync', 'chat']); // only these two dashes run when DASH is idle

// Split into elements (one per line in the mockup)
const body = svg.slice(svg.indexOf('</defs>') + 7, svg.lastIndexOf('</svg>'));
const els = body.split('\n').map(s => s.trim()).filter(Boolean);

const layers = { halo: [], main: [], ring1: [], ring2: [], core: [], twa: [], twb: [], twc: [] };
const twCount = {};
let lastBranch = null;
for (let el of els) {
  if (/class="halo"/.test(el)) { layers.halo.push(el.replace('url(#core)', 'url(#dash-core-grad)')); continue; }
  if (/class="ring1"/.test(el)) { layers.ring1.push(el.replace(' class="ring1"', '')); continue; }
  if (/class="ring2"/.test(el)) { layers.ring2.push(el.replace(' class="ring2"', '')); continue; }
  if (/class="core"/.test(el)) { layers.core.push(el.replace(' class="core"', '')); continue; }
  const col = (el.match(/(?:stroke|fill)="(#[0-9a-f]{6})"/i) || [])[1];
  let b = col && BRANCH[col.toLowerCase()];
  const isText = el.startsWith('<text');
  if (isText && b) { lastBranch = b; el = el.replace('<text ', '<text class="db-title" '); }
  if (isText && !b && /fill="#c7c7d4"/.test(el) && lastBranch) { b = lastBranch; el = el.replace('<text ', '<text class="db-sub" '); }
  if (!b) { layers.main.push(el); continue; }
  el = el.replace(/^<(path|circle|text)\b/, `<$1 data-branch="${b}"`);
  if (/class="flow"/.test(el)) {
    el = el.replace('class="flow"', `class="db-flow${IDLE_FLOW.has(b) ? ' db-flow-idle' : ''}" pathLength="100"`);
  } else if (/class="hubglow"/.test(el)) {
    el = el.replace('class="hubglow"', 'class="db-hubglow"');
  } else if (/class="tw"/.test(el)) {
    // every 3rd twinkle of a branch goes to one of 3 phase-group layers (idle twinkle = layer opacity);
    // the rest stay in the main drawing and only twinkle while their branch is active
    const n = twCount[b] = (twCount[b] || 0) + 1;
    if (n % 3 === 1) {
      const g = ['twa', 'twb', 'twc'][((n - 1) / 3 + Object.keys(twCount).indexOf(b)) % 3];
      layers[g].push(el.replace(' class="tw"', ' class="db-dot"').replace(/ style="[^"]*"/, ''));
      continue;
    }
    el = el.replace('class="tw"', 'class="db-tw"');
  } else if (/^<path/.test(el) && /stroke-width="2"/.test(el)) {
    el = el.replace('<path ', '<path class="db-line" ');
  } else if (/^<path/.test(el) && /opacity="0.25"/.test(el)) {
    el = el.replace('<path ', '<path class="db-twig" ');
  } else if (/^<circle/.test(el) && /r="10"/.test(el)) {
    el = el.replace('<circle ', '<circle class="db-hub" ');
  }
  layers.main.push(el);
}
// status line under DASH (text set by dash-brain.js)
layers.main.push('<text class="db-status" x="760" y="608" text-anchor="middle" fill="#fdba74" font-size="20" font-weight="600" font-family="Inter, Segoe UI, sans-serif"></text>');

const fixFonts = s => s.replace(/font-family="Inter, sans-serif"/g, 'font-family="Inter, Segoe UI, sans-serif"')
  .replace(/font-family="Space Grotesk, sans-serif"/g, 'font-family="Space Grotesk, Segoe UI, sans-serif"');
const open = (cls, extra = '') =>
  `<svg class="db-layer ${cls}" viewBox="${VB}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"${extra}>`;
const defs = '<defs><radialGradient id="dash-core-grad"><stop offset="0" stop-color="#fff7ed"></stop><stop offset="0.25" stop-color="#fdba74"></stop><stop offset="0.6" stop-color="#f97316" stop-opacity="0.35"></stop><stop offset="1" stop-color="#f97316" stop-opacity="0"></stop></radialGradient></defs>';
const label = (svg.match(/aria-label="([^"]*)"/) || [])[1] || 'DASH';

let out = '';
out += open('db-halo') + defs + layers.halo.join('') + '</svg>';
out += `<svg class="db-layer db-main" viewBox="${VB}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${label}">` +
  fixFonts(layers.main.join('\n')) + '</svg>';
for (const g of ['twa', 'twb', 'twc']) out += open('db-' + g) + layers[g].join('') + '</svg>';
out += open('db-ring1') + layers.ring1.join('') + '</svg>';
out += open('db-ring2') + layers.ring2.join('') + '</svg>';
out += open('db-core') + layers.core.join('') + '</svg>';

const ascii = s => s.replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const js = `/* Generated from "UI Suggestion/dash/Dash.dc.html" (Shad's DASH brain mockup) by extract-brain.js.\r
   Stacked SVG layers, same viewBox ${VB}; branch elements carry data-branch. Do not edit by hand. */\r
'use strict';\r
window.DASH_BRAIN_SVG = ${ascii(JSON.stringify(out))};\r
`;
fs.writeFileSync('D:/Projects/facultymind/src/renderer/js/dash-brain-svg.js', js);
const counts = {};
for (const m of out.matchAll(/data-branch="(\w+)"/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
console.log(out.length, JSON.stringify(counts), Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.length])),
  'sub', (out.match(/db-sub/g) || []).length, 'nonascii', /[^\x00-\x7f]/.test(js));
