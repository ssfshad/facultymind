'use strict';
// DASH2-1: the DASH 2.0 copy under src/dash2 stays loadable after the prune.
// Every require() resolves, nothing pulls in the dropped modules, and DASH's
// claude-pool.js is the shared FacultyMind pool, not a second one.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');
const DASH = path.join(ROOT, 'src', 'dash2');

function jsFiles(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'node_modules' && f.name !== 'test') jsFiles(p, out); }
    else if (f.name.endsWith('.js')) out.push(p);
  }
  return out;
}

describe('DASH2-1: src/dash2 after the prune', () => {
  const files = jsFiles(DASH);

  test('every require() in src/dash2 resolves', () => {
    const missing = [];
    const re = /require\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
    for (const file of files) {
      const s = fs.readFileSync(file, 'utf8');
      let m;
      while ((m = re.exec(s))) {
        const r = m[1];
        if (r === 'electron' || r.startsWith('node:') || Module.builtinModules.includes(r.split('/')[0])) continue;
        try {
          if (r.startsWith('.')) require.resolve(path.resolve(path.dirname(file), r));
          else require.resolve(r, { paths: [ROOT] });
        } catch (_) { missing.push(path.relative(ROOT, file) + ' -> ' + r); }
      }
    }
    assert.deepEqual(missing, []);
  });

  test('the dropped modules are gone and nothing asks for them', () => {
    for (const rel of ['companion/src/feedback.js', 'companion/src/contact.js', 'companion/src/hosted', 'companion/src/account.js',
      'companion/src/channel.js', 'companion/src/updates.js', 'companion/src/settings-sync.js', 'companion/src/entitlement.js',
      'companion/src/stats.js', 'companion/src/lag', 'src/license.js', 'src/crash.js']) {
      assert.equal(fs.existsSync(path.join(DASH, rel)), false, rel + ' should not be shipped');
    }
    assert.equal(fs.existsSync(path.join(ROOT, 'phone-control')), false);
    const bad = /require\(\s*['"][^'"]*\/(feedback|contact|hosted|account|account-link|account-offer|channel|updates|settings-sync|entitlement|stats|license|crash|one-click|lag)['"]\s*\)/;
    const offenders = files.filter(f => bad.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(ROOT, f));
    assert.deepEqual(offenders, []);
    assert.doesNotMatch(fs.readFileSync(path.join(DASH, 'companion', 'index.js'), 'utf8'), /startPhoneBridge|PHONE_DIR/);
  });

  test('DASH claude-pool.js is the shared FacultyMind pool', () => {
    const shared = require(path.join(ROOT, 'src', 'modules', 'ai', 'claude-pool'));
    const dash = require(path.join(DASH, 'src', 'claude-pool'));
    shared.resetPool();
    const spawned = [];
    const a = shared.getPool({ cliPath: 'claude-test', spawn: (...x) => { spawned.push(x); throw new Error('no spawn in tests'); }, prewarm: false });
    try {
      assert.equal(dash.createClaudePool({ cliPath: 'other', cwd: 'x', promptDir: 'y' }), a);
      assert.equal(dash.getPool(), a);
      assert.equal(dash.LOCKED_ARGS, shared.LOCKED_ARGS);
      assert.equal(typeof dash.pickWindowsCli, 'function');
      assert.equal(spawned.length, 0);
    } finally { shared.resetPool(); }
  });
});
