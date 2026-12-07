'use strict';
// "open brave browser" opened Chrome: any sentence with the word "browser" fell back to the first browser in the
// alias list. A browser the sentence names must win; "the browser" must mean the Windows default.
const test = require('node:test');
const assert = require('node:assert/strict');
const cat = require('../companion/src/reflex/catalog');
const rules = require('../companion/src/reflex/rules');

const start = ['Brave', 'Google Chrome', 'Microsoft Edge', 'Firefox', 'Notepad', 'Calculator', 'File Explorer'].map((name, i) => ({ name, appId: 'app' + i }));
const pick = (say, defaultBrowser) => {
  const apps = cat.buildCatalog(start, { defaultBrowser });
  const r = rules.ruleAnswers(say, { apps, sites: [] });
  return (apps.find((a) => a.key === (r.app && r.app.choice)) || {}).name;
};

test('a browser named in the sentence wins, whatever the default is', () => {
  for (const [say, want] of [['open brave browser', 'Brave'], ['Open of Brave Browser.', 'Brave'], ['open the brave browser', 'Brave'], ['launch brave', 'Brave'],
    ['open edge browser', 'Microsoft Edge'], ['open google chrome browser', 'Google Chrome'], ['open firefox', 'Firefox'], ['open chrome', 'Google Chrome']]) {
    for (const dflt of ['brave', 'chrome', null]) assert.equal(pick(say, dflt), want, say + ' (default ' + dflt + ')');
  }
});

test('"the browser" means the Windows default browser', () => {
  for (const [dflt, want] of [['brave', 'Brave'], ['chrome', 'Google Chrome'], ['edge', 'Microsoft Edge'], ['firefox', 'Firefox']]) {
    for (const say of ['open the browser', 'open my browser', 'open browser']) assert.equal(pick(say, dflt), want, say + ' / ' + dflt);
  }
  assert.equal(pick('open the browser', null), 'Google Chrome');   // unknown default keeps the old alias order
});

test('other apps are unaffected', () => {
  for (const [say, want] of [['open notepad', 'Notepad'], ['open calculator app', 'Calculator'], ['open file explorer', 'File Explorer'], ['open this pc', 'This PC']]) assert.equal(pick(say, 'brave'), want, say);
});

test('the default browser is read from Windows (and a failure is simply "unknown")', async () => {
  assert.equal(await cat.detectDefaultBrowser((f, a, o, cb) => cb(null, '\r\n    ProgId    REG_SZ    BraveHTML\r\n')), 'brave');
  assert.equal(await cat.detectDefaultBrowser((f, a, o, cb) => cb(null, '    ProgId    REG_SZ    ChromeHTML\n')), 'chrome');
  assert.equal(await cat.detectDefaultBrowser((f, a, o, cb) => cb(null, '    ProgId    REG_SZ    MSEdgeHTM\n')), 'edge');
  assert.equal(await cat.detectDefaultBrowser((f, a, o, cb) => cb(new Error('no key'), '')), null);
  assert.equal(await cat.detectDefaultBrowser((f, a, o, cb) => cb(null, 'garbage')), null);
  assert.equal(await cat.detectDefaultBrowser(() => { throw new Error('x'); }), null);
  const real = await cat.detectDefaultBrowser();                                   // the real Windows answer: a name, or null
  assert.ok(real === null || typeof real === 'string');
});
