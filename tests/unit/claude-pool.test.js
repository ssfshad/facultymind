'use strict';
// DASH2-3: the one shared Claude-login pool (src/modules/ai/claude-pool.js) and
// model-router's sendClaudeLogin on top of it. All with a fake spawn: no real CLI.

const h = require('../helpers/harness');
const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { EventEmitter } = require('events');

const pool = h.src('modules/ai/claude-pool');
const router = h.src('modules/ai/model-router');
const guard = h.src('modules/security/pii-guard');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A fake spawn. Each child records its argv, the system prompt file's text and
 * what was written to stdin. reply(child) decides what it says; hold:true keeps
 * every child quiet until fake.release() is called.
 */
function fakeSpawn({ reply, hold = false } = {}) {
  const fake = { children: [], live: 0, peak: 0, held: [] };
  fake.spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.cmd = cmd; child.args = args; child.exitCode = null; child.input = '';
    const i = args.indexOf('--system-prompt-file');
    child.system = i >= 0 ? fs.readFileSync(args[i + 1], 'utf8') : null;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { if (child.exitCode == null) { child.exitCode = 1; fake.live -= 1; } };
    const answer = () => {
      const r = reply ? reply(child) : { text: 'OK' };
      if (r.spawnError) { child.emit('error', new Error(r.spawnError)); return; }
      if (r.text != null) {
        child.stdout.emit('data', JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: r.text } } }) + '\n');
        child.stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'success', result: r.text, usage: { input_tokens: 3, output_tokens: 2 } }) + '\n');
      } else {
        child.stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: r.error }) + '\n');
      }
      if (child.exitCode == null) { child.exitCode = 0; fake.live -= 1; }
      child.emit('close', 0);
    };
    child.stdin = { on() {}, write(s) { child.input += s; }, end() { if (hold) fake.held.push(answer); else setImmediate(answer); } };
    fake.live += 1; fake.peak = Math.max(fake.peak, fake.live);
    fake.children.push(child);
    return child;
  };
  fake.release = () => { for (const a of fake.held.splice(0)) a(); };
  return fake;
}

const userBlocks = (child) => JSON.parse(child.input.trim()).message.content;

afterEach(() => pool.resetPool());

describe('claude-pool: lock-down and singleton', () => {
  test('every process runs with no tools, MCP, plugins, settings or slash commands, and nothing saved', () => {
    const p = pool.createClaudePool({ cliPath: 'claude', spawn: () => { throw new Error('unused'); }, prewarm: false });
    const a = p.argv({ system: '' });
    for (const f of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--exclude-dynamic-system-prompt-sections'])
      assert.ok(a.includes(f), f);
    assert.equal(a[a.indexOf('--tools') + 1], '');
    assert.equal(a[a.indexOf('--setting-sources') + 1], '');
    assert.ok(!a.includes('--bare'), '--bare would skip the OAuth login');
    assert.ok(a.includes('stream-json'));
  });

  test('getPool() is one shared instance until reset; it starts no process on creation', () => {
    const fake = fakeSpawn();
    const a = pool.resetPool({ cliPath: 'claude', spawn: fake.spawn, prewarm: true });
    assert.equal(pool.getPool(), a);
    assert.equal(pool.getPool({ maxSpares: 9 }), a);
    assert.equal(fake.children.length, 0);
  });
});

describe('sendClaudeLogin on the shared pool (behind sendCloud / pii-guard)', () => {
  function useClaude() {
    const { db } = h.freshDb();
    guard.setDbSource(() => db);
    const was = router.getActiveModel();
    router.setActiveModel('claude-login');
    return () => router.setActiveModel(was);
  }

  test('system prompt rides in its file, history is flattened, an image goes as an image block, no --model flag', async () => {
    const fake = fakeSpawn({ reply: () => ({ text: 'Here you go' }) });
    pool.resetPool({ cliPath: 'claude', spawn: fake.spawn, prewarm: true });
    const restore = useClaude();
    try {
      const r = await router.send('What is in this picture?', {}, {
        systemPrompt: 'You are FacultyMind.',
        history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
        imageBase64: 'data:image/png;base64,iVBORw0KGgo=',
        [guard.IMAGE_CONSENT]: () => true,   // PRIV-IMAGE: main.js passes this after the teacher's yes for the picture
      });
      assert.equal(r.text, 'Here you go');
      assert.equal(r.model, 'claude-login');
      assert.equal(r.tokens, 5);
      const c = fake.children[0];
      assert.equal(c.system, 'You are FacultyMind.');
      assert.ok(!c.args.includes('--model'));
      const blocks = userBlocks(c);
      assert.deepEqual(blocks[0], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } });
      assert.equal(blocks[1].text, 'User: hi\n\nAssistant: hello\n\nUser: What is in this picture?');
      await wait(50);
      assert.equal(fake.children.length, 1, 'FacultyMind never starts a spare (warmNext:false)');
    } finally { restore(); }
  });

  test('student names/IDs are redacted in the stdin message and the system prompt', async () => {
    let seen;
    const fake = fakeSpawn({ reply: (child) => { seen = child; const tok = (child.input.match(/\[[A-Z_]+_\d+\]|<[^>]+>|\{\{[^}]+\}\}/) || [''])[0]; return { text: 'Noted ' + tok }; } });
    pool.resetPool({ cliPath: 'claude', spawn: fake.spawn });
    const restore = useClaude();
    try {
      const msg = 'add student Karim Hossain to ICE301, ID 201-15-1234';
      const r = await router.send(msg, {}, { systemPrompt: 'Context: student Karim Hossain, ID 201-15-1234.' });
      assert.ok(!seen.input.includes('Karim'), 'name not sent');
      assert.ok(!seen.input.includes('201-15-1234'), 'ID not sent');
      assert.ok(!seen.system.includes('Karim') && !seen.system.includes('201-15-1234'), 'system prompt redacted');
      assert.ok(r.redacted > 0);
    } finally { restore(); }
  });

  test('pool errors become the thrown errors callers knew', async () => {
    const restore = useClaude();
    try {
      let fake = fakeSpawn({ reply: () => ({ error: 'Not logged in · Please run /login' }) });
      pool.resetPool({ cliPath: 'claude', spawn: fake.spawn });
      await assert.rejects(router.send('hi', {}, { systemPrompt: 'x' }), /^Error: Claude login: Not logged in/);
      fake = fakeSpawn({ reply: () => ({ spawnError: 'spawn claude ENOENT' }) });
      pool.resetPool({ cliPath: 'claude', spawn: fake.spawn });
      await assert.rejects(router.send('hi', {}, { systemPrompt: 'x' }), /Claude CLI not available: spawn claude ENOENT/);
      pool.resetPool({ cliPath: 'claude', spawn: () => { throw new Error('boom'); } });
      await assert.rejects(router.send('hi', {}, { systemPrompt: 'x' }), /Claude CLI not available: boom/);
    } finally { restore(); }
  });
});

describe('claude-pool: spares and the background gate', () => {
  test('a run that asks for it leaves one warm spare for the same prompt; the next run takes it; close() kills spares', async () => {
    const fake = fakeSpawn();
    const p = pool.resetPool({ cliPath: 'claude', spawn: fake.spawn, prewarm: true });
    const r1 = await p.run({ system: 'guide prompt', content: 'one' });
    assert.equal(r1.warm, false);
    assert.equal(p.status().spares, 1);
    const r2 = await p.run({ system: 'guide prompt', content: 'two' });
    assert.equal(r2.warm, true);
    assert.equal(fake.children.length, 3);   // first, its spare (answered run two), the next spare
    pool.closePool();
    assert.equal(p.status().spares, 0);
    assert.equal(fake.live, 0, 'no process left running');
  });

  test('never more than 2 spares (DASH warms guide, Hands and answer: the oldest goes)', async () => {
    const fake = fakeSpawn();
    const p = pool.resetPool({ cliPath: 'claude', spawn: fake.spawn, prewarm: true });
    for (const s of ['guide', 'hands', 'answer']) p.warm({ system: s });
    assert.equal(p.status().spares, 2);
    assert.equal(fake.live, 2);
  });

  test('checkpoint: background runs wait 2 at a time; a chat call and a DASH guide call still run at once', async () => {
    const fake = fakeSpawn({ hold: true });
    const p = pool.resetPool({ cliPath: 'claude', spawn: fake.spawn, prewarm: false });
    const bg = [1, 2, 3, 4, 5].map((i) => p.run({ system: 'trainer', content: 'bg ' + i, background: true }));
    const chat = p.run({ system: 'chat', content: 'hello' });
    const guide = p.run({ system: 'guide', content: 'next step' });
    await wait(10);
    assert.equal(fake.live, 4, '2 background + chat + guide');
    assert.equal(p.status().bgQueued, 3);
    while (fake.held.length) { fake.release(); await wait(10); }
    const all = await Promise.all([...bg, chat, guide]);
    assert.ok(all.every((r) => r.text === 'OK'));
    assert.equal(fake.peak, 4, 'process count stays bounded');
    assert.equal(fake.children.length, 7);
  });
});
