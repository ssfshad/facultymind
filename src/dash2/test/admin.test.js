'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { detectElevated, buildRelaunchScript, restartElevated, encode } = require('../src/admin');

// A real elevated process is the only thing that can say "true", so on a normal run this must be false.
test('detects that this test run is not elevated (and does not throw)', async () => {
  const real = await detectElevated();
  assert.equal(typeof real, 'boolean');
  const sample = execFileSync('powershell.exe', ['-NoProfile', '-Command', '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'], { encoding: 'utf8' }).trim();
  assert.equal(real, /^true$/i.test(sample));        // agrees with an independent check
});

test('detection answers from the PowerShell output, and "unknown" is never elevated', async () => {
  assert.equal(await detectElevated((f, a, o, cb) => cb(null, 'True\r\n')), true);
  assert.equal(await detectElevated((f, a, o, cb) => cb(null, 'False\r\n')), false);
  assert.equal(await detectElevated((f, a, o, cb) => cb(new Error('boom'), '')), false);
  assert.equal(await detectElevated((f, a, o, cb) => cb(null, 'garbage')), false);
  assert.equal(await detectElevated(() => { throw new Error('no powershell'); }), false);
});

test('the restart script asks for elevation first and falls back to a normal start', () => {
  const s = buildRelaunchScript({ exe: 'C:\\Program Files\\DASH\\DASH.exe', args: [] });
  assert.match(s, /Start-Sleep -Seconds 2/);
  assert.match(s, /Start-Process -FilePath 'C:\\Program Files\\DASH\\DASH\.exe' -Verb RunAs -ErrorAction Stop/);
  assert.match(s, /catch \{ Start-Process -FilePath 'C:\\Program Files\\DASH\\DASH\.exe' \}/);   // declining UAC still restarts DASH
});

test('arguments with spaces and quotes survive, and the script is valid PowerShell', () => {
  const s = buildRelaunchScript({ exe: "C:\\Users\\O'Brien\\app\\electron.exe", args: ['C:\\Users\\Some One\\dash', '--flag'] });
  assert.match(s, /O''Brien/);                                              // a quote in a path is escaped, not a way out of the string
  assert.match(s, /-ArgumentList @\('"C:\\Users\\Some One\\dash"', '--flag'\)/);
  const script = Buffer.from(encode(s), 'base64').toString('utf16le');
  assert.equal(script, s);                                                  // encoding round-trips
  // Parse (never run) it with PowerShell's own parser.
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', '$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String("' + encode(s) + '")),[ref]$t,[ref]$e); if($e -and $e.Count){"ERR "+$e[0].Message}else{"OK"}'], { encoding: 'utf8' }).trim();
  assert.equal(out, 'OK');
});

test('a hostile path cannot break out of its quotes', () => {
  const evil = "x'; Remove-Item -Recurse C:\\ ; '";
  const s = buildRelaunchScript({ exe: evil, args: [] });
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', '$e=$null;$t=$null;$ast=[System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String("' + encode(s) + '")),[ref]$t,[ref]$e); $cmds=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.CommandAst]},$true) | % { $_.GetCommandName() }; ($cmds -join ",")'], { encoding: 'utf8' }).trim();
  assert.equal(out, 'Start-Sleep,Start-Process,Start-Process');            // only the three intended commands; no Remove-Item
});

test('restart starts one detached hidden script, then quits; it never runs UAC itself in tests', () => {
  let call = null, quit = 0;
  const child = { unref() { this.unrefd = true; } };
  const spawnFn = (file, argv, opts) => { call = { file, argv, opts }; return child; };
  restartElevated({ exe: 'C:\\x\\DASH.exe', args: [], spawnFn, quit: () => { quit++; }, delayMs: 5 });
  assert.equal(call.file, 'powershell.exe');
  assert.ok(call.argv.includes('-EncodedCommand') && call.argv.includes('-WindowStyle'));
  assert.equal(call.opts.detached, true); assert.equal(child.unrefd, true);
  return new Promise((r) => setTimeout(() => { assert.equal(quit, 1); r(); }, 60));
});
