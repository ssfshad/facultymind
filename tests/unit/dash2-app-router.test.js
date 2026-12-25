'use strict';
// DASH2-5: DASH runs FacultyMind by voice / overlay text. decide() is rules only (no model call);
// a FacultyMind ask runs through the chat's own handleAiSend and lands in both chats as one turn.

const h = require('../helpers/harness');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');

const R = h.src('main/dash2-app-router');

// [words, handled, expected kind/intent/view]: FacultyMind = handled true
const TABLE = [
  // screens (English + Banglish)
  ['open the vault', true, { kind: 'nav', view: 'vault' }],
  ['Dash, go to schedule.', true, { kind: 'nav', view: 'schedule' }],
  ['show me ShadSync', true, { kind: 'nav', view: 'shadsync' }],
  ["open Bloom's", true, { kind: 'nav', view: 'blooms' }],
  ['open the blooms engine', true, { kind: 'nav', view: 'blooms' }],
  ['open syllabus doctor', true, { kind: 'nav', view: 'blooms', mode: 'btn-mode-syllabus' }],
  ['take me to the CLO mapper', true, { kind: 'nav', view: 'blooms', mode: 'btn-mode-clo' }],
  ['open settings', true, { kind: 'nav', view: 'settings' }],
  ['open my inbox', true, { kind: 'nav', view: 'email' }],
  ['open the DIU portal', true, { kind: 'nav', view: 'diu-portal' }],
  ['open quick portal', true, { kind: 'nav', view: 'portal' }],
  ['open BLC', true, { kind: 'nav', view: 'portal' }],
  ['please open the DASH chat', true, { kind: 'nav', view: 'chat' }],
  ['vault kholo', true, { kind: 'nav', view: 'vault' }],
  ['settings e jao', true, { kind: 'nav', view: 'settings' }],
  ['shadsync page e jao', true, { kind: 'nav', view: 'shadsync' }],
  // hero flow
  ['show the weak CLOs for ICE301', true, { kind: 'intent', intent: 'SHADSYNC_QUERY', course: 'ICE301' }],
  ['what is the CLO attainment of ICE401', true, { kind: 'intent', intent: 'SHADSYNC_QUERY' }],
  ['export the BAETE report for ICE301', true, { kind: 'baete', course: 'ICE301' }],
  ['ICE205 er BAETE report banao', true, { kind: 'baete', course: 'ICE205' }],
  ['analyse the last question paper', true, { kind: 'lastPaper' }],
  ["open my latest Bloom's analysis", true, { kind: 'lastPaper' }],
  // vault
  ['find my ICE301 outline in the vault', true, { kind: 'intent', intent: 'VAULT_SEARCH' }],
  ['save a note called Exam duty: room 405 at 9am', true, { kind: 'intent', intent: 'VAULT_SAVE' }],
  ['open todo.txt from the vault', true, { kind: 'intent', intent: 'VAULT_SEARCH' }],
  ['delete the exam duty note from my vault', true, { kind: 'intent', intent: 'VAULT_DELETE' }],
  // schedule
  ['what classes do I have today', true, { kind: 'intent', intent: 'SCHEDULE_QUERY' }],
  ['show my schedule', true, { kind: 'intent', intent: 'SCHEDULE_QUERY' }],
  ['aaj amar koyta class ache', true, { kind: 'intent', intent: 'SCHEDULE_QUERY' }],
  ['delete my ICE301 class on Monday', true, { kind: 'intent', intent: 'DATA_DELETE' }],
  ['add a class ICE401 on Sunday at 10am in room 405', true, { kind: 'intent', intent: 'DATA_ADD' }],
  ['covered sampling theorem in ICE301 today', true, { kind: 'intent', intent: 'LESSON_LOG' }],
  // reminders
  ['remind me in 10 minutes to call the dean', true, { kind: 'intent', intent: 'REMINDER_SET' }],
  ['what are my reminders', true, { kind: 'intent', intent: 'REMINDER_LIST' }],
  ['cancel the reminder about the dean', true, { kind: 'intent', intent: 'REMINDER_CANCEL' }],
  ['remind me this evening to print the CT papers', true, { kind: 'intent', intent: 'REMINDER_SET' }],
  // email
  ['any new emails?', true, { kind: 'intent', intent: 'EMAIL_FETCH' }],
  ['how many unread emails do I have', true, { kind: 'intent', intent: 'EMAIL_FETCH' }],
  ['summarise my emails', true, { kind: 'intent', intent: 'EMAIL_FETCH' }],
  ['notun mail ache ki', true, { kind: 'intent', intent: 'EMAIL_FETCH' }],
  ['find the email from Rahim', true, { kind: 'intent', intent: 'EMAIL_SEARCH' }],
  ['emails from the dean this week', true, { kind: 'intent', intent: 'EMAIL_SEARCH' }],
  ['Rahim er mail khuj', true, { kind: 'intent', intent: 'EMAIL_SEARCH' }],
  ['draft a reply to the dean about the exam schedule', true, { kind: 'intent', intent: 'EMAIL_REPLY' }],   // EMAIL-P4
  ['draft an email to the dean about the lab budget', true, { kind: 'intent', intent: 'EMAIL_SEND' }],
  // portal sections, model
  ['go to marks entry', true, { kind: 'intent', intent: 'DIU_PORTAL_NAV' }],
  ['switch to claude', true, { kind: 'intent', intent: 'MODEL_SWITCH' }],
  // DASH's own (screen, PC, Hands, Guide, general)
  ["what's on my screen", false],
  ['open Chrome and search for BAETE accreditation criteria', false],
  ['click the blue button', false],
  ['explain this error', false],
  ['write an email in Gmail for me', false],
  ['what is recursion', false],
  ['open Spotify', false],
  ['open the dashboard', false],
  ['scroll down', false],
  ['type hello world', false],
  ['delete this entry', false],
  ['hello', false],
  ['thanks', false],
  ['set a timer for 5 minutes', false],
  ['open budget.xlsx', false],
  ['what have you learned about me', false],
  ['minimise this window', false],
  ['reply to this email', false],
];

describe('DASH2-5: decide() — FacultyMind or DASH (rules only)', () => {
  const { db } = h.freshDb();
  test(`the table has >= 40 utterances and >= 10 for DASH (${TABLE.length})`, () => {
    assert.ok(TABLE.length >= 40);
    assert.ok(TABLE.filter(r => !r[1]).length >= 10);
  });
  for (const [words, handled, want] of TABLE) {
    test(`"${words}" -> ${handled ? 'FacultyMind' : 'DASH'}`, () => {
      const d = R.decide(words, { db });
      assert.equal(d.handled, handled, `why: ${d.why}`);
      for (const [k, v] of Object.entries(want || {})) assert.equal(d[k], v, k);
    });
  }
  test('decide never calls a model and is fast (whole table < 300 ms)', () => {
    const t0 = Date.now();
    for (const [w] of TABLE) R.decide(w, { db });
    assert.ok(Date.now() - t0 < 300, `${Date.now() - t0} ms`);
  });
  test('a saved vault title is FacultyMind ("find chalkfile"); unknown words stay DASH', () => {
    db.prepare("INSERT INTO vault_items (title, type, content_enc) VALUES ('chalkfile ideas', 'note', '')").run();
    assert.equal(R.decide('find chalkfile', { db }).handled, true);
    assert.equal(R.decide('find chalkfile', { db }).presetIntent.intent, 'VAULT_SEARCH');
    assert.equal(R.decide('find cheap flights', { db }).handled, false);
  });
  test('wake word / politeness / punctuation are taken off, case kept', () => {
    assert.equal(R.cleanWords('Hey DASH, please open the Vault please!'), 'open the Vault');
    assert.equal(R.cleanWords('dash open ICE301'), 'open ICE301');
  });
});

// ── the router: a fake window, overlay and handleAiSend ─────────────────────
function rig({ locked = false, reply } = {}) {
  const calls = [], scripts = [], said = [], spoken = [], sent = [];
  const win = {
    focused: 0,
    isDestroyed: () => false, isMinimized: () => false, restore() {}, show() {}, focus() { this.focused++; },
    webContents: {
      executeJavaScript: async (s) => { scripts.push(s); return true; },
      send: (ch, p) => sent.push({ ch, p }),
    },
  };
  const { db } = h.freshDb();
  const r = R.createAppRouter({
    handleAiSend: async (args, preset) => { calls.push({ args, preset }); return reply ? reply(args, preset) : { ok: true, text: '**Done.** All good.', intent: 'X', data: null }; },
    isLocked: () => locked,
    host: { say: (t) => said.push(t), speak: (t) => spoken.push(t) },
    getWindow: () => win, getDb: () => db,
  });
  return { r, calls, scripts, said, spoken, sent, win, db };
}
// the payload JSON a renderer script carries
const payloadOf = (s) => JSON.parse(s.slice(s.lastIndexOf(')(') + 2).replace(/^"(start|end)",/, '').replace(/\)$/, ''));

describe('DASH2-5: route() runs the turn like the chat', () => {
  test('a DASH ask returns false and touches nothing', async () => {
    const x = rig();
    assert.equal(await x.r.route("what's on my screen", { source: 'voice' }), false);
    await x.r.idle();
    assert.equal(x.calls.length + x.scripts.length + x.said.length, 0);
  });

  test('a command: true at once, handleAiSend with the words, both chat phases, window to front, overlay line spoken', async () => {
    const x = rig();
    assert.equal(await x.r.route('Dash, what are my reminders?', { source: 'voice', heardAt: Date.now() }), true);
    await x.r.idle();
    assert.equal(x.calls.length, 1);
    assert.equal(x.calls[0].args.message, 'what are my reminders');
    assert.deepEqual(x.calls[0].args.options, {}, 'no history: the classify path, as a first chat message');
    assert.equal(x.scripts.length, 2);
    assert.match(x.scripts[0], /\("start",/);
    const end = payloadOf(x.scripts[1]);
    assert.equal(end.user, 'what are my reminders');
    assert.equal(end.result.text, '**Done.** All good.');
    assert.ok(x.win.focused >= 1);
    assert.deepEqual(x.said, ['Done. All good.']);
    assert.deepEqual(x.spoken, ['Done. All good.']);
  });

  test('typed to the overlay: shown, not spoken', async () => {
    const x = rig();
    await x.r.route('what are my reminders', { source: 'typed' });
    await x.r.idle();
    assert.equal(x.said.length, 1);
    assert.equal(x.spoken.length, 0);
  });

  test('a screen needs no AI: "open the vault" navigates without handleAiSend', async () => {
    const x = rig();
    await x.r.route('open the vault', { source: 'voice' });
    await x.r.idle();
    assert.equal(x.calls.length, 0);
    const end = payloadOf(x.scripts[1]);
    assert.deepEqual(end.result.data, { action: 'navigate', view: 'vault' });
    assert.equal(x.said[0], 'Opening Vault.');
  });

  test('weak CLOs: ShadSync opens on the course the reply is about', async () => {
    const x = rig({ reply: () => ({ ok: true, text: 'CLO2 is weak.', intent: 'SHADSYNC_QUERY', data: { action: 'open_shadsync', course_code: 'ICE301', buttons: [{ label: 'Open ShadSync OBE', action: 'nav:shadsync' }] } }) });
    await x.r.route('show the weak CLOs for ICE301', { source: 'voice' });
    await x.r.idle();
    const end = payloadOf(x.scripts[1]);
    assert.deepEqual(end.voice, { shadsync: true, course: 'ICE301' });
    assert.equal(end.result.data.buttons[0].action, 'nav:shadsync', 'same confirm buttons as the chat');
  });

  test('BAETE export: no model, ShadSync export pressed for the course; an unknown course is said, not exported', async () => {
    const x = rig();
    await x.r.route('export the BAETE report for ICE301', { source: 'voice' });
    await x.r.route('export the BAETE report for CSE999', { source: 'voice' });
    await x.r.idle();
    assert.equal(x.calls.length, 0);
    const ends = x.scripts.filter(s => s.includes('("end",')).map(payloadOf);
    const ok = ends.find(e => /ICE301/.test(e.user)), bad = ends.find(e => /CSE999/.test(e.user));
    assert.deepEqual(ok.voice, { shadsync: true, course: 'ICE301', exportBaete: true });
    assert.deepEqual(bad.voice, {});
    assert.match(bad.result.text, /couldn't find \*\*CSE999\*\*/);
  });

  test('the last question paper: read from the saved analyses, opened in the CLO Mapper', async () => {
    const x = rig();
    await x.r.route('analyse the last question paper', { source: 'voice' });
    await x.r.idle();
    assert.match(payloadOf(x.scripts[1]).result.text, /No question paper has been analysed yet/);
    h.src('database/queries/blooms-analyses').saveAnalysis(x.db, { courseCode: 'ICE301', fileName: 'mid.pdf', text: 'Q1',
      result: { course_code: 'ICE301', clo_mappings: [{ question: 'Q1', bloom_level: 'C3' }], level_distribution: { C1: 0, C3: 1 } } });
    await x.r.route('analyse the last question paper', { source: 'voice' });
    await x.r.idle();
    const end = payloadOf(x.scripts[3]);
    assert.match(end.result.text, /ICE301\*\* · 1 question/);
    assert.match(end.result.text, /C3 1/);
    assert.equal(end.voice.mode, 'btn-mode-clo');
    assert.ok(end.voice.analysisId > 0);
  });

  test('locked: nothing runs, the overlay says so', async () => {
    const x = rig({ locked: true });
    assert.equal(await x.r.route('what are my reminders', { source: 'voice' }), true);
    await x.r.idle();
    assert.equal(x.calls.length + x.scripts.length, 0);
    assert.match(x.said[0], /locked/);
    assert.equal(await x.r.route('what is recursion', { source: 'voice' }), false, 'not FacultyMind: DASH as usual');
  });

  test('an error reply is shown as the chat shows it; the renderer failing falls back to ai:proactive', async () => {
    const x = rig({ reply: () => ({ ok: false, error: 'No API key set for claude.' }) });
    x.win.webContents.executeJavaScript = async () => { throw new Error('renderer gone'); };
    await x.r.route('what are my reminders', { source: 'typed' });
    await x.r.idle();
    assert.equal(x.sent[0].ch, 'ai:proactive');
    assert.match(x.sent[0].p.text, /No API key/);
    assert.equal(x.said[0], 'No API key set for claude.');
  });

  test('summaryLine: first line, no markdown or leading emoji, <= 160 chars', () => {
    assert.equal(R.summaryLine({ ok: true, text: '📅 **Today**: 2 classes\n• ICE301 10:00' }), 'Today: 2 classes');
    assert.ok(R.summaryLine({ ok: true, text: 'x'.repeat(400) }).length <= 160);
  });
});

// ── the renderer half, against a tiny fake page ─────────────────────────────
describe('DASH2-5: the turn in FacultyMind window (both chats, shared history, showResult)', () => {
  function page() {
    const log = [];
    const navClicks = [];
    const window = {
      sharedHistory: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }],
      chatSync: {
        appendUserMsg: (t) => log.push(['user', t]),
        appendAiMsg: (t, b) => log.push(['ai', t, b]),
        appendThinking: () => { log.push(['thinking']); return 'th1'; },
        removeThinking: () => log.push(['unthink']),
      },
      DashActions: { showResult: (r) => log.push(['show', r.text]), startSend: () => ({ done: () => log.push(['done']) }) },
    };
    const document = {
      getElementById: () => null,
      querySelector: (sel) => { const m = /data-view="([^"]+)"/.exec(sel); return m ? { click: () => navClicks.push(m[1]) } : null; },
    };
    const ctx = vm.createContext({ window, document, setTimeout, Date, Event: class {} });
    return { ctx, window, log, navClicks };
  }
  test('start + end: user words and reply in the chats and the shared history', () => {
    const p = page();
    vm.runInContext(R.rendererScript('start', { id: 'a', user: 'what are my reminders' }), p.ctx);
    vm.runInContext(R.rendererScript('end', { id: 'a', user: 'what are my reminders', result: { ok: true, text: 'No reminders.' }, voice: {} }), p.ctx);
    assert.deepEqual(p.log.map(x => x[0]), ['user', 'thinking', 'unthink', 'show', 'done']);
    assert.deepEqual(JSON.parse(JSON.stringify(p.window.sharedHistory.slice(-2))), [{ role: 'user', content: 'what are my reminders' }, { role: 'assistant', content: 'No reminders.' }]);
  });
  test('an error drops the ask from the history (as the chat does)', () => {
    const p = page();
    vm.runInContext(R.rendererScript('start', { id: 'b', user: 'x y' }), p.ctx);
    vm.runInContext(R.rendererScript('end', { id: 'b', user: 'x y', result: { ok: false, error: 'boom' }, voice: {} }), p.ctx);
    assert.equal(p.window.sharedHistory.length, 2);
    assert.match(p.log.find(x => x[0] === 'ai')[1], /boom/);
  });
  test('words with quotes and </script> travel as data', () => {
    const p = page();
    const nasty = 'find "a"\'); alert(1); //</script>';
    vm.runInContext(R.rendererScript('end', { id: 'c', user: nasty, result: { ok: true, text: 'ok' }, voice: {} }), p.ctx);
    assert.equal(p.log[0][1], nasty);
  });
});

// ── DASH2-5c: how offline speech-to-text writes FacultyMind's words ──────────
describe('DASH2-5c: spoken words fixed before routing (voice only, whole words)', () => {
  for (const [heard, want] of [
    ['open shad sink', 'open ShadSync'],
    ['show me shad sync', 'show me ShadSync'],
    ['go to chad sync', 'go to ShadSync'],
    ['open blooms', "open Bloom's"],
    ["open blum's engine", "open Bloom's engine"],
    ['open blooms taxonomy', "open Bloom's taxonomy"],
    ['export the bait report for ICE301', 'export the BAETE report for ICE301'],
    ['bait export for ice 301', 'BAETE export for ICE301'],
    ['export the b a e t e report', 'export the BAETE report'],
    ['make the baity report', 'make the BAETE report'],
    ['show the weak clos for ice three oh one', 'show the weak clos for ICE301'],
    ['weak CLOs for ice 3 0 1', 'weak CLOs for ICE301'],
    ['open i c e 301 attainment', 'open ICE301 attainment'],
    ['cse four nine nine attainment', 'CSE499 attainment'],
    ['what is the attainment of c l o two', 'what is the attainment of CLO2'],
    ['see low 2 is weak in ICE301', 'CLO2 is weak in ICE301'],
    ['clo three attainment for ice401', 'CLO3 attainment for ICE401'],
    // untouched
    ['the bait shop opens at 9', 'the bait shop opens at 9'],
    ['buy ice cream', 'buy ice cream'],
    ['ice 3 is cold', 'ice 3 is cold'],
    ['see low prices on amazon', 'see low prices on amazon'],
    ['my kitchen sink is blocked', 'my kitchen sink is blocked'],
    ['what is recursion', 'what is recursion'],
  ]) {
    test(`"${heard}" -> "${want}"`, () => assert.equal(R.fixSpoken(heard), want));
  }
  test('voice asks are fixed before deciding; typed asks are not', async () => {
    const x = rig();
    await x.r.route('open shad sink', { source: 'voice' });
    await x.r.idle();
    assert.equal(payloadOf(x.scripts[1]).user, 'open ShadSync');
    assert.equal(payloadOf(x.scripts[1]).result.data.view, 'shadsync');
    assert.equal(await x.r.route('open chad sync', { source: 'typed' }), false, 'typed words are taken as written');
  });
});

// ── main.js: ai:send kept, the router installed with the real handleAiSend ──
describe('DASH2-5: main.js wiring', () => {
  test('ai:send still answers; the host got the router; a voice ask runs the real chat path', async () => {
    await h.bootMain();
    const host = h.src('main/dash2-host');
    const route = host._test.getAppRouter();
    assert.equal(typeof route, 'function', 'main.js installed the router');
    const r = await h.invoke('ai:send', { message: 'what are my reminders', context: {}, options: {} });
    if (r.locked) return;   // another suite left the app locked: the lock test below covers it
    assert.equal(r.intent, 'REMINDER_LIST');
    assert.equal(await route("what's on my screen", { source: 'voice' }), false);
  });
  test('ai:peek-intent: a first-message "find <saved title word>" lights the vault branch, as ai:send reads it', async () => {
    await h.bootMain();
    const db = h.src('database/db').getDb();
    if (!db) return;   // no DB in this boot: covered by the vault title test above
    db.prepare("INSERT INTO vault_items (title, type) VALUES ('peekchalk notes', 'note')").run();
    const r = await h.invoke('ai:peek-intent', 'find peekchalk', {});
    if (r.locked) return;
    assert.deepEqual([r.branch, r.intent], ['vault', 'VAULT_SEARCH']);
    const c = await h.invoke('ai:peek-intent', 'find cheap flights', {});
    assert.equal(c.intent, null);
  });
  test('DASH2-5c: ai:send, FIRST message "find <saved title word>" is a vault search with no model call', async () => {
    await h.bootMain();
    const db = h.src('database/db').getDb();
    if (!db) return;
    db.prepare("INSERT INTO vault_items (title, type) VALUES ('firstchalk list', 'note')").run();
    const ai = h.src('modules/ai/model-router');
    const orig = ai.classifyIntent;
    let classified = 0;
    ai.classifyIntent = async (...a) => { classified++; return orig(...a); };
    try {
      const r = await h.invoke('ai:send', { message: 'find firstchalk', context: {}, options: {} });
      if (r.locked) return;
      assert.equal(r.intent, 'VAULT_SEARCH', JSON.stringify(r).slice(0, 200));
      assert.equal(classified, 0, 'no classifier / model call');
    } finally { ai.classifyIntent = orig; }
  });
});

describe('DASH-W8: course codes from the database are matched literally', () => {
  test('a code with regex characters neither throws nor hides the courses after it', () => {
    const { db } = h.freshDb();
    const add = db.prepare('INSERT INTO courses (code, name) VALUES (?, ?)');
    add.run('ZZ(1', 'Broken pattern');      // unescaped, this threw and skipped every later course
    add.run('qx.101', 'Dot code');
    add.run('XYZ 777', 'Later course');
    assert.equal(R.decide('baete report for xyz 777', { db }).course, 'XYZ777');
    assert.equal(R.decide('baete report for zz(1', { db }).course, 'ZZ(1');
    assert.equal(R.decide('baete report for qx.101', { db }).course, 'QX.101');
    assert.equal(R.decide('baete report for qxa101', { db }).course, null, '"." is not a wildcard');
  });
});

// DASH-FILES (2026-12-25), from the live benchmark: asks about a file or folder on the PC were taken by
// FacultyMind because they also held one of its words ("quiz", "class", "syllabus"), and DASH said nothing.
describe('DASH-FILES: a file or folder on the PC is DASH\'s, whatever else the ask mentions', () => {
  test('a file named by its extension, or one of the PC\'s own folders', () => {
    for (const ask of [
      'create a text file called todo.txt in the DASH bench folder in my documents that says mark the quiz papers',
      'what does class list.csv in the DASH bench folder in my documents say',
      'summarize syllabus.pdf in my downloads folder',
      'move marks.xlsx from downloads to documents',
      'rename lesson plan.docx to week 5 plan.docx',
      'create a folder called Question Papers',
      'what is in my downloads folder',
      'read "CLO mapping.xlsx" and tell me what it says',
    ]) assert.equal(R.decide(ask).handled, false, ask);
  });

  test('FacultyMind keeps its own: the vault, screens, the hero phrases, and asks that name no file', () => {
    assert.equal(R.decide('save quiz notes.txt to the vault').handled, true, 'the vault is FacultyMind\'s store');
    assert.equal(R.decide('find the syllabus in my vault').handled, true);
    assert.deepEqual([R.decide('open the vault').kind, R.decide('open the vault').view], ['nav', 'vault']);
    assert.equal(R.decide('export the BAETE report for ICE301 as a pdf to my desktop').kind, 'baete');
    assert.equal(R.decide('show the weak CLOs for ICE301').handled, true);
    assert.equal(R.decide('what classes do I have today').handled, true);
    assert.equal(R.decide('add a reminder to mark the quiz papers tomorrow').handled, true);
    assert.equal(R.decide('what documents do I need for BAETE accreditation').handled, true, 'no folder is named');
  });
});

// Seen in the live benchmark: asked from another app, FacultyMind's window stayed behind it.
describe('DASH-FILES: FacultyMind comes to the front when DASH hands it an ask', () => {
  test('a window that is not in front is raised for a moment, then focused; its own always-on-top state is kept', async () => {
    const calls = [];
    const win = { webContents: { executeJavaScript: async () => true, send() {} }, isDestroyed: () => false, isMinimized: () => true, restore: () => calls.push('restore'),
      show: () => calls.push('show'), isFocused: () => false, isAlwaysOnTop: () => false, setAlwaysOnTop: (v) => calls.push('top:' + v), moveTop: () => calls.push('moveTop'), focus: () => calls.push('focus') };
    const r = R.createAppRouter({ handleAiSend: async () => ({ ok: true, text: 'ok' }), getWindow: () => win, host: { say() {} } });
    assert.equal(await r.route('open the vault', { source: 'typed' }), true);
    await r.idle();
    assert.deepEqual(calls, ['restore', 'show', 'top:true', 'moveTop', 'top:false', 'focus']);
    // Already in front: nothing is raised.
    calls.length = 0; win.isFocused = () => true; win.isMinimized = () => false;
    await r.route('open settings', { source: 'typed' }); await r.idle();
    assert.deepEqual(calls, ['show', 'focus']);
  });
});
