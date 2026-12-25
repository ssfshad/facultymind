'use strict';
// SHELL-P3: a damaged database must not look like a fresh install (the audit's probe-dbfail.js, as a test).
// Through the real main.js on the harness's fake Electron, with a corrupt facultymind.db and two daily
// backups in the harness's temp userData (never the real profile). Own file: the file is damaged
// before main.js boots.

const h = require('../helpers/harness');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const userData = path.join(h.tmpRoot, 'userData');
const backups = path.join(userData, 'backups');
const DAMAGED = Buffer.alloc(8192, 7);   // a returning teacher's file, no longer a database

// A good database (the seeded demo, under the test student key) as an exported file and as two backups
const { db: seed, file: seedFile } = h.freshDb();
seed.pragma('journal_mode = DELETE');
seed.close();
const exported = path.join(h.tmpRoot, 'facultymind-export.db');
fs.copyFileSync(seedFile, exported);
fs.mkdirSync(backups, { recursive: true });
for (const d of ['2026-12-20', '2026-12-23']) fs.copyFileSync(seedFile, path.join(backups, `facultymind-${d}.db`));
fs.writeFileSync(path.join(userData, 'facultymind.db'), DAMAGED);

const logFile = path.join(userData, 'crash.log');
const readLog = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');

let boot;
before(async () => {
  boot = await h.bootMain();
  // the run's lines reach crash.log with its header, once the header's Ollama check has answered
  for (let i = 0; i < 400 && !readLog().includes('==== FacultyMind '); i++) await new Promise(r => setTimeout(r, 25));
});
after(() => h.src('modules/security/auth').endSession());
const keptFiles = () => fs.readdirSync(userData).filter(n => /^facultymind\.db\.damaged-\d{4}-\d{2}-\d{2}$/.test(n));

test('db:status says damaged, with the daily backups newest first for the recovery screen', async () => {
  const st = await h.invoke('db:status');
  assert.equal(st.ok, true);
  assert.equal(st.status, 'damaged');
  assert.equal(st.reason, 'corrupt');
  assert.equal(st.folder, userData);
  assert.deepEqual(st.backups.map(b => b.name), ['facultymind-2026-12-23.db', 'facultymind-2026-12-20.db']);
  assert.ok(st.backups.every(b => b.size > 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.date)));
});

test('it is not a first launch: no "Create your PIN" over the damaged data', async () => {
  assert.equal(await h.invoke('auth:is-first-launch'), false);
  assert.equal((await h.invoke('auth:setup-pin', '1234')).ok, false);
});

test('the PIN lock holds: with no readable database only the lock and recovery screens answer', async () => {
  for (const [ch, arg] of [['vault:get'], ['keys:save', { service: 'claude', key: 'sk-ant-x' }], ['email:fetch'], ['ai:send', { message: 'hi', context: {} }]]) {
    const r = await h.invoke(ch, arg);
    assert.equal(r && r.locked, true, `${ch} answered with no database`);
  }
});

test('the AI router and the other modules loaded, each on its own', async () => {
  assert.equal(await h.invoke('ai:get-active-model'), 'claude-login', 'the router answers (the old fallback said "claude")');
  assert.doesNotMatch(readLog(), /did not load/);
  assert.match(readLog(), /\[db\] not opened: damaged \(corrupt, SQLITE_NOTADB\)/);
});

test('a file that is not a FacultyMind database changes nothing: still damaged, nothing moved', async () => {
  const bogus = path.join(h.tmpRoot, 'bogus.db');
  fs.writeFileSync(bogus, 'not a database');
  h.dialogQueue.open.push({ canceled: false, filePaths: [bogus] });
  assert.deepEqual(await h.invoke('db:import'), { ok: false, error: 'Not a FacultyMind database' });
  assert.equal((await h.invoke('db:status')).status, 'damaged');
  assert.ok(fs.readFileSync(path.join(userData, 'facultymind.db')).equals(DAMAGED));
  assert.deepEqual(keptFiles(), []);
});

test('db:import of a good file works with no live database; the damaged file is kept beside it', async () => {
  h.dialogQueue.open.push({ canceled: false, filePaths: [exported] });
  assert.deepEqual(await h.invoke('db:import'), { ok: true });
  assert.equal((await h.invoke('db:status')).status, 'ok');
  const kept = keptFiles();
  assert.equal(kept.length, 1, 'renamed facultymind.db.damaged-<date>');
  assert.ok(fs.readFileSync(path.join(userData, kept[0])).equals(DAMAGED), 'kept byte for byte, never deleted');
  // the restored database works, through the modules loaded at start
  const courses = await h.invoke('diu:courses');
  assert.equal(courses.ok, true, courses.error);
  assert.ok(courses.courses.some(c => c.code.toLowerCase() === 'ice301'));
  const history = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }];
  const r = await h.invoke('ai:send', { message: 'What classes do I have today?', context: {}, options: { history } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.intent, 'SCHEDULE_QUERY');
  assert.match(readLog(), /\[db\] database restored from a file, the old file kept beside it/);
});

test('with a working database, start fresh refuses (there is nothing to start fresh from)', async () => {
  const r = await h.invoke('db:start-fresh');
  assert.equal(r.ok, false);
  assert.match(r.error, /working/);
  assert.equal(keptFiles().length, 1);
});

test('the daily backup main.js schedules after the start lands in <userData>\\backups, once a day', async () => {
  const timer = boot.captured.timeouts.find(t => t.ms === 15 * 1000);
  assert.ok(timer, 'a backup is scheduled shortly after the start');
  const made = await timer.fn();
  assert.match(made.file, /^facultymind-\d{4}-\d{2}-\d{2}\.db$/);
  assert.deepEqual(await timer.fn(), { skipped: 'today' });
  assert.ok(boot.captured.intervals.some(t => t.ms === 3 * 60 * 60 * 1000), 'and checked again every few hours');
  const st = await h.invoke('db:status');
  assert.equal(st.backups[0].name, made.file, 'the newest first');
  assert.equal(st.backups.length, 3);
});
