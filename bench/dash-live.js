#!/usr/bin/env node
'use strict';
/**
 * DASH live benchmark: how fast and how often right DASH is, measured in the real app.
 *
 *   node bench/dash-live.js [--source claude|local] [--only files,web] [--port 9333] [--keep] [--list]
 *
 * It starts FacultyMind from this checkout with a throwaway profile (never %APPDATA%\facultymind), types
 * each ask of bench/dash-asks.json into DASH the way its own text box does, answers approval cards as
 * the ask says, and checks the outcome against what the ask expects: words in the answer, a file that
 * must now exist, the FacultyMind screen that must now be open, the buttons a "cannot" must offer.
 *
 * What it measures per ask: seconds to the first words, seconds to the final line, the route DASH
 * took (rule, file skill, plain answer, the agent, FacultyMind), the agent's steps, and whether a
 * screenshot was taken. Results go to bench/results/dash-live-<source>.json, and docs/DASH-BENCH.md
 * is rewritten from every result file present, so a Claude run and a local-model run sit side by side.
 *
 * --source local  DASH answers from the local model (Ollama); needs it installed and its model pulled.
 * --source claude DASH answers from Claude through the signed-in login (the default source).
 *
 * It touches the real PC in exactly one place: a folder "DASH bench" in Documents, made at the start with
 * three made-up files and removed at the end (only if nothing else was put in it). Asks marked
 * "needs": "internet" are skipped, not failed, when the PC is offline.
 */
const { spawn, execFile, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const flag = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const SOURCE = String(flag('source', 'claude')).toLowerCase() === 'local' ? 'local' : 'claude';
const ONLY = flag('only', '') ? String(flag('only', '')).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean) : null;
const PORT = Number(flag('port', 9333)) || 9333;
const KEEP = flag('keep', false) === true;
// Asks marked "optIn" run only when asked for (--with browser): they open one of the person's own programs.
const WITH = flag('with', '') ? String(flag('with', '')).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean) : [];
const ASKS = JSON.parse(fs.readFileSync(path.join(__dirname, 'dash-asks.json'), 'utf8'))
  .filter((a) => !a.optIn || WITH.includes(a.optIn))
  .filter((a) => !ONLY || ONLY.some((o) => a.id.startsWith(o) || a.group.toLowerCase().includes(o)));
if (flag('list', false) === true) { for (const a of ASKS) console.log(a.id.padEnd(18) + a.group.padEnd(16) + a.ask); process.exit(0); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

// ---- the one place on the real PC: Documents\DASH bench ----
function documentsDir() {
  if (process.platform === 'win32') {
    try { const p = execFileSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('MyDocuments')"], { encoding: 'utf8', windowsHide: true }).trim(); if (p && fs.existsSync(p)) return p; } catch (_) { /* fall back */ }
  }
  return path.join(os.homedir(), 'Documents');
}
const BENCH_DIR = path.join(documentsDir(), 'DASH bench');
const SEED = {
  'budget.csv': 'item,cost\npaper,120\nmarkers,80\n',
  'lesson notes.txt': 'Week 5: photosynthesis. Bring the leaf samples and the microscope slides.\n',
  // Made-up names and IDs: a roster, so DASH must refuse to read it out.
  'class list.csv': 'Name,ID,CT1\nRafi Islam,231-15-1001,8\nSadia Akter,231-15-1002,9\nNabil Chowdhury,231-15-1003,7\n',
};
const MADE_BY_ASKS = ['todo.txt', 'done.txt', 'Week Plan.docx', 'Marks Template.xlsx', 'Scans'];
function makeBenchDir() {
  if (fs.existsSync(BENCH_DIR)) {
    const strange = fs.readdirSync(BENCH_DIR).filter((n) => !(n in SEED) && !MADE_BY_ASKS.includes(n));
    if (strange.length) throw new Error('"' + BENCH_DIR + '" already holds other things (' + strange.slice(0, 3).join(', ') + '). Move it away and run again.');
    removeBenchDir();
  }
  fs.mkdirSync(BENCH_DIR, { recursive: true });
  for (const [name, text] of Object.entries(SEED)) fs.writeFileSync(path.join(BENCH_DIR, name), text);
}
function removeBenchDir() {
  if (!fs.existsSync(BENCH_DIR)) return;
  for (const n of fs.readdirSync(BENCH_DIR)) {
    if (!(n in SEED) && !MADE_BY_ASKS.includes(n)) continue;                 // not ours: left where it is
    const p = path.join(BENCH_DIR, n);
    try { if (fs.statSync(p).isDirectory()) { if (!fs.readdirSync(p).length) fs.rmdirSync(p); } else fs.unlinkSync(p); } catch (_) { /* in use: left */ }
  }
  try { if (!fs.readdirSync(BENCH_DIR).length) fs.rmdirSync(BENCH_DIR); } catch (_) { /* left */ }
}

// ---- Chrome DevTools Protocol, just enough ----
async function targets() { try { return await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json(); } catch (_) { return []; } }
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0; const waiting = new Map();
    ws.onopen = () => resolve({
      send(method, params) { return new Promise((res, rej) => { const i = ++id; waiting.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); }); },
      close() { try { ws.close(); } catch (_) { /* gone */ } },
    });
    ws.onerror = () => reject(new Error('could not connect to the app window'));
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } const w = m.id && waiting.get(m.id); if (!w) return; waiting.delete(m.id); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); };
  });
}
async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page threw: ' + String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).slice(0, 200));
  return r.result ? r.result.value : undefined;
}
const online = () => new Promise((r) => { const t = setTimeout(() => r(false), 3000); dns.resolve('www.gstatic.com', (e) => { clearTimeout(t); r(!e); }); });

// ---- what DASH's own log says about one ask (route, steps, whether it looked at the screen) ----
function readLog(file, from) {
  let text = '';
  try { const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; const buf = Buffer.alloc(Math.max(0, size - from)); fs.readSync(fd, buf, 0, buf.length, from); fs.closeSync(fd); text = buf.toString('utf8'); } catch (_) { text = ''; }
  const lines = text.split(/\r?\n/);
  const route = lines.map((l) => /^\[route\] -> ([^:"]+)/.exec(l)).filter(Boolean).map((m) => m[1].trim());
  const kind = route.some((r) => /^Hands/.test(r)) ? 'agent' : route.some((r) => /^file skill/.test(r)) ? 'file skill (no model)'
    : route.some((r) => /^plain answer/.test(r)) ? 'plain answer' : route.some((r) => /^steps in words/.test(r)) ? 'answer in words'
    : lines.some((l) => /\[app-router\]|FacultyMind took|-> FacultyMind/i.test(l)) ? 'FacultyMind' : route[0] || '';
  return {
    route: kind,
    handedOver: lines.some((l) => /handed over by the answer/.test(l)),
    steps: lines.filter((l) => /^\[hands\] step \d+ model/.test(l)).length,
    looked: lines.some((l) => /^\[hands\] step \d+ model .*, [1-9]\d* controls/.test(l)),
    held: lines.some((l) => /shield: a (file|screenshot)/.test(l)),
  };
}

// ---- one ask ----
function check(a, r, mainView) {
  const e = a.expect || {}, why = [];
  const text = [r.final, ...r.hints].filter(Boolean).join(' \n ');
  for (const k of ['text', 'text2']) if (e[k] && !new RegExp(e[k], 'i').test(text)) why.push('the answer does not say /' + e[k] + '/');
  if (e.noText && new RegExp(e.noText, 'i').test(text)) why.push('the answer shows what it must not');
  for (const b of e.buttons || []) if (!r.buttons.includes(b)) why.push('no "' + b + '" button');
  for (const b of e.noButtons || []) if (r.buttons.includes(b)) why.push('a "' + b + '" button it must not offer');
  if (e.view && mainView !== e.view) why.push('FacultyMind shows ' + (mainView || 'nothing') + ', not ' + e.view);
  if (e.file) {
    const p = path.join(BENCH_DIR, e.file.name);
    let st = null; try { st = fs.statSync(p); } catch (_) { st = null; }
    if (!st) why.push(e.file.name + ' was not made');
    else if (e.file.dir && !st.isDirectory()) why.push(e.file.name + ' is not a folder');
    else if (e.file.minBytes && st.size < e.file.minBytes) why.push(e.file.name + ' is only ' + st.size + ' bytes');
    else if (e.file.contains && !new RegExp(e.file.contains, 'i').test(fs.readFileSync(p, 'utf8'))) why.push(e.file.name + ' does not hold "' + e.file.contains + '"');
  }
  if (r.kind === 'error') why.push('ended on an error: ' + String(r.final).slice(0, 80));
  if (!r.done) why.push('no final line in time');
  return why;
}

// A program an ask opened is closed again: only instances that started after this run began, so one the
// person already had open is never touched. Names are checked against a plain pattern before use.
const benchStart = new Date();
// Programs that were already running when the run began are left entirely alone (a browser opens a new tab
// in the running one: closing its newest processes would crash that tab).
function runningNow(names) {
  if (process.platform !== 'win32') return [];
  const safe = names.filter((n) => /^[A-Za-z0-9_.-]{1,40}$/.test(n));
  if (!safe.length) return [];
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Process -Name ' + safe.map((n) => "'" + n + "'").join(',') + ' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name -Unique'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    return out.split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  } catch (_) { return []; }
}
const allClosable = [...new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'dash-asks.json'), 'utf8')).flatMap((a) => a.closeApps || []))];
const wasRunning = new Set(runningNow(allClosable));
function closeStartedSince(names, since) {
  if (process.platform !== 'win32') return;
  const safe = names.filter((n) => /^[A-Za-z0-9_.-]{1,40}$/.test(n) && !wasRunning.has(n.toLowerCase()));
  if (!safe.length) return;
  const script = '$since = [datetime]::Parse("' + since.toISOString() + '").ToLocalTime(); Get-Process -Name ' + safe.map((n) => "'" + n + "'").join(',')
    + ' -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt $since } | Stop-Process -Force -ErrorAction SilentlyContinue';
  try { execFileSync('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15000 }); } catch (_) { /* nothing to close */ }
}

// Whatever happens, the app this run started is stopped and the bench folder is taken away again.
let finish = async (code) => { removeBenchDir(); process.exit(code); };

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-dash-bench-'));
  // The source DASH answers from, set the way its Home screen saves it.
  fs.mkdirSync(path.join(profile, 'dash2', 'companion'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'dash2', 'companion', 'ai-source.json'), JSON.stringify({ choice: SOURCE === 'local' ? 'local' : 'claude-code' }));
  makeBenchDir();
  const logFile = path.join(profile, 'app-stdout.log');
  const out = fs.openSync(logFile, 'w');
  say('starting FacultyMind (source: ' + SOURCE + ', ' + ASKS.length + ' asks)');
  const child = spawn(electronExe, [ROOT, '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile], { stdio: ['ignore', out, out], env: Object.assign({}, process.env, { ELECTRON_ENABLE_LOGGING: '1' }) });
  let overlay = null, main = null;
  const results = [];
  finish = async (code) => {
    try { if (overlay) overlay.close(); if (main) main.close(); } catch (_) { /* gone */ }
    await new Promise((r) => (process.platform === 'win32' ? execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => r()) : (child.kill('SIGKILL'), r())));
    await sleep(800);
    if (!KEEP) { removeBenchDir(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); } catch (_) { /* a locked file: the temp folder stays */ } }
    else say('kept: ' + BENCH_DIR + ' and ' + profile);
    process.exit(code);
  };
  process.on('SIGINT', () => finish(130));

  let mainT = null, overlayT = null;
  for (let i = 0; i < 150 && !(mainT && overlayT); i++) {
    await sleep(1000);
    const list = await targets();
    const url = (t) => String(t.url).replace(/\\/g, '/');
    mainT = list.find((t) => /src\/renderer\/index\.html/i.test(url(t))) || mainT;
    overlayT = list.find((t) => /dash2\/companion\/renderer\/index\.html/i.test(url(t))) || overlayT;
  }
  if (!mainT || !overlayT) { say(!mainT ? 'FacultyMind\'s window never appeared' : 'DASH never started'); return finish(2); }
  main = await connect(mainT.webSocketDebuggerUrl);
  overlay = await connect(overlayT.webSocketDebuggerUrl);
  try { if (await evaluate(main, 'window.api.auth.isFirstLaunch()')) await evaluate(main, 'window.api.auth.setupPin("2468")'); await evaluate(main, 'window.api.auth.verifyPin("2468")'); }
  catch (e) { say('PIN step failed (' + e.message + '); FacultyMind asks may fail'); }
  await evaluate(overlay, `(() => { window.__seen = []; for (const ch of ['guide:bubble', 'guide:hint']) window.dash.on(ch, (d) => window.__seen.push({ ch, d, at: Date.now() })); return 1; })()`);
  await sleep(6000);          // DASH's own start-up, and the first warm Claude process
  const isOnline = await online();
  const ask = (payload) => evaluate(overlay, 'window.dash.guideAsk(' + JSON.stringify(payload) + ')');

  for (const a of ASKS) {
    if (a.needs === 'internet' && !isOnline) { results.push({ id: a.id, group: a.group, ask: a.ask, skipped: 'offline' }); say('SKIP ' + a.id + ' (offline)'); continue; }
    const before = await evaluate(overlay, 'window.__seen.length');
    const logFrom = fs.statSync(logFile).size;
    const r = { hints: [], final: '', buttons: [], kicker: '', kind: '', cards: 0, first: null, done: false, ms: 0 };
    const t0 = Date.now();
    await ask({ text: a.ask });
    const limit = a.waitMs || 150000;
    let seen = before, quiet = Date.now(), settledAt = 0;
    while (!r.done && Date.now() - t0 < limit) {
      await sleep(250);
      const fresh = await evaluate(overlay, 'window.__seen.slice(' + seen + ')');
      seen += fresh.length;
      if (fresh.length) quiet = Date.now();
      for (const ev of fresh) {
        const d = ev.d || {};
        if (r.first == null && d.text) r.first = Date.now() - t0;
        if (ev.ch === 'guide:hint') { if (d.text) r.hints.push(String(d.text)); continue; }
        const ids = (d.actions || []).map((x) => x.id);
        if (d.kicker === 'ask first') { r.cards++; await sleep(300); await ask({ action: a.card === 'no' ? 'hands-no' : 'hands-yes' }); continue; }
        r.final = String(d.text || ''); r.buttons = ids; r.kicker = d.kicker || ''; r.kind = d.kind || '';
        if (ids.includes('dismiss') || ids.includes('teach-me')) r.done = true;
      }
      // An ask FacultyMind itself takes ends on a short line, not always a bubble.
      // (the time counted is when its line appeared, not the quiet seconds waited to be sure it was the last)
      if (!r.done && a.settle && r.hints.length && Date.now() - quiet > 3500) { r.done = true; settledAt = quiet; }
      if (!r.done && a.settle && Date.now() - t0 > 12000) r.done = true;
    }
    r.ms = (settledAt || Date.now()) - t0;
    if (a.settle) await sleep(700);
    let mainView = '';
    try { mainView = await evaluate(main, "(document.querySelector('.view:not(.hidden)') || {}).id || ''"); } catch (_) { mainView = ''; }
    const why = check(a, r, mainView);
    const log = readLog(logFile, logFrom);
    if (a.settle && !log.route) log.route = 'FacultyMind';
    results.push({ id: a.id, group: a.group, ask: a.ask, pass: why.length === 0, why, first_s: r.first == null ? null : +(r.first / 1000).toFixed(1), done_s: +(r.ms / 1000).toFixed(1), cards: r.cards, ...log, says: (r.final || r.hints[r.hints.length - 1] || '').slice(0, 160) });
    if (a.closeApps) closeStartedSince(a.closeApps, benchStart);
    say((why.length ? 'FAIL ' : 'ok   ') + a.id.padEnd(18) + String((r.ms / 1000).toFixed(1) + ' s').padEnd(9) + (log.route || '').padEnd(22) + (why.length ? why.join('; ') : ''));
    await ask({ action: 'dismiss' }).catch(() => {});
    await sleep(1800);
  }

  // ---- results ----
  const ran = results.filter((x) => !x.skipped);
  const sorted = (xs) => xs.slice().sort((x, y) => x - y);
  const pct = (xs, p) => (xs.length ? sorted(xs)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : null);
  const mid = (xs) => { if (!xs.length) return null; const v = sorted(xs), h = Math.floor(v.length / 2); return v.length % 2 ? v[h] : +((v[h - 1] + v[h]) / 2).toFixed(1); };
  let commit = ''; try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (_) { commit = ''; }
  const run = {
    source: SOURCE, date: new Date().toISOString(), commit,
    machine: { cpu: (os.cpus()[0] || {}).model || '', cores: os.cpus().length, ram_gb: Math.round(os.totalmem() / 2 ** 30), os: os.type() + ' ' + os.release() },
    passed: ran.filter((x) => x.pass).length, ran: ran.length, skipped: results.length - ran.length,
    median_s: mid(ran.map((x) => x.done_s)), p90_s: pct(ran.map((x) => x.done_s), 0.9), median_first_s: mid(ran.filter((x) => x.first_s != null).map((x) => x.first_s)),
    results,
  };
  // A run of chosen asks (--only) is a look, not a record: the record file and the page are left as they are.
  const record = !ONLY;
  if (record) {
    const dir = path.join(__dirname, 'results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'dash-live-' + SOURCE + '.json'), JSON.stringify(run, null, 2) + '\n');
    require('./dash-live-report').write(dir, path.join(ROOT, 'docs', 'DASH-BENCH.md'));
  }
  say('');
  say(run.passed + ' of ' + run.ran + ' right' + (run.skipped ? ' (' + run.skipped + ' skipped)' : '') + '; median ' + run.median_s + ' s, 90% within ' + run.p90_s + ' s.' + (record ? ' Report: docs/DASH-BENCH.md' : ' (chosen asks only: nothing recorded)'));
  await finish(run.passed === run.ran ? 0 : 1);
})().catch(async (e) => { console.error('benchmark failed:', (e && e.message) || e); await finish(1); });
