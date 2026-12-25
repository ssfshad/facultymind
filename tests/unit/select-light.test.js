'use strict';
// SELECT-LIGHT (25 Dec): main.css, bento-theme.css and design.css force every select's background with
// !important, but not its text colour. The Bloom's level dropdown writes an inline "color:#fff" for a coloured
// pill whose colour that rule had already replaced, so in the light theme it was near-white text on white.
// Every sheet that forces a select background must force the matching text colour too, and the winning pair
// (design.css, loaded last) must come from the theme tokens defined for both themes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const R = path.join(__dirname, '..', '..', 'src', 'renderer');
const read = (f) => fs.readFileSync(path.join(R, f), 'utf8').replace(/\r\n/g, '\n');
const sheets = [...read('index.html').matchAll(/<link rel="stylesheet" href="(styles\/[^"]+\.css)"/g)].map(m => m[1]);

// flat rule list: { sel: ['a', 'b'], decls: { prop: { value, important } } } (comments dropped; @media bodies included)
function rules(css) {
  const out = [];
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of body.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      const v = d.slice(i + 1).trim();
      decls[d.slice(0, i).trim().toLowerCase()] = { value: v.replace(/\s*!important\s*$/, ''), important: /!important\s*$/.test(v) };
    }
    out.push({ sel: m[1].split(',').map(s => s.trim()), decls });
  }
  return out;
}
const bareSelect = (s) => /^(\[data-theme="(light|dark)"\]\s+)?select$/.test(s);

test('the stylesheets that force a select background are the ones index.html loads', () => {
  assert.ok(sheets.includes('styles/main.css') && sheets.at(-1) === 'styles/design.css', 'design.css is loaded last');
});

test('every sheet that forces a select\'s background also forces its text colour', () => {
  const forcing = [];
  for (const f of sheets) {
    const rs = rules(read(f)).filter(r => r.sel.some(bareSelect));
    const bg = rs.some(r => ['background', 'background-color'].some(p => r.decls[p] && r.decls[p].important));
    if (!bg) continue;
    forcing.push(f);
    const color = rs.some(r => r.decls.color && r.decls.color.important);
    assert.ok(color, `${f} forces a select background with !important but leaves its text colour to inline styles`);
  }
  assert.ok(forcing.includes('styles/main.css') && forcing.includes('styles/design.css'), 'the forcing sheets were found: ' + forcing.join(', '));
});

test('the winning pair in design.css comes from tokens defined for both themes, with contrast', () => {
  const css = read('styles/design.css');
  const rs = rules(css).filter(r => r.sel.some(bareSelect));
  const last = (p) => rs.filter(r => r.decls[p] && r.decls[p].important).map(r => r.decls[p].value).at(-1);
  assert.equal(last('color'), 'var(--ui-text)');
  assert.equal(last('background'), 'var(--ui-input)');
  const block = (name) => { const i = css.indexOf(name); return css.slice(i, css.indexOf('}', i)); };
  const token = (blk, t) => (blk.match(new RegExp(t + ':\\s*(#[0-9a-fA-F]{6})')) || [])[1];
  const lum = (hex) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, blk] of [['dark', block(':root {')], ['light', block('[data-theme="light"] {')]]) {
    const text = token(blk, '--ui-text'), field = token(blk, '--ui-input');
    assert.ok(text && field, `${name} theme defines --ui-text and --ui-input`);
    assert.ok(ratio(text, field) >= 7, `${name}: select text on its field has contrast ${ratio(text, field).toFixed(1)}`);
  }
});
