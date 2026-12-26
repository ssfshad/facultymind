'use strict';
// DEMO-BROWSER (live 2026-12-11: "open brave" opened nothing). The Start-menu scan was the only source of apps; now
// browsers from App Paths, File Explorer and Notepad are built in as "exe:" entries, started directly.
const test = require('node:test');
const assert = require('node:assert/strict');
const cat = require('../companion/src/reflex/catalog');
const rules = require('../companion/src/reflex/rules');
const { createExecutor } = require('../companion/src/reflex/executor');

const exeOf = (w) => (w === 'brave' ? 'C:\\Users\\shad\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' : w === 'edge' ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' : null);
const env = { SystemRoot: 'C:\\Windows' };

test('the built-in list: the browsers Windows knows, File Explorer and Notepad', () => {
  const fb = cat.fallbackApps({ browserExe: exeOf, env });
  assert.deepEqual(fb.map((a) => a.name), ['Brave', 'Microsoft Edge', 'File Explorer', 'Notepad']);
  assert.equal(fb[0].appId, 'exe:' + exeOf('brave'));
  assert.equal(fb[2].appId, 'exe:C:\\Windows\\explorer.exe');
});

test('a Start-menu scan that missed Brave still opens it; a scan that has it keeps the Store/Start id', () => {
  const fb = cat.fallbackApps({ browserExe: exeOf, env });
  const without = cat.buildCatalog([{ name: 'Notepad', appId: 'np' }, { name: 'Calculator', appId: 'calc' }].concat(fb), { defaultBrowser: 'brave' });
  const brave = without.find((a) => a.name === 'Brave');
  assert.ok(brave && /^exe:/.test(brave.appId), 'Brave comes from App Paths');
  assert.equal(without.find((a) => a.name === 'Notepad').appId, 'np', 'the Start-menu Notepad wins over the built-in one');
  for (const say of ['open brave', 'open the browser', 'open my browser', 'open brave browser']) {
    const r = rules.ruleAnswers(say, { apps: without, sites: [] });
    assert.equal((without.find((a) => a.key === r.app.choice) || {}).name, 'Brave', say);
  }
  const withStart = cat.buildCatalog([{ name: 'Brave', appId: 'Brave.Browser_abc!App' }].concat(fb), { defaultBrowser: 'brave' });
  assert.equal(withStart.filter((a) => a.name === 'Brave').length, 1);
  assert.equal(withStart.find((a) => a.name === 'Brave').appId, 'Brave.Browser_abc!App');
});

test('a failed scan keeps the built-in apps instead of an empty catalog', async () => {
  const probe = { request: async () => { throw new Error('probe down'); } };
  const logs = [];
  const apps = await cat.loadCatalog(probe, (m) => logs.push(m), { fallbackApps: () => cat.fallbackApps({ browserExe: exeOf, env }) });
  assert.deepEqual(apps.map((a) => a.name).sort(), ['Brave', 'File Explorer', 'Microsoft Edge', 'Notepad', 'This PC']);
  assert.match(logs.join('\n'), /catalog failed.*keeping the 4 built-in apps/);
  const ok = await cat.loadCatalog({ request: async () => ({ apps: [{ name: 'Brave', appId: 'start-brave' }] }) }, null, { fallbackApps: () => cat.fallbackApps({ browserExe: exeOf, env }) });
  assert.equal(ok.find((a) => a.name === 'Brave').appId, 'start-brave');
  assert.ok(ok.find((a) => a.name === 'File Explorer'));
});

test('the executor starts an "exe:" entry directly and a Start id through explorer', async () => {
  const spawned = [];
  const spawnFn = (cmd, args) => { spawned.push([cmd, args]); return { on() {}, unref() {} }; };
  const probe = { request: async (op) => (op === 'fg' ? { hwnd: 7, title: 'Brave', process: 'brave.exe' } : { ok: false }) };
  const e = createExecutor({ probe, hands: probe, shell: { openExternal: async () => {} }, log: () => {}, spawnFn });
  await e.run({ intent: 'open_app', clause: 'open brave', confidence: 0.9, fire: true, app: { key: 'brave', name: 'Brave', appId: 'exe:C:\\x\\brave.exe' } });
  await e.run({ intent: 'open_app', clause: 'open calculator new window', confidence: 0.9, fire: true, app: { key: 'calc', name: 'Calculator', appId: 'Calc_1!App' } });
  assert.deepEqual(spawned[0], ['C:\\x\\brave.exe', []]);
  assert.deepEqual(spawned[1], ['explorer.exe', ['shell:AppsFolder\\Calc_1!App']]);
});

test('calibration: the demo lines come first and FacultyMind\'s names lead', () => {
  const Cal = require('../companion/src/learn/calibration');
  const c = Cal.createCalibration({ extra: ['open physics notes folder'], similarity: () => 0 });
  assert.equal(c.total, Cal.DEMO.length);
  assert.equal(c.current().text, 'open ShadSync');
  assert.ok(!Cal.DEMO.includes('stop'), '"stop" would end the session instead of being heard');
  assert.ok(Cal.DEMO.includes('copy the video link') && Cal.DEMO.includes('save it in the vault'));
});
