'use strict';
// DASH-EXPLORER (live 2026-12-25): "open file explorer" said "On it." and nothing showed. explorer.exe's main
// window was a hidden helper (ThumbnailDeviceHelperWnd), so that was "brought to the front" and counted as done.
// The lookup functions are taken out of hands.ps1 with the PowerShell parser and run on made-up windows;
// hands.ps1 itself is not started and no real window is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const HANDS = path.join(__dirname, '..', 'companion', 'src', 'reflex', 'hands.ps1');
const NAMES = ['Is-ExplorerName', 'Pick-FolderWindow', 'Pick-AppProcess'];

function runPs(body) {
  const script = `$ErrorActionPreference='Stop'
$ast=[System.Management.Automation.Language.Parser]::ParseFile('${HANDS.replace(/'/g, "''")}',[ref]$null,[ref]$null)
$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst]},$false) | Where-Object { @(${NAMES.map((n) => `'${n}'`).join(',')}) -contains $_.Name } | ForEach-Object { . ([scriptblock]::Create($_.Extent.Text)) }
$procs=@(
  [pscustomobject]@{Id=900001;ProcessName='explorer';MainWindowHandle=666;MainWindowTitle=''},
  [pscustomobject]@{Id=900002;ProcessName='brave';MainWindowHandle=20;MainWindowTitle='New Tab - Brave'},
  [pscustomobject]@{Id=900003;ProcessName='notepad';MainWindowHandle=30;MainWindowTitle=''},
  [pscustomobject]@{Id=900004;ProcessName='notepad';MainWindowHandle=31;MainWindowTitle='Untitled - Notepad'})
$folders=@(@{name='facultymind';hwnd=10},@{name='Downloads';hwnd=11})
${body}`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
}

test('DASH-EXPLORER: "File Explorer" is a real folder window, never explorer.exe\'s hidden one', { skip: process.platform !== 'win32' }, () => {
  const r = runPs(`@{
    explorer=(Pick-FolderWindow 'fileexplorer' $folders).hwnd
    byFolder=(Pick-FolderWindow 'downloads' $folders).hwnd
    noFolderOpen=($null -eq (Pick-FolderWindow 'fileexplorer' @()))
    appIsNotAFolder=($null -eq (Pick-FolderWindow 'brave' $folders))
    hiddenHelper=($null -eq (Pick-AppProcess 'fileexplorer' $procs))
    brave=(Pick-AppProcess 'brave' $procs).MainWindowHandle
    notepad=(Pick-AppProcess 'notepad' $procs).MainWindowHandle
  } | ConvertTo-Json -Compress`);
  assert.deepEqual(r, { explorer: 10, byFolder: 11, noFolderOpen: true, appIsNotAFolder: true, hiddenHelper: true, brave: 20, notepad: 31 });
});

test('DASH-EXPLORER: both the "bring up" and the "close / minimize" lookups go through it', () => {
  const ps = fs.readFileSync(HANDS, 'utf8').replace(/\r\n/g, '\n');
  const op = (from, to) => ps.slice(ps.indexOf(`    '${from}' {`), ps.indexOf(`    '${to}' {`));
  for (const body of [op('win.state', 'win.activate'), op('win.activate', 'mouse.click')]) {
    assert.match(body, /Pick-FolderWindow \$\w+ \(Get-FolderWindows\)/);
    assert.match(body, /Pick-AppProcess \$want \(Get-Process\)/);
  }
  // Nothing found for "File Explorer" is said as not found, so the caller opens one.
  assert.match(op('win.activate', 'mouse.click'), /if \(\$req\.folderOnly -or \(Is-ExplorerName \$explorerKey\)\) \{ return @\{ ok=\$false; found=\$false \} \}/);
});

test('DASH-GHOST: a closed folder window that Windows 11 keeps hidden is not an open one', () => {
  // live 2026-12-26: "open file explorer" said "brought to the front" three times and nothing was on the screen.
  const ps = fs.readFileSync(HANDS, 'utf8').replace(/\r\n/g, '\n');
  const fn = ps.slice(ps.indexOf('function Get-FolderWindows'), ps.indexOf('function Pick-FolderWindow'));
  assert.match(fn, /\[DashHands\]::Shown\(\$hw\)/);
  assert.match(ps, /public static bool Shown\(IntPtr h\)[^\n]*IsWindowVisible\(h\)/);
  assert.equal(ps, fs.readFileSync(path.join(__dirname, '../../../resources/win/hands.ps1'), 'utf8').replace(/\r\n/g, '\n'));
});
