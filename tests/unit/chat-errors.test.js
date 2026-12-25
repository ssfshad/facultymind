'use strict';
// SWEEP-CHAT-ERRORS (B-15): AI failures reached the teacher raw ("Error invoking remote method
// 'ai:send': …", "Something went wrong processing your request: Claude login call timed out (90 s)…"),
// and the ok:true failure text was stored in the history sent with every later message.
// Runs the real plainAiError / isFailedReply (chat.js) and checks both chats use them before the history.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const CHAT = read('chat.js');
const FLOAT = read('floating-chat.js');
const m = CHAT.match(/const FAILED_REPLY = [\s\S]*?\nfunction plainAiError\(raw\) \{[\s\S]*?\n\}\n/);
assert.ok(m, 'plainAiError not found in chat.js');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[0] + '\nglobalThis.plain = plainAiError; globalThis.failed = isFailedReply;', ctx);

test('raw errors become one plain sentence that says what to do next', () => {
  const cases = [
    ['Error invoking remote method \'ai:send\': Error: Claude CLI not available: spawn claude ENOENT', /not available on this computer.*Settings/],
    ['Something went wrong processing your request: Claude login call timed out (90 s): no answer started within 45 s', /did not answer in time.*Local AI/],
    ['Claude is not logged in. Run claude /login', /signed out/],
    ['FacultyMind is locked', /locked\. Enter your PIN/],
    ['connect ECONNREFUSED 127.0.0.1:11434', /not available/],
    ['401 invalid x-api-key', /key was not accepted/],
    ['SqliteError: no such table: foo', /could not answer that just now/],
    [undefined, /could not answer that just now/],
  ];
  for (const [raw, want] of cases) {
    const out = ctx.plain(raw);
    assert.match(out, want, String(raw));
    assert.doesNotMatch(out, /ENOENT|ECONN|Sqlite|invoking|\(90 s\)|spawn|11434/, 'no raw detail: ' + out);
    assert.doesNotMatch(out, /[\u{1F300}-\u{1FAFF}☀-➿]/u, 'no emoji: ' + out);
  }
});

test('the ok:true failure text is recognised; a normal reply is not', () => {
  assert.equal(ctx.failed('Something went wrong processing your request: boom'), true);
  assert.equal(ctx.failed('CLO2 is below target because Q3 and Q5 were weak.'), false);
  assert.equal(ctx.failed(undefined), false);
});

test('both chats check for a failure before the reply enters the history, and show no raw error', () => {
  for (const [name, src] of [['chat.js', CHAT], ['floating-chat.js', FLOAT]]) {
    const check = src.search(/isFailedReply\(result\.text\)/);
    const push = src.search(/sharedHistory\.push\(result\.keepLocal/);
    assert.ok(check > 0 && push > check, name + ': the failure check comes before the history push');
    // err.message only ever goes through plainAiError, never straight into a bubble
    for (const call of src.match(/appendAiMsg\([^\n]*/g) || []) {
      if (/err\.message|result\.error|r\.error/.test(call)) assert.match(call, /plainAiError\(|\/locked\/i\.test|\/key\|401\|403\/i\.test/, name + ': raw error in ' + call);
    }
    assert.doesNotMatch(src, /appendAiMsg\('⚠️ ' \+ \(result\.error/, name + ': no raw result.error');
    assert.doesNotMatch(src, /appendAiMsg\(`⚠️ \$\{result\.error/, name + ': no raw result.error');
  }
});
