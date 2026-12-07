'use strict';
// Running DASH as administrator, on request. Windows stops a normal program from sending clicks or keys to
// one that runs as administrator (Task Manager, some installers), so DASH cannot control those unless it
// is elevated too. That is a permission only the user can give: Windows shows its own UAC prompt and the
// user answers it. DASH never answers it, and nothing here tries to.
//
// Restarting is done by a small detached PowerShell script that outlives DASH:
//   wait for DASH to be gone -> start DASH with the "RunAs" verb (UAC prompt)
//   -> if the user says no (or it fails), start DASH normally instead.
// So declining the prompt never leaves the user without DASH.
const { execFile, spawn } = require('child_process');

const CHECK = '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)';

// -> Promise<boolean>. Never rejects: unknown means "not elevated".
function detectElevated(run = execFile) {
  return new Promise((resolve) => {
    try {
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', CHECK], { windowsHide: true, timeout: 8000 }, (err, stdout) => resolve(!err && /^\s*true\s*$/i.test(String(stdout || ''))));
    } catch (_) { resolve(false); }
  });
}

const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
// One argument as Start-Process will pass it on: quoted when it has spaces.
const arg = (a) => (/[\s"]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : String(a));

// The script text (not run here) that restarts `exe args` elevated, falling back to a normal start.
function buildRelaunchScript({ exe, args = [], waitSeconds = 2 }) {
  const list = args.map((a) => q(arg(a))).join(', ');
  const withArgs = args.length ? ' -ArgumentList @(' + list + ')' : '';
  return [
    'Start-Sleep -Seconds ' + Math.max(1, Math.min(10, Number(waitSeconds) || 2)),
    'try { Start-Process -FilePath ' + q(exe) + withArgs + ' -Verb RunAs -ErrorAction Stop }',
    'catch { Start-Process -FilePath ' + q(exe) + withArgs + ' }',
  ].join('\n');
}

// PowerShell takes a script as base64 of UTF-16LE: nothing for a shell to mis-quote.
const encode = (script) => Buffer.from(script, 'utf16le').toString('base64');

// Starts the detached script. `quit` is called afterwards (a moment later, so the script is certainly running).
function restartElevated({ exe, args = [], quit, spawnFn = spawn, delayMs = 600 }) {
  const child = spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encode(buildRelaunchScript({ exe, args }))], { detached: true, stdio: 'ignore', windowsHide: true });
  if (child && child.unref) child.unref();
  if (typeof quit === 'function') setTimeout(quit, delayMs);
  return true;
}

module.exports = { detectElevated, buildRelaunchScript, restartElevated, encode, CHECK };
