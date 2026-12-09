'use strict';
// DICTATION-DUP (Shad, 2026-12-09): Ctrl+Win dictation typed the same line twice. The helper pasted
// it (Ctrl+V), could not see it in the field's read-back (chat boxes, rich editors), and typed it
// again with SendKeys. Dictation now asks for noRetype; the helper never types an unconfirmed paste
// again for it. A second fix: the end of one press no longer clears the dictation mode of the next.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const Dictation = require('../companion/src/dictation');

const HANDS = path.join(__dirname, '..', 'companion', 'src', 'reflex', 'hands.ps1');
const INDEX = path.join(__dirname, '..', 'companion', 'index.js');

test('dictation asks the helper never to retype a paste', () => {
  assert.deepEqual(Dictation.typeRequest('Hello there.'), { text: 'Hello there.', noRetype: true });
});

// The helper's decision after Ctrl+V, run in PowerShell on its own (hands.ps1 itself is never run:
// it would press Ctrl+V). The function text is taken out of hands.ps1 with the PowerShell parser.
function pasteOutcome(cases) {
  const enc = (s) => Buffer.from(s, 'utf16le').toString('base64');
  const lines = cases.map((c) => {
    const q = (v) => (v === null ? '$null' : v === true ? '$true' : v === false ? '$false' : "'" + String(v).replace(/'/g, "''") + "'");
    return 'Paste-Outcome ' + [q(c.verified), q(c.before), q(c.after), c.text.includes('\n') ? '"' + c.text.replace(/\n/g, '`n') + '"' : q(c.text), q(Boolean(c.noRetype))].join(' ');
  });
  const ps = '$e=$null;$t=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile(\'' + HANDS.replace(/'/g, "''") + '\',[ref]$t,[ref]$e);' +
    'if($e -and $e.Count){"PARSEERR "+$e[0].Message;exit};$f=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq "Paste-Outcome"},$true) | Select-Object -First 1;' +
    'if(-not $f){"NOFUNC";exit};. ([ScriptBlock]::Create($f.Extent.Text));' + lines.map((l) => '(' + l + ')').join(';');
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc(ps)], { encoding: 'utf8' }).trim().split(/\r?\n/);
}

test('after a paste the field cannot confirm, dictation is not typed a second time', { skip: process.platform !== 'win32' && 'PowerShell only' }, () => {
  const out = pasteOutcome([
    // a chat box whose read-back does not follow the paste: before == after
    { verified: false, before: '', after: '', text: 'Hello there.' },                     // other callers: unchanged (retype)
    { verified: false, before: '', after: '', text: 'Hello there.', noRetype: true },     // dictation: never twice
    { verified: false, before: 'abc', after: 'abc', text: 'Hi', noRetype: true },
    { verified: true, before: '', after: 'Hi', text: 'Hi', noRetype: true },
    { verified: null, before: null, after: null, text: 'Hi', noRetype: true },             // field cannot be read
    { verified: false, before: 'a', after: 'b', text: 'Hi' },                             // changed out of sight
    { verified: false, before: '', after: '', text: 'one\ntwo' },                          // multi-line: never SendKeys
  ]);
  assert.deepEqual(out, ['sendkeys', 'unconfirmed', 'unconfirmed', 'paste', 'paste', 'paste', 'none']);
});

// The installed app runs resources/win/hands.ps1 (dash2-host is standalone: getHands prefers resourcesPath/win).
test('the packaged hands.ps1 is the same as the source one', () => {
  const norm = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(norm(path.join(__dirname, '..', '..', '..', 'resources', 'win', 'hands.ps1')), norm(HANDS));
});

test('keys.text types with SendKeys only on the sendkeys outcome', () => {
  const src = fs.readFileSync(HANDS, 'utf8');
  const body = src.slice(src.indexOf("'keys.text' {"), src.indexOf("'keys.slow' {"));
  assert.match(body, /\$how = Paste-Outcome \$verified \$before \$v \$t \(\[bool\]\$req\.noRetype\)/);
  assert.match(body, /if \(\$how -eq 'sendkeys'\) \{/);
  assert.match(body, /-not \$pasted -and \$sent -and \$req\.noRetype/);
});

// ---- the real dictation functions from companion/index.js, with fakes around them ----
function loadDictation() {
  const src = fs.readFileSync(INDEX, 'utf8');
  const a = src.indexOf('function dictateContinues()');
  const b = src.indexOf('// Which words hold a sentence open', a);
  const c = src.indexOf('async function dictateFinish(pcm) {');
  const d = src.indexOf('\n}', c) + 2;
  assert.ok(a > 0 && b > a && c > 0 && d > c, 'dictation functions found in index.js');
  const typed = []; const commands = []; const hands = [];
  const ctx = {
    console, Buffer, Date, Promise, setTimeout, clearTimeout,
    Dictation,
    ptt: { held: false, mode: null, press: 0, startedAt: 0, heard: '', lastPartial: '', streaming: true, timer: null },
    dict: { latched: false, ignoreUp: false, st: null, buf: '', lastAt: 0, typedAny: false, queue: Promise.resolve() },
    PTT_TAP_MS: 300, DICTATE_LATCH_MAX_MS: 600000, PTT_MIN_BYTES: 11200, RMS_GATE: 0,
    flash() {}, send() {}, routeLog() {}, restoreKnotState() {}, rms16: () => 0, cleanTranscript: (t) => t,
    createSTT: () => ({ available: false }), store: { getSettings: () => ({}) },
    typed, commands, hands,
    // the helper: each keys.text waits until the test lets it finish
    getHands: () => ({ request: (op, params) => new Promise((resolve) => { hands.push({ op, params, done: () => { typed.push(params.text); resolve({ ok: true, how: 'unconfirmed', verified: false }); } }); }) }),
  };
  // what pttStart / pttStop / the listener do for a dictation press
  const glue = `
    var finals = [];
    function pttStart() { ptt.held = true; ptt.press++; ptt.startedAt = Date.now() - 1000; ptt.streaming = true; ptt.heard = ''; ptt.lastPartial = '';
      if (ptt.mode === 'dictate') { dict.st = dictateContinues() ? dict.st : null; dict.buf = ''; dict.typedAny = false; } }
    async function pttStop(reason) { if (!ptt.held) return; ptt.held = false; if (ptt.mode === 'dictate') { await dictateFinish(Buffer.alloc(0)); return; } commands.push('[stop ' + reason + ']'); }
    function joinFinal(text) { if (ptt.mode === 'dictate') { dictateSegment(text); return; } commands.push(text); }
    function getListener() { return { flush: async () => { const t = finals.splice(0); for (const x of t) joinFinal(x); } }; }
    function say(text) { ptt.heard = text; finals.push(text); }
  `;
  vm.createContext(ctx);
  vm.runInContext(glue + src.slice(a, b) + '\n' + src.slice(c, d) + '\nthis.api = { dictateDown, dictateUp, say, joinFinal };', ctx);
  return { ...ctx.api, ctx, typed, commands, hands };
}
const tick = () => new Promise((r) => setImmediate(r));

test('one held Ctrl+Win press types its words once, with noRetype', async () => {
  const D = loadDictation();
  D.dictateDown(); D.say('hello there'); D.dictateUp();
  await tick();
  assert.equal(D.hands.length, 1);
  assert.deepEqual(D.hands[0].params, { text: 'Hello there', noRetype: true });
  D.hands[0].done(); await tick(); await tick();
  assert.deepEqual(D.typed, ['Hello there']);
  assert.equal(D.ctx.ptt.mode, null);
});

test('a new Ctrl+Win press during the previous paste stays dictation, nothing goes to voice commands', async () => {
  const D = loadDictation();
  D.dictateDown(); D.say('first line period'); D.dictateUp();
  await tick();
  assert.equal(D.hands.length, 1);           // first paste still running
  D.dictateDown();                            // next line, pressed while it runs
  assert.equal(D.ctx.ptt.mode, 'dictate');
  D.hands[0].done(); await tick(); await tick();
  assert.equal(D.ctx.ptt.mode, 'dictate', 'the end of press 1 must not clear press 2');
  D.say('second line'); D.dictateUp();
  await tick();
  assert.equal(D.hands.length, 2);
  D.hands[1].done(); await tick(); await tick();
  assert.deepEqual(D.typed, ['First line.', ' Second line']);
  assert.deepEqual(D.commands, []);
  assert.equal(D.ctx.ptt.mode, null);
});
