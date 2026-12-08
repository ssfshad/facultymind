// The local model: what this PC can run, which model to suggest, and the
// Ollama steps (find it, install it, download a model with progress, keep it warm).
// DASH talks to Ollama over its OpenAI-compatible endpoint, so nothing here is an SDK.
//
// Pure Node, no Electron. The model table is the one place to change tags;
// sizes are what ollama.com/library/<model>/tags lists (checked 2026-11-24).
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const HOST = 'http://127.0.0.1:11434';
const OLLAMA_SETUP_URL = 'https://ollama.com/download/OllamaSetup.exe';
const OLLAMA_SETUP_GB = 1.9; // OllamaSetup.exe is ~1.86 GB (it carries the GPU libraries)

// Vision models, because guide / pointing / hands send screenshots. Smallest first.
// minRam: GB of RAM for a CPU run; minVram: GB of NVIDIA VRAM for a fast run.
const MODELS = [
  { tag: 'qwen3-vl:2b-instruct', label: 'Qwen3-VL 2B', gb: 1.9, minRam: 8, minVram: 3, blurb: 'Small and quick. Fine for simple asks and short answers.' },
  { tag: 'qwen3-vl:4b-instruct', label: 'Qwen3-VL 4B', gb: 3.3, minRam: 12, minVram: 5, blurb: 'A good balance of speed and sense on most PCs.' },
  { tag: 'qwen3-vl:8b-instruct', label: 'Qwen3-VL 8B', gb: 6.2, minRam: 24, minVram: 8, blurb: 'The smartest of the three, best with a graphics card.' },
];

function run(cmd, args, timeout = 6000) {
  return new Promise((resolve) => {
    try { execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout || ''))); }
    catch (_) { resolve(''); }
  });
}

// What this PC has. gpu: the best NVIDIA card (name + VRAM in GB), or null.
async function detectHardware() {
  const ramGb = os.totalmem() / 2 ** 30;
  const cpus = os.cpus() || [];
  let gpu = null;
  const smi = ['nvidia-smi', path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe'), path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe')];
  for (const exe of smi) {
    const out = await run(exe, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
    const best = out.split(/\r?\n/).map((l) => l.split(',').map((s) => s.trim())).filter((p) => p.length >= 2 && Number(p[1]) > 0).sort((a, b) => Number(b[1]) - Number(a[1]))[0];
    if (best) { gpu = { name: best[0], vramGb: Math.round((Number(best[1]) / 1024) * 10) / 10 }; break; }
  }
  // Any other adapter, only to name it (Ollama's fast path here is NVIDIA).
  let adapters = [];
  const names = await run('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name -join "|"'], 8000);
  adapters = names.trim().split('|').map((s) => s.trim()).filter(Boolean);
  let freeDiskGb = null;
  try { const s = fs.statfsSync(os.homedir()); freeDiskGb = Math.round((s.bavail * s.bsize) / 2 ** 30 * 10) / 10; } catch (_) { /* unknown */ }
  return { ramGb: Math.round(ramGb * 10) / 10, cpu: (cpus[0] && cpus[0].model || '').trim(), cores: cpus.length, gpu, adapters, freeDiskGb };
}

// Which model to suggest for a PC. Returns { ok, model, why, needsGb } or { ok:false, why }.
// installed: the Ollama install is already there, so its ~1.9 GB is not asked again.
function recommend(hw, { installed = false, have = [] } = {}) {
  const vram = hw && hw.gpu ? hw.gpu.vramGb : 0;
  const ram = (hw && hw.ramGb) || 0;
  let pick = null;
  for (const m of MODELS) if ((vram >= m.minVram && vram > 0) || ram >= m.minRam) pick = m;
  // On a CPU only, the biggest model is slow enough to hurt: cap at 4B.
  if (pick && vram < pick.minVram && pick.tag.endsWith(':8b-instruct')) pick = MODELS[1];
  if (!pick) return { ok: false, why: 'This PC has ' + ram + ' GB of memory and no supported graphics card, which is too little for a local model that answers quickly. A free Gemini key is the better choice.' };
  const already = have.includes(pick.tag);
  const needsGb = already ? 0 : pick.gb + (installed ? 0 : OLLAMA_SETUP_GB);
  if (hw && hw.freeDiskGb != null && hw.freeDiskGb < needsGb + 2) return { ok: false, why: 'This needs about ' + needsGb.toFixed(1) + ' GB of free disk and this PC has ' + hw.freeDiskGb + ' GB. Free some space, or use a free Gemini key.', model: pick, needsGb };
  const where = vram >= pick.minVram && vram > 0 ? 'your ' + hw.gpu.name + ' (' + vram + ' GB)' : ram + ' GB of memory';
  return { ok: true, model: pick, needsGb, already, why: pick.label + ' fits ' + where + '. ' + pick.blurb };
}

// ---- Ollama ----
function ollamaExe() {
  const local = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : '';
  const pf = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe');
  return [local, pf].find((p) => p && fs.existsSync(p)) || null;
}
async function getJson(url, ms = 2500) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) return null; return await r.json(); } catch (_) { return null; } finally { clearTimeout(t); }
}
// { running, installed, models:[tags] }
async function state() {
  const tags = await getJson(HOST + '/api/tags');
  return { running: !!tags, installed: !!ollamaExe() || !!tags, models: tags && Array.isArray(tags.models) ? tags.models.map((m) => m.name) : [] };
}
// DASH-W6 (Shad, 2026-12-08): an `ollama serve` this app started is stopped when it quits, by
// that PID only (never by image name). An Ollama that was already running is left alone.
const deps = { spawn, kill: killTree };
let startedPid = null;
function killTree(pid) {
  if (process.platform === 'win32') {
    // /T takes the model runners that serve started with it; /PID names only this one process tree.
    require('child_process').spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000, stdio: 'ignore' });
  } else { try { process.kill(pid); } catch (_) { /* already gone */ } }
}
async function start() {
  if ((await state()).running) return true;
  const exe = ollamaExe();
  if (!exe) return false;
  try {
    const child = deps.spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
    if (child && child.pid) startedPid = child.pid;
    if (child && child.unref) child.unref();
  } catch (_) { return false; }
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 500)); if ((await state()).running) return true; }
  return false;
}
// Windows' Authenticode check of a file: { ok, status, subject, why }. ok only for a Valid
// signature whose signer subject names Ollama.
function readSignature(file) {
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:FM_SIG_FILE; [string]$s.Status + "|" + [string]$s.SignerCertificate.Subject';
  return new Promise((resolve) => {
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 30000, windowsHide: true, env: { ...process.env, FM_SIG_FILE: file } },
        (err, stdout) => resolve(err ? '' : String(stdout || '')));
    } catch (_) { resolve(''); }
  });
}
function judgeSignature(out) {
  const line = String(out || '').trim().split(/\r?\n/).pop() || '';
  const i = line.indexOf('|');
  const status = (i >= 0 ? line.slice(0, i) : line).trim();
  const subject = i >= 0 ? line.slice(i + 1).trim() : '';
  if (status !== 'Valid') return { ok: false, status, subject, why: status ? 'signature ' + status : 'no signature check' };
  if (!/ollama/i.test(subject)) return { ok: false, status, subject, why: 'signed by someone else' };
  return { ok: true, status, subject, why: '' };
}
async function verifyInstaller(file) { return judgeSignature(await deps.readSignature(file)); }
deps.readSignature = readSignature;
deps.verify = verifyInstaller;

// DASH-W6 B5: is a model on disk, without starting Ollama? Its manifest under the models folder
// (OLLAMA_MODELS, else ~/.ollama/models): manifests/registry.ollama.ai/<library|ns>/<name>/<tag>.
function pulledOnDisk(tag) {
  const t = String(tag || '').trim();
  if (!t) return false;
  const [nameRaw, tagPart] = t.includes(':') ? [t.slice(0, t.lastIndexOf(':')), t.slice(t.lastIndexOf(':') + 1)] : [t, 'latest'];
  const parts = nameRaw.split('/');
  const ns = parts.length > 1 ? parts[parts.length - 2] : 'library';
  const name = parts[parts.length - 1];
  const root = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  try { return fs.statSync(path.join(root, 'manifests', 'registry.ollama.ai', ns, name, tagPart)).isFile(); } catch (_) { return false; }
}
// The models Ollama holds in memory now (/api/ps), [] when it is not running.
async function loaded() {
  const ps = await getJson(HOST + '/api/ps');
  return ps && Array.isArray(ps.models) ? ps.models.map((m) => m.name || m.model).filter(Boolean) : [];
}

// Run once at quit. Returns the PID that was stopped, or null when this app started none.
function stopStarted() {
  const pid = startedPid;
  startedPid = null;
  if (!pid) return null;
  try { deps.kill(pid); } catch (_) { /* already gone */ }
  return pid;
}
// Download the installer with progress, then run it quietly. onProgress({stage, done, total}).
async function install(dir, onProgress = () => {}, signal) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'OllamaSetup.exe');
  const res = await fetch(OLLAMA_SETUP_URL, { signal });
  if (!res.ok || !res.body) throw new Error('Could not download Ollama (' + res.status + ').');
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  const out = fs.createWriteStream(file);
  for await (const chunk of res.body) {
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    done += chunk.length; onProgress({ stage: 'runtime', done, total });
  }
  await new Promise((r) => out.end(r));
  // DASH-W6 B5b: the installer runs silently, so it runs only when Windows says it is signed by Ollama.
  const sig = await deps.verify(file);
  if (!sig.ok) {
    try { fs.unlinkSync(file); } catch (_) { /* leave it */ }
    throw new Error('The downloaded Ollama installer is not signed by Ollama (' + sig.why + '), so it was not run. Install Ollama yourself from ollama.com.');
  }
  onProgress({ stage: 'installing', done, total });
  await new Promise((resolve, reject) => {
    const p = deps.spawn(file, ['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES'], { windowsHide: true, stdio: 'ignore' });
    p.on('error', reject); p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('The Ollama installer stopped (code ' + c + ').'))));
  });
  try { fs.unlinkSync(file); } catch (_) { /* leave it */ }
  if (!(await start())) throw new Error('Ollama installed but did not start. Restart DASH and try again.');
}
// Download a model: Ollama streams one JSON line at a time with completed/total.
async function pull(tag, onProgress = () => {}, signal) {
  const res = await fetch(HOST + '/api/pull', { method: 'POST', body: JSON.stringify({ model: tag, stream: true }), headers: { 'content-type': 'application/json' }, signal });
  if (!res.ok || !res.body) throw new Error('Ollama would not download ' + tag + ' (' + res.status + ').');
  let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch (_) { continue; }
      if (j.error) throw new Error(j.error);
      onProgress({ stage: 'model', status: j.status, done: j.completed || 0, total: j.total || 0 });
    }
  }
}
// Load the model into memory and keep it there, so the first real ask is not a cold start.
async function warm(tag, keepAlive = '30m') {
  // Never a second load of a model that is already in memory (FacultyMind's own pre-warm).
  try { if ((await loaded()).includes(tag)) return true; } catch (_) { /* warm anyway */ }
  try { await fetch(HOST + '/api/generate', { method: 'POST', body: JSON.stringify({ model: tag, keep_alive: keepAlive }), headers: { 'content-type': 'application/json' } }); return true; } catch (_) { return false; }
}

module.exports = { MODELS, HOST, OLLAMA_SETUP_GB, detectHardware, recommend, state, start, stopStarted, install, verifyInstaller, judgeSignature, pulledOnDisk, loaded, pull, warm, ollamaExe, BASE_URL: HOST + '/v1',
  _test: { deps, startedPid: () => startedPid } };
