'use strict';
// One app (Shad, 2026-12-07): DASH is FacultyMind's assistant, not a second product.
// No user-visible text under src/dash2 may say "DASH 2.0", "Companion", "DASH desktop",
// "the desktop app", or name the upstream project. Internal names (file names, IPC
// channels like companion:*, element ids, comments) are fine.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DASH = path.join(ROOT, 'src', 'dash2');
const FORBIDDEN = /DASH\s*2(\.0)?\b|\bcompanion\b|DASH desktop|the desktop app|\bmerged\b/i;

function files(dir, ext, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'test' && f.name !== 'node_modules') files(p, ext, out); }
    else if (f.name.endsWith(ext)) out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// What a person can read in an HTML page: text between tags, and title/placeholder/aria-label/alt.
function visibleHtml(src) {
  const s = src.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const out = [];
  for (const m of s.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/gi)) out.push(m[1]);
  for (const m of s.matchAll(/>([^<]+)</g)) if (m[1].trim()) out.push(m[1].trim());
  const t = /<title>([^<]*)<\/title>/i.exec(s); if (t) out.push(t[1]);
  return out;
}

// JS lines that put words in front of a person, and the string literals on them.
const UI_SINK = /textContent\s*=|innerText\s*=|flash\(|send\('status'|kicker:|label:|setToolTip|displayBalloon|\btitle:|\bdetail:|\bmessage:|\berror:|\btext:|new Notification|setTitle\(|alert\(|confirm\(/;
function visibleJs(src) {
  const out = [];
  for (const line of src.split(/\r?\n/)) {
    const code = line.trim();
    if (!code || code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) continue;
    if (!UI_SINK.test(code)) continue;
    for (const m of code.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
      const str = m[1] ?? m[2] ?? m[3] ?? '';
      if (/^companion[:-]|^#?companion-|companion_|companion\//i.test(str)) continue; // channel names, ids, paths
      out.push(str);
    }
  }
  return out;
}

describe('one app: DASH is FacultyMind\'s assistant', () => {
  test('no HTML page under src/dash2 shows a second product name', () => {
    const hits = [];
    for (const f of files(DASH, '.html')) for (const t of visibleHtml(fs.readFileSync(f, 'utf8'))) if (FORBIDDEN.test(t)) hits.push(rel(f) + ': ' + t.slice(0, 100));
    assert.deepEqual(hits, []);
  });

  test('no user-facing string in src/dash2 JS names a second product', () => {
    const hits = [];
    for (const f of files(DASH, '.js')) for (const t of visibleJs(fs.readFileSync(f, 'utf8'))) if (FORBIDDEN.test(t)) hits.push(rel(f) + ': ' + t.slice(0, 100));
    assert.deepEqual(hits, []);
  });

  // DASH-W7: FacultyMind calls the Claude sign-in "Claude (my login)". Every string a person can
  // read or hear says that too, not "Claude Code". Unlike visibleJs this scans EVERY string
  // literal (error texts are returned, not written to a UI sink). Comments, regex literals
  // (they match error text made elsewhere), console logs and identifiers ('claude-code',
  // the `claude` CLI) are fine.
  test('no string in src/dash2 calls the Claude login "Claude Code"', () => {
    // Named exceptions: [file, a regex for the line, why]. Keep this short.
    const ALLOW = [];
    const hits = [];
    for (const f of files(DASH, '.js')) {
      const r = rel(f);
      for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const code = line.trim();
        if (!code || code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) continue;
        if (/\bconsole\.(log|warn|error|info|debug)\(/.test(code)) continue;
        if (ALLOW.some(([af, re]) => af === r && re.test(code))) continue;
        for (const m of code.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
          const str = m[1] ?? m[2] ?? m[3] ?? '';
          if (/Claude Code/i.test(str)) hits.push(r + ': ' + str.slice(0, 90));
        }
      }
    }
    for (const f of files(DASH, '.html')) for (const t of visibleHtml(fs.readFileSync(f, 'utf8'))) if (/Claude Code/i.test(t)) hits.push(rel(f) + ': ' + t.slice(0, 90));
    assert.deepEqual(hits, []);
  });

  // DASH-W7: text given to DASH's model (prompts, the app guide, context lines) is read back to
  // the person, so it must not describe DASH as a separate app either: no "Companion", no
  // "desktop app" as a second product, no "standalone" assistant.
  test('no string in src/dash2 tells the model DASH is a separate app', () => {
    // "FacultyMind, a desktop app for teachers" is correct; only DASH itself as "the desktop app" is not.
    const SEPARATE = /\bthe Companion\b|I, the Companion|"?Companion AI key|DASH desktop|\bthe desktop app\b|desktop Settings|standalone voice command/i;
    const SEPARATE_CASED = /\bDESKTOP app\b/;
    const hits = [];
    for (const f of files(DASH, '.js')) {
      for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const code = line.trim();
        if (!code || code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) continue;
        if (/\bconsole\.(log|warn|error|info|debug)\(/.test(code)) continue;
        for (const m of code.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
          const str = m[1] ?? m[2] ?? m[3] ?? '';
          if (SEPARATE.test(str) || SEPARATE_CASED.test(str)) hits.push(rel(f) + ': ' + str.slice(0, 90));
        }
      }
    }
    assert.deepEqual(hits, []);
  });

  test('the app guide DASH\'s model gets describes FacultyMind', () => {
    const src = fs.readFileSync(path.join(DASH, 'companion', 'index.js'), 'utf8');
    const guide = /function appGuide\(\) \{[\s\S]*?\n\}/.exec(src);
    assert.ok(guide, 'appGuide() found');
    assert.match(guide[0], /Identity\.identityBlock\(firstName\(\)\)/); // the shared block (src/identity.js) says: I am DASH, the assistant inside FacultyMind
    assert.match(guide[0], /ShadSync OBE/);
    assert.match(guide[0], /Closing the FacultyMind window quits FacultyMind/);
    assert.doesNotMatch(guide[0], /APP_GUIDE|standalone/i);
  });

  test('every copyright line in the shipped licence files names Shad only', () => {
    // Library/project credits Shad approved by name (2026-12-08), allowed in THIRD_PARTY_NOTICES only.
    const APPROVED_CREDITS = [/Copyright \(c\) 2024 OpenWhispr Team\b/];
    for (const f of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES', 'src/dash2/LICENSE', 'src/dash2/NOTICE']) {
      const p = path.join(ROOT, f);
      if (!fs.existsSync(p)) continue;
      for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
        if (f === 'THIRD_PARTY_NOTICES' && APPROVED_CREDITS.some((re) => re.test(line))) continue;
        if (/copyright \(c\)/i.test(line)) assert.match(line, /Copyright \(c\) 2026 Shad\b/, f + ': ' + line);
      }
    }
  });

  test('the tray is FacultyMind\'s: its icon, a click opens FacultyMind, Quit quits FacultyMind', () => {
    const host = fs.readFileSync(path.join(ROOT, 'src', 'main', 'dash2-host.js'), 'utf8');
    const idx = fs.readFileSync(path.join(DASH, 'companion', 'index.js'), 'utf8');
    assert.match(host, /trayIcon: path\.join\(__dirname, '\.\.', '\.\.', 'assets', 'icon\.ico'\)/);
    assert.match(host, /showApp:/);
    assert.match(idx, /label: 'Quit FacultyMind'/);
    assert.match(idx, /setToolTip\(`FacultyMind/);
    assert.equal(fs.existsSync(path.join(ROOT, 'assets', 'icon.ico')), true);
    // The .ico must be well formed (the old one pointed its entries inside its own directory, so
    // Windows could not load it: no tray icon, no window/notification icon). 16..256 px, data in bounds.
    const ico = fs.readFileSync(path.join(ROOT, 'assets', 'icon.ico'));
    const n = ico.readUInt16LE(4), sizes = [];
    assert.equal(ico.readUInt16LE(2), 1);
    for (let i = 0; i < n; i++) {
      const e = 6 + 16 * i, size = ico.readUInt32LE(e + 8), off = ico.readUInt32LE(e + 12);
      assert.ok(off >= 6 + 16 * n && off + size <= ico.length, 'entry ' + i + ' in bounds');
      const head = ico.readUInt32LE(off);
      assert.ok(head === 40 || ico.slice(off, off + 4).toString('hex') === '89504e47', 'entry ' + i + ' is a BMP or PNG');
      sizes.push(ico[e] || 256);
    }
    for (const s of [16, 24, 32, 48, 64, 256]) assert.ok(sizes.includes(s), 'icon has ' + s + 'px');
    // FacultyMind's main process creates no tray of its own: DASH's is the only one.
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'src', 'main', 'main.js'), 'utf8'), /new Tray\(/);
  });
});
