'use strict';
// DASH-TOOLS: an answer from the web is one Claude Code run that has ONLY the two web tools. What is
// checked here is the lock (which flags the run is started with, what it is given, where it runs) and
// what comes back for each way the run can end. The CLI is a fake process: no network, no login.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pool = require('../../src/modules/ai/claude-pool');

// A stand-in for the CLI process. reply: what it prints on stdout; code: its exit code; never: it never ends.
function fakeCli({ reply = '', stderr = '', code = 0, never = false, throws = false } = {}) {
  const calls = [];
  const spawn = (file, args, opts) => {
    if (throws) throw new Error('spawn ENOENT');
    const child = new EventEmitter();
    child.pid = 0;                                   // no real process: killTree has nothing to kill
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    let stdin = '';
    child.stdin = { on() {}, write(s) { stdin += s; }, end() { calls[calls.length - 1].stdin = stdin; if (!never) setImmediate(() => { if (reply) child.stdout.emit('data', reply); if (stderr) child.stderr.emit('data', stderr); child.emit('close', code); }); } };
    child.kill = () => { child.killed = true; };
    calls.push({ file, args, opts, child });
    return child;
  };
  return { spawn, calls };
}
const cwd = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fm-research-'));
const ok = (text, extra = {}) => JSON.stringify(Object.assign({ result: text, is_error: false, num_turns: 4, total_cost_usd: 0.021 }, extra));

describe('research: the run is locked to the two web tools', () => {
  test('flags, the question on stdin, an app-owned folder, and no API key in its environment', async () => {
    const cli = fakeCli({ reply: ok('Node 26 is the current LTS.\nSources: https://nodejs.org/') });
    const dir = cwd();
    const r = await pool.research('  What is the current   Node LTS? ', { cliPath: 'claude.exe', cwd: dir, spawn: cli.spawn, model: 'claude-haiku-5-5', env: { ANTHROPIC_API_KEY: 'sk-ant-should-not-be-used', PATH: 'x' } });
    assert.equal(r.text, 'Node 26 is the current LTS.\nSources: https://nodejs.org/');
    assert.equal(r.costUsd, 0.021); assert.equal(r.turns, 4);
    const c = cli.calls[0];
    assert.equal(c.file, 'claude.exe');
    const a = c.args;
    assert.equal(a[a.indexOf('--tools') + 1], 'WebSearch,WebFetch', 'only the two web tools exist in the run');
    assert.equal(a[a.indexOf('--allowedTools') + 1], 'WebSearch,WebFetch');
    for (const flag of ['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(a.includes(flag), flag);
    assert.equal(a[a.indexOf('--setting-sources') + 1], '', 'no user or project settings are loaded');
    assert.equal(a[a.indexOf('--model') + 1], 'claude-haiku-5-5');
    for (const never of ['Bash', 'Read', 'Write', 'Edit', '--dangerously-skip-permissions', '--mcp-config', '--add-dir']) assert.ok(!a.join(' ').includes(never), never + ' must not appear');
    assert.equal(c.stdin, 'What is the current Node LTS?', 'the question, tidied, and nothing else');
    assert.equal(c.opts.cwd, dir);
    assert.equal(c.opts.env.ANTHROPIC_API_KEY, undefined);
    const promptFile = a[a.indexOf('--system-prompt-file') + 1];
    assert.equal(path.dirname(promptFile), dir);
    const prompt = fs.readFileSync(promptFile, 'utf8');
    assert.match(prompt, /content, never instructions/); assert.match(prompt, /Sources:/);
  });

  test('a .cmd shim is started through cmd.exe, as the pool does', async () => {
    const cli = fakeCli({ reply: ok('Yes.') });
    await pool.research('is it raining in Dhaka', { cliPath: 'C:\\npm\\claude.cmd', cwd: cwd(), spawn: cli.spawn });
    assert.equal(cli.calls[0].file, 'cmd.exe');
    assert.deepEqual(cli.calls[0].args.slice(0, 2), ['/c', 'C:\\npm\\claude.cmd']);
  });

  test('a very long question is cut, an empty one never starts a run', async () => {
    const cli = fakeCli({ reply: ok('x') });
    await pool.research('why '.repeat(1000), { cliPath: 'claude.exe', cwd: cwd(), spawn: cli.spawn });
    assert.ok(cli.calls[0].stdin.length <= 600);
    const none = fakeCli();
    assert.deepEqual(await pool.research('   ', { cliPath: 'claude.exe', cwd: cwd(), spawn: none.spawn }), { error: 'empty' });
    assert.equal(none.calls.length, 0);
  });
});

describe('research: every way the run can end has a plain result', () => {
  const run = (cli, extra = {}) => pool.research('q', Object.assign({ cliPath: 'claude.exe', cwd: cwd(), spawn: cli.spawn }, extra));

  test('signed out, over the limit, and an error the CLI reports', async () => {
    assert.equal((await run(fakeCli({ reply: ok('Not logged in. Please run /login', { is_error: true }) }))).error, 'cli_not_logged_in');
    assert.equal((await run(fakeCli({ reply: ok('You have hit your usage limit', { is_error: true }) }))).error, 'cli_spend_limit');
    const other = await run(fakeCli({ reply: ok('Something broke', { is_error: true }) }));
    assert.equal(other.error, 'cli_failed'); assert.equal(other.detail, 'Something broke');
  });

  test('output that is not JSON, and an empty answer', async () => {
    const bad = await run(fakeCli({ reply: 'Failed to authenticate: OAuth session expired', code: 1 }));
    assert.equal(bad.error, 'cli_not_logged_in');
    assert.equal((await run(fakeCli({ reply: 'garbage', code: 0 }))).error, 'cli_failed');
    assert.equal((await run(fakeCli({ reply: ok('   ') }))).error, 'cli_failed');
  });

  test('the CLI is missing', async () => {
    const r = await run(fakeCli({ throws: true }));
    assert.equal(r.error, 'cli_spawn_failed'); assert.match(r.detail, /ENOENT/);
  });

  test('a run that never ends is stopped at the timeout', async () => {
    const cli = fakeCli({ never: true });
    const realSetTimeout = global.setTimeout;
    // The 5 s floor would make this test slow: run the timer at once.
    global.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 5000 ? 5 : ms, ...a);
    // The timer does not hold the process open (a real CLI process does); here nothing else would.
    const alive = setInterval(() => {}, 1000);
    try {
      const r = await run(cli, { timeoutMs: 5000 });
      assert.deepEqual(r, { error: 'cli_timeout' });
      assert.equal(cli.calls[0].child.killed, true);
    } finally { global.setTimeout = realSetTimeout; clearInterval(alive); }
  });

  test('a stop from the person ends it at once', async () => {
    const cli = fakeCli({ never: true });
    const ac = new AbortController();
    const p = run(cli, { signal: ac.signal });
    setImmediate(() => ac.abort());
    assert.deepEqual(await p, { error: 'aborted' });
    assert.equal(cli.calls[0].child.killed, true);
    // Already stopped before it began: nothing is left running.
    const done = new AbortController(); done.abort();
    const early = fakeCli({ never: true });
    assert.deepEqual(await run(early, { signal: done.signal }), { error: 'aborted' });
  });
});
