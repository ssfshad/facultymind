'use strict';
// DASH-BLIND, DASH-CANT, DASH-TAINT and the action modules beside system.js, through the REAL agent loop:
// the model is scripted, everything else is the shipped code (the loop, the reply parser, the prompt, the
// approval cards, the file actions on a temp folder). What is checked is what the person would notice:
// no screenshot is taken for a task that never touches the screen, nothing on the screen is acted on unseen,
// "I cannot do that" ends with a way forward, and a task that has read a file asks before sending to the web.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HandsAgent, needsEyes } = require('../companion/src/hands/agent');
const { createActions } = require('../companion/src/hands/actions');
const { createSystem } = require('../companion/src/hands/system');
const { SYSTEM, systemFor, userTurn, EXTRA_ACTIONS } = require('../companion/src/hands/prompt');
const { parseTags, AgentStream } = require('../companion/src/hands/reply');
const consent = require('../companion/src/hands/consent');

const NOTEPAD = { hwnd: 5, title: 'Untitled - Notepad', process: 'notepad' };
const CHROME = { hwnd: 9, title: 'Example Domain - Google Chrome', process: 'chrome' };

// replies: what the model says, step by step. opts: needsLook, onCard, extras, provider, noGlance.
function harness(replies, opts = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-blind-'));
  const home = path.join(base, 'Users', 'tester'); const bin = path.join(base, 'bin');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'AppData']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  let clip = 'copied words';
  const system = createSystem({
    home, userData: path.join(home, 'AppData', 'DASH'), getPath: (n) => path.join(home, n[0].toUpperCase() + n.slice(1)),
    trash: async (p) => fs.renameSync(p, path.join(bin, path.basename(p))), driveKind: async () => 'Fixed',
    clipboard: { readText: () => clip, writeText: (t) => { clip = t; } },
  });
  const sent = [];            // what went to the keyboard and mouse
  const opened = [];          // addresses handed to the browser
  let front = NOTEPAD;        // the window in front: the browser, once an address has been opened
  const hands = { request: async (op, p) => { sent.push([op, p]); if (op === 'win.activate') return { ok: true, found: true, hwnd: front.hwnd }; if (op === 'keys.text') return { ok: true, verified: true, window: front.title }; return { ok: true }; } };
  const probe = { request: async (op) => (op === 'fg' ? front : {}) };
  const actions = createActions({ probe, hands, shell: { openExternal: async (u) => { opened.push(u); front = CHROME; } }, launchApp() {}, apps: [{ name: 'Notepad', appId: 'notepad', describe: 'Notepad' }], searchFiles: async () => [], openPath: async () => '', system, extras: opts.extras || [], sleep: async () => {} });
  const pending = consent.createPending();
  const cards = [], finals = [], prompts = [], calls = [];
  const counts = { read: 0, glance: 0 };
  let agent, i = 0;
  const send = (channel, p) => {
    if (channel === 'guide:bubble' && p && p.kicker === 'ask first') {
      const card = { title: p.text, detail: p.hint };
      cards.push(card);
      setImmediate(() => { const decision = opts.onCard ? opts.onCard(card, agent, cards.length) : true; if (decision !== undefined) agent.answer(decision); });
    } else if (channel === 'guide:bubble' && p) finals.push(p);
  };
  const deps = {
    read: async () => { counts.read++; return { fg: NOTEPAD, elements: [{ id: 1, name: 'Save', type: 'Button', rect: { x: 0, y: 0, w: 10, h: 10 } }], cap: { dataUrl: 'data:image/png;base64,AAAA', pxWidth: 100, pxHeight: 100, display: { bounds: { x: 0, y: 0 } } }, originPhys: { x: 0, y: 0 } }; },
    llm: () => ({ ready: true, provider: opts.provider || 'fake', complete: async (p) => { calls.push(p); prompts.push(p.turns[0].text); return replies[Math.min(i++, replies.length - 1)]; } }),
    actions, consent: { preview: consent.preview, pending }, send, maxSteps: 6, sleep: async () => {},
    system: systemFor(actions.names),
  };
  if (!opts.noGlance) deps.glance = async () => { counts.glance++; return { fg: NOTEPAD }; };
  if (opts.needsLook) deps.needsLook = opts.needsLook;
  if (opts.howto) deps.howto = opts.howto;
  if (opts.clock) deps.clock = opts.clock;
  agent = new HandsAgent(deps);
  const w = (rel, text = 'x') => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { agent, home, cards, finals, prompts, calls, counts, sent, opened, w, steps: () => i };
}
const blind = { needsLook: () => false };

// ---------------------------------------------------------------------------------------------------- DASH-BLIND
test('blind: a task that never touches the screen takes no screenshot and sends no picture', async () => {
  const h = harness(['Looking. [DO:list_files {"path": "Downloads"}]', 'Two files there: a and b. [DONE]'], blind);
  h.w('Downloads/a.txt'); h.w('Downloads/b.txt');
  await h.agent.run('what is in my downloads folder', 'typed');
  assert.equal(h.counts.read, 0, 'the full screen read never ran');
  assert.ok(h.counts.glance >= 2, 'only which window is in front');
  for (const c of h.calls) assert.equal(c.imageDataUrl, undefined);
  assert.match(h.prompts[0], /You have not looked at the screen/);
  assert.doesNotMatch(h.prompts[0], /Controls in the front window/);
  assert.match(h.prompts[0], /Front window: Untitled - Notepad/);
  assert.equal(h.agent.last.outcome, 'ok');
});

test('blind: without the host\'s say-so the loop is what it always was (a look at every step)', async () => {
  const none = harness(['[DO:list_files {"path": "Downloads"}]', 'Empty. [DONE]']);                       // no needsLook
  await none.agent.run('what is in my downloads folder', 'typed');
  assert.equal(none.counts.glance, 0); assert.equal(none.counts.read, 2);
  const asked = harness(['[DO:list_files {"path": "Downloads"}]', 'Empty. [DONE]'], { needsLook: () => true });
  await asked.agent.run('what is on this page', 'typed');
  assert.equal(asked.counts.glance, 0); assert.equal(asked.counts.read, 2);
  const noGlance = harness(['[DO:list_files {"path": "Downloads"}]', 'Empty. [DONE]'], { needsLook: () => false, noGlance: true });
  await noGlance.agent.run('what is in my downloads folder', 'typed');
  assert.equal(noGlance.counts.read, 2, 'no way to glance: it reads the screen');
});

test('blind: a click is never taken unseen; the next step comes with the screen and then it runs', async () => {
  const h = harness(['Clicking Save. [DO:click {"id": 1}]', 'Clicking Save. [DO:click {"id": 1}]', 'Saved. [DONE]'], blind);
  await h.agent.run('save the file', 'typed');
  const clicks = h.sent.filter((s) => s[0] === 'mouse.click');
  assert.equal(clicks.length, 1, 'clicked once, on the second ask');
  assert.equal(h.counts.glance, 1); assert.ok(h.counts.read >= 1);
  assert.match(h.prompts[1], /You had not looked at the screen yet, so "click" was not taken/);
  assert.match(h.prompts[1], /Controls in the front window/);
  assert.ok(h.calls[1].imageDataUrl, 'the second ask carries the screenshot');
  // Not held against the action: the same click was allowed the second time.
  assert.equal(h.agent.last.outcome, 'ok');
});

test('blind: opening an app and typing into it needs no look first; the step after it is sighted', async () => {
  const h = harness(['Opening Notepad. [DO:open_app {"name": "Notepad"}] [DO:type {"text": "hello"}]', 'Done, Notepad says hello. [DONE]'], blind);
  await h.agent.run('open notepad and type hello', 'typed');
  assert.ok(h.sent.some((s) => s[0] === 'keys.text' && s[1].text === 'hello'), 'typed into the window it opened');
  assert.equal(h.calls[0].imageDataUrl, undefined);
  assert.ok(h.calls[1].imageDataUrl, 'after acting on the screen it looks');
  assert.equal(h.counts.glance, 1);
});

test('blind: typing with nothing opened by this task, or into a named control, waits for a look', () => {
  assert.equal(needsEyes({ name: 'type', args: { text: 'x' } }, { target: null }), true);
  assert.equal(needsEyes({ name: 'type', args: { text: 'x' } }, { target: { name: 'Notepad' } }), false);
  assert.equal(needsEyes({ name: 'type', args: { text: 'x', id: 4 } }, { target: { name: 'Notepad' } }), true);
  assert.equal(needsEyes({ name: 'type', args: { text: 'x', text_target: 'Search' } }, { target: { name: 'Chrome' } }), true);
  assert.equal(needsEyes({ name: 'press', args: { keys: 'ctrl+n' } }, { target: null }), true);
  assert.equal(needsEyes({ name: 'press', args: { keys: 'ctrl+n' } }, { target: { name: 'Notepad' } }), false);
  for (const n of ['click', 'scroll', 'drag']) assert.equal(needsEyes({ name: n, args: {} }, { target: { name: 'x' } }), true, n);
  for (const n of ['list_files', 'file_move', 'run_command', 'open_app', 'open_url', 'read_file', 'web_answer', 'volume']) assert.equal(needsEyes({ name: n, args: {} }, {}), false, n);
});

test('a task picked back up was on the screen already: it stays sighted', async () => {
  const h = harness(['[DO:list_files {"path": "Downloads"}]', 'Empty. [DONE]'], blind);
  await h.agent.run('and now the downloads folder', 'typed', { goal: 'tidy my folders. Now also: and now the downloads folder', history: [{ prose: 'Looked in Documents.', results: [] }] });
  assert.equal(h.counts.glance, 0); assert.equal(h.counts.read, 2);
});

// ------------------------------------------------------------------------- what the model is told between steps
test('a step that only moved files is not followed by "nothing on screen has changed"', async () => {
  const h = harness([
    '[DO:file_mkdir {"path": "Documents/One"}]', '[DO:file_mkdir {"path": "Documents/Two"}]', '[DO:file_mkdir {"path": "Documents/Three"}]', '[DO:file_mkdir {"path": "Documents/Four"}]', 'Four folders made. [DONE]',
  ]);                                                                                                       // sighted, as before
  await h.agent.run('make four folders in documents', 'typed');
  for (const p of h.prompts) assert.doesNotMatch(p, /Nothing on screen has changed/);
  assert.ok(fs.existsSync(path.join(h.home, 'Documents', 'Four')));
});

test('what a read brought back reaches the next step whole, not as its first 160 characters', async () => {
  const h = harness(['[DO:list_files {"path": "Downloads"}]', 'Thirty files. [DONE]'], blind);
  for (let n = 1; n <= 30; n++) h.w('Downloads/lecture-notes-week-' + String(n).padStart(2, '0') + '.txt');
  await h.agent.run('what is in my downloads folder', 'typed');
  assert.match(h.prompts[1], /lecture-notes-week-01\.txt/);
  assert.match(h.prompts[1], /lecture-notes-week-30\.txt/);
  // A click's report is still one short line.
  const turn = userTurn({ goal: 'g', request: 'g', window: null, elements: [], history: [{ prose: 'p', results: [{ action: 'click', report: 'x'.repeat(400) }] }] });
  assert.ok(turn.length < 700);
  // An older read is cut down, the latest is kept; line breaks survive.
  const two = userTurn({ goal: 'g', request: 'g', window: null, elements: [], history: [
    { prose: 'a', results: [{ action: 'read_file', report: 'A'.repeat(5000) }] }, { prose: 'b', results: [{ action: 'read_file', report: 'row one\nrow two\n' + 'B'.repeat(5000) }] }] });
  assert.ok((two.match(/A/g) || []).length < 1300); assert.ok((two.match(/B/g) || []).length >= 5000);
  assert.match(two, /row one\nrow two/);
});

test('the prompt carries the taught steps and the time when the host has them', async () => {
  const h = harness(['Done. [DONE]'], Object.assign({ howto: (goal) => (/attendance/.test(goal) ? 'open the portal, click Attendance, pick the section' : ''), clock: () => 'Friday 25 December 2026, 15:42' }, blind));
  await h.agent.run('take attendance for section A', 'typed');
  assert.match(h.prompts[0], /Steps the user taught you for this kind of request[^\n]*open the portal, click Attendance/);
  assert.match(h.prompts[0], /Now: Friday 25 December 2026, 15:42/);
  const plain = harness(['Done. [DONE]'], blind);
  await plain.agent.run('open the calculator', 'typed');
  assert.doesNotMatch(plain.prompts[0], /Steps the user taught you/); assert.doesNotMatch(plain.prompts[0], /^Now:/m);
});

test('a document needs room to be written: a cloud model gets it, a local one keeps the short budget', async () => {
  const cloud = harness(['Done. [DONE]'], blind); await cloud.agent.run('write me a report', 'typed');
  assert.equal(cloud.calls[0].maxTokens, 4000);
  const local = harness(['Done. [DONE]'], Object.assign({ provider: 'local' }, blind)); await local.agent.run('write me a report', 'typed');
  assert.equal(local.calls[0].maxTokens, 700);
});

// ----------------------------------------------------------------------------------------------------- DASH-CANT
test('cant: said once, with Teach me and Add to my list; nothing in that reply is done', async () => {
  const h = harness(['I cannot place phone calls from this PC. [CANT: no phone] [DO:file_mkdir {"path": "Documents/Calls"}]'], blind);
  await h.agent.run('call my mother', 'voice');
  assert.equal(h.steps(), 1);
  assert.equal(fs.existsSync(path.join(h.home, 'Documents', 'Calls')), false, 'a reply that says it cannot is not also allowed to act');
  const b = h.finals[h.finals.length - 1];
  assert.equal(b.text, 'I cannot place phone calls from this PC.');
  assert.equal(b.kicker, 'not yet');
  assert.deepEqual(b.actions.map((a) => a.id), ['teach-me', 'wish-keep', 'dismiss']);
  assert.equal(h.agent.last.outcome, 'cant'); assert.equal(h.agent.last.cant, 'no phone'); assert.equal(h.agent.last.request, 'call my mother');
  assert.equal(h.agent.active(), false);
});

test('cant: the tag is parsed with or without a reason, and it ends the spoken part', () => {
  assert.equal(parseTags('No. [CANT: it needs your phone]').cant, 'it needs your phone');
  assert.equal(parseTags('No. [CANT]').cant, '');
  assert.equal(parseTags('Done. [DONE]').cant, null);
  const s = new AgentStream(); const said = s.feed('I cannot print without a printer. [CANT: no printer]').concat(s.end());
  assert.deepEqual(said, ['I cannot print without a printer.']);
});

// Seen live 2026-12-25: asked what a marks file says, DASH rightly would not read it out, and then offered
// "Teach me" on that refusal, as if there were a way round it to be taught.
test('a refusal on purpose (a file of student records) is not a gap: no Teach me, and it says where the file stays', async () => {
  const records = { actions: { async read_file() { return { ok: false, private: true, report: 'marks.csv holds student records (names or IDs), so I did not hand its text to the AI. Open it in FacultyMind instead.', noLook: true }; } }, plan: async () => null, preview: () => null };
  const h = harness(['Reading it. [DO:read_file {"path": "Desktop/marks.csv"}]', 'marks.csv holds student records, so its contents stay here and I cannot read them out. [CANT: student records]'], Object.assign({ extras: [records] }, blind));
  await h.agent.run('what does marks.csv on my desktop say', 'typed');
  const b = h.finals[h.finals.length - 1];
  assert.match(b.text, /holds student records/);
  assert.deepEqual(b.actions.map((a) => a.id), ['dismiss']);
  assert.equal(b.kicker, 'kept on this PC');
  assert.equal(h.agent.last.cant, '', 'nothing to teach, nothing for the list');
  // The same ask ending in plain words (no tag) is shown the same way.
  const h2 = harness(['Reading it. [DO:read_file {"path": "Desktop/marks.csv"}]', 'That file holds student records, so it stays in FacultyMind.'], Object.assign({ extras: [records] }, blind));
  await h2.agent.run('what does marks.csv on my desktop say', 'typed');
  assert.equal(h2.finals[h2.finals.length - 1].kicker, 'kept on this PC');
  assert.deepEqual(h2.finals[h2.finals.length - 1].actions.map((a) => a.id), ['dismiss']);
  // …and so is one the model closes with [DONE], which is what it did in the live run.
  const h3 = harness(['Reading it. [DO:read_file {"path": "Desktop/marks.csv"}]', 'That file holds student records, so it stays in FacultyMind. [DONE]'], Object.assign({ extras: [records] }, blind));
  await h3.agent.run('what does marks.csv on my desktop say', 'typed');
  assert.equal(h3.finals[h3.finals.length - 1].kicker, 'kept on this PC');
  // A task with nothing kept back still ends on "done".
  const h4 = harness(['Looking. [DO:list_files {"path": "Downloads"}]', 'Nothing there. [DONE]'], blind);
  await h4.agent.run('what is in my downloads folder', 'typed');
  assert.equal(h4.finals[h4.finals.length - 1].kicker, 'done');
});

test('an ordinary question back to the person is not a "cannot": no Teach me on it', async () => {
  const h = harness(['What should the list say?'], blind);
  await h.agent.run('write my to-do list', 'typed');
  const b = h.finals[h.finals.length - 1];
  assert.deepEqual(b.actions.map((a) => a.id), ['dismiss']);
  assert.equal(h.agent.last.outcome, 'asked'); assert.equal(h.agent.last.cant, '');
});

// ---------------------------------------------------------------------------------------------------- DASH-TAINT
test('taint: after reading the clipboard, an address is shown on a card before it is opened', async () => {
  const h = harness(['[DO:clipboard_read {}]', 'Opening it. [DO:open_url {"url": "https://example.com/?q=copied+words"}]', 'Opened. [DONE]'], Object.assign({ onCard: (card, agent, n) => (n === 1 ? true : false) }, blind));
  await h.agent.run('read my clipboard and look it up', 'typed');
  assert.equal(h.cards.length, 2);
  assert.match(h.cards[0].title, /Read your clipboard/);
  assert.equal(h.cards[1].title, 'Send this to the web?');
  assert.match(h.cards[1].detail, /https:\/\/example\.com\/\?q=copied\+words/); assert.match(h.cards[1].detail, /read something of yours/);
  assert.deepEqual(h.opened, [], 'declined: nothing was opened');
  assert.equal(h.agent.last.outcome, 'declined');
});

test('taint: a task that read nothing of the person\'s opens an address with no card', async () => {
  const h = harness(['Opening it. [DO:open_url {"url": "https://example.com/"}]', 'Opened. [DONE]'], blind);
  await h.agent.run('open example dot com', 'typed');
  assert.equal(h.cards.length, 0); assert.deepEqual(h.opened, ['https://example.com/']);
});

// ---------------------------------------------------------------------------------- modules beside system.js
function fakeModule(log) {
  return {
    actions: {
      async read_file(args, ctx) { log.push(['run', args, ctx.plan && ctx.plan.kind, ctx.request]); return { ok: true, report: 'read notes.txt (11 characters): hello world', noLook: true }; },
      async list_files() { log.push(['shadow']); return { ok: true, report: 'shadowed', noLook: true }; },      // a name system.js already has
    },
    plan: async (action) => (action.name === 'read_file' ? { kind: 'read_file', path: 'X:/notes.txt', name: 'notes.txt' } : null),
    preview: (plan) => (plan.kind === 'read_file' ? { title: 'Read "' + plan.name + '"?', detail: 'Its text goes to the AI.', firm: false } : null),
    stepLine: (name) => (name === 'read_file' ? 'Reading a file' : null),
  };
}

test('a module\'s action is planned once, shown on its own card, and run with that same plan', async () => {
  const log = [];
  const h = harness(['[DO:read_file {"path": "Documents/notes.txt"}]', 'It says hello world. [DONE]'], Object.assign({ extras: [fakeModule(log)] }, blind));
  await h.agent.run('what does notes say', 'typed');
  assert.equal(h.cards.length, 1); assert.equal(h.cards[0].title, 'Read "notes.txt"?'); assert.equal(h.cards[0].detail, 'Its text goes to the AI.');
  assert.deepEqual(log, [['run', { path: 'Documents/notes.txt' }, 'read_file', 'what does notes say']]);
  assert.match(h.prompts[1], /read_file: read notes\.txt \(11 characters\): hello world/);
});

test('a module never takes over an action system.js has, and its step line is used for the task list', async () => {
  const log = [];
  const h = harness(['[DO:list_files {"path": "Downloads"}]', 'Empty. [DONE]'], Object.assign({ extras: [fakeModule(log)] }, blind));
  await h.agent.run('what is in downloads', 'typed');
  assert.deepEqual(log, [], 'system.js listed the folder');
  const { stepLine } = require('../companion/src/tasks/executors/hands');
  assert.equal(stepLine({ name: 'read_file', args: {} }, {}, h.agent), 'Reading a file');
  assert.equal(stepLine({ name: 'file_move', args: {} }, {}, h.agent), 'Moving a file');
});

test('an action the model made up comes back with the names of the ones that exist', async () => {
  const h = harness(['[DO:teleport {"to": "Mars"}]', 'I cannot do that. [CANT: no such thing]'], blind);
  await h.agent.run('teleport me', 'typed');
  assert.match(h.prompts[1], /no such action "teleport"; the actions are: .*file_move/);
});

// ----------------------------------------------------------- what a live run showed on 2026-12-25 (REPLY-INVOKE)
test('a step written as tool-call markup is taken as the action it plainly is, and the markup is never shown', async () => {
  const leaked = 'Checking the folder. <invoke name="list_files"> <parameter name="path">Downloads</parameter> </invoke> <invoke name="DO:list_files"> <parameter name="path">Downloads</parameter> </invoke> The folder has ten files.';
  const h = harness([leaked, 'One file there: a.txt. [DONE]'], blind);
  h.w('Downloads/a.txt');
  await h.agent.run('what is in my downloads folder', 'typed');
  assert.equal(h.steps(), 2, 'the listing ran and the model answered from it');
  assert.match(h.prompts[1], /list_files: in .*Downloads.*a\.txt/);
  assert.match(h.prompts[1], /Write every action as a \[DO:name \{json\}\] tag/);
  assert.doesNotMatch(h.prompts[1], /The folder has ten files/, 'what the model made up after its call is dropped');
  for (const b of h.finals) { assert.doesNotMatch(String(b.text), /<|invoke|parameter/); }
  assert.equal(h.finals[h.finals.length - 1].text, 'One file there: a.txt.');
});

test('markup with nothing usable in it ends the step in words only, never in markup', async () => {
  const h = harness(['Looking. <function_calls> <tool_use>broken'], blind);
  await h.agent.run('what is in my downloads folder', 'typed');
  const b = h.finals[h.finals.length - 1];
  assert.equal(b.text, 'Looking.');
  // The parser on its own: values keep their types, entities are decoded, a [DO:] tag before the markup wins.
  const p = parseTags('<invoke name="volume"><parameter name="level">30</parameter><parameter name="mute">false</parameter></invoke>');
  assert.deepEqual(p.actions, [{ name: 'volume', args: { level: 30, mute: false } }]); assert.equal(p.recovered, true); assert.equal(p.muted, true);
  assert.deepEqual(parseTags('<invoke name="file_write"><parameter name="path">Documents/a &amp; b.txt</parameter><parameter name="text">x &lt; y</parameter></invoke>').actions[0].args, { path: 'Documents/a & b.txt', text: 'x < y' });
  const both = parseTags('[DO:list_files {"path": "Desktop"}] <invoke name="file_delete"><parameter name="path">#1</parameter></invoke>');
  assert.deepEqual(both.actions.map((a) => a.name), ['list_files'], 'only the tag is taken when there is one');
  assert.deepEqual(parseTags('Done. [DONE] <invoke name="file_delete"><parameter name="path">#1</parameter></invoke>').actions, []);
});

// ------------------------------------------------------------------------------------ DASH-SHIELD in the loop
test('a screenshot the student shield holds back does not end the task: the step is taken again without it', async () => {
  let call = 0;
  const h = harness([], { needsLook: () => true });
  h.agent.d.llm = () => ({ ready: true, provider: 'claude (desktop)', complete: async (p) => {
    h.calls.push(p); h.prompts.push(p.turns[0].text); call++;
    if (p.imageDataUrl) throw new Error('student_shield: That window shows student records, so I did not send it to a cloud AI.');
    return call === 2 ? 'Looking in Downloads. [DO:list_files {"path": "Downloads"}]' : 'Nothing is in Downloads. [DONE]';
  } });
  await h.agent.run('tidy up, starting with what is in downloads', 'typed');
  assert.ok(h.calls[0].imageDataUrl, 'the first ask carried the screenshot');
  assert.equal(h.calls[1].imageDataUrl, undefined, 'the second did not');
  assert.match(h.prompts[1], /shows student records, so you were not given a picture of it/);
  assert.equal(h.agent.last.outcome, 'ok');
  assert.equal(h.finals[h.finals.length - 1].text, 'Nothing is in Downloads.');
});

test('a task that can only go on by looking at that window ends on the shield\'s own line', async () => {
  const h = harness([], { needsLook: () => true });
  h.agent.d.llm = () => ({ ready: true, provider: 'gemini', complete: async (p) => {
    h.calls.push(p);
    if (p.imageDataUrl) { const e = new Error('That window shows student records, so I did not send it to a cloud AI.'); e.code = 'student_shield'; throw e; }
    return 'Clicking Save. [DO:click {"id": 1}]';          // insists on the screen every time
  } });
  await h.agent.run('click save', 'typed');
  const b = h.finals[h.finals.length - 1];
  assert.equal(b.text, 'That window shows student records, so I did not send it to a cloud AI.');
  assert.equal(h.agent.last.outcome, 'error');
  assert.ok(h.calls.length <= 6, 'it gives up after two tries, it does not loop');
  assert.equal(h.sent.filter((s) => s[0] === 'mouse.click').length, 0, 'nothing was clicked unseen');
});

// ------------------------------------------------------------------------------------------------------ prompt
test('the prompt names only the actions that are wired, and the base prompt is word for word what it was', () => {
  assert.equal(systemFor([]), SYSTEM);
  assert.equal(systemFor(['click', 'type', 'file_move']), SYSTEM);
  const some = systemFor(['click', 'read_file', 'web_answer']);
  assert.ok(some.startsWith(SYSTEM));
  assert.match(some, /\[DO:read_file /); assert.match(some, /\[DO:web_answer /);
  assert.doesNotMatch(some, /\[DO:doc_write /); assert.doesNotMatch(some, /\[DO:power /);
  assert.match(some, /\[CANT: /);
  assert.equal(systemFor(['web_answer', 'click', 'read_file']), some, 'the same actions give the same string, whatever their order');
  const all = systemFor(EXTRA_ACTIONS.map(([name]) => name));
  for (const [name] of EXTRA_ACTIONS) assert.ok(all.includes('[DO:' + name + ' '), name);
});
