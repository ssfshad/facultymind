'use strict';
// Direct controls for the PC itself: the volume, the media keys, the screen brightness, dark or light mode, a Settings
// page, lock / sleep / sign out / restart / shut down, a screenshot, and system facts (battery, disks, memory, ...).
// Asked for any of these, Hands used to drive the Settings app from screenshots, or could not do it at all.
//
// The rule of hands/system.js holds here too: an action is PLANNED once (plan()), the plan is what the approval card
// shows (preview()), and that same plan is what runs. Only the power actions that end the session, or the work in it,
// ask first. Reports are short plain words for the model. A change that can be reversed exactly leaves an undo note
// (tools.note); one that cannot is noted too, so "undo that" says honestly what it could not undo.
//
// PowerShell follows the rule beside FILE_SEARCH_SCRIPT in hands/actions.js: every script is a CONSTANT (all exported
// below) and every value (a level, a mode) rides in an environment variable read back as $env:NAME, never joined into
// script or command text. Each script prints one line of JSON, anything outside ASCII written as \uXXXX so the console
// code page cannot garble it. Windows PowerShell 5.1: no &&, no ternary, no ?.
//
// Everything that touches the machine is injected, so the module runs in tests with fakes. Nothing imports Electron.
//   runPs(script, { env, timeoutMs }) -> { code, out }  powershell.exe -NoProfile -NonInteractive -Command <constant>;
//                                                       env holds only DASH_* values, laid over the host's environment
//   run(file, args, { timeoutMs }) -> { code, out }     execFile, never a shell
//   sendKeys(vks) -> { ok } · openUri(uri) · capture() -> PNG Buffer | null · picturesDir() -> absolute path
//   tools: createSystem(...).tools (denyReason, exists, isDirPath, canTrash, trashAside, note, nameOf)
const nodePath = require('path');
const nodeFs = require('fs');
const { createHash } = require('crypto');

const PS_MS = 15000;           // a CIM read or a registry write
const PS_COMPILE_MS = 25000;   // a script that compiles a little C# first (Add-Type takes a second or two)
const INFO_ALL_MS = 30000;
const SLEEP_MS = 60000;
const RUN_MS = 10000;
const POWER_DELAY_S = 30;
// What Windows shows while a restart or shut down counts down. No quotes in it: it travels as one argument.
const RESTART_MESSAGE = 'DASH will restart this PC in 30 seconds. To stop it, say: cancel the restart.';
const SHUTDOWN_MESSAGE = 'DASH will shut down this PC in 30 seconds. To stop it, say: cancel the shut down.';
const NO_SHUTDOWN_IN_PROGRESS = 1116;      // shutdown /a with nothing scheduled
const SHUTDOWN_ALREADY_SCHEDULED = 1190;   // shutdown /r or /s while one is counting down
const SHUTDOWN_USERS_SIGNED_IN = 1191;     // other people are signed in to this PC
const NO_AUDIO_DEVICE = '80070490';        // E_NOTFOUND: no default sound output
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// ------------------------------------------------------------------------------------------- the scripts
const PS_HEAD = "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'";
const PS_FAIL = "$e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; $o = @{ ok = $false; error = [string]$e.Message; code = ('{0:x8}' -f $e.HResult) }";
const PS_EMIT = "$j = ConvertTo-Json -InputObject $o -Compress -Depth 6\n[regex]::Replace($j, '[^\\x00-\\x7f]', { param($m) '\\u{0:x4}' -f [int][char]$m.Value })";

// Windows Core Audio: the default output's endpoint volume (the same scalar and mute flag as the volume flyout).
// Methods are declared in vtable order; HRESULT failures come back as exceptions. No single quotes in here: it sits
// inside a single-quoted PowerShell string.
const AUDIO_CS = [
  'using System;',
  'using System.Runtime.InteropServices;',
  'namespace DashControls {',
  '  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IAudioEndpointVolume {',
  '    void RegisterControlChangeNotify(IntPtr notify);',
  '    void UnregisterControlChangeNotify(IntPtr notify);',
  '    void GetChannelCount(out uint count);',
  '    void SetMasterVolumeLevel(float db, IntPtr context);',
  '    void SetMasterVolumeLevelScalar(float level, IntPtr context);',
  '    void GetMasterVolumeLevel(out float db);',
  '    void GetMasterVolumeLevelScalar(out float level);',
  '    void SetChannelVolumeLevel(uint channel, float db, IntPtr context);',
  '    void SetChannelVolumeLevelScalar(uint channel, float level, IntPtr context);',
  '    void GetChannelVolumeLevel(uint channel, out float db);',
  '    void GetChannelVolumeLevelScalar(uint channel, out float level);',
  '    void SetMute(int mute, IntPtr context);',
  '    void GetMute(out int mute);',
  '  }',
  '  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IMMDevice {',
  '    void Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);',
  '  }',
  '  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IMMDeviceEnumerator {',
  '    void EnumAudioEndpoints(int flow, int mask, out IntPtr devices);',
  '    void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);',
  '  }',
  '  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }',
  '  public static class Audio {',
  '    static IAudioEndpointVolume Endpoint() {',
  '      IMMDeviceEnumerator devices = (IMMDeviceEnumerator)(new MMDeviceEnumerator());',
  '      IMMDevice device; devices.GetDefaultAudioEndpoint(0, 1, out device);',
  '      Guid iid = typeof(IAudioEndpointVolume).GUID; object endpoint;',
  '      device.Activate(ref iid, 23, IntPtr.Zero, out endpoint);',
  '      return (IAudioEndpointVolume)endpoint;',
  '    }',
  '    public static int GetLevel() { float v; Endpoint().GetMasterVolumeLevelScalar(out v); return (int)Math.Round(v * 100); }',
  '    public static void SetLevel(int level) { Endpoint().SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, level)) / 100f, IntPtr.Zero); }',
  '    public static bool GetMute() { int m; Endpoint().GetMute(out m); return m != 0; }',
  '    public static void SetMute(bool mute) { Endpoint().SetMute(mute ? 1 : 0, IntPtr.Zero); }',
  '  }',
  '}',
].join('\n');

// DASH_VOL_SET (0..100) or DASH_VOL_CHANGE (-100..100), DASH_VOL_MUTE (1, 0 or empty). DASH_VOL_IF_LEVEL and
// DASH_VOL_IF_MUTED (undo only): change nothing unless the volume is still what DASH left. Prints the state before and
// after, read back from Windows.
const VOLUME_SCRIPT = [
  PS_HEAD,
  'try {',
  "  Add-Type -TypeDefinition '" + AUDIO_CS + "'",
  '  $was = [DashControls.Audio]::GetLevel(); $wasMuted = [DashControls.Audio]::GetMute(); $held = $false',
  String.raw`  if ($env:DASH_VOL_IF_LEVEL -match '^\d{1,3}$' -and [int]$env:DASH_VOL_IF_LEVEL -ne $was) { $held = $true }`,
  String.raw`  if ($env:DASH_VOL_IF_MUTED -match '^[01]$' -and (([int]$env:DASH_VOL_IF_MUTED) -eq 1) -ne $wasMuted) { $held = $true }`,
  '  if (-not $held) {',
  String.raw`    if ($env:DASH_VOL_SET -match '^\d{1,3}$') { [DashControls.Audio]::SetLevel([int]$env:DASH_VOL_SET) } elseif ($env:DASH_VOL_CHANGE -match '^-?\d{1,3}$') { [DashControls.Audio]::SetLevel($was + [int]$env:DASH_VOL_CHANGE) }`,
  "    if ($env:DASH_VOL_MUTE -eq '1') { [DashControls.Audio]::SetMute($true) } elseif ($env:DASH_VOL_MUTE -eq '0') { [DashControls.Audio]::SetMute($false) }",
  '  }',
  '  $o = @{ ok = $true; held = $held; was = $was; wasMuted = $wasMuted; level = [DashControls.Audio]::GetLevel(); muted = [DashControls.Audio]::GetMute() }',
  '} catch { ' + PS_FAIL + ' }',
  PS_EMIT,
].join('\n');

// Laptop panels, through WMI. DASH_BRI_SET (0..100) or DASH_BRI_CHANGE (-100..100); DASH_BRI_IF (undo only). A screen
// Windows cannot dim (an external monitor) has no WmiMonitorBrightness: { ok: false, unsupported: true }.
const BRIGHTNESS_SCRIPT = [
  PS_HEAD,
  'function Read-DashBrightness { $m = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness); if ($m.Count -eq 0) { return -1 }; return [int]$m[0].CurrentBrightness }',
  'try {',
  '  $was = -1',
  '  try { $was = Read-DashBrightness } catch { $was = -1 }',
  '  if ($was -lt 0) { $o = @{ ok = $false; unsupported = $true } } else {',
  String.raw`    $held = ($env:DASH_BRI_IF -match '^\d{1,3}$' -and [int]$env:DASH_BRI_IF -ne $was)`,
  '    $go = $false; $target = $was',
  '    if (-not $held) {',
  String.raw`      if ($env:DASH_BRI_SET -match '^\d{1,3}$') { $target = [int]$env:DASH_BRI_SET; $go = $true } elseif ($env:DASH_BRI_CHANGE -match '^-?\d{1,3}$') { $target = $was + [int]$env:DASH_BRI_CHANGE; $go = $true }`,
  '    }',
  '    $target = [math]::Max(0, [math]::Min(100, $target)); $now = $was',
  '    if ($go -and $target -ne $was) {',
  '      foreach ($x in @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods)) { Invoke-CimMethod -InputObject $x -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$target } | Out-Null }',
  '      for ($i = 0; $i -lt 8; $i++) { Start-Sleep -Milliseconds 125; $now = Read-DashBrightness; if ($now -eq $target) { break } }',
  '    }',
  '    $o = @{ ok = $true; held = $held; was = $was; target = $target; level = $now }',
  '  }',
  '} catch { ' + PS_FAIL + ' }',
  PS_EMIT,
].join('\n');

// Dark or light: the two Personalize values (0 = dark, 1 = light; missing counts as light, as Windows does).
// DASH_THEME_APPS / DASH_THEME_SYSTEM (0, 1 or empty); DASH_THEME_IF_APPS / DASH_THEME_IF_SYSTEM (undo only). After a
// write, the same "ImmersiveColorSet" broadcast the Settings app sends, so open windows repaint.
const THEME_SCRIPT = [
  PS_HEAD,
  String.raw`$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'`,
  'function Read-DashTheme($name) { $v = $null; try { $v = Get-ItemPropertyValue -LiteralPath $key -Name $name } catch { $v = $null }; if ($null -eq $v) { return 1 }; return [int]$v }',
  'try {',
  "  $before = @{ apps = (Read-DashTheme 'AppsUseLightTheme'); system = (Read-DashTheme 'SystemUsesLightTheme') }",
  '  $held = $false; $wrote = $false',
  "  if ($env:DASH_THEME_IF_APPS -match '^[01]$' -and [int]$env:DASH_THEME_IF_APPS -ne $before.apps) { $held = $true }",
  "  if ($env:DASH_THEME_IF_SYSTEM -match '^[01]$' -and [int]$env:DASH_THEME_IF_SYSTEM -ne $before.system) { $held = $true }",
  '  if (-not $held) {',
  '    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key | Out-Null }',
  "    if ($env:DASH_THEME_APPS -match '^[01]$' -and [int]$env:DASH_THEME_APPS -ne $before.apps) { Set-ItemProperty -LiteralPath $key -Name 'AppsUseLightTheme' -Value ([int]$env:DASH_THEME_APPS) -Type DWord; $wrote = $true }",
  "    if ($env:DASH_THEME_SYSTEM -match '^[01]$' -and [int]$env:DASH_THEME_SYSTEM -ne $before.system) { Set-ItemProperty -LiteralPath $key -Name 'SystemUsesLightTheme' -Value ([int]$env:DASH_THEME_SYSTEM) -Type DWord; $wrote = $true }",
  '  }',
  '  if ($wrote) {',
  '    try {',
  "      Add-Type -Namespace DashControls -Name Broadcast -MemberDefinition '[DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);'",
  "      $r = [UIntPtr]::Zero; [void][DashControls.Broadcast]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 200, [ref]$r)",
  '    } catch { }',
  '  }',
  "  $after = @{ apps = (Read-DashTheme 'AppsUseLightTheme'); system = (Read-DashTheme 'SystemUsesLightTheme') }",
  '  $o = @{ ok = $true; held = $held; wrote = $wrote; before = $before; after = $after }',
  '} catch { ' + PS_FAIL + ' }',
  PS_EMIT,
].join('\n');

// SetSuspendState(sleep, not forced, wake events kept), called correctly: rundll32 powrprof.dll,SetSuspendState
// passes the wrong arguments and hibernates when hibernation is on. Returns once the PC is awake again.
const SLEEP_SCRIPT = [
  PS_HEAD,
  'try {',
  '  Add-Type -AssemblyName System.Windows.Forms',
  '  $done = [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)',
  '  $o = @{ ok = $true; slept = [bool]$done }',
  '} catch { ' + PS_FAIL + ' }',
  PS_EMIT,
].join('\n');

// System facts, read-only: nothing here reads a file or sends anything anywhere. Each body sets $o.
const INFO_ITEMS = ['battery', 'disk', 'memory', 'cpu', 'network', 'wifi', 'uptime', 'os'];
const INFO_BODIES = {
  battery: [
    '$b = @(Get-CimInstance -ClassName Win32_Battery)',
    'if ($b.Count -eq 0) { $o = @{ present = $false } } else {',
    '  $sum = 0; foreach ($x in $b) { $sum += [int]$x.EstimatedChargeRemaining }',
    '  $o = @{ present = $true; percent = [int]($sum / $b.Count); status = [int]$b[0].BatteryStatus; minutes = [int64]$b[0].EstimatedRunTime }',
    '}',
  ].join('\n'),
  disk: [
    '$list = New-Object System.Collections.ArrayList',
    "foreach ($d in @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3')) { if ($d.Size) { [void]$list.Add(@{ name = [string]$d.DeviceID; size = [double]$d.Size; free = [double]$d.FreeSpace }) } }",
    '$o = @{ disks = $list }',
  ].join('\n'),
  memory: [
    '$os = Get-CimInstance -ClassName Win32_OperatingSystem',
    '$o = @{ totalKb = [double]$os.TotalVisibleMemorySize; freeKb = [double]$os.FreePhysicalMemory }',
  ].join('\n'),
  cpu: [
    '$cpus = @(Get-CimInstance -ClassName Win32_Processor)',
    '$cores = 0; $threads = 0; $load = 0; $n = 0',
    'foreach ($x in $cpus) { $cores += [int]$x.NumberOfCores; $threads += [int]$x.NumberOfLogicalProcessors; if ($null -ne $x.LoadPercentage) { $load += [int]$x.LoadPercentage; $n++ } }',
    '$busy = -1; if ($n -gt 0) { $busy = [int]($load / $n) }',
    '$o = @{ name = ([string]$cpus[0].Name).Trim(); cores = $cores; threads = $threads; load = $busy }',
  ].join('\n'),
  network: [
    '$prof = @{}',
    'foreach ($c in @(Get-NetConnectionProfile -ErrorAction SilentlyContinue)) { $prof[[int]$c.InterfaceIndex] = [string]$c.IPv4Connectivity }',
    '$list = New-Object System.Collections.ArrayList',
    'foreach ($a in @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue)) {',
    "  $ip = [string]$a.IPAddress; if ($ip -like '127.*' -or $ip -like '169.254.*') { continue }",
    '  $linked = $prof.ContainsKey([int]$a.InterfaceIndex); $v4 = \'\'; if ($linked) { $v4 = $prof[[int]$a.InterfaceIndex] }',
    '  [void]$list.Add(@{ alias = [string]$a.InterfaceAlias; ip = $ip; profile = $linked; v4 = $v4 })',
    '}',
    '$o = @{ adapters = $list }',
  ].join('\n'),
  // netsh first (name and signal); since Windows 11 24H2 it answers only when location access is on, so the
  // adapter's own state and link speed are read too, which need no permission.
  wifi: [
    '$lines = @(& netsh.exe wlan show interfaces 2>&1 | ForEach-Object { [string]$_ })',
    '$ifs = New-Object System.Collections.ArrayList; $cur = $null',
    String.raw`foreach ($l in $lines) { if ($l -match '^\s*([^:]+?)\s+:\s(.*)$') { $k = $matches[1].Trim(); $v = $matches[2].Trim(); if ($null -eq $cur -or $cur.ContainsKey($k)) { $cur = @{}; [void]$ifs.Add($cur) }; $cur[$k] = $v } }`,
    '$prof = @{}',
    'foreach ($c in @(Get-NetConnectionProfile -ErrorAction SilentlyContinue)) { $prof[[int]$c.InterfaceIndex] = [string]$c.Name }',
    '$ads = New-Object System.Collections.ArrayList',
    'foreach ($a in @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue)) {',
    "  if ([int]$a.NdisPhysicalMedium -ne 9 -or [string]$a.Status -eq 'Not Present') { continue }",
    "  $net = ''; if ($prof.ContainsKey([int]$a.ifIndex)) { $net = $prof[[int]$a.ifIndex] }",
    '  [void]$ads.Add(@{ name = [string]$a.Name; status = [string]$a.Status; speed = [string]$a.LinkSpeed; network = $net })',
    '}',
    "$text = $lines -join ' '",
    "$o = @{ interfaces = $ifs; adapters = $ads; location = ($text -match 'ms-settings:privacy-location'); service = ($text -match 'wlansvc') }",
  ].join('\n'),
  uptime: [
    '$os = Get-CimInstance -ClassName Win32_OperatingSystem; $boot = $os.LastBootUpTime',
    "$o = @{ minutes = [int64]((Get-Date) - $boot).TotalMinutes; boot = $boot.ToString('yyyy-MM-dd HH:mm') }",
  ].join('\n'),
  os: [
    '$os = Get-CimInstance -ClassName Win32_OperatingSystem; $release = \'\'',
    String.raw`try { $release = [string](Get-ItemPropertyValue -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name DisplayVersion) } catch { $release = '' }`,
    '$o = @{ caption = [string]$os.Caption; version = [string]$os.Version; build = [string]$os.BuildNumber; arch = [string]$os.OSArchitecture; release = $release }',
  ].join('\n'),
};
const INFO_SCRIPTS = (() => {
  const one = (k) => [PS_HEAD, 'try {', INFO_BODIES[k], '} catch { ' + PS_FAIL + ' }', PS_EMIT].join('\n');
  const all = [PS_HEAD, '$r = @{}']
    .concat(INFO_ITEMS.map((k) => ['$o = $null', 'try {', INFO_BODIES[k], '} catch { ' + PS_FAIL + ' }', "$r['" + k + "'] = $o"].join('\n')))
    .concat(['$o = $r', PS_EMIT]).join('\n');
  const out = {};
  for (const k of INFO_ITEMS) out[k] = one(k);
  out.all = all;
  return Object.freeze(out);
})();

// Every script this module ever hands to runPs.
const ALL_SCRIPTS = Object.freeze([VOLUME_SCRIPT, BRIGHTNESS_SCRIPT, THEME_SCRIPT, SLEEP_SCRIPT].concat(Object.values(INFO_SCRIPTS)));

// ----------------------------------------------------------------------------------- fixed tables
const MEDIA_KEYS = Object.freeze({ play_pause: 0xB3, next: 0xB0, previous: 0xB1, stop: 0xB2 });
const MEDIA_ALIASES = { play: 'play_pause', pause: 'play_pause', playpause: 'play_pause', resume: 'play_pause', toggle: 'play_pause', next_track: 'next', skip: 'next', forward: 'next', previous_track: 'previous', prev: 'previous', back: 'previous', last: 'previous', stop_playback: 'stop' };
const MEDIA_NAMES = { play_pause: 'play/pause', next: 'next track', previous: 'previous track', stop: 'stop' };
const MEDIA_LINES = { play_pause: 'Pressing play/pause', next: 'Skipping to the next track', previous: 'Going back a track', stop: 'Stopping the media' };

// The exact commands. The plan names the op; what runs is always the command for that op from here.
const POWER_COMMANDS = Object.freeze({
  lock: Object.freeze({ file: 'rundll32.exe', args: Object.freeze(['user32.dll,LockWorkStation']) }),
  sign_out: Object.freeze({ file: 'shutdown.exe', args: Object.freeze(['/l']) }),
  restart: Object.freeze({ file: 'shutdown.exe', args: Object.freeze(['/r', '/t', String(POWER_DELAY_S), '/c', RESTART_MESSAGE]) }),
  shut_down: Object.freeze({ file: 'shutdown.exe', args: Object.freeze(['/s', '/t', String(POWER_DELAY_S), '/c', SHUTDOWN_MESSAGE]) }),
  cancel: Object.freeze({ file: 'shutdown.exe', args: Object.freeze(['/a']) }),
});
const POWER_OPS = ['lock', 'sleep', 'sign_out', 'restart', 'shut_down', 'cancel'];
const POWER_ALIASES = { lock_screen: 'lock', lock_pc: 'lock', lock_computer: 'lock', suspend: 'sleep', standby: 'sleep', signout: 'sign_out', sign_off: 'sign_out', log_out: 'sign_out', logout: 'sign_out', log_off: 'sign_out', logoff: 'sign_out', reboot: 'restart', shutdown: 'shut_down', power_off: 'shut_down', poweroff: 'shut_down', turn_off: 'shut_down', switch_off: 'shut_down', abort: 'cancel', cancel_restart: 'cancel', cancel_shutdown: 'cancel', cancel_shut_down: 'cancel', stop: 'cancel' };
const POWER_LINES = { lock: 'Locking the PC', sleep: 'Putting the PC to sleep', sign_out: 'Signing out', restart: 'Restarting the PC', shut_down: 'Shutting down the PC', cancel: 'Calling off the restart' };

// Settings pages: [the page's name, its address, other names it answers to]. Only an address in this table is ever
// opened. Ordered so that when two pages share a word, the more common one comes first.
const SETTINGS_PAGES = Object.freeze([
  ['Settings', 'ms-settings:', ['home', 'main', 'settings home']],
  ['Wi-Fi', 'ms-settings:network-wifi', ['wifi', 'wireless', 'wlan', 'wireless network', 'wifi networks']],
  ['Network & internet', 'ms-settings:network-status', ['network', 'internet', 'network and internet', 'network status', 'connections']],
  ['Ethernet', 'ms-settings:network-ethernet', ['ethernet', 'wired network', 'lan']],
  ['VPN', 'ms-settings:network-vpn', ['vpn']],
  ['Proxy', 'ms-settings:network-proxy', ['proxy']],
  ['Airplane mode', 'ms-settings:network-airplanemode', ['airplane mode', 'airplane', 'aeroplane mode', 'flight mode']],
  ['Mobile hotspot', 'ms-settings:network-mobilehotspot', ['mobile hotspot', 'hotspot', 'tethering']],
  ['Cellular', 'ms-settings:network-cellular', ['cellular', 'mobile data', 'sim']],
  ['Data usage', 'ms-settings:datausage', ['data usage']],
  ['Bluetooth & devices', 'ms-settings:bluetooth', ['bluetooth', 'devices', 'bluetooth and devices', 'pairing']],
  ['Printers & scanners', 'ms-settings:printers', ['printers', 'printer', 'scanners', 'scanner', 'printers and scanners']],
  ['Mouse', 'ms-settings:mousetouchpad', ['mouse']],
  ['Touchpad', 'ms-settings:devices-touchpad', ['touchpad', 'trackpad']],
  ['Typing', 'ms-settings:typing', ['keyboard', 'typing', 'autocorrect', 'spell check', 'spelling']],
  ['Pen & Windows Ink', 'ms-settings:pen', ['pen', 'windows ink', 'stylus']],
  ['AutoPlay', 'ms-settings:autoplay', ['autoplay']],
  ['USB', 'ms-settings:usb', ['usb']],
  ['Display', 'ms-settings:display', ['display', 'screen', 'monitor', 'monitors', 'resolution', 'screen resolution', 'scale', 'scaling', 'brightness']],
  ['Night light', 'ms-settings:nightlight', ['night light', 'blue light']],
  ['Advanced display', 'ms-settings:display-advanced', ['advanced display', 'refresh rate']],
  ['Graphics', 'ms-settings:display-advancedgraphics', ['graphics', 'gpu']],
  ['Sound', 'ms-settings:sound', ['sound', 'sounds', 'audio', 'volume', 'speakers', 'speaker', 'headphones', 'output device']],
  ['Volume mixer', 'ms-settings:apps-volume', ['volume mixer', 'mixer', 'app volume']],
  ['Sound devices', 'ms-settings:sound-devices', ['sound devices', 'audio devices']],
  ['Notifications', 'ms-settings:notifications', ['notifications', 'notification', 'alerts', 'do not disturb']],
  ['Focus', 'ms-settings:quiethours', ['focus', 'focus assist', 'quiet hours', 'focus session']],
  ['Power & battery', 'ms-settings:powersleep', ['power', 'power and sleep', 'power and battery', 'sleep', 'power mode', 'screen timeout']],
  ['Battery', 'ms-settings:batterysaver', ['battery', 'battery saver', 'energy saver', 'battery usage']],
  ['Storage', 'ms-settings:storagesense', ['storage', 'disk', 'disk space', 'drives', 'storage sense', 'free space', 'clean up', 'cleanup']],
  ['Multitasking', 'ms-settings:multitasking', ['multitasking', 'snap', 'snap windows', 'alt tab']],
  ['Clipboard', 'ms-settings:clipboard', ['clipboard', 'clipboard history']],
  ['Remote Desktop', 'ms-settings:remotedesktop', ['remote desktop', 'rdp']],
  ['Projecting to this PC', 'ms-settings:project', ['projecting', 'projecting to this pc', 'miracast']],
  ['About', 'ms-settings:about', ['about', 'about this pc', 'pc name', 'device name', 'rename this pc', 'specs', 'specifications', 'device specifications', 'system info', 'system information']],
  ['Installed apps', 'ms-settings:appsfeatures', ['apps', 'installed apps', 'apps and features', 'programs', 'installed programs', 'uninstall', 'uninstall apps', 'applications']],
  ['Default apps', 'ms-settings:defaultapps', ['default apps', 'default app', 'default browser', 'default programs']],
  ['Startup apps', 'ms-settings:startupapps', ['startup', 'startup apps', 'startup programs']],
  ['Optional features', 'ms-settings:optionalfeatures', ['optional features']],
  ['Your info', 'ms-settings:yourinfo', ['accounts', 'account', 'your info', 'my account', 'microsoft account', 'profile']],
  ['Sign-in options', 'ms-settings:signinoptions', ['sign in options', 'sign in', 'signin', 'password', 'pin', 'windows hello', 'fingerprint', 'face recognition', 'dynamic lock', 'login']],
  ['Email & accounts', 'ms-settings:emailandaccounts', ['email and accounts', 'email accounts', 'email']],
  ['Other users', 'ms-settings:otherusers', ['other users', 'family and other users', 'users', 'add a user']],
  ['Windows Backup', 'ms-settings:backup', ['backup', 'windows backup', 'back up']],
  ['Date & time', 'ms-settings:dateandtime', ['date and time', 'date', 'time', 'datetime', 'clock', 'time zone', 'timezone']],
  ['Language & region', 'ms-settings:regionlanguage', ['language', 'languages', 'language and region', 'display language', 'keyboard layout', 'input language']],
  ['Region', 'ms-settings:regionformatting', ['region', 'regional format', 'formats', 'country']],
  ['Speech', 'ms-settings:speech', ['speech', 'speech recognition', 'voice']],
  ['Personalization', 'ms-settings:personalization', ['personalization', 'personalisation', 'personalize', 'personalise', 'customize']],
  ['Background', 'ms-settings:personalization-background', ['background', 'wallpaper', 'desktop background', 'desktop wallpaper']],
  ['Colors', 'ms-settings:colors', ['colors', 'colours', 'color', 'colour', 'accent color', 'accent colour', 'dark mode', 'light mode', 'transparency']],
  ['Themes', 'ms-settings:themes', ['themes', 'theme', 'desktop icons']],
  ['Lock screen', 'ms-settings:lockscreen', ['lock screen', 'lockscreen', 'screen saver', 'screensaver']],
  ['Start', 'ms-settings:personalization-start', ['start', 'start menu']],
  ['Taskbar', 'ms-settings:taskbar', ['taskbar', 'task bar', 'system tray', 'tray']],
  ['Fonts', 'ms-settings:fonts', ['fonts', 'font']],
  ['Gaming', 'ms-settings:gaming-gamemode', ['gaming', 'game mode']],
  ['Game Bar', 'ms-settings:gaming-gamebar', ['game bar', 'xbox game bar']],
  ['Captures', 'ms-settings:gaming-gamedvr', ['captures', 'game captures']],
  ['Accessibility', 'ms-settings:easeofaccess', ['accessibility', 'ease of access']],
  ['Text size', 'ms-settings:easeofaccess-display', ['text size', 'font size', 'bigger text', 'larger text']],
  ['Mouse pointer', 'ms-settings:easeofaccess-mousepointer', ['mouse pointer', 'pointer', 'cursor', 'cursor size', 'pointer size']],
  ['Narrator', 'ms-settings:easeofaccess-narrator', ['narrator', 'screen reader']],
  ['Magnifier', 'ms-settings:easeofaccess-magnifier', ['magnifier']],
  ['Contrast themes', 'ms-settings:easeofaccess-highcontrast', ['contrast themes', 'high contrast', 'contrast']],
  ['Captions', 'ms-settings:easeofaccess-closedcaptioning', ['captions', 'closed captions', 'subtitles']],
  ['Color filters', 'ms-settings:easeofaccess-colorfilter', ['color filters', 'colour filters', 'color blind', 'grayscale']],
  ['Accessibility keyboard', 'ms-settings:easeofaccess-keyboard', ['on screen keyboard', 'sticky keys', 'filter keys', 'accessibility keyboard']],
  ['Privacy & security', 'ms-settings:privacy', ['privacy', 'privacy and security', 'permissions', 'app permissions']],
  ['Location', 'ms-settings:privacy-location', ['location', 'location services', 'location privacy', 'gps']],
  ['Camera privacy', 'ms-settings:privacy-webcam', ['camera', 'webcam', 'camera privacy', 'camera access', 'camera permissions', 'webcam privacy']],
  ['Microphone privacy', 'ms-settings:privacy-microphone', ['microphone', 'mic', 'microphone privacy', 'microphone access', 'microphone permissions', 'mic privacy']],
  ['Diagnostics & feedback', 'ms-settings:privacy-feedback', ['diagnostics', 'feedback', 'diagnostics and feedback', 'telemetry']],
  ['Windows Security', 'ms-settings:windowsdefender', ['windows security', 'security', 'antivirus', 'defender', 'windows defender', 'virus protection', 'firewall']],
  ['Windows Update', 'ms-settings:windowsupdate', ['windows update', 'update', 'updates', 'windows updates', 'check for updates']],
  ['Recovery', 'ms-settings:recovery', ['recovery', 'reset this pc', 'reset pc', 'advanced startup']],
  ['Activation', 'ms-settings:activation', ['activation', 'activate windows', 'product key']],
  ['Troubleshoot', 'ms-settings:troubleshoot', ['troubleshoot', 'troubleshooter', 'troubleshooters', 'troubleshooting']],
  ['For developers', 'ms-settings:developers', ['for developers', 'developer mode', 'developers']],
  ['Delivery Optimization', 'ms-settings:delivery-optimization', ['delivery optimization', 'delivery optimisation']],
  ['Find my device', 'ms-settings:findmydevice', ['find my device', 'find my pc']],
  ['Device encryption', 'ms-settings:deviceencryption', ['encryption', 'device encryption']],
  ['Phone Link', 'ms-settings:mobile-devices', ['phone', 'phone link', 'mobile devices', 'your phone']],
  ['Nearby sharing', 'ms-settings:crossdevice', ['nearby sharing', 'nearby share', 'shared experiences']],
  ['Windows Insider Program', 'ms-settings:windowsinsider', ['windows insider', 'insider', 'insider program']],
].map((row) => Object.freeze([row[0], row[1], Object.freeze(row[2].slice())])));

// Words that say nothing about which page: "open the Wi-Fi settings page" is "wifi".
const PAGE_FILLER = new Set(['the', 'my', 'a', 'an', 'page', 'pages', 'settings', 'setting', 'section', 'tab', 'open', 'show', 'please', 'panel']);
function pageWords(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[&+]/g, ' and ')
    .replace(/\bwi[\s-]?fi\b/g, 'wifi')
    .replace(/\be[\s-]mail\b/g, 'email')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim().split(' ').filter((w) => w && !PAGE_FILLER.has(w));
}
const PAGES_BY_URI = new Map();
const PAGE_INDEX = new Map();     // a name with its spaces taken out -> the page
const PAGE_PHRASES = [];          // every name as words, for a longer ask that holds one
for (const [label, uri, names] of SETTINGS_PAGES) {
  const page = Object.freeze({ label, uri });
  PAGES_BY_URI.set(uri, page);
  for (const n of [label].concat(names)) {
    const words = pageWords(n);
    if (!words.length) continue;
    const k = words.join('');
    if (!PAGE_INDEX.has(k)) PAGE_INDEX.set(k, page);
    PAGE_PHRASES.push({ words, page });
  }
}
const HOME_PAGE = PAGES_BY_URI.get('ms-settings:');
function indexOfWords(hay, needle) {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
// -> { page } | { ambiguous: [labels] } | { unknown: true }
function findSettingsPage(input) {
  const raw = String(input == null ? '' : input).trim();
  if (/^ms-settings:[a-z0-9-]*$/i.test(raw)) { const hit = PAGES_BY_URI.get(raw.toLowerCase()); return hit ? { page: hit } : { unknown: true }; }
  const words = pageWords(raw);
  if (!words.length) return { page: HOME_PAGE };                       // "open settings"
  for (const w of [words, words.filter((x) => x !== 'windows')]) {
    if (!w.length) continue;
    const hit = PAGE_INDEX.get(w.join(''));                            // "Wi-Fi", "wifi settings", "date & time"
    if (hit) return { page: hit };
  }
  // A longer ask that holds a page's name ("change the display brightness"). A name inside a longer one that also
  // matched ("screen" inside "lock screen") gives way to it; two different pages left over is a question, not a guess.
  const found = [];
  for (const ph of PAGE_PHRASES) { const at = indexOfWords(words, ph.words); if (at >= 0) found.push({ from: at, to: at + ph.words.length, page: ph.page }); }
  const kept = found.filter((f) => !found.some((g) => g !== f && g.from <= f.from && g.to >= f.to && g.to - g.from > f.to - f.from));
  const uris = [...new Set(kept.map((f) => f.page.uri))];
  if (uris.length === 1) return { page: PAGES_BY_URI.get(uris[0]) };
  if (uris.length > 1) return { ambiguous: uris.slice(0, 3).map((u) => PAGES_BY_URI.get(u).label) };
  return { unknown: true };
}

// A screenshot name the user gave, as a plain file name: no folders, no characters Windows refuses, always .png.
const SHOT_EXT = /\.(png|jpe?g|bmp|gif|webp|tiff?)$/i;
function cleanShotName(name) {
  let s = String(name == null ? '' : name).replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  while (SHOT_EXT.test(s)) s = s.replace(SHOT_EXT, '').trim();
  s = s.replace(/^[.\s]+|[.\s]+$/g, '');                 // no leading dots ("..", hidden) and no trailing dot or space
  if (s.length > 120) s = s.slice(0, 120).replace(/[.\s]+$/, '');
  if (s && RESERVED_NAMES.test(s)) s = 'DASH ' + s;    // CON, NUL, COM1 ... are not file names on Windows
  return s;
}
function stamp(t) {
  const d = new Date(t);
  const p2 = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + '.' + p2(d.getMinutes()) + '.' + p2(d.getSeconds());
}

// --------------------------------------------------------------------------------- reading answers
function lastJson(out) {
  const lines = String(out == null ? '' : out).split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (l.charAt(0) === '{' && l.charAt(l.length - 1) === '}') { try { return JSON.parse(l); } catch (_) { /* not ours */ } }
  }
  return null;
}
// PowerShell 5.1 hands back one item for a list of one, and sometimes { value: [...] }.
const listOf = (x) => (Array.isArray(x) ? x : x && Array.isArray(x.value) ? x.value : x == null ? [] : [x]);
// A level or a change: 30, "30", "30%". Anything else (true, "loud", NaN) is refused, never guessed.
function numberArg(v) {
  if (v === undefined || v === null || v === '') return { none: true };
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v } : { bad: true };
  if (typeof v === 'string') { const m = /^\s*([+-]?\d{1,6}(?:\.\d+)?)\s*%?\s*$/.exec(v); return m ? { n: Number(m[1]) } : { bad: true }; }
  return { bad: true };
}
function boolArg(v) {
  if (v === undefined || v === null || v === '') return { none: true };
  if (typeof v === 'boolean') return { v };
  const s = String(v).trim().toLowerCase();
  if (/^(true|yes|on|1)$/.test(s)) return { v: true };
  if (/^(false|no|off|0)$/.test(s)) return { v: false };
  return { bad: true };
}
const clampInt = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));
const isLevel = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
const asLevel = (x) => (x === null || x === undefined || x === '' || typeof x === 'boolean' ? NaN : Number(x));

// ---------------------------------------------------------------------------- system facts in words
const GB = 1024 * 1024 * 1024;
function size(bytes) {
  const gb = Number(bytes) / GB;
  if (!(gb >= 0)) return '?';
  if (gb >= 1000) return (gb / 1024).toFixed(1).replace(/\.0$/, '') + ' TB';
  if (gb >= 10) return Math.round(gb) + ' GB';
  return gb.toFixed(1).replace(/\.0$/, '') + ' GB';
}
function duration(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  const days = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (days) return days + (days === 1 ? ' day' : ' days') + (h ? ' ' + h + ' h' : '');
  if (h) return h + ' h' + (mm ? ' ' + mm + ' min' : '');
  return mm + ' min';
}
const INFO_LABELS = { battery: 'the battery', disk: 'the disks', memory: 'the memory', cpu: 'the processor', network: 'the network', wifi: 'Wi-Fi', uptime: 'the uptime', os: 'the Windows version' };
const INFO_LINES = { battery: 'Checking the battery', disk: 'Checking disk space', memory: 'Checking memory', cpu: 'Checking the processor', network: 'Checking the network', wifi: 'Checking Wi-Fi', uptime: 'Checking uptime', os: 'Checking the Windows version' };
const SAY = {
  // Win32_Battery.BatteryStatus: 1 discharging, 2 on mains, 3 full, 4 low, 5 critical, 6-9 charging.
  battery(d) {
    if (d.present === false) return 'this PC has no battery';
    const pct = Number(d.percent), st = Number(d.status);
    let s = 'battery ' + (Number.isFinite(pct) ? pct + '%' : 'level unknown');
    if ([2, 3, 6, 7, 8, 9].includes(st)) s += ', plugged in' + (st === 3 ? ', fully charged' : st >= 6 ? ', charging' : '');
    else if ([1, 4, 5].includes(st)) {
      s += ', not plugged in';
      const m = Number(d.minutes);
      if (m > 0 && m < 2880) s += ', about ' + duration(m) + ' left';   // 71582788 means "unknown"
      if (st === 5) s += ' (critically low)'; else if (st === 4) s += ' (low)';
    }
    return s;
  },
  disk(d) {
    const ds = listOf(d.disks).filter((x) => x && Number(x.size) > 0);
    if (!ds.length) return 'no local disks were found';
    return ds.slice(0, 6).map((x) => clip(x.name, 8) + ' ' + size(x.free) + ' free of ' + size(x.size)).join('; ');
  },
  memory(d) {
    const total = Number(d.totalKb) / 1048576, free = Number(d.freeKb) / 1048576;
    if (!(total > 0)) return null;
    const used = Math.max(0, total - (free > 0 ? free : 0));
    return 'memory ' + used.toFixed(1) + ' of ' + (total >= 10 ? String(Math.round(total)) : total.toFixed(1)) + ' GB in use';
  },
  cpu(d) {
    const name = String(d.name || '').replace(/\((R|TM|C)\)/gi, '').replace(/\bCPU\b/g, '').replace(/\s@\s.*$/, '').replace(/\s+/g, ' ').trim();
    const parts = [];
    if (Number(d.cores) > 0) parts.push(d.cores + ' cores');
    if (Number(d.threads) > 0 && Number(d.threads) !== Number(d.cores)) parts.push(d.threads + ' threads');
    return 'processor ' + (clip(name, 60) || 'unknown') + (parts.length ? ' (' + parts.join(', ') + ')' : '') + (Number(d.load) >= 0 ? ', ' + Number(d.load) + '% busy' : '');
  },
  // Only adapters on a network Windows knows (a connection profile): a virtual switch with an address is not "connected".
  network(d) {
    const linked = listOf(d.adapters).filter((x) => x && x.ip && x.profile).slice(0, 3);
    if (!linked.length) return 'not connected to any network';
    return linked.map((x) => {
      const where = clip(x.alias, 40) + ' (' + clip(x.ip, 40) + ')';
      if (x.v4 === 'Internet') return 'connected to the internet through ' + where;
      if (x.v4 === 'LocalNetwork' || x.v4 === 'Subnet') return 'connected through ' + where + ', local network only, no internet';
      return 'connected through ' + where + ', no internet traffic';
    }).join('; ');
  },
  wifi(d) {
    const ifs = listOf(d.interfaces).filter(Boolean);
    const ads = listOf(d.adapters).filter(Boolean);
    const hit = ifs.find((x) => x.SSID);
    if (hit) {
      const signal = Object.keys(hit).map((k) => String(hit[k])).find((v) => /^\d{1,3}\s?%$/.test(v));
      const radio = [hit['Radio type'], hit.Band ? 'on ' + hit.Band : ''].filter(Boolean).join(' ');
      const rate = hit['Receive rate (Mbps)'];
      return 'Wi-Fi connected to "' + clip(hit.SSID, 40) + '"' + (signal ? ', signal ' + signal.replace(/\s/g, '') : '') + (radio ? ', ' + clip(radio, 40) : '') + (rate ? ', ' + clip(rate, 10) + ' Mbps' : '');
    }
    if (d.service) return 'Wi-Fi is not available: the WLAN AutoConfig service is not running';
    const up = ads.find((x) => x.status === 'Up');
    if (up) return 'Wi-Fi connected' + (up.network ? ' to "' + clip(up.network, 40) + '"' : '') + (up.speed ? ', link speed ' + clip(up.speed, 20) : '') + (d.location ? '; Windows hides the signal strength until location access is on (open_settings location opens the page with that switch)' : '');
    if (ads.length) return 'Wi-Fi is not connected to a network' + (ads.every((x) => x.status === 'Disabled') ? ' (the adapter is turned off)' : '');
    if (ifs.length) return 'Wi-Fi is not connected to a network';
    return 'this PC has no Wi-Fi adapter';
  },
  uptime(d) {
    const m = Number(d.minutes);
    if (!(m >= 0)) return null;
    return 'up ' + duration(m) + (d.boot ? ' (since ' + clip(d.boot, 20) + ')' : '');
  },
  os(d) {
    const name = clip(String(d.caption || 'Windows').replace(/^Microsoft\s+/i, ''), 60);
    return name + (d.release ? ' ' + clip(d.release, 10) : '') + (d.build ? ', build ' + clip(d.build, 10) : '') + (d.arch ? ', ' + clip(d.arch, 12) : '');
  },
};
const INFO_WORDS = {
  battery: 'battery', batteries: 'battery', charge: 'battery', charging: 'battery',
  disk: 'disk', disks: 'disk', drive: 'disk', drives: 'disk', storage: 'disk', space: 'disk', ssd: 'disk',
  memory: 'memory', ram: 'memory',
  cpu: 'cpu', processor: 'cpu',
  network: 'network', ip: 'network', internet: 'network', connection: 'network', ethernet: 'network',
  wifi: 'wifi', wireless: 'wifi', wlan: 'wifi', signal: 'wifi',
  uptime: 'uptime', boot: 'uptime',
  os: 'os', windows: 'os', version: 'os', build: 'os',
  all: 'all', everything: 'all', overview: 'all', summary: 'all', system: 'all', pc: 'all', computer: 'all',
};
const INFO_FILLER = new Set(['the', 'my', 'and', 'of', 'a', 'an', 'how', 'much', 'many', 'is', 'left', 'free', 'level', 'status', 'info', 'information', 'usage', 'use', 'used', 'details', 'address', 'speed', 'time', 'percent', 'percentage', 'this', 'state', 'stats', 'about', 'name', 'what', 'whats', 'on', 'in', 's']);

// ------------------------------------------------------------------------------------------ planning
const bad = (kind, error) => ({ kind, error });
function planVolume(a) {
  const L = numberArg(a.level), C = numberArg(a.change), M = boolArg(a.mute);
  if (L.bad) return bad('volume', 'the volume level must be a number from 0 to 100');
  if (C.bad) return bad('volume', 'the volume change must be a number, such as 10 or -10');
  if (M.bad) return bad('volume', 'mute must be true or false');
  if (!L.none && !C.none) return bad('volume', 'give either a level or a change, not both');
  const level = L.none ? null : clampInt(L.n, 0, 100);
  const change = C.none ? null : clampInt(C.n, -100, 100);
  let mute = M.none ? null : M.v;
  // Setting or raising the volume brings the sound back, as the volume keys do. An explicit mute wins.
  if (mute === null && ((level !== null && level > 0) || (change !== null && change > 0))) mute = false;
  return { kind: 'volume', level, change, mute, read: L.none && C.none && M.none };
}
function planBrightness(a) {
  const L = numberArg(a.level), C = numberArg(a.change);
  if (L.bad) return bad('brightness', 'the brightness level must be a number from 0 to 100');
  if (C.bad) return bad('brightness', 'the brightness change must be a number, such as 10 or -10');
  if (!L.none && !C.none) return bad('brightness', 'give either a level or a change, not both');
  return { kind: 'brightness', level: L.none ? null : clampInt(L.n, 0, 100), change: C.none ? null : clampInt(C.n, -100, 100), read: L.none && C.none };
}
function planMedia(a) {
  const k = String(a.op == null ? '' : a.op).trim().toLowerCase().replace(/[\s/-]+/g, '_');
  const op = Object.prototype.hasOwnProperty.call(MEDIA_KEYS, k) ? k : (MEDIA_ALIASES[k] || MEDIA_ALIASES[k.replace(/_/g, '')] || null);
  if (!op) return bad('media', 'unknown media action "' + clip(a.op, 20) + '"; use play_pause, next, previous or stop');
  return { kind: 'media', op, vk: MEDIA_KEYS[op] };
}
function planTheme(a) {
  const m = String(a.mode == null ? '' : a.mode).toLowerCase();
  const dark = /dark|night|black/.test(m), light = /light|day|white/.test(m);
  if (dark === light) return bad('theme', 'say dark or light');
  return { kind: 'theme', mode: dark ? 'dark' : 'light' };
}
function planSettings(a) {
  const f = findSettingsPage(a.page);
  if (f.page) return { kind: 'open_settings', page: f.page.label, uri: f.page.uri };
  if (f.ambiguous) return bad('open_settings', 'that could be the ' + f.ambiguous.join(' or the ') + ' page; say which');
  return bad('open_settings', 'there is no Settings page called "' + clip(a.page, 40) + '" that I know; try wifi, bluetooth, display, sound, notifications, battery, storage, apps, privacy or windows update');
}
function planPower(a) {
  const k = String(a.op == null ? '' : a.op).trim().toLowerCase().replace(/[\s-]+/g, '_');
  const op = POWER_OPS.includes(k) ? k : (POWER_ALIASES[k] || null);
  if (!op) return bad('power', 'unknown power action "' + clip(a.op, 20) + '"; use lock, sleep, sign_out, restart, shut_down or cancel');
  const cmd = POWER_COMMANDS[op];
  return { kind: 'power', op, file: cmd ? cmd.file : null, args: cmd ? cmd.args.slice() : null, delayS: op === 'restart' || op === 'shut_down' ? POWER_DELAY_S : 0 };
}
function planInfo(a) {
  const raw = String(a.what == null ? '' : a.what).toLowerCase().replace(/\bwi[\s-]?fi\b/g, 'wifi').replace(/\bup[\s-]?time\b/g, 'uptime');
  const words = raw.split(/[^a-z]+/).filter((w) => w && !INFO_FILLER.has(w));
  const items = [];
  for (const w of words) {
    const it = INFO_WORDS[w];
    if (!it) return bad('system_info', 'I can check battery, disk, memory, cpu, network, wifi, uptime, os or all, not "' + clip(w, 20) + '"');
    if (it === 'all') return { kind: 'system_info', items: INFO_ITEMS.slice(), all: true };
    if (!items.includes(it)) items.push(it);
  }
  if (!items.length) return { kind: 'system_info', items: INFO_ITEMS.slice(), all: true };
  return { kind: 'system_info', items, all: false };
}

// ---------------------------------------------------------------------------------------- the module
function createControls(o = {}) {
  const fs = o.fs || nodeFs;
  const path = o.path || nodePath;
  const runPs = typeof o.runPs === 'function' ? o.runPs : null;
  const run = typeof o.run === 'function' ? o.run : null;
  const sendKeys = typeof o.sendKeys === 'function' ? o.sendKeys : null;
  const openUri = typeof o.openUri === 'function' ? o.openUri : null;
  const capture = typeof o.capture === 'function' ? o.capture : null;
  const picturesDir = typeof o.picturesDir === 'function' ? o.picturesDir : null;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const say = typeof o.log === 'function' ? o.log : () => {};
  const t = o.tools || {};
  const denyReason = typeof t.denyReason === 'function' ? t.denyReason : () => null;
  const exists = typeof t.exists === 'function' ? t.exists : (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
  const isDirPath = typeof t.isDirPath === 'function' ? t.isDirPath : (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };
  const canTrash = typeof t.canTrash === 'function' ? t.canTrash : async () => false;
  const trashAside = typeof t.trashAside === 'function' ? t.trashAside : null;
  const note = typeof t.note === 'function' ? t.note : () => {};
  const nameOf = typeof t.nameOf === 'function' ? t.nameOf : (p) => path.basename(p);
  const statOf = (p) => { try { return fs.statSync(p); } catch (_) { return null; } };

  const okU = (report) => ({ ok: true, report });
  const skipU = (report) => ({ ok: false, report });
  const refuse = (p) => ({ ok: false, report: (p && p.error) || 'could not plan that', noLook: true });
  const fail = (what, e) => ({ ok: false, report: what + ' failed: ' + clip(e && e.message || e, 120), noLook: true });
  let scheduled = null;      // the restart or shut down DASH set counting down, so "cancel" can say which

  // One run of a constant script. -> { data } or { error } (never throws).
  async function ps(script, env, timeoutMs) {
    if (!runPs) return { error: 'PowerShell is not available here' };
    if (!ALL_SCRIPTS.includes(script)) return { error: 'that is not one of my scripts' };
    let r;
    try { r = await runPs(script, { env: Object.assign({}, env), timeoutMs }); } catch (e) { return { error: 'PowerShell did not run (' + clip(e && e.message, 80) + ')' }; }
    if (!r) return { error: 'PowerShell gave no answer' };
    if (r.timedOut) return { error: 'it took longer than ' + Math.round(timeoutMs / 1000) + ' s', timedOut: true };
    const data = lastJson(r.out);
    if (!data) { say('[controls] no answer from PowerShell: ' + clip(r.out, 200)); return { error: clip(r.out, 100) || 'PowerShell gave no answer (exit ' + r.code + ')' }; }
    return { data };
  }
  async function runCmd(cmd) {
    if (!run) return { error: 'running programs is not available here' };
    try { const r = await run(cmd.file, cmd.args.slice(), { timeoutMs: RUN_MS }); return r ? { code: Number(r.code), out: String(r.out == null ? '' : r.out) } : { error: 'no answer' }; }
    catch (e) { return { error: clip(e && e.message, 100) }; }
  }
  const volEnv = (v = {}) => ({
    DASH_VOL_SET: isLevel(v.set) ? String(v.set) : '',
    DASH_VOL_CHANGE: Number.isInteger(v.change) ? String(clampInt(v.change, -100, 100)) : '',
    DASH_VOL_MUTE: typeof v.mute === 'boolean' ? (v.mute ? '1' : '0') : '',
    DASH_VOL_IF_LEVEL: isLevel(v.ifLevel) ? String(v.ifLevel) : '',
    DASH_VOL_IF_MUTED: typeof v.ifMuted === 'boolean' ? (v.ifMuted ? '1' : '0') : '',
  });
  const briEnv = (v = {}) => ({
    DASH_BRI_SET: isLevel(v.set) ? String(v.set) : '',
    DASH_BRI_CHANGE: Number.isInteger(v.change) ? String(clampInt(v.change, -100, 100)) : '',
    DASH_BRI_IF: isLevel(v.ifLevel) ? String(v.ifLevel) : '',
  });
  const bit = (x) => (x === 0 || x === 1 ? String(x) : '');
  const themeEnv = (v = {}) => ({ DASH_THEME_APPS: bit(v.apps), DASH_THEME_SYSTEM: bit(v.system), DASH_THEME_IF_APPS: bit(v.ifApps), DASH_THEME_IF_SYSTEM: bit(v.ifSystem) });

  function planScreenshot(a) {
    let pics = '';
    try { pics = picturesDir ? String(picturesDir() || '') : ''; } catch (_) { pics = ''; }
    if (!pics || !path.isAbsolute(pics)) return bad('screenshot', 'could not find your Pictures folder');
    const dir = path.join(pics, 'Screenshots');
    const given = cleanShotName(a.name);
    const stem = given || 'DASH ' + stamp(now());
    const file = freeName(dir, stem);
    if (!file) return bad('screenshot', 'there are too many screenshots called "' + clip(stem, 40) + '" already; give another name');
    const why = denyReason(file, { write: true });
    if (why) return bad('screenshot', why);
    return { kind: 'screenshot', dir, stem, file };
  }
  // Never replaces anything: "name.png", else "name (2).png", "name (3).png" ...
  function freeName(dir, stem) {
    for (let i = 1; i <= 500; i++) { const f = path.join(dir, stem + (i === 1 ? '' : ' (' + i + ')') + '.png'); if (!exists(f)) return f; }
    return null;
  }

  const PLANNERS = { volume: planVolume, media: planMedia, brightness: planBrightness, theme: planTheme, open_settings: planSettings, power: planPower, screenshot: planScreenshot, system_info: planInfo };
  // -> the plan, { kind, error }, or null when the action is not one of these. Synchronous.
  function plan(action, ctx) {
    const name = String(action && action.name || '');
    if (!Object.prototype.hasOwnProperty.call(PLANNERS, name)) return null;
    const a = action && action.args && typeof action.args === 'object' ? action.args : {};
    try { return PLANNERS[name](a, ctx); } catch (e) { return { kind: name, error: 'could not check that: ' + clip(e && e.message, 100) }; }
  }
  // The plan the agent approved, or a fresh one when called without an agent.
  const planned = (name, args, ctx) => (ctx && ctx.plan && ctx.plan.kind === name ? ctx.plan : plan({ name, args: args || {} }, ctx));

  // ----------------------------------------------------------------------------------- the actions
  async function volume(args, ctx) {
    const p = planned('volume', args, ctx); if (!p || p.error) return refuse(p);
    const r = await ps(VOLUME_SCRIPT, volEnv({ set: p.level, change: p.change, mute: p.mute }), PS_COMPILE_MS);
    if (r.error) return { ok: false, report: 'could not reach the volume control (' + r.error + '); try again', noLook: true };
    const d = r.data;
    if (!d.ok) {
      if (String(d.code || '').toLowerCase() === NO_AUDIO_DEVICE) return { ok: false, report: 'there is no speaker or headphone set as the sound output, so there is no volume to change; connect one, or pick one with open_settings sound', noLook: true };
      return { ok: false, report: 'could not change the volume (' + clip(d.error, 100) + '); try again', noLook: true };
    }
    const level = asLevel(d.level), was = asLevel(d.was);
    if (!isLevel(level)) return { ok: false, report: 'the volume control gave no level back; try again', noLook: true };
    const muted = Boolean(d.muted), wasMuted = Boolean(d.wasMuted);
    const lv = level + '%';
    if (p.read) return { ok: true, report: muted ? 'muted (volume ' + lv + ')' : 'the volume is ' + lv, noLook: true };
    if (was === level && wasMuted === muted) return { ok: true, report: muted ? 'already muted (volume ' + lv + ')' : 'the volume was already ' + lv, noLook: true };
    if (isLevel(was)) {
      note(ctx, 'changing the volume', async () => {
        const u = await ps(VOLUME_SCRIPT, volEnv({ set: was, mute: wasMuted, ifLevel: level, ifMuted: muted }), PS_COMPILE_MS);
        if (u.error || !u.data.ok) return skipU('could not put the volume back (' + clip(u.error || u.data.error, 60) + ')');
        if (u.data.held) return skipU('the volume has been changed since, so I left it');
        return okU('put the volume back to ' + u.data.level + '%' + (u.data.muted ? ', muted' : ''));
      });
    }
    return { ok: true, report: muted ? 'muted (volume ' + lv + ')' : (wasMuted ? 'unmuted; ' : '') + 'the volume is now ' + lv, noLook: true };
  }

  async function media(args, ctx) {
    const p = planned('media', args, ctx); if (!p || p.error) return refuse(p);
    const vk = MEDIA_KEYS[p.op];
    if (vk === undefined) return refuse({ error: 'unknown media action; use play_pause, next, previous or stop' });
    if (!sendKeys) return { ok: false, report: 'media keys are not available here', noLook: true };
    let r;
    try { r = await sendKeys([vk]); } catch (e) { return fail('sending the media key', e); }
    if (!r || !r.ok) return { ok: false, report: 'the ' + MEDIA_NAMES[p.op] + ' media key could not be sent' + (r && r.error ? ' (' + clip(r.error, 60) + ')' : '') + '; use the player itself', noLook: true };
    note(ctx, 'a media key', null);
    return { ok: true, report: 'pressed the ' + MEDIA_NAMES[p.op] + ' media key', noLook: true };
  }

  async function brightness(args, ctx) {
    const p = planned('brightness', args, ctx); if (!p || p.error) return refuse(p);
    const r = await ps(BRIGHTNESS_SCRIPT, briEnv({ set: p.level, change: p.change }), PS_MS);
    if (r.error) return { ok: false, report: 'could not reach the screen brightness (' + r.error + '); try again', noLook: true };
    const d = r.data;
    if (d.unsupported) return { ok: false, report: 'Windows cannot change the brightness of this monitor; use the buttons on the monitor itself', noLook: true };
    if (!d.ok) return { ok: false, report: 'could not change the screen brightness (' + clip(d.error, 100) + '); try open_settings display', noLook: true };
    const level = asLevel(d.level), was = asLevel(d.was), target = asLevel(d.target);
    if (!isLevel(level)) return { ok: false, report: 'the screen gave no brightness back; try again', noLook: true };
    if (p.read) return { ok: true, report: 'the screen brightness is ' + level + '%', noLook: true };
    if (target === was) return { ok: true, report: 'the screen brightness was already ' + level + '%', noLook: true };
    if (level === was) return { ok: false, report: 'the screen brightness stayed at ' + level + '%; this screen did not take the change, so try open_settings display', noLook: true };
    if (isLevel(was)) {
      note(ctx, 'changing the screen brightness', async () => {
        const u = await ps(BRIGHTNESS_SCRIPT, briEnv({ set: was, ifLevel: level }), PS_MS);
        if (u.error || !u.data.ok) return skipU('could not put the brightness back (' + clip(u.error || u.data.error || 'not supported', 60) + ')');
        if (u.data.held) return skipU('the brightness has been changed since, so I left it');
        return okU('put the screen brightness back to ' + u.data.level + '%');
      });
    }
    return { ok: true, report: 'the screen brightness is now ' + level + '%', noLook: true };
  }

  async function theme(args, ctx) {
    const p = planned('theme', args, ctx); if (!p || p.error) return refuse(p);
    const mode = p.mode === 'dark' ? 'dark' : 'light';
    const v = mode === 'dark' ? 0 : 1;
    const r = await ps(THEME_SCRIPT, themeEnv({ apps: v, system: v }), PS_COMPILE_MS);
    if (r.error) return { ok: false, report: 'could not change the theme (' + r.error + '); try again', noLook: true };
    const d = r.data;
    if (!d.ok) return { ok: false, report: 'could not change the theme (' + clip(d.error, 100) + '); try open_settings colors', noLook: true };
    const before = d.before || {}, after = d.after || {};
    const is = (x) => Number(x.apps) === v && Number(x.system) === v;
    if (is(before)) return { ok: true, report: 'Windows was already in ' + mode + ' mode', noLook: true };
    if (!is(after)) return { ok: false, report: 'tried to switch Windows to ' + mode + ' mode, but the setting did not change; try open_settings colors', noLook: true };
    const was = { apps: Number(before.apps), system: Number(before.system) };
    const wasWords = was.apps === was.system ? (was.apps === 0 ? 'dark mode' : 'light mode') : 'the mix it had before (' + (was.apps === 0 ? 'dark' : 'light') + ' apps, ' + (was.system === 0 ? 'dark' : 'light') + ' taskbar)';
    // Only values Windows itself writes (0 or 1) can be put back exactly; anything else is noted as not undoable.
    const exact = bit(was.apps) !== '' && bit(was.system) !== '';
    note(ctx, 'switching to ' + mode + ' mode', exact ? async () => {
      const u = await ps(THEME_SCRIPT, themeEnv({ apps: was.apps, system: was.system, ifApps: v, ifSystem: v }), PS_COMPILE_MS);
      if (u.error || !u.data.ok) return skipU('could not put the theme back (' + clip(u.error || u.data.error, 60) + ')');
      if (u.data.held) return skipU('the theme has been changed since, so I left it');
      return okU('put Windows back in ' + wasWords);
    } : null);
    return { ok: true, report: 'Windows is now in ' + mode + ' mode', noLook: true };
  }

  async function openSettings(args, ctx) {
    const p = planned('open_settings', args, ctx); if (!p || p.error) return refuse(p);
    const page = PAGES_BY_URI.get(String(p.uri));
    if (!page) return refuse({ error: 'that is not a Settings page I know' });     // only an address from the table, ever
    if (!openUri) return { ok: false, report: 'opening Settings is not available here', noLook: true };
    try { await openUri(page.uri); } catch (e) { return fail('opening Settings', e); }
    note(ctx, 'opening Settings', null);
    // Settings takes a moment to come up: the agent waits for the screen before it looks again (as after open_url).
    return { ok: true, report: page === HOME_PAGE ? 'opened Settings' : 'opened the ' + page.label + ' page in Settings', lookAfter: 500, settle: 2500, giveUp: 1200 };
  }

  async function power(args, ctx) {
    const p = planned('power', args, ctx); if (!p || p.error) return refuse(p);
    const op = POWER_OPS.includes(p.op) ? p.op : null;
    if (!op) return refuse({ error: 'unknown power action; use lock, sleep, sign_out, restart, shut_down or cancel' });
    if (op === 'sleep') {
      const r = await ps(SLEEP_SCRIPT, {}, SLEEP_MS);
      note(ctx, 'putting the PC to sleep', null);
      if (r.timedOut) return { ok: true, report: 'asked Windows to sleep; if the PC is still awake, use Start, Power, Sleep', noLook: true };
      if (r.error) return { ok: false, report: 'could not ask Windows to sleep (' + r.error + '); use Start, Power, Sleep', noLook: true };
      if (!r.data.ok) return { ok: false, report: 'Windows would not go to sleep (' + clip(r.data.error, 80) + '); use Start, Power, Sleep', noLook: true };
      if (!r.data.slept) return { ok: false, report: 'Windows did not go to sleep from here; use Start, Power, Sleep', noLook: true };
      return { ok: true, report: 'put the PC to sleep', noLook: true };
    }
    const cmd = POWER_COMMANDS[op];
    const r = await runCmd(cmd);
    if (r.error) return { ok: false, report: 'could not run ' + cmd.file + ' (' + r.error + ')', noLook: true };
    const said = clip(r.out, 100);
    if (op === 'lock') {
      if (r.code !== 0) return { ok: false, report: 'Windows did not lock (exit ' + r.code + '); press Windows+L', noLook: true };
      note(ctx, 'locking the PC', null);
      return { ok: true, report: 'locked the PC', noLook: true };
    }
    if (op === 'sign_out') {
      if (r.code !== 0) return { ok: false, report: 'Windows did not sign out (exit ' + r.code + (said ? ': ' + said : '') + ')', noLook: true };
      note(ctx, 'signing out', null);
      return { ok: true, report: 'signing out of Windows now', noLook: true };
    }
    if (op === 'restart' || op === 'shut_down') {
      const what = op === 'restart' ? 'restart' : 'shut down';
      if (r.code === SHUTDOWN_ALREADY_SCHEDULED) return { ok: false, report: 'a restart or shut down is already counting down; say "cancel the restart" first to change it', noLook: true };
      if (r.code === SHUTDOWN_USERS_SIGNED_IN) return { ok: false, report: 'Windows will not ' + what + ' while other people are signed in to this PC', noLook: true };
      if (r.code !== 0) return { ok: false, report: 'Windows did not schedule the ' + what + ' (exit ' + r.code + (said ? ': ' + said : '') + ')', noLook: true };
      scheduled = { op, at: now() };
      // The way back is real for 30 seconds: "undo that" calls it off.
      note(ctx, 'scheduling a ' + what, async () => {
        const u = await runCmd(POWER_COMMANDS.cancel);
        if (!u.error && u.code === 0) { scheduled = null; return okU('called off the ' + what); }
        if (!u.error && u.code === NO_SHUTDOWN_IN_PROGRESS) return skipU('the ' + what + ' was no longer counting down');
        return skipU('could not call off the ' + what + (u.error ? ' (' + u.error + ')' : ''));
      });
      return { ok: true, report: 'the PC will ' + what + ' in ' + POWER_DELAY_S + ' seconds; say "cancel the ' + what + '" to stop it', noLook: true };
    }
    // cancel
    if (r.code === NO_SHUTDOWN_IN_PROGRESS) { scheduled = null; return { ok: true, report: 'nothing was scheduled, so there was nothing to call off', noLook: true }; }
    if (r.code !== 0) return { ok: false, report: 'could not call it off (exit ' + r.code + (said ? ': ' + said : '') + ')', noLook: true };
    const what = scheduled ? (scheduled.op === 'restart' ? 'the restart' : 'the shut down') : 'the scheduled restart or shut down';
    scheduled = null;
    note(ctx, 'calling off a restart', null);
    return { ok: true, report: 'called off ' + what, noLook: true };
  }

  async function screenshot(args, ctx) {
    const p = planned('screenshot', args, ctx); if (!p || p.error) return refuse(p);
    // Whatever a plan says, the file goes straight into Pictures\Screenshots, as a .png.
    let pics = '';
    try { pics = picturesDir ? String(picturesDir() || '') : ''; } catch (_) { pics = ''; }
    if (!pics || !p.dir || !p.file || p.dir !== path.join(pics, 'Screenshots') || path.dirname(p.file) !== p.dir || path.extname(p.file).toLowerCase() !== '.png') return refuse({ error: 'that is not a place I save screenshots' });
    if (!capture) return { ok: false, report: 'taking a screenshot is not available here', noLook: true };
    let buf;
    try { buf = await capture(); } catch (e) { return fail('capturing the screen', e); }
    if (!buf || !buf.length) return { ok: false, report: 'the screen could not be captured, so no screenshot was saved; try again in a moment', noLook: true };
    try { if (!isDirPath(p.dir)) fs.mkdirSync(p.dir, { recursive: true }); } catch (e) { return fail('making the Screenshots folder', e); }
    let file = p.file, wrote = false;
    for (let i = 0; i < 3 && !wrote; i++) {
      if (i > 0 || exists(file)) file = freeName(p.dir, p.stem);      // something took the name since the plan
      if (!file) break;
      const why = denyReason(file, { write: true });
      if (why) return { ok: false, report: why, noLook: true };
      try { fs.writeFileSync(file, buf, { flag: 'wx' }); wrote = true; } catch (e) { if (e.code !== 'EEXIST') return fail('saving the screenshot', e); }
    }
    if (!wrote) return { ok: false, report: 'could not find a free name for the screenshot; give another name', noLook: true };
    const st = statOf(file);
    if (!st || st.size !== buf.length) return { ok: false, report: 'I saved the screenshot, but cannot see ' + nameOf(file) + ' on the disk afterwards, so it did not work. Check the Screenshots folder.', noLook: true, verified: false };
    // "Unchanged" means the same bytes: a size and a time can match an edit made within the same clock tick.
    const digest = sha256(buf), bytes = buf.length;      // the picture itself is not kept in the undo journal
    note(ctx, 'taking a screenshot', async () => {
      const s = statOf(file);
      if (!s) return skipU(nameOf(file) + ' is already gone');
      let same = false;
      try { same = s.size === bytes && sha256(fs.readFileSync(file)) === digest; } catch (_) { same = false; }
      if (!same) return skipU(nameOf(file) + ' has been changed since I saved it, so I left it');
      if (!trashAside || !(await canTrash(file))) return skipU(nameOf(file) + ' is on a drive without a Recycle Bin, so I left it');
      await trashAside(file);
      return okU('moved the screenshot ' + nameOf(file) + ' to the Recycle Bin');
    });
    return { ok: true, report: 'saved a screenshot to ' + file, path: file, noLook: true };
  }

  async function systemInfo(args, ctx) {
    const p = planned('system_info', args, ctx); if (!p || p.error) return refuse(p);
    const items = listOf(p.items).filter((k) => INFO_ITEMS.includes(k));
    if (!items.length) return refuse({ error: 'nothing to check' });
    const got = {};
    if (p.all) {
      const r = await ps(INFO_SCRIPTS.all, {}, INFO_ALL_MS);
      for (const k of items) got[k] = r.error ? { error: r.error } : { data: r.data[k] };
    } else {
      const rs = await Promise.all(items.map((k) => ps(INFO_SCRIPTS[k], {}, PS_MS)));
      items.forEach((k, i) => { got[k] = rs[i]; });
    }
    const lines = [], failed = [];
    for (const k of items) {
      const d = got[k] && got[k].data;
      let line = null;
      if (d && typeof d === 'object' && d.error == null && d.ok !== false) { try { line = SAY[k](d); } catch (_) { line = null; } }
      if (line) lines.push(line); else failed.push({ k, why: (d && d.error) || (got[k] && got[k].error) || 'no answer' });
    }
    const names = failed.map((f) => INFO_LABELS[f.k]).join(', ');
    if (!lines.length) return { ok: false, report: 'could not read ' + names + ' (' + clip(failed[0].why, 80) + '); try again', noLook: true };
    return { ok: true, report: lines.join('; ') + (failed.length ? '; could not read ' + names : ''), noLook: true };
  }

  // Never throws: an ordinary failure is a report.
  const guard = (name, fn) => async (args, ctx) => {
    try { return await fn(args || {}, ctx || {}); }
    catch (e) { say('[controls] ' + name + ' failed: ' + (e && e.message)); return fail(name.replace(/_/g, ' '), e); }
  };
  const actions = {
    volume: guard('volume', volume),
    media: guard('media', media),
    brightness: guard('brightness', brightness),
    theme: guard('theme', theme),
    open_settings: guard('open_settings', openSettings),
    power: guard('power', power),
    screenshot: guard('screenshot', screenshot),
    system_info: guard('system_info', systemInfo),
  };

  // The card for a plan: null (go ahead) or { title, detail, firm } (firm = a spoken yes is not enough).
  function preview(p) {
    if (!p || p.error || p.kind !== 'power') return null;
    if (p.op === 'sleep') return { title: 'Put this PC to sleep?', detail: 'Open work stays as it is.', firm: false };
    if (p.op === 'sign_out') return { title: 'Sign out of Windows?', detail: 'Every open app closes. Save your work first.', firm: true };
    if (p.op === 'restart') return { title: 'Restart this PC?', detail: 'In ' + POWER_DELAY_S + ' seconds. Open apps close without asking to save. Say "cancel the restart" to stop it.', firm: true };
    if (p.op === 'shut_down') return { title: 'Shut down this PC?', detail: 'In ' + POWER_DELAY_S + ' seconds. Open apps close without asking to save. Say "cancel the shut down" to stop it.', firm: true };
    return null;
  }

  // The verb line for the task list, or null when the action is not one of these.
  function stepLine(name, args) {
    const a = args && typeof args === 'object' ? args : {};
    switch (String(name || '')) {
      case 'volume': { const p = planVolume(a); if (p.error) return 'Changing the volume'; if (p.read) return 'Checking the volume'; if (p.mute === true) return 'Muting the sound'; if (p.level === null && p.change === null) return 'Unmuting the sound'; return 'Changing the volume'; }
      case 'media': { const p = planMedia(a); return p.error ? 'Pressing a media key' : MEDIA_LINES[p.op]; }
      case 'brightness': { const p = planBrightness(a); return !p.error && p.read ? 'Checking the screen brightness' : 'Changing the screen brightness'; }
      case 'theme': { const p = planTheme(a); return p.error ? 'Changing the theme' : 'Switching to ' + p.mode + ' mode'; }
      case 'open_settings': { const f = findSettingsPage(a.page); return f.page && f.page !== HOME_PAGE ? 'Opening ' + f.page.label + ' settings' : 'Opening Settings'; }
      case 'power': { const p = planPower(a); return p.error ? 'Changing the power state' : POWER_LINES[p.op]; }
      case 'screenshot': return 'Taking a screenshot';
      case 'system_info': { const p = planInfo(a); return !p.error && !p.all && p.items.length === 1 ? INFO_LINES[p.items[0]] : 'Checking this PC'; }
      default: return null;
    }
  }

  return { actions, plan, preview, stepLine, names: Object.keys(actions) };
}

module.exports = {
  createControls, findSettingsPage, cleanShotName,
  VOLUME_SCRIPT, BRIGHTNESS_SCRIPT, THEME_SCRIPT, SLEEP_SCRIPT, INFO_SCRIPTS, ALL_SCRIPTS,
  SETTINGS_PAGES, MEDIA_KEYS, POWER_COMMANDS, POWER_DELAY_S, RESTART_MESSAGE, SHUTDOWN_MESSAGE,
};
