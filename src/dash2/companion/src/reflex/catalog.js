// The list of apps FastRoute may choose from. Built once at startup from the Start
// menu (Get-StartApps through the hot probe, so Store apps like Notepad are in
// it too). An app that is not in this list cannot be opened by voice: the
// model can only pick what it is shown.
const MAX_APPS = 200;

// Spoken names people actually use. Matched against the Start menu name.
const ALIASES = [
  [/^notepad$/i, 'notepad, note pad, notes, the notes app, a text editor'],
  [/^(google )?chrome$/i, 'chrome, google chrome, the browser'],
  [/^microsoft edge$/i, 'edge, microsoft edge, the browser'],
  [/^(mozilla )?firefox$/i, 'firefox'],
  [/^arc$/i, 'arc, the arc browser'],
  [/^visual studio code$/i, 'vs code, visual studio code, code editor'],
  [/^file explorer$/i, 'files, file explorer, my files, explorer, file manager, windows explorer, the files app'],
  [/^settings$/i, 'settings, windows settings'],
  [/^calculator$/i, 'calculator'],
  [/^camera$/i, 'camera, take a photo, photo booth'],
  [/^spotify$/i, 'spotify, music'],
  [/^excel$/i, 'excel, spreadsheet'],
  [/^word$/i, 'word, microsoft word, a document'],
  [/^powerpoint$/i, 'powerpoint, slides'],
  [/^onenote/i, 'onenote, notebook'],
  [/^outlook/i, 'outlook, email, mail'],
  [/^(windows )?terminal$/i, 'terminal, command line, powershell'],
  [/^discord$/i, 'discord'],
  [/^slack$/i, 'slack'],
  [/^obs studio/i, 'obs, recording'],
  [/^snipping tool$/i, 'snipping tool, snip'],
  [/^paint$/i, 'paint'],
  [/^clock$/i, 'clock, timer, alarm'],
  [/^sticky notes$/i, 'sticky notes, stickies'],
  [/^task manager$/i, 'task manager'],
  [/^brave$/i, 'brave, brave browser'],
  [/^opera( gx)?$/i, 'opera, opera browser'],
  [/^vivaldi$/i, 'vivaldi, vivaldi browser'],
  [/^(microsoft )?teams/i, 'teams, microsoft teams, meetings'],
  [/^zoom( workplace)?$/i, 'zoom, video call'],
  [/^whatsapp$/i, 'whatsapp, messages'],
  [/^telegram/i, 'telegram'],
  [/^signal$/i, 'signal'],
  [/^notion$/i, 'notion'],
  [/^vlc/i, 'vlc, video player, media player'],
  [/^steam$/i, 'steam, games'],
  [/^(windows )?media player/i, 'media player, music player'],
  [/^photos$/i, 'photos, pictures, my photos'],
  [/^(windows )?security$/i, 'windows security, antivirus'],
  [/^(microsoft )?store$/i, 'store, microsoft store, app store'],
  [/^control panel$/i, 'control panel'],
  [/^command prompt$/i, 'command prompt, cmd'],
  [/^powershell/i, 'powershell'],
  [/^wordpad$/i, 'wordpad'],
  [/^notepad\+\+$/i, 'notepad plus plus'],
  [/^dash$/i, 'dash, the dash app, my dashboard']
];

const JUNK = /uninstall|readme|release notes|documentation|\bhelp\b|license|website|\.url$|\bmanual\b|repair|\bsetup\b|installer|updater|crash|diagnos|telemetry|sample|debugg|\(x86\)|command prompt for|developer (command|powershell)|odbc|iscsi|component services|registry|recovery drive|steps recorder|character map|windows fax|wordpad|math input|print management|resource monitor|system (configuration|information)|event viewer|performance monitor|memory diagnostic|services$|local security|disk cleanup|defragment/i;

function keyFor(name, used) {
  let k = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'app';
  let base = k; let n = 2;
  while (used.has(k) || k === 'none') k = base + '_' + (n++);
  used.add(k);
  return k;
}

function buildCatalog(startApps, opts = {}) {
  const used = new Set();
  const seen = new Set();
  const apps = [];
  // DASH: "open my PC" means the This PC view (drives and folders), which no Start-menu app is named for.
  apps.push({ key: keyFor('This PC', used), name: 'This PC', appId: 'shell:MyComputerFolder', describe: 'This PC (this pc, my pc, my computer, computer, drives)' }); seen.add('this pc');
  const ranked = (startApps || []).filter((a) => a && a.name && a.appId && !JUNK.test(a.name));
  // Aliased apps first so the cap never drops the ones people say out loud.
  ranked.sort((a, b) => Number(hasAlias(b.name)) - Number(hasAlias(a.name)));
  for (const a of ranked) {
    const lower = a.name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const alias = ALIASES.find(([re]) => re.test(a.name));
    apps.push({ key: keyFor(a.name, used), name: a.name, appId: a.appId, describe: alias ? a.name + ' (' + alias[1] + ')' : a.name });
    if (apps.length >= MAX_APPS) break;
  }
  return applyDefaultBrowser(apps, opts.defaultBrowser);
}

// "open the browser" / "open my browser" mean the browser Windows has as the default, not whichever one the
// alias list names first. defaultBrowser: 'brave' | 'chrome' | 'edge' | 'firefox' | ...  (null = keep alias order).
function applyDefaultBrowser(apps, word) {
  if (!word) return apps;
  const words = (name) => String(name || '').toLowerCase().split(/[^a-z0-9]+/);
  const target = apps.find((a) => words(a.name).includes(word));
  if (!target) return apps;
  const split = (a) => { const m = /^(.*?)[ ]*[(](.*)[)][ ]*$/.exec(a.describe || ''); return m ? m[2].split(',').map((x) => x.trim()).filter(Boolean) : [String(a.name).toLowerCase()]; };
  for (const a of apps) {
    const list = split(a).filter((x) => x !== 'the browser' && x !== 'my browser');
    if (a === target) list.push('the browser', 'my browser');
    a.describe = list.length > 1 || a === target ? a.name + ' (' + list.join(', ') + ')' : a.name;
  }
  return apps;
}

// The default browser from Windows' own setting: 'brave', 'chrome', ... or null when it cannot be told.
function detectDefaultBrowser(execFileFn = require('child_process').execFile) {
  return new Promise((resolve) => {
    try {
      execFileFn('reg.exe', ['query', 'HKCU/Software/Microsoft/Windows/Shell/Associations/UrlAssociations/https/UserChoice'.split('/').join(String.fromCharCode(92)), '/v', 'ProgId'], { windowsHide: true, timeout: 4000, encoding: 'utf8' }, (err, out) => {
        const id = (/ProgId +REG_SZ +([^ ]+)/.exec(String(out || '').split(String.fromCharCode(13)).join(' ').split(String.fromCharCode(10)).join(' ')) || [])[1] || '';
        const hit = ['brave', 'chrome', 'firefox', 'opera', 'vivaldi'].find((w) => id.toLowerCase().includes(w)) || (/msedge|edge/i.test(id) ? 'edge' : null);
        resolve(err ? null : hit);
      });
    } catch (_) { resolve(null); }
  });
}

function hasAlias(name) { return ALIASES.some(([re]) => re.test(name)); }

// DEMO-BROWSER (live 2026-12-11: "open brave" opened nothing): the Start-menu scan was the only source of apps, so a
// browser it missed, or a scan that failed, left nothing to open. Browsers registered in Windows' App Paths, File
// Explorer and Notepad are added as "exe:<path>" entries (started directly by the executor). A Start-menu entry of
// the same name wins, so nothing changes on a PC where the scan is complete.
function fallbackApps({ browserExe, env = process.env } = {}) {
  const exeOf = browserExe || require('./executor').browserExe;
  const out = [];
  for (const [name, word] of [['Brave', 'brave'], ['Google Chrome', 'chrome'], ['Microsoft Edge', 'edge'], ['Firefox', 'firefox'], ['Opera', 'opera']]) {
    let exe = null;
    try { exe = exeOf(word); } catch (_) { exe = null; }
    if (exe) out.push({ name, appId: 'exe:' + exe });
  }
  const win = env.SystemRoot || env.windir || 'C:\\Windows';
  out.push({ name: 'File Explorer', appId: 'exe:' + win + '\\explorer.exe' });
  out.push({ name: 'Notepad', appId: 'exe:' + win + '\\notepad.exe' });
  return out;
}

async function loadCatalog(probe, log, opts = {}) {
  const extra = typeof opts.fallbackApps === 'function' ? opts.fallbackApps : fallbackApps;
  let fallback = [];
  try { fallback = extra() || []; } catch (_) { fallback = []; }
  const defaultBrowser = await detectDefaultBrowser().catch(() => null);
  try {
    const r = await probe.request('apps.list', {}, 8000);
    const apps = buildCatalog(((r && r.apps) || []).concat(fallback), { defaultBrowser });
    if (log) log('[reflex] catalog: ' + apps.length + ' apps (' + ((r && r.apps) || []).length + ' in Start, ' + fallback.length + ' built in)');
    return apps;
  } catch (e) {
    if (log) log('[reflex] catalog failed: ' + e.message + ' (keeping the ' + fallback.length + ' built-in apps)');
    return buildCatalog(fallback, { defaultBrowser });
  }
}

module.exports = { buildCatalog, loadCatalog, fallbackApps, detectDefaultBrowser, applyDefaultBrowser, MAX_APPS };
