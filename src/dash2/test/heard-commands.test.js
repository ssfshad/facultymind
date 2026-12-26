'use strict';
// The commands Shad said on 2026-12-25 and what the speech engine wrote for them, through the real routing:
// FacultyMind's router first, then the quick commands. Whole sentences, and the half sentences DASH may act on
// while the person is still talking. Nothing is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fm = require(path.join(__dirname, '..', '..', 'main', 'dash2-app-router'));
const cat = require('../companion/src/reflex/catalog');
const rules = require('../companion/src/reflex/rules');
const router = require('../companion/src/reflex/router');
const { spokenNames } = require('../companion/src/reflex/soundslike');
const { placeAsk } = require('../companion/src/reflex/places');
const { askBack, sayingItAgain, YES, NO } = require('../companion/src/learn/ask-back');

const apps = cat.buildCatalog(['Brave', 'Google Chrome', 'Notepad', 'Calculator', 'File Explorer', 'Settings', 'Word', 'Excel', 'Clock', 'Photos', 'WhatsApp']
  .map((name, i) => ({ name, appId: 'app' + i })), { defaultBrowser: 'brave' });
const client = rules.createRulesClient({ apps: () => apps, sites: Object.keys(router.SITES) });
const db = { prepare: (q) => ({ all: () => (/courses/.test(q) ? [{ code: 'ICE301' }, { code: 'ICE2341' }] : []) }) };
const sq = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const isKnown = (n) => Object.keys(router.SITES).some((s) => sq(s.replace(/_web$/, '')) === sq(n)) || apps.some((a) => spokenNames(a).some((m) => sq(m) === sq(n)));
const app = (text) => fm.decide(fm.fixVoice(rules.fixHeard(text), { db, isKnown }), { db });
const quick = (text, final) => router.route(rules.fixHeard(text), { final, apps, context: {}, fastroute: client, log: () => {}, keyed: true });

test('HEARD-NAMES: FacultyMind\'s screens open however the engine writes them', () => {
  const want = {
    shadsync: ['Open ShadSync.', 'Open shot sync.', 'Open Shad Singh.', 'In shot sync.', 'Open shad sing.', 'Go to shot sing.', 'Open chat sync.'],
    blooms: ["Open Bloom's engine.", 'Open bloom sends in.', 'Open Bloom Senji.', 'And blooms the engine.', 'Open silly bus doctor.', 'Open syllabus daughter.', 'Open seal o mapper.', 'Open C L O mapper.'],
    vault: ['Open my vault.', 'And my vault.', 'Open my volt.', 'Open my fault.'],
  };
  for (const [view, list] of Object.entries(want)) for (const t of list) { const d = app(t); assert.equal(d.kind, 'nav', t); assert.equal(d.view, view, t); }
});

test('HEARD-NAMES: the BAETE report, weak CLOs and a clipped course code', () => {
  for (const t of ['Or the byte report.', 'Export the bite report.', 'Export the buy tea report.', 'Export the Bay T Report.', 'Export the beta report.', 'Export the BAETE report.']) assert.equal(app(t).kind, 'baete', t);
  for (const t of ['Show the week COLOS for ICE301.', 'Show the weak seal ohs for ICE301.', 'Show the week CLS for IC Three Zero One.']) assert.equal(app(t).intent, 'SHADSYNC_QUERY', t);
  assert.match(fm.fixVoice('Show the weak CLOs for IC two three four.', { db }), /ICE2341/);
});

test('HEARD-NAMES: other apps, sites and ordinary sentences are left alone', () => {
  for (const t of ['Open calendar.', 'Open Google Maps.', 'Open maps.', 'Open Google Drive.', 'Open Word.', 'Open ChatGPT.', 'Open shopping list.', 'Open color picker.', 'Open Bloomberg.', 'Open Shazam.', 'It is my fault.',
    'Test the beta version.', 'Open the beta report in Word.', 'Take a shot of this.', 'Open Notepad.', 'Close this window.', 'Open the first video.']) assert.equal(app(t).handled, false, t);
});

test('PLACES: drives and folders are File Explorer, never Google Drive or Word', async () => {
  const exists = (l) => l === 'C' || l === 'D';
  for (const [t, name] of [['Go to C Drive.', 'C drive'], ['open see drive', 'C drive'], ['Open the D drive.', 'D drive'], ['open drive D', 'D drive'], ['Open the C drive in file explorer.', 'C drive'], ['open downloads', 'Downloads'], ['Open my documents.', 'Documents'], ['go to the downloads folder', 'Downloads']]) assert.equal((placeAsk(t, { exists }) || {}).app?.name, name, t);
  assert.equal(placeAsk('open Z drive', { exists }).missing, 'Z drive');
  for (const t of ['open google drive', 'open drive', 'save it to the D drive', 'open the report in my documents', 'open pictures', 'what is in downloads']) assert.equal(placeAsk(t, { exists }), null, t);
  assert.equal(rules.handsTakes('open the C drive in file explorer', { hands: true, apps }), false);
});

test('SITE-LONGEST: Google\'s own sites open themselves', async () => {
  for (const [t, url] of [['Open Google Drive.', 'https://drive.google.com'], ['open google docs', 'https://docs.google.com'], ['open google maps', 'https://www.google.com/maps'], ['open google', 'https://www.google.com'], ['Open you too.', 'https://www.youtube.com']]) assert.equal((await quick(t, true)).url, url, t);
});

test('EARLY-FM: half a sentence never opens the wrong thing', async () => {
  // what may already happen at each word, before the person has finished
  const early = async (t) => { const w = t.split(' '); const out = []; for (let i = 1; i <= w.length; i++) { const part = w.slice(0, i).join(' '); if (app(part).handled) continue; const d = await quick(part, false); if (d.fire) out.push(d.url || d.app.name); } return out; };
  for (const t of ['open google drive', 'go to C drive', 'open drive D', 'open documents', 'open settings', 'open my email', 'open ShadSync', 'open shot sync']) assert.deepEqual(await early(t), [], t);
  assert.deepEqual(await early('open youtube'), ['https://www.youtube.com']);
});

test('live 2026-12-26: new tab, screenshot and "Word file" as they came out', async () => {
  for (const t of ['New Dab.', 'New Deb.', 'Open new Deb.', 'New tab.']) assert.equal((await quick(t, true)).intent, 'new_tab', t);
  for (const t of ['And the screenshot.', 'Take a screenshot.']) assert.equal((await quick(t, true)).intent, 'screenshot', t);
  assert.equal((await quick('Open Word file.', true)).app.name, 'Word');
  assert.equal(rules.fixHeard('Open the Word file from Rahim.'), 'Open the Word file from Rahim.');
  assert.equal(app('And my friend.').handled, false);
});

test('ASK-BACK: only the same order said again is learned from', () => {
  assert.equal(sayingItAgain('Open white', 'What is on my screen.'), false);
  assert.equal(sayingItAgain('Open white', 'Open Word.'), true);
  assert.equal(sayingItAgain('Open B', 'Scroll down.'), false);
});

test('ASK-BACK: a name DASH does not know is asked about, never guessed', () => {
  const names = ['ShadSync', 'YouTube', 'Vault'];
  const ask = (t) => askBack(t, { apps, names, isKnown });
  assert.deepEqual(ask('Open praise.').options, ['open Brave']);
  assert.deepEqual(ask('Open slack.').options, ['open Clock']);              // it used to open Clock without asking
  assert.deepEqual(ask('Open white.').options, []); assert.deepEqual(ask('Open B.').options, []);
  for (const t of ['Go to C Drive.', 'Open my documents.', 'Open Google Drive.', 'Open Brave.', 'Open breve.', 'Open YouTube.', 'Open the first video.', 'Open it.', 'Open number one.', 'Open bluetooth settings.', 'Open an email', 'Scroll down.', 'What is a vault?']) assert.equal(ask(t), null, t);
  assert.ok(YES.test('Yes.') && YES.test('haan') && NO.test('No.') && !YES.test('yesterday') && !NO.test('notepad'));
});
