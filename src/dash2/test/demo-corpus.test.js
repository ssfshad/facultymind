'use strict';
// DEMO-CORPUS (2026-12-11): every way of saying Shad's demo commands, through the real reflex rules + router with
// no FastRoute key (the rules client), against a Start-menu catalog like the demo laptop's. See tests/fixtures/demo-commands.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const corpus = require(path.join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'demo-commands.js'));
const cat = require('../companion/src/reflex/catalog');
const rules = require('../companion/src/reflex/rules');
const router = require('../companion/src/reflex/router');
const common = require('../companion/src/reflex/common');

const start = ['Brave', 'Google Chrome', 'Microsoft Edge', 'Notepad', 'Calculator', 'File Explorer', 'Settings', 'Word', 'Excel', 'Zoom', 'Camera', 'Photos', 'Clock']
  .map((name, i) => ({ name, appId: 'app' + i }));
const apps = cat.buildCatalog(start, { defaultBrowser: 'brave' });
const client = rules.createRulesClient({ apps: () => apps, sites: Object.keys(router.SITES) });

async function routeAll(text) {
  const clauses = router.splitClauses(text, { keyed: true });
  const out = [];
  for (const c of clauses) out.push(await router.route(c, { final: true, apps, context: {}, fastroute: client, log: () => {}, keyed: true }));
  return out;
}

function check(kind, ds, query) {
  const fired = ds.filter((d) => d.fire);
  const last = fired[fired.length - 1];
  switch (kind) {
    case 'open_browser': return last && last.intent === 'open_app' && last.app && last.app.name === 'Brave' ? null : describe(ds);
    case 'open_youtube': return last && last.intent === 'open_site' && /youtube\.com/.test(last.url || '') ? null : describe(ds);
    case 'copy_link': return last && last.intent === 'copy_link' ? null : describe(ds);
    case 'open_explorer': return last && last.intent === 'open_app' && last.app && last.app.name === 'File Explorer' ? null : describe(ds);
    case 'close_explorer': return last && last.intent === 'close_window' ? null : describe(ds);
    case 'web_search': {
      const s = fired.find((d) => d.intent === 'web_search');
      return s && query.test(s.text || '') && !/\b(on|in) google$/i.test(s.text || '') ? null : describe(ds);
    }
    case 'hands': return fired.length === 0 ? null : describe(ds);
    default: return 'unknown kind';
  }
}
const describe = (ds) => ds.map((d) => `${d.intent}${d.fire ? '!' : ''}${d.app ? ':' + d.app.name : ''}${d.url ? ':' + d.url : ''}${d.text ? ':"' + d.text + '"' : ''}`).join(' | ');

test('every demo sentence routes to the right reflex action (or to Hands)', async () => {
  const all = corpus.dashSentences();
  const bad = [];
  for (const s of all) {
    const ds = await routeAll(s.text);
    const why = check(s.kind, ds, s.query);
    if (why) bad.push(`${s.kind.padEnd(14)} "${s.text}" -> ${why}`);
  }
  const byKind = {};
  for (const b of bad) { const k = b.slice(0, 14).trim(); byKind[k] = (byKind[k] || 0) + 1; }
  assert.equal(bad.length, 0, `${bad.length} of ${all.length} sentences route wrong ${JSON.stringify(byKind)}\n` + bad.slice(0, 80).join('\n'));
  assert.ok(all.length >= 1000, `corpus has ${all.length} sentences`);
});

test('"close file explorer" names the File Explorer window', () => {
  assert.equal(common.closeTarget('close file explorer').target, 'file explorer');
  assert.equal(common.closeTarget('close the file explorer window').target, 'file explorer');
});
