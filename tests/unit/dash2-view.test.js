'use strict';
// DASH2-4: DASH 2.0's dashboard as sub-tabs of FacultyMind's DASH tab.
// main/dash2-view.js (webview lock-down, trust, readiness), the renderer bar
// (js/dash-tabs.js), and the embedded home page (companion/home: embed gate, pruned
// Feedback/Account/Contact/Update/Hosted/Stats rows).

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const VIEW_PATH = path.join(h.ROOT, 'src/main/dash2-view.js');
const HOME = path.join(h.ROOT, 'src/dash2/companion/home');
const read = (p) => fs.readFileSync(p, 'utf8');

function freshView() {
  delete require.cache[require.resolve(VIEW_PATH)];
  h.ipcHandlers.delete('dash2:home');
  return require(VIEW_PATH);
}

class FakeWc {
  constructor() { this.handlers = {}; this.onceHandlers = {}; this.sent = []; this.destroyed = false; }
  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
  once(ev, fn) { this.onceHandlers[ev] = fn; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); const o = this.onceHandlers[ev]; if (o) { delete this.onceHandlers[ev]; o(...a); } }
  send(ch, v) { this.sent.push({ ch, v }); }
  setWindowOpenHandler(fn) { this.openHandler = fn; }
  isDestroyed() { return this.destroyed; }
}
function fakeWin() {
  const wc = new FakeWc();
  return { webContents: wc, isDestroyed: () => false, isMinimized: () => false, restore() {}, show() {}, focus() {} };
}

describe('dash2-view: webview lock-down', () => {
  test('only the home page is claimed; its prefs are locked down', () => {
    const v = freshView();
    const other = { preload: 'x' };
    assert.equal(v.prepareWebview(other, { src: 'https://portal.diu.edu.bd/' }), false);
    assert.deepEqual(other, { preload: 'x' }, 'portal webviews are left to main.js');
    assert.equal(v.prepareWebview({}, { src: v.homeUrl() + '.evil' }), false);

    const prefs = { preloadURL: 'file:///bad.js', nodeIntegration: true, sandbox: false, contextIsolation: false, webSecurity: false };
    assert.equal(v.prepareWebview(prefs, { src: v.homeUrl() + '?embed=fm&view=map&theme=dark' }), true);
    assert.equal(prefs.preloadURL, undefined);
    assert.equal(prefs.preload, v.HOME_PRELOAD);
    assert.ok(fs.existsSync(v.HOME_PRELOAD), 'home preload exists');
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.nodeIntegrationInSubFrames, false);
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.webSecurity, true);
  });

  test('the attached guest is trusted, cannot navigate or open windows, and is dropped when destroyed', () => {
    const v = freshView();
    const win = fakeWin();
    v.attach(win);
    const seen = [];
    v.onHomeContents(wc => seen.push(wc));

    const stray = new FakeWc();
    win.webContents.emit('did-attach-webview', {}, stray);
    assert.equal(v.getHomeContents(), null, 'a webview that was not prepared is not trusted');

    v.prepareWebview({}, { src: v.homeUrl() + '?embed=fm' });
    const guest = new FakeWc();
    win.webContents.emit('did-attach-webview', {}, guest);
    guest.emit('did-start-navigation', { url: v.homeUrl() + '?embed=fm', isMainFrame: true });
    assert.equal(v.getHomeContents(), guest);
    assert.deepEqual(seen, [guest]);
    assert.deepEqual(guest.openHandler(), { action: 'deny' });
    let prevented = false;
    guest.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://example.com');
    assert.ok(prevented);

    guest.destroyed = true;
    guest.emit('destroyed');
    assert.equal(v.getHomeContents(), null);
    assert.deepEqual(seen, [guest, null]);
  });

  test('DASH-W8: the home is adopted by URL, not as whichever webview attaches next', () => {
    const v = freshView();
    const win = fakeWin();
    v.attach(win);
    v.prepareWebview({}, { src: v.homeUrl() + '?embed=fm' });
    // a portal webview attaches first: its URL is not known yet, then it navigates to https
    const portal = new FakeWc();
    win.webContents.emit('did-attach-webview', {}, portal);
    portal.emit('did-start-navigation', { url: 'https://teacherportal.diu.edu.bd/', isMainFrame: true });
    assert.equal(v.getHomeContents(), null, 'a portal is never adopted');
    // the home guest: a sub-frame navigation does not decide, the main frame does
    const home = new FakeWc();
    win.webContents.emit('did-attach-webview', {}, home);
    home.emit('did-start-navigation', { url: v.homeUrl(), isMainFrame: false });
    assert.equal(v.getHomeContents(), null);
    home.emit('did-start-navigation', { url: v.homeUrl() + '?embed=fm&view=map', isMainFrame: true });
    assert.equal(v.getHomeContents(), home);
    // a later navigation of the portal to the home URL changes nothing (its first one decided)
    portal.emit('did-start-navigation', { url: v.homeUrl(), isMainFrame: true });
    assert.equal(v.getHomeContents(), home);
  });

  test('DASH-W8: a guest whose URL is already known at attach is adopted only if it is the home page', () => {
    const v = freshView();
    const win = fakeWin();
    v.attach(win);
    v.prepareWebview({}, { src: v.homeUrl() });
    const portal = new FakeWc(); portal.getURL = () => 'https://elearn.daffodilvarsity.edu.bd/';
    win.webContents.emit('did-attach-webview', {}, portal);
    assert.equal(v.getHomeContents(), null);
    const home = new FakeWc(); home.getURL = () => v.homeUrl() + '#x';
    win.webContents.emit('did-attach-webview', {}, home);
    assert.equal(v.getHomeContents(), home);
  });

  test('attach twice on one window does not double the hooks', () => {
    const v = freshView();
    const win = fakeWin();
    v.attach(win); v.attach(win);
    assert.equal(win.webContents.handlers['did-attach-webview'].length, 1);
  });
});

describe('dash2-view: renderer IPC and readiness', () => {
  test('dash2:home answers only the main window; not ready until the host says so', async () => {
    const v = freshView();
    const win = fakeWin();
    v.attach(win);
    const fn = h.ipcHandlers.get('dash2:home');
    assert.ok(fn);
    assert.throws(() => fn({ sender: {} }), /Untrusted/);
    let r = fn({ sender: win.webContents });
    assert.equal(r.url, v.homeUrl());
    assert.equal(r.ready, false, 'default is not ready: the bar shows "DASH is starting…"');
    assert.deepEqual(r.views, ['start', 'mydash', 'saved', 'map', 'folders', 'settings']);

    v.setReady(true);
    assert.deepEqual(win.webContents.sent.at(-1), { ch: 'dash2:ready', v: { ready: true } });
    r = fn({ sender: win.webContents });
    assert.equal(r.ready, true);
    assert.equal(v.isReady(), true);
  });

  test('show(view) opens the right sub-tab, unknown views fall back to the Dashboard', () => {
    const v = freshView();
    assert.equal(v.show('map'), null, 'no window yet');
    const win = fakeWin();
    v.attach(win);
    v.show('dashboard'); v.show('folders'); v.show('feedback');
    const shows = win.webContents.sent.filter(s => s.ch === 'dash2:show').map(s => s.v.view);
    assert.deepEqual(shows, ['start', 'folders', 'start']);
  });
});

describe('renderer: DASH sub-tab bar', () => {
  const html = read(path.join(h.ROOT, 'src/renderer/index.html'));
  const tabsJs = read(path.join(h.ROOT, 'src/renderer/js/dash-tabs.js'));
  const preload = read(path.join(h.ROOT, 'src/main/preload.js'));

  test('the bar has Chat first, then every DASH 2.0 view, inside the DASH screen', () => {
    const tabs = [...html.matchAll(/data-d2tab="([a-z]+)"/g)].map(m => m[1]);
    assert.deepEqual(tabs, ['chat', 'start', 'mydash', 'saved', 'map', 'folders', 'settings']);
    const { TABS, srcFor } = require(path.join(h.ROOT, 'src/renderer/js/dash-tabs.js'));
    assert.deepEqual(TABS, tabs);
    const chat = html.slice(html.indexOf('id="view-chat"'), html.indexOf('<!-- ── Schedule'));
    for (const id of ['d2-bar', 'd2-pane', 'd2-state', 'd2-state-title', 'd2-state-line', 'd2-state-retry']) {
      assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} once`);
      assert.ok(chat.includes(`id="${id}"`), `${id} sits inside #view-chat`);
    }
    // Chat sub-tab keeps today's DASH screen
    for (const id of ['db-stage', 'db-chat-panel', 'chat-messages', 'chat-input']) assert.ok(chat.includes(`id="${id}"`), id);
    assert.ok(!/class="[^"]*\bview\b[^"]*"[^>]*id="d2-pane"|id="d2-pane"[^>]*class="[^"]*\bview\b/.test(html), 'the pane is not a .view (app.js showView)');
    assert.equal(srcFor('file:///x/index.html?old=1', 'map', 'light'), 'file:///x/index.html?embed=fm&view=map&theme=light');
    assert.equal(srcFor('file:///x/index.html', 'chat', 'dark'), 'file:///x/index.html?embed=fm&view=start&theme=dark');
  });

  test('CSP-safe: no inline handlers in the new markup, scripts and styles are files', () => {
    const block = html.slice(html.indexOf('id="d2-bar"') - 200, html.indexOf('id="d2-state-retry"') + 200);
    assert.ok(!/\son[a-z]+=/i.test(block));
    assert.ok(html.includes('<script src="js/dash-tabs.js"></script>'));
    assert.ok(html.includes('href="styles/dash-tabs.css"'));
    assert.ok(!/innerHTML|insertAdjacentHTML|eval\(|new Function/.test(tabsJs));
    assert.ok(!/nodeintegration|allowpopups|disablewebsecurity/i.test(tabsJs), 'webview gets no extra powers from the renderer');
  });

  test('preload exposes api.dash2 (home, onShow, onReady) on the dash2:* channels only', () => {
    const block = preload.slice(preload.indexOf('dash2: {'), preload.indexOf('},', preload.indexOf('dash2: {')));
    assert.ok(block.includes("ipcRenderer.invoke('dash2:home')"));
    assert.ok(block.includes("ipcRenderer.on('dash2:show'"));
    assert.ok(block.includes("ipcRenderer.on('dash2:ready'"));
  });
});

describe('home page inside FacultyMind', () => {
  const index = read(path.join(HOME, 'index.html'));
  const homeJs = read(path.join(HOME, 'home.js'));
  const homePreload = read(path.join(HOME, 'preload.js'));

  test('every element home.js looks up by id exists in index.html (a missing one kills the page)', () => {
    const ids = new Set([...homeJs.matchAll(/\$\('#([A-Za-z0-9_-]+)['\s.,:]/g)].map(m => m[1]));
    assert.ok(ids.size > 50, 'scan found the lookups');
    // ids filled in from markup home.js renders itself (innerHTML), not in index.html
    const rendered = new Set([...homeJs.matchAll(/id="([A-Za-z0-9_-]+)"/g)].map(m => m[1]));
    const missing = [...ids].filter(id => !id.endsWith('-') && !index.includes(`id="${id}"`) && !rendered.has(id));
    assert.deepEqual(missing, []);
  });

  test('Feedback, Account, Contact, Update, Hosted and usage-stats rows are gone (page, script, preload)', () => {
    for (const re of [/feedback/i, /account-/, /contact-/, /update-card/, /hosted/i, /stats-intro|send-stats|data-source=/, /channel-messages/]) {
      assert.ok(!re.test(index), `index.html still has ${re}`);
    }
    assert.ok(!/renderFeedback|paintAccount|paintContact|paintUpdate|paintStats|hostedWho|statsSource/.test(homeJs));
    assert.ok(!/feedback|account|contact|update:|hosted|stats:source/i.test(homePreload));
    assert.ok(!/data-view="feedback"/.test(index));
  });

  test('no inline scripts or handlers; embed.js loads before home.js', () => {
    assert.ok(!/\son[a-z]+=/i.test(index));
    assert.ok(!/<script>(?!<\/script>)/.test(index), 'no inline <script>');
    assert.ok(index.indexOf('src="embed.js"') > 0 && index.indexOf('src="embed.js"') < index.indexOf('src="home.js"'));
    for (const id of ['fm-wait', 'fm-wait-title', 'fm-wait-line', 'fm-wait-retry']) assert.ok(index.includes(`id="${id}"`), id);
  });

  test('home.js waits for the host before any home:* call and reports its view to the bar', () => {
    assert.ok(/if\(gate\)gate\.whenHost\(\(\)=>api\.status\(\),boot\);else boot\(\);/.test(homeJs));
    assert.ok(homeJs.includes('if(gate&&!gate.ready)return;'), 'focus refresh waits too');
    assert.ok(homeJs.includes('api.viewChanged(next)'));
    assert.ok(homePreload.includes("sendToHost('home:view-changed'"));
    assert.ok(homePreload.includes("'home:theme'"));
  });
});

describe('home embed gate (embed.js)', () => {
  const embed = require(path.join(HOME, 'embed.js'));

  test('parses the webview query', () => {
    assert.deepEqual(embed.parseEmbed('?embed=fm&view=map&theme=light'), { embedded: true, view: 'map', theme: 'light' });
    assert.deepEqual(embed.parseEmbed('?view=feedback'), { embedded: false, view: 'start', theme: 'dark' });
    assert.deepEqual(embed.parseEmbed(''), { embedded: false, view: 'start', theme: 'dark' });
  });

  test('a missing host waits calmly, then boots once the handlers are there', async () => {
    let calls = 0; const waits = [];
    const probe = async () => { calls++; if (calls < 3) throw new Error("Error invoking remote method 'home:status': Error: No handler registered for 'home:status'"); return { running: true }; };
    const r = await embed.waitForHost(probe, { sleep: async () => {}, onWait: n => waits.push(n) });
    assert.deepEqual(r, { ok: true, attempts: 3 });
    assert.deepEqual(waits, [1, 2]);
  });

  test('a host that never comes gives "not available"; a real handler error still counts as up', async () => {
    const missing = async () => { throw new Error("No handler registered for 'home:status'"); };
    assert.deepEqual(await embed.waitForHost(missing, { tries: 3, sleep: async () => {} }), { ok: false, attempts: 3 });
    const broken = async () => { throw new Error('disk full'); };
    assert.deepEqual(await embed.waitForHost(broken, { sleep: async () => {} }), { ok: true, attempts: 1 });
    assert.equal(embed.isHostMissing(new Error('boom')), false);
  });
});
